using Pocketware.Api.Storage;

namespace Pocketware.Api.Usage;

/// <summary>
/// Re-projects usage every 15 minutes (free: local SQLite only) and reconciles with the real bucket
/// size every 6 hours (1 billable request each, ~120 a month).
/// </summary>
public sealed class UsageMonitor(KillSwitch kill, UsageLedger ledger, IObjectStore store, TimeProvider clock,
    ILogger<UsageMonitor> log) : BackgroundService
{
    private static readonly TimeSpan EvaluateEvery = TimeSpan.FromMinutes(15);
    private static readonly TimeSpan ReconcileEvery = TimeSpan.FromHours(6);

    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        var lastReconcile = DateTimeOffset.MinValue;
        using var timer = new PeriodicTimer(EvaluateEvery, clock);
        do
        {
            try
            {
                if (clock.GetUtcNow() - lastReconcile >= ReconcileEvery)
                {
                    lastReconcile = clock.GetUtcNow();
                    await Reconcile(ct);
                }
                var p = kill.Evaluate();
                log.LogDebug("Usage {State}: {Meters}", p.State,
                    string.Join(", ", p.Meters.Select(m => $"{m.Meter} {m.ProjectedFraction:P0}")));
            }
            catch (Exception e) when (e is not OperationCanceledException)
            {
                log.LogError(e, "Usage check failed");
            }
        } while (await timer.WaitForNextTickAsync(ct));
    }

    private async Task Reconcile(CancellationToken ct)
    {
        // The reconcile call is itself a request, so it goes through the switch like everything else.
        if (kill.TryAuthorize(requests: 1) != KillSwitch.Denial.None)
        {
            log.LogWarning("Skipping bucket reconcile: kill switch is engaged");
            return;
        }
        var bytes = await store.GetBucketSizeAsync(ct);
        ledger.AddStorageSnapshot(bytes, clock.GetUtcNow());
        log.LogInformation("Bucket reconcile: {Bytes:N0} bytes", bytes);
    }
}
