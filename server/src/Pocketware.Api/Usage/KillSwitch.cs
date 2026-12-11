namespace Pocketware.Api.Usage;

/// <summary>
/// The kill switch. Every billable operation must pass through <see cref="TryAuthorize"/>, which
/// (1) refuses everything while killed, (2) refuses and trips the switch if the operation would push
/// actual usage past an authorised limit, and (3) records the usage before the call is made.
/// <see cref="Evaluate"/> runs on a timer and trips the switch when projected usage exceeds a limit.
///
/// Once killed it stays killed (latched). A request/egress kill clears itself when a new month starts
/// and the fresh projection is healthy; a storage kill needs a manual reset after photos are deleted.
/// </summary>
public sealed class KillSwitch
{
    private readonly UsageLedger _ledger;
    private readonly UsageLimits _limits;
    private readonly TimeProvider _clock;
    private readonly Action<GuardState, string?> _onChange;
    private readonly Lock _gate = new();

    public KillSwitch(UsageLedger ledger, UsageLimits limits, TimeProvider clock, Action<GuardState, string?>? onChange = null)
    {
        _ledger = ledger;
        _limits = limits;
        _clock = clock;
        _onChange = onChange ?? ((_, _) => { });
    }

    public GuardState State => _ledger.ReadGuard().State;

    public enum Denial { None, Killed, WouldExceed, TooLarge }

    /// <param name="newObject">An object about to be uploaded. Its declared size is reserved in the
    /// ledger inside the same lock, so parallel uploads can't each see the same free space.</param>
    /// <param name="cleanup">Deletes are allowed while killed (they're how you get back under a storage
    /// limit), but still can't push requests past the hard limit.</param>
    public Denial TryAuthorize(long requests, long egressBytes = 0, (string Name, long Bytes)? newObject = null, bool cleanup = false)
    {
        var storageBytes = newObject?.Bytes ?? 0;
        if (storageBytes > _limits.MaxObjectBytes || storageBytes < 0) return Denial.TooLarge;
        lock (_gate)
        {
            if (!cleanup && _ledger.ReadGuard().State == GuardState.Killed) return Denial.Killed;

            var now = _clock.GetUtcNow();
            var snap = _ledger.Snapshot(now);
            if (UsageProjector.WouldExceed(snap, _limits, requests, storageBytes, egressBytes))
            {
                var meter = snap.RequestsThisMonth + requests > _limits.RequestsPerMonth ? Meter.Requests
                    : snap.StorageBytes + storageBytes > _limits.StorageBytes ? Meter.Storage : Meter.Egress;
                Trip(meter, $"Hard limit: {meter} would exceed the authorised limit", now);
                return Denial.WouldExceed;
            }

            // Count it now, before the call: a failed call still may have been billed as a request.
            _ledger.Record(Meter.Requests, requests, now);
            _ledger.Record(Meter.Egress, egressBytes, now);
            if (newObject is { } o) _ledger.AddObject(o.Name, o.Bytes, now);
            return Denial.None;
        }
    }

    public Projection Evaluate()
    {
        lock (_gate)
        {
            var now = _clock.GetUtcNow();
            var projection = UsageProjector.Project(_ledger.Snapshot(now), _limits);
            var current = _ledger.ReadGuard();

            if (current.State == GuardState.Killed)
            {
                var newMonth = current.Since.Year != now.Year || current.Since.Month != now.Month;
                if (current.Meter is Meter.Requests or Meter.Egress && newMonth && projection.State != GuardState.Killed)
                    Set(projection.State, null, projection.Reason ?? "Auto re-armed: new month, projection healthy", now);
                return projection;
            }

            if (projection.State == GuardState.Killed)
                Trip(projection.Meters.MaxBy(m => m.ProjectedFraction)!.Meter, projection.Reason!, now);
            else if (projection.State != current.State)
                Set(projection.State, null, projection.Reason, now);
            return projection;
        }
    }

    public void ManualKill(string reason)
    {
        lock (_gate) Trip(null, "Manual: " + reason, _clock.GetUtcNow());
    }

    /// <summary>Re-arm after a kill. Re-evaluates immediately, so it trips again if still over.</summary>
    public Projection Reset()
    {
        lock (_gate) Set(GuardState.Ok, null, "Manual reset", _clock.GetUtcNow());
        return Evaluate();
    }

    private void Trip(Meter? meter, string reason, DateTimeOffset now) => Set(GuardState.Killed, meter, reason, now);

    private void Set(GuardState state, Meter? meter, string? reason, DateTimeOffset now)
    {
        var before = _ledger.ReadGuard().State;
        _ledger.WriteGuard(state, meter, reason, now);
        if (before != state) _onChange(state, reason);
    }
}
