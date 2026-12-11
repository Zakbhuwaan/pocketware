using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Pocketware.Api.Ai;

public sealed record Classification(bool IsWearable, string Category, string Name, string[] Colors, string Pattern, double Confidence);

public sealed record EnhancedImage(string MimeType, string Data, string KeyColor);

public sealed record AnalysisResult(Classification Classification, EnhancedImage? Enhanced, string? Notice);

/// <summary>
/// The uniform item pipeline: every photo goes through the same two steps.
/// 1. Classify (cheap vision model): category, short name, colours, pattern.
/// 2. Enhance (image model): a clean, centred product shot of just that item, posed the same way for every
///    item of its category, on a flat key colour the phone removes to get a cut-out for the animation.
/// </summary>
public sealed class ItemAnalyzer(GeminiClient gemini, AiBudget budget, string visionModel, string imageModel)
{
    // Reservations: comfortably above what one call has cost in testing, so the cap is never overshot.
    private const long ClassifyReserveMicroUsd = 5_000;  // $0.005 (real: ~$0.001)
    private const long EnhanceReserveMicroUsd = 120_000; // $0.12  (real: ~$0.035 on Nano Banana 2 Lite)

    /// <summary>Each item category is shown the same way, so the wardrobe looks consistent.</summary>
    internal static string PoseFor(string category) => category.ToLowerInvariant() switch
    {
        "t-shirt" or "shirt" or "vest" or "jacket" or "hoodie" or "top" =>
            "on an invisible ghost mannequin, front view, filled out as if worn, sleeves relaxed at the sides",
        "pants" or "jeans" or "shorts" or "trousers" =>
            "on an invisible ghost mannequin, front view, full length, legs straight and slightly apart",
        "socks" => "as a pair standing upright side by side, as if on invisible feet, side view",
        "shoes" or "sneakers" or "boots" => "as a pair, three-quarter side view, left shoe slightly in front of the right",
        "cap" or "hat" => "three-quarter front view, as if on an invisible head, brim facing the viewer",
        "sunglasses" or "glasses" => "front view, arms unfolded, slightly angled",
        _ => "front view, upright, as a clean e-commerce product shot",
    };

    public async Task<AnalysisResult> AnalyzeAsync(byte[] photo, string mimeType, IReadOnlyList<string> categories, CancellationToken ct)
    {
        if (!budget.TryReserve(ClassifyReserveMicroUsd)) throw new AiBudgetExceededException();
        // If the call fails, the reservation stays on the ledger (it may still have been billed),
        // except a 402 refusal, which Google never charges for.
        JsonNode classified; long classifyCost;
        try { (classified, classifyCost) = await gemini.GenerateAsync(visionModel, ClassifyRequest(photo, mimeType, categories), ct); }
        catch (GeminiException ex) when (ex.BillingBlocked) { budget.Settle(ClassifyReserveMicroUsd, 0); throw; }
        budget.Settle(ClassifyReserveMicroUsd, classifyCost);
        var c = ParseClassification(classified, categories);

        if (!c.IsWearable)
            return new(c, null, "That doesn't look like clothing or an accessory, so it wasn't enhanced.");

        if (!budget.TryReserve(EnhanceReserveMicroUsd))
            return new(c, null, "This month's AI budget is used up, so the photo was kept as it is. Enhancement resumes on the 1st.");

        var key = PickKeyColor(c.Colors);
        try
        {
            var (res, cost) = await gemini.GenerateAsync(imageModel, EnhanceRequest(photo, mimeType, c, key), ct);
            budget.Settle(EnhanceReserveMicroUsd, cost);
            var img = FirstImage(res);
            return img is null
                ? new(c, null, "The image model didn't return a picture this time, so the photo was kept as it is.")
                : new(c, img with { KeyColor = key.Hex }, null);
        }
        catch (GeminiException ex) when (ex.BillingBlocked)
        {
            budget.Settle(EnhanceReserveMicroUsd, 0);
            throw;
        }
        catch (GeminiException)
        {
            return new(c, null, "Enhancement failed this time, so the photo was kept as it is. You can try again from the item.");
        }
    }

    private static JsonObject ImagePart(byte[] photo, string mimeType) =>
        new() { ["inline_data"] = new JsonObject { ["mime_type"] = mimeType, ["data"] = Convert.ToBase64String(photo) } };

    internal static JsonObject ClassifyRequest(byte[] photo, string mimeType, IReadOnlyList<string> categories)
    {
        var options = new JsonArray(categories.Append("Other").Select(x => (JsonNode)JsonValue.Create(x)!).ToArray());
        var prompt =
            "You are cataloguing one item for a personal wardrobe app. Identify the single main piece of clothing or " +
            "accessory in the photo (ignore the background, hangers, hands and other objects).\n" +
            $"- category: one of {string.Join(", ", categories)}. Use \"Other\" only if none fits.\n" +
            "- name: 2 to 4 words a person would use, colour first, e.g. \"Navy striped polo\", \"White court sneakers\".\n" +
            "- colors: the 1 to 3 dominant colours of the item itself as #RRGGBB, most dominant first.\n" +
            "- pattern: one of solid, striped, checked, printed, graphic, textured, other.\n" +
            "- isWearable: false if the photo shows no clothing or accessory.\n" +
            "- confidence: 0 to 1, how sure you are of the category.";
        return new JsonObject
        {
            ["contents"] = new JsonArray(new JsonObject
            {
                ["role"] = "user",
                ["parts"] = new JsonArray(ImagePart(photo, mimeType), new JsonObject { ["text"] = prompt }),
            }),
            ["generationConfig"] = new JsonObject
            {
                ["temperature"] = 0,
                ["responseMimeType"] = "application/json",
                ["responseSchema"] = new JsonObject
                {
                    ["type"] = "OBJECT",
                    ["properties"] = new JsonObject
                    {
                        ["isWearable"] = new JsonObject { ["type"] = "BOOLEAN" },
                        ["category"] = new JsonObject { ["type"] = "STRING", ["enum"] = options },
                        ["name"] = new JsonObject { ["type"] = "STRING" },
                        ["colors"] = new JsonObject { ["type"] = "ARRAY", ["items"] = new JsonObject { ["type"] = "STRING" } },
                        ["pattern"] = new JsonObject { ["type"] = "STRING" },
                        ["confidence"] = new JsonObject { ["type"] = "NUMBER" },
                    },
                    ["required"] = new JsonArray("isWearable", "category", "name", "colors", "pattern", "confidence"),
                },
            },
        };
    }

    internal static JsonObject EnhanceRequest(byte[] photo, string mimeType, Classification c, KeyColor key)
    {
        var prompt =
            $"Create a clean product photo of the {c.Name} ({c.Category}) from this picture, shown {PoseFor(c.Category)}. " +
            "Keep it exactly the same item: same colours, print, logos, stitching, texture and proportions. Do not redesign, " +
            "add or remove anything, and show no person, hands, hanger, tags or other objects. " +
            "Centre it and fill about 85% of the frame height with an even margin. Soft, even studio lighting. " +
            $"The background must be one completely flat, uniform {key.Name} colour, exactly {key.Hex}: no gradient, no floor, " +
            "no shadow, no reflection, no texture.";
        return new JsonObject
        {
            ["contents"] = new JsonArray(new JsonObject
            {
                ["role"] = "user",
                ["parts"] = new JsonArray(ImagePart(photo, mimeType), new JsonObject { ["text"] = prompt }),
            }),
            ["generationConfig"] = new JsonObject
            {
                ["responseModalities"] = new JsonArray("IMAGE"),
                ["imageConfig"] = new JsonObject { ["aspectRatio"] = "3:4" },
            },
        };
    }

    internal static Classification ParseClassification(JsonNode res, IReadOnlyList<string> categories)
    {
        var text = res["candidates"]?[0]?["content"]?["parts"]?.AsArray()
            .Select(p => p?["text"]?.GetValue<string>()).FirstOrDefault(t => t is not null)
            ?? throw new GeminiException("Classifier returned no text");
        JsonNode j;
        try { j = JsonNode.Parse(text)!; }
        catch (JsonException) { throw new GeminiException("Classifier returned invalid JSON"); }

        var cat = j["category"]?.GetValue<string>() ?? "Other";
        cat = categories.FirstOrDefault(x => string.Equals(x, cat, StringComparison.OrdinalIgnoreCase)) ?? "Other";
        var name = (j["name"]?.GetValue<string>() ?? "").Trim();
        if (name.Length > 60) name = name[..60];
        var colors = (j["colors"] as JsonArray ?? [])
            .Select(x => x?.GetValue<string>()?.Trim() ?? "")
            .Where(x => ParseHex(x) is not null).Take(3).ToArray();
        return new(
            j["isWearable"]?.GetValue<bool>() ?? true,
            cat, name, colors,
            j["pattern"]?.GetValue<string>() ?? "solid",
            Math.Clamp(j["confidence"]?.GetValue<double>() ?? 0, 0, 1));
    }

    private static EnhancedImage? FirstImage(JsonNode res)
    {
        foreach (var p in res["candidates"]?[0]?["content"]?["parts"]?.AsArray() ?? [])
        {
            var d = p?["inlineData"] ?? p?["inline_data"];
            var data = d?["data"]?.GetValue<string>();
            if (data is not null)
                return new(d!["mimeType"]?.GetValue<string>() ?? d["mime_type"]?.GetValue<string>() ?? "image/png", data, "");
        }
        return null;
    }

    public sealed record KeyColor(string Name, string Hex, (int R, int G, int B) Rgb);

    private static readonly KeyColor[] KeyColors =
    [
        new("chroma green", "#00FF00", (0, 255, 0)),
        new("magenta", "#FF00FF", (255, 0, 255)),
        new("pure blue", "#0000FF", (0, 0, 255)),
    ];

    /// <summary>The background the phone keys out: whichever candidate is furthest from every item colour,
    /// so a green shirt is shot on magenta, not green.</summary>
    internal static KeyColor PickKeyColor(IEnumerable<string> itemColors)
    {
        var rgbs = itemColors.Select(ParseHex).OfType<(int R, int G, int B)>().ToList();
        if (rgbs.Count == 0) return KeyColors[0];
        return KeyColors.MaxBy(k => rgbs.Min(c => Dist(k.Rgb, c)))!;
        static double Dist((int R, int G, int B) a, (int R, int G, int B) b) =>
            Math.Sqrt(Math.Pow(a.R - b.R, 2) + Math.Pow(a.G - b.G, 2) + Math.Pow(a.B - b.B, 2));
    }

    internal static (int R, int G, int B)? ParseHex(string? s)
    {
        if (s is null || s.Length != 7 || s[0] != '#') return null;
        return int.TryParse(s.AsSpan(1), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var v)
            ? ((v >> 16) & 255, (v >> 8) & 255, v & 255) : null;
    }
}

public sealed class AiBudgetExceededException() : Exception("AI budget for this month is used up");
