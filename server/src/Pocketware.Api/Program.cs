using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.RateLimiting;
using Pocketware.Api.Ai;
using Pocketware.Api.Storage;
using Pocketware.Api.Usage;

var builder = WebApplication.CreateSlimBuilder(args);
builder.Host.UseSystemd();
builder.WebHost.UseUrls(Environment.GetEnvironmentVariable("LISTEN_URL") ?? "http://127.0.0.1:5080"); // Caddy in front

string Req(string k) => Environment.GetEnvironmentVariable(k) ?? throw new InvalidOperationException($"{k} is not set");

var limits = UsageLimits.FromEnvironment(Environment.GetEnvironmentVariable);
var ledger = new UsageLedger(Environment.GetEnvironmentVariable("DB_PATH") ?? "pocketware.db");

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton(limits);
builder.Services.AddSingleton(ledger);
if (Environment.GetEnvironmentVariable("POCKETWARE_DEV") == "1")
    builder.Services.AddSingleton<IObjectStore, DevObjectStore>();
else
    builder.Services.AddSingleton<IObjectStore>(_ => new OciObjectStore(Req("OCI_REGION"), Req("OCI_NAMESPACE"), Req("OCI_BUCKET")));
builder.Services.AddSingleton(sp => new Alerts(new HttpClient { Timeout = TimeSpan.FromSeconds(10) },
    Environment.GetEnvironmentVariable("ALERT_WEBHOOK_URL"), sp.GetRequiredService<ILogger<Alerts>>()));
builder.Services.AddSingleton(sp =>
{
    var alerts = sp.GetRequiredService<Alerts>();
    return new KillSwitch(ledger, limits, sp.GetRequiredService<TimeProvider>(), alerts.Notify);
});
builder.Services.AddHostedService<UsageMonitor>();

// Gemini item pipeline. Spend is capped by AiBudget (separate from the Oracle kill switch).
static double Num(string? s, double d) => double.TryParse(s, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var v) && v > 0 ? v : d;
var visionModel = Environment.GetEnvironmentVariable("GEMINI_VISION_MODEL") ?? "gemini-3.1-flash-lite";
var imageModel = Environment.GetEnvironmentVariable("GEMINI_IMAGE_MODEL") ?? "gemini-3.1-flash-lite-image";
GeminiPricing.For(visionModel); GeminiPricing.For(imageModel); // refuse to start with an unpriced model
builder.Services.AddSingleton(sp => new AiBudget(ledger, sp.GetRequiredService<TimeProvider>(),
    Num(Environment.GetEnvironmentVariable("LIMIT_AI_USD_MONTH"), 10), limits.WarnFraction,
    msg => sp.GetRequiredService<Alerts>().Notify(GuardState.Warning, msg)));
builder.Services.AddSingleton(sp => new ItemAnalyzer(
    new GeminiClient(new HttpClient { Timeout = TimeSpan.FromSeconds(90) }, Req("GEMINI_API_KEY")),
    sp.GetRequiredService<AiBudget>(), visionModel, imageModel));

// The app is served from another origin (Vercel), so allow it explicitly. Comma-separated.
var origins = (Environment.GetEnvironmentVariable("ALLOWED_ORIGINS") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins(origins).WithHeaders("X-Api-Key", "Content-Type").WithMethods("GET", "POST")));

// Keeps a misbehaving client from eating the VM's CPU (shared with the check-in bot).
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(_ =>
        RateLimitPartition.GetFixedWindowLimiter("all", _ => new FixedWindowRateLimiterOptions { PermitLimit = 120, Window = TimeSpan.FromMinutes(1) }));
});

var app = builder.Build();
app.UseCors();
app.UseRateLimiter();

var apiKey = Req("API_KEY");
var adminToken = Req("ADMIN_TOKEN");
static bool Same(string? a, string b) =>
    a is not null && CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));

var objectName = new Regex("^(full|thumb)/[a-f0-9]{64}\\.jpg$", RegexOptions.Compiled);
var parLifetime = TimeSpan.FromMinutes(5);

IResult Denied(KillSwitch.Denial d) => d switch
{
    KillSwitch.Denial.TooLarge => Results.Problem("Photo is larger than allowed.", statusCode: 413),
    _ => Results.Problem("Cloud backup is paused to stay within the free tier. Your data is safe on this phone.",
        statusCode: 503, title: "backup-paused"),
};

var api = app.MapGroup("/v1").AddEndpointFilter(async (ctx, next) =>
    Same(ctx.HttpContext.Request.Headers["X-Api-Key"], apiKey) ? await next(ctx) : Results.Unauthorized());

api.MapGet("/backup/status", (KillSwitch kill) => Results.Ok(new { state = kill.State.ToString() }));

// 1) Phone asks for an upload link. 2 requests: create link + the phone's PUT.
api.MapPost("/backup/upload-url", async (UploadRequest r, KillSwitch kill, IObjectStore store, CancellationToken ct) =>
{
    if (!objectName.IsMatch(r.Name)) return Results.BadRequest("Name must be (full|thumb)/<sha256>.jpg");
    if (ledger.HasObject(r.Name)) return Results.Ok(new { exists = true }); // dedupe by content hash: zero requests
    var d = kill.TryAuthorize(requests: 2, newObject: (r.Name, r.Bytes));
    if (d != KillSwitch.Denial.None) return Denied(d);
    var url = await store.CreateUploadUrlAsync(r.Name, parLifetime, ct);
    return Results.Ok(new { exists = false, url, expiresInSeconds = (int)parLifetime.TotalSeconds });
});

// 2) Phone confirms. 1 request: check the real size, and delete anything oversized.
api.MapPost("/backup/confirm", async (ConfirmRequest r, KillSwitch kill, IObjectStore store, CancellationToken ct) =>
{
    if (!objectName.IsMatch(r.Name)) return Results.BadRequest();
    var d = kill.TryAuthorize(requests: 1, cleanup: true);
    if (d != KillSwitch.Denial.None) return Denied(d);
    var size = await store.GetSizeAsync(r.Name, ct);
    if (size is null) { ledger.RemoveObject(r.Name); return Results.NotFound(); }
    if (size > limits.MaxObjectBytes)
    {
        if (kill.TryAuthorize(requests: 1, cleanup: true) == KillSwitch.Denial.None) await store.DeleteAsync(r.Name, ct);
        ledger.RemoveObject(r.Name);
        return Results.Problem("Photo is larger than allowed and was removed.", statusCode: 413);
    }
    ledger.AddObject(r.Name, size.Value, TimeProvider.System.GetUtcNow());
    kill.Evaluate();
    return Results.Ok(new { stored = true, bytes = size });
});

// Restore. 2 requests (create link + GET) and the object's size as egress.
api.MapPost("/backup/download-url", async (ConfirmRequest r, KillSwitch kill, IObjectStore store, CancellationToken ct) =>
{
    if (!objectName.IsMatch(r.Name)) return Results.BadRequest();
    var bytes = ledger.ObjectBytes(r.Name);
    if (bytes is null) return Results.NotFound();
    var d = kill.TryAuthorize(requests: 2, egressBytes: bytes.Value);
    if (d != KillSwitch.Denial.None) return Denied(d);
    return Results.Ok(new { url = await store.CreateDownloadUrlAsync(r.Name, parLifetime, ct) });
});

// Deleting is allowed even while killed: it's how you free space after a storage kill.
api.MapPost("/backup/delete", async (ConfirmRequest r, KillSwitch kill, IObjectStore store, CancellationToken ct) =>
{
    if (!objectName.IsMatch(r.Name)) return Results.BadRequest();
    if (!ledger.HasObject(r.Name)) return Results.NoContent();
    var d = kill.TryAuthorize(requests: 1, cleanup: true);
    if (d != KillSwitch.Denial.None) return Denied(d);
    await store.DeleteAsync(r.Name, ct);
    ledger.RemoveObject(r.Name);
    return Results.NoContent();
});

// The item pipeline: photo in, category + name + colours + an enhanced product shot out.
// One Gemini job at a time keeps the VM (shared with the check-in bot) light.
var aiGate = new SemaphoreSlim(1, 1);
const int MaxPhotoBytes = 4 * 1024 * 1024;
var categoryName = new Regex(@"^[\p{L}\p{N} '&\-]{1,30}$", RegexOptions.Compiled);
api.MapPost("/items/analyze", async (HttpRequest req, ItemAnalyzer analyzer, string? categories, CancellationToken ct) =>
{
    var mime = req.ContentType?.Split(';')[0].Trim().ToLowerInvariant();
    if (mime is not ("image/jpeg" or "image/png" or "image/webp"))
        return Results.Problem("Send the photo as image/jpeg, image/png or image/webp.", statusCode: 415);
    var cats = (categories ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Where(c => categoryName.IsMatch(c)).Distinct().Take(20).ToArray();
    if (cats.Length == 0) return Results.BadRequest("Pass ?categories=T-shirt,Pants,...");

    using var buf = new MemoryStream();
    var chunk = new byte[64 * 1024];
    int n;
    while ((n = await req.Body.ReadAsync(chunk, ct)) > 0)
    {
        if (buf.Length + n > MaxPhotoBytes) return Results.Problem("Photo is too large. Resize it on the phone first.", statusCode: 413);
        buf.Write(chunk, 0, n);
    }
    if (buf.Length == 0) return Results.BadRequest("No photo in the request body.");

    if (!await aiGate.WaitAsync(TimeSpan.FromSeconds(60), ct))
        return Results.Problem("Busy enhancing other photos. Try again in a minute.", statusCode: 429);
    try
    {
        var r = await analyzer.AnalyzeAsync(buf.ToArray(), mime, cats, ct);
        var c = r.Classification;
        return Results.Ok(new
        {
            isWearable = c.IsWearable, category = c.Category, name = c.Name, colors = c.Colors,
            pattern = c.Pattern, confidence = c.Confidence,
            enhanced = r.Enhanced is { } e ? new { mimeType = e.MimeType, data = e.Data, keyColor = e.KeyColor } : null,
            notice = r.Notice,
        });
    }
    catch (AiBudgetExceededException)
    {
        return Results.Problem("This month's AI budget is used up. Photos are saved as they are until the 1st.",
            statusCode: 503, title: "ai-paused");
    }
    catch (GeminiException ex) when (ex.BillingBlocked)
    {
        app.Logger.LogError("Gemini billing blocked: {Message}", ex.Message);
        return Results.Problem("Photo enhancement is unavailable: the AI account needs its prepaid balance topped up. Photos are saved as they are.",
            statusCode: 503, title: "ai-billing");
    }
    catch (GeminiException ex)
    {
        app.Logger.LogWarning("Gemini call failed: {Message}", ex.Message);
        return Results.Problem("Couldn't analyse the photo right now. It was saved as it is.", statusCode: 502);
    }
    finally { aiGate.Release(); }
});

var admin = app.MapGroup("/admin").AddEndpointFilter(async (ctx, next) =>
    Same(ctx.HttpContext.Request.Headers["X-Admin-Token"], adminToken) ? await next(ctx) : Results.Unauthorized());

admin.MapGet("/usage", (KillSwitch kill, AiBudget ai) =>
{
    var p = kill.Evaluate();
    var g = ledger.ReadGuard();
    return Results.Ok(new
    {
        state = g.State.ToString(), reason = g.Reason, since = g.Since,
        ai = new { spentUsd = ai.SpentThisMonthMicroUsd() / 1e6, limitUsd = ai.LimitMicroUsd / 1e6 },
        meters = p.Meters.Select(m => new { meter = m.Meter.ToString(), m.Used, m.Projected, m.Limit, projectedPercent = Math.Round(m.ProjectedFraction * 100, 1) }),
    });
});
admin.MapPost("/kill", (KillSwitch kill, string? reason) => { kill.ManualKill(reason ?? "admin"); return Results.Ok(new { state = "Killed" }); });
admin.MapPost("/reset", (KillSwitch kill) => { var p = kill.Reset(); return Results.Ok(new { state = p.State.ToString(), p.Reason }); });

app.MapGet("/healthz", () => Results.Ok());

app.Run();

record UploadRequest(string Name, long Bytes);
record ConfirmRequest(string Name);
