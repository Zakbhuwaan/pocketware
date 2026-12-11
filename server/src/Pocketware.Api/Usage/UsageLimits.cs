namespace Pocketware.Api.Usage;

/// <summary>
/// The "authorised" limits. Defaults sit well under Oracle's Always Free allowances
/// (20 GB storage, 50,000 Object Storage API requests per month, 10 TB egress per month),
/// so the kill switch fires long before anything could be billed.
/// Override with env vars: LIMIT_STORAGE_GB, LIMIT_REQUESTS_MONTH, LIMIT_EGRESS_GB_MONTH,
/// LIMIT_MAX_OBJECT_MB, LIMIT_WARN_PERCENT.
/// </summary>
public sealed record UsageLimits
{
    public long StorageBytes { get; init; } = 15L * 1024 * 1024 * 1024;        // 15 of 20 GB free
    public long RequestsPerMonth { get; init; } = 40_000;                       // 40k of 50k free
    public long EgressBytesPerMonth { get; init; } = 100L * 1024 * 1024 * 1024; // 100 GB of 10 TB free
    public long MaxObjectBytes { get; init; } = 3L * 1024 * 1024;               // one photo, ~400 KB expected
    public double WarnFraction { get; init; } = 0.8;

    /// <summary>Hard ceilings the authorised limits may never exceed (Oracle Always Free).</summary>
    public static readonly UsageLimits FreeTierCeiling = new()
    {
        StorageBytes = 20L * 1024 * 1024 * 1024,
        RequestsPerMonth = 50_000,
        EgressBytesPerMonth = 10L * 1024 * 1024 * 1024 * 1024,
    };

    public static UsageLimits FromEnvironment(Func<string, string?> env)
    {
        var d = new UsageLimits();
        var limits = new UsageLimits
        {
            StorageBytes = Gb(env("LIMIT_STORAGE_GB")) ?? d.StorageBytes,
            RequestsPerMonth = Long(env("LIMIT_REQUESTS_MONTH")) ?? d.RequestsPerMonth,
            EgressBytesPerMonth = Gb(env("LIMIT_EGRESS_GB_MONTH")) ?? d.EgressBytesPerMonth,
            MaxObjectBytes = Long(env("LIMIT_MAX_OBJECT_MB")) is { } mb ? mb * 1024 * 1024 : d.MaxObjectBytes,
            WarnFraction = Long(env("LIMIT_WARN_PERCENT")) is { } p ? p / 100.0 : d.WarnFraction,
        };
        limits.EnsureWithinFreeTier();
        return limits;
    }

    /// <summary>Refuse to start if someone configures a limit above what is free.</summary>
    public void EnsureWithinFreeTier()
    {
        var c = FreeTierCeiling;
        if (StorageBytes > c.StorageBytes || RequestsPerMonth > c.RequestsPerMonth || EgressBytesPerMonth > c.EgressBytesPerMonth)
            throw new InvalidOperationException("Authorised limits exceed the Oracle Always Free allowance. Lower them.");
        if (WarnFraction is <= 0 or >= 1)
            throw new InvalidOperationException("LIMIT_WARN_PERCENT must be between 1 and 99.");
    }

    private static long? Long(string? s) => long.TryParse(s, out var v) && v > 0 ? v : null;
    private static long? Gb(string? s) => double.TryParse(s, System.Globalization.CultureInfo.InvariantCulture, out var v) && v > 0
        ? (long)(v * 1024 * 1024 * 1024) : null;
}
