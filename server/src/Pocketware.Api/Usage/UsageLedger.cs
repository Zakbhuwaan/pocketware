using Microsoft.Data.Sqlite;

namespace Pocketware.Api.Usage;

/// <summary>
/// Local record of every billable thing the API does or allows (Object Storage requests, stored bytes,
/// egress). Counting locally costs nothing; asking Oracle for usage would itself be a billable request.
/// The monitor reconciles against the real bucket a few times a day.
/// </summary>
public sealed class UsageLedger
{
    private readonly string _cs;

    public UsageLedger(string dbPath)
    {
        _cs = new SqliteConnectionStringBuilder { DataSource = dbPath, Cache = SqliteCacheMode.Shared }.ToString();
        using var c = Open();
        Exec(c, """
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS usage_events (ts INTEGER NOT NULL, meter TEXT NOT NULL, amount INTEGER NOT NULL);
            CREATE INDEX IF NOT EXISTS ix_usage_ts ON usage_events(ts);
            CREATE TABLE IF NOT EXISTS stored_objects (name TEXT PRIMARY KEY, bytes INTEGER NOT NULL, ts INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS storage_snapshots (ts INTEGER NOT NULL, bytes INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS guard (id INTEGER PRIMARY KEY CHECK (id = 1), state TEXT NOT NULL,
                meter TEXT, reason TEXT, since INTEGER NOT NULL);
            INSERT OR IGNORE INTO guard (id, state, since) VALUES (1, 'Ok', 0);
            """);
    }

    public void Record(Meter meter, long amount, DateTimeOffset now)
    {
        if (amount <= 0) return;
        using var c = Open();
        Exec(c, "INSERT INTO usage_events VALUES ($ts, $m, $a)", ("$ts", now.ToUnixTimeSeconds()), ("$m", meter.ToString()), ("$a", amount));
    }

    /// <summary>Like <see cref="Record"/> but allows negative amounts, to true up a reservation.</summary>
    public void RecordDelta(Meter meter, long amount, DateTimeOffset now)
    {
        if (amount == 0) return;
        using var c = Open();
        Exec(c, "INSERT INTO usage_events VALUES ($ts, $m, $a)", ("$ts", now.ToUnixTimeSeconds()), ("$m", meter.ToString()), ("$a", amount));
    }

    public long SumSince(Meter meter, DateTimeOffset from)
    {
        using var c = Open();
        return Scalar(c, "SELECT COALESCE(SUM(amount), 0) FROM usage_events WHERE meter = $m AND ts >= $f",
            ("$m", meter.ToString()), ("$f", from.ToUnixTimeSeconds()));
    }

    public void AddObject(string name, long bytes, DateTimeOffset now)
    {
        using var c = Open();
        Exec(c, "INSERT OR REPLACE INTO stored_objects VALUES ($n, $b, $ts)", ("$n", name), ("$b", bytes), ("$ts", now.ToUnixTimeSeconds()));
    }

    public void RemoveObject(string name)
    {
        using var c = Open();
        Exec(c, "DELETE FROM stored_objects WHERE name = $n", ("$n", name));
    }

    public bool HasObject(string name)
    {
        using var c = Open();
        return Scalar(c, "SELECT COUNT(*) FROM stored_objects WHERE name = $n", ("$n", name)) > 0;
    }

    public long? ObjectBytes(string name)
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT bytes FROM stored_objects WHERE name = $n";
        cmd.Parameters.AddWithValue("$n", name);
        return cmd.ExecuteScalar() is long b ? b : null;
    }

    public void AddStorageSnapshot(long bytes, DateTimeOffset now)
    {
        using var c = Open();
        Exec(c, "INSERT INTO storage_snapshots VALUES ($ts, $b)", ("$ts", now.ToUnixTimeSeconds()), ("$b", bytes));
        // Keep 60 days of history; that's all projection needs.
        Exec(c, "DELETE FROM storage_snapshots WHERE ts < $cut", ("$cut", now.AddDays(-60).ToUnixTimeSeconds()));
        Exec(c, "DELETE FROM usage_events WHERE ts < $cut", ("$cut", now.AddDays(-62).ToUnixTimeSeconds()));
    }

    public UsageSnapshot Snapshot(DateTimeOffset now)
    {
        using var c = Open();
        var monthStart = new DateTimeOffset(now.Year, now.Month, 1, 0, 0, 0, TimeSpan.Zero).ToUnixTimeSeconds();
        var dayAgo = now.AddDays(-1).ToUnixTimeSeconds();
        long Sum(Meter m, long from) => Scalar(c,
            "SELECT COALESCE(SUM(amount), 0) FROM usage_events WHERE meter = $m AND ts >= $f", ("$m", m.ToString()), ("$f", from));

        // Current storage: the larger of what we've tracked and what the bucket last reported,
        // so drift in either direction can only make the guard stricter.
        var tracked = Scalar(c, "SELECT COALESCE(SUM(bytes), 0) FROM stored_objects");
        var reported = Scalar(c, "SELECT COALESCE((SELECT bytes FROM storage_snapshots ORDER BY ts DESC LIMIT 1), 0)");
        var storage = Math.Max(tracked, reported);
        var weekAgo = Scalar(c,
            "SELECT COALESCE((SELECT bytes FROM storage_snapshots WHERE ts <= $t ORDER BY ts DESC LIMIT 1)," +
            " (SELECT bytes FROM storage_snapshots ORDER BY ts ASC LIMIT 1), $cur)",
            ("$t", now.AddDays(-7).ToUnixTimeSeconds()), ("$cur", storage));

        return new UsageSnapshot(now, storage, weekAgo,
            Sum(Meter.Requests, monthStart), Sum(Meter.Requests, dayAgo),
            Sum(Meter.Egress, monthStart), Sum(Meter.Egress, dayAgo));
    }

    public (GuardState State, Meter? Meter, string? Reason, DateTimeOffset Since) ReadGuard()
    {
        using var c = Open();
        using var cmd = c.CreateCommand();
        cmd.CommandText = "SELECT state, meter, reason, since FROM guard WHERE id = 1";
        using var r = cmd.ExecuteReader();
        r.Read();
        return (Enum.Parse<GuardState>(r.GetString(0)),
            r.IsDBNull(1) ? null : Enum.Parse<Meter>(r.GetString(1)),
            r.IsDBNull(2) ? null : r.GetString(2),
            DateTimeOffset.FromUnixTimeSeconds(r.GetInt64(3)));
    }

    public void WriteGuard(GuardState state, Meter? meter, string? reason, DateTimeOffset since)
    {
        using var c = Open();
        Exec(c, "UPDATE guard SET state = $s, meter = $m, reason = $r, since = $t WHERE id = 1",
            ("$s", state.ToString()), ("$m", (object?)meter?.ToString() ?? DBNull.Value),
            ("$r", (object?)reason ?? DBNull.Value), ("$t", since.ToUnixTimeSeconds()));
    }

    private SqliteConnection Open()
    {
        var c = new SqliteConnection(_cs);
        c.Open();
        return c;
    }

    private static void Exec(SqliteConnection c, string sql, params (string, object)[] ps)
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (k, v) in ps) cmd.Parameters.AddWithValue(k, v);
        cmd.ExecuteNonQuery();
    }

    private static long Scalar(SqliteConnection c, string sql, params (string, object)[] ps)
    {
        using var cmd = c.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (k, v) in ps) cmd.Parameters.AddWithValue(k, v);
        return Convert.ToInt64(cmd.ExecuteScalar());
    }
}
