using System.Net.Http.Json;

namespace Pocketware.Api.Usage;

/// <summary>Posts kill-switch state changes to a Discord webhook (ALERT_WEBHOOK_URL), if set.</summary>
public sealed class Alerts(HttpClient http, string? webhookUrl, ILogger<Alerts> log)
{
    public void Notify(GuardState state, string? reason)
    {
        var text = state switch
        {
            GuardState.Killed => $"**pocketware kill switch ENGAGED**: {reason}. Backups and restores are paused; the app keeps working offline.",
            GuardState.Warning => $"pocketware usage warning: {reason}",
            _ => $"pocketware usage back to normal ({reason ?? "ok"})",
        };
        if (state == GuardState.Killed) log.LogCritical("{Text}", text); else log.LogWarning("{Text}", text);
        if (string.IsNullOrWhiteSpace(webhookUrl)) return;

        _ = Task.Run(async () =>
        {
            try { await http.PostAsJsonAsync(webhookUrl, new { content = text }); }
            catch (Exception e) { log.LogError(e, "Alert webhook failed"); }
        });
    }
}
