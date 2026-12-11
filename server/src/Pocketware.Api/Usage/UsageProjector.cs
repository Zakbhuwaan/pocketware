namespace Pocketware.Api.Usage;

/// <summary>AiMicroUsd is Gemini spend in millionths of a US dollar; it has its own guard (AiBudget).</summary>
public enum Meter { Storage, Requests, Egress, AiMicroUsd }

public enum GuardState { Ok, Warning, Killed }

/// <summary>Usage figures at one moment, from the local ledger plus the last bucket reconcile.</summary>
public sealed record UsageSnapshot(
    DateTimeOffset Now,
    long StorageBytes,
    long StorageBytes7DaysAgo,
    long RequestsThisMonth,
    long RequestsLast24h,
    long EgressBytesThisMonth,
    long EgressBytesLast24h);

public sealed record MeterProjection(Meter Meter, long Used, long Projected, long Limit)
{
    public double ProjectedFraction => Limit == 0 ? 1 : (double)Projected / Limit;
}

public sealed record Projection(GuardState State, IReadOnlyList<MeterProjection> Meters, string? Reason);

/// <summary>
/// Pure projection logic, no I/O. For monthly meters (requests, egress) it projects month-end totals
/// using the higher of the month-to-date average rate and the last-24h rate, so a sudden burst trips
/// the switch the same day instead of being averaged away. Storage is projected 30 days ahead from
/// its 7-day growth.
/// </summary>
public static class UsageProjector
{
    public static Projection Project(UsageSnapshot s, UsageLimits limits)
    {
        var monthStart = new DateTimeOffset(s.Now.Year, s.Now.Month, 1, 0, 0, 0, TimeSpan.Zero);
        var monthEnd = monthStart.AddMonths(1);
        // Floor elapsed at one day so the first hours of a month don't extrapolate wildly.
        var elapsedDays = Math.Max(1.0, (s.Now - monthStart).TotalDays);
        var remainingDays = Math.Max(0.0, (monthEnd - s.Now).TotalDays);

        long Monthly(long used, long last24h)
        {
            var rate = Math.Max(used / elapsedDays, last24h);
            return used + (long)Math.Ceiling(rate * remainingDays);
        }

        var growthPerDay = Math.Max(0, (s.StorageBytes - s.StorageBytes7DaysAgo) / 7.0);

        var meters = new List<MeterProjection>
        {
            new(Meter.Storage, s.StorageBytes, s.StorageBytes + (long)Math.Ceiling(growthPerDay * 30), limits.StorageBytes),
            new(Meter.Requests, s.RequestsThisMonth, Monthly(s.RequestsThisMonth, s.RequestsLast24h), limits.RequestsPerMonth),
            new(Meter.Egress, s.EgressBytesThisMonth, Monthly(s.EgressBytesThisMonth, s.EgressBytesLast24h), limits.EgressBytesPerMonth),
        };

        var worst = meters.MaxBy(m => m.ProjectedFraction)!;
        if (worst.ProjectedFraction >= 1.0)
            return new(GuardState.Killed, meters,
                $"{worst.Meter} projected {worst.Projected:N0} exceeds authorised {worst.Limit:N0} (used {worst.Used:N0})");
        if (worst.ProjectedFraction >= limits.WarnFraction)
            return new(GuardState.Warning, meters,
                $"{worst.Meter} projected at {worst.ProjectedFraction:P0} of authorised limit");
        return new(GuardState.Ok, meters, null);
    }

    /// <summary>
    /// Per-operation hard check, independent of projection: would doing this push actual usage past
    /// a limit? Used right before every billable call so limits can't be crossed between evaluations.
    /// </summary>
    public static bool WouldExceed(UsageSnapshot s, UsageLimits limits, long addRequests, long addStorageBytes, long addEgressBytes) =>
        s.RequestsThisMonth + addRequests > limits.RequestsPerMonth ||
        s.StorageBytes + addStorageBytes > limits.StorageBytes ||
        s.EgressBytesThisMonth + addEgressBytes > limits.EgressBytesPerMonth;
}
