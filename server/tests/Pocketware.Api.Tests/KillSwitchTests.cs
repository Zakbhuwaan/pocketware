using Microsoft.Extensions.Time.Testing;
using Pocketware.Api.Usage;

namespace Pocketware.Api.Tests;

public sealed class KillSwitchTests : IDisposable
{
    private readonly string _db = Path.Combine(Path.GetTempPath(), $"pw-test-{Guid.NewGuid():N}.db");
    private readonly FakeTimeProvider _clock = new(new DateTimeOffset(2026, 12, 10, 12, 0, 0, TimeSpan.Zero));
    private readonly UsageLimits _limits = new() { StorageBytes = 10_000, RequestsPerMonth = 1_000, EgressBytesPerMonth = 50_000, MaxObjectBytes = 2_000 };
    private readonly List<GuardState> _changes = [];
    private readonly UsageLedger _ledger;
    private readonly KillSwitch _kill;

    public KillSwitchTests()
    {
        _ledger = new UsageLedger(_db);
        _kill = new KillSwitch(_ledger, _limits, _clock, (s, _) => _changes.Add(s));
    }

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        foreach (var f in new[] { _db, _db + "-wal", _db + "-shm" }) File.Delete(f);
    }

    [Fact]
    public void Allows_normal_usage_and_records_it()
    {
        Assert.Equal(KillSwitch.Denial.None, _kill.TryAuthorize(2, newObject: ("full/a.jpg", 500)));
        var s = _ledger.Snapshot(_clock.GetUtcNow());
        Assert.Equal(2, s.RequestsThisMonth);
        Assert.Equal(500, s.StorageBytes);
        Assert.Equal(GuardState.Ok, _kill.Evaluate().State);
    }

    [Fact]
    public void Hard_limit_denies_and_trips_before_any_overage()
    {
        _ledger.Record(Meter.Requests, 999, _clock.GetUtcNow());
        Assert.Equal(KillSwitch.Denial.WouldExceed, _kill.TryAuthorize(2));
        Assert.Equal(GuardState.Killed, _kill.State);
        Assert.Equal(999, _ledger.Snapshot(_clock.GetUtcNow()).RequestsThisMonth); // denied call not counted
    }

    [Fact]
    public void Projected_overage_trips_switch_even_while_actual_usage_is_low()
    {
        // 10 days into the month: 400 requests is 40/day -> ~1,240 by month end, over 1,000.
        _ledger.Record(Meter.Requests, 400, _clock.GetUtcNow().AddDays(-5));
        var p = _kill.Evaluate();
        Assert.Equal(GuardState.Killed, p.State);
        Assert.Equal(KillSwitch.Denial.Killed, _kill.TryAuthorize(1));
        Assert.Contains(GuardState.Killed, _changes);
    }

    [Fact]
    public void Sudden_burst_in_last_24h_trips_switch()
    {
        // Month average is tiny, but 200 in the last day would project 200 x 21 days remaining.
        _ledger.Record(Meter.Requests, 200, _clock.GetUtcNow().AddHours(-2));
        Assert.Equal(GuardState.Killed, _kill.Evaluate().State);
    }

    [Fact]
    public void Warning_before_kill()
    {
        // Need 80-99% of 1,000 projected. 10 days in, 21.x days left: 260 requests spread over the
        // first days of the month -> 26/day -> ~820 projected.
        _ledger.Record(Meter.Requests, 260, _clock.GetUtcNow().AddDays(-8));
        Assert.Equal(GuardState.Warning, _kill.Evaluate().State);
        Assert.Equal(KillSwitch.Denial.None, _kill.TryAuthorize(1));
    }

    [Fact]
    public void Storage_growth_trend_trips_switch()
    {
        _ledger.AddStorageSnapshot(1_000, _clock.GetUtcNow().AddDays(-7));
        _ledger.AddStorageSnapshot(4_000, _clock.GetUtcNow());
        // +3,000 per week -> +~12,900 in 30 days, over 10,000.
        Assert.Equal(GuardState.Killed, _kill.Evaluate().State);
    }

    [Fact]
    public void Oversized_object_is_refused_without_tripping()
    {
        Assert.Equal(KillSwitch.Denial.TooLarge, _kill.TryAuthorize(2, newObject: ("full/big.jpg", 5_000)));
        Assert.Equal(GuardState.Ok, _kill.State);
    }

    [Fact]
    public void Kill_is_latched_until_reset()
    {
        _kill.ManualKill("test");
        _kill.Evaluate(); // healthy projection must not clear a latched kill
        Assert.Equal(GuardState.Killed, _kill.State);
        Assert.Equal(GuardState.Ok, _kill.Reset().State);
        Assert.Equal(GuardState.Ok, _kill.State);
    }

    [Fact]
    public void Reset_trips_again_if_still_over()
    {
        _ledger.Record(Meter.Requests, 400, _clock.GetUtcNow().AddDays(-5));
        _kill.Evaluate();
        _kill.Reset();
        Assert.Equal(GuardState.Killed, _kill.State);
    }

    [Fact]
    public void Deletes_still_allowed_while_killed()
    {
        _kill.ManualKill("test");
        Assert.Equal(KillSwitch.Denial.None, _kill.TryAuthorize(1, cleanup: true));
    }

    [Fact]
    public void Request_kill_rearms_next_month_but_storage_kill_does_not()
    {
        _ledger.Record(Meter.Requests, 400, _clock.GetUtcNow().AddDays(-5));
        Assert.Equal(GuardState.Killed, _kill.Evaluate().State);
        _clock.SetUtcNow(new DateTimeOffset(2027, 1, 3, 0, 0, 0, TimeSpan.Zero));
        _kill.Evaluate();
        Assert.Equal(GuardState.Ok, _kill.State);

        _ledger.AddStorageSnapshot(9_900, _clock.GetUtcNow());
        _kill.TryAuthorize(1, newObject: ("full/x.jpg", 500)); // trips on storage hard limit
        Assert.Equal(GuardState.Killed, _kill.State);
        _clock.SetUtcNow(new DateTimeOffset(2027, 2, 3, 0, 0, 0, TimeSpan.Zero));
        _kill.Evaluate();
        Assert.Equal(GuardState.Killed, _kill.State);
    }

    [Fact]
    public void Limits_above_free_tier_are_rejected()
    {
        Assert.Throws<InvalidOperationException>(() =>
            UsageLimits.FromEnvironment(k => k == "LIMIT_STORAGE_GB" ? "25" : null));
    }
}
