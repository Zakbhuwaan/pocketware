using Pocketware.Api.Usage;

namespace Pocketware.Api.Ai;

/// <summary>
/// Hard monthly cap on Gemini spend, kept apart from the Oracle <see cref="KillSwitch"/> so running out
/// of AI budget never pauses photo backups (and the reverse).
///
/// Every Gemini call reserves a worst-case estimate first (<see cref="TryReserve"/>) and is trued up to
/// its real cost afterwards (<see cref="Settle"/>), so spend can't pass the cap even between calls.
/// There is deliberately no projection-based kill: adding a whole wardrobe on day one is normal and
/// would extrapolate to a false alarm. The month's spend simply stops at the cap and resets on the 1st.
/// </summary>
public sealed class AiBudget
{
    /// <summary>Never authorise more than this per month (≈ one month of Google AI Pro credits, ~INR 1,000).</summary>
    public const double CeilingUsdPerMonth = 11;

    private readonly UsageLedger _ledger;
    private readonly TimeProvider _clock;
    private readonly Action<string> _alert;
    private readonly Lock _gate = new();
    private string? _warnedMonth;
    private string? _cappedMonth;

    public AiBudget(UsageLedger ledger, TimeProvider clock, double usdPerMonth, double warnFraction, Action<string>? alert = null)
    {
        if (usdPerMonth <= 0 || usdPerMonth > CeilingUsdPerMonth)
            throw new InvalidOperationException($"LIMIT_AI_USD_MONTH must be between 0 and {CeilingUsdPerMonth}.");
        _ledger = ledger;
        _clock = clock;
        LimitMicroUsd = (long)(usdPerMonth * 1_000_000);
        WarnFraction = warnFraction;
        _alert = alert ?? (_ => { });
    }

    public long LimitMicroUsd { get; }
    public double WarnFraction { get; }

    public long SpentThisMonthMicroUsd()
    {
        var now = _clock.GetUtcNow();
        return _ledger.SumSince(Meter.AiMicroUsd, new DateTimeOffset(now.Year, now.Month, 1, 0, 0, 0, TimeSpan.Zero));
    }

    /// <summary>Reserves <paramref name="estimateMicroUsd"/>; false if that would pass the monthly cap.</summary>
    public bool TryReserve(long estimateMicroUsd)
    {
        lock (_gate)
        {
            var now = _clock.GetUtcNow();
            var spent = SpentThisMonthMicroUsd();
            if (spent + estimateMicroUsd > LimitMicroUsd)
            {
                var month = now.ToString("yyyy-MM");
                if (_cappedMonth != month)
                {
                    _cappedMonth = month;
                    _alert($"AI budget reached: ${spent / 1e6:0.00} of ${LimitMicroUsd / 1e6:0.00} this month. Photo enhancement is paused until the 1st.");
                }
                return false;
            }
            _ledger.Record(Meter.AiMicroUsd, estimateMicroUsd, now);
            return true;
        }
    }

    /// <summary>Replaces a reservation with the real cost reported by Gemini.</summary>
    public void Settle(long reservedMicroUsd, long actualMicroUsd)
    {
        lock (_gate)
        {
            var now = _clock.GetUtcNow();
            _ledger.RecordDelta(Meter.AiMicroUsd, actualMicroUsd - reservedMicroUsd, now);
            var spent = SpentThisMonthMicroUsd();
            var month = now.ToString("yyyy-MM");
            if (spent >= LimitMicroUsd * WarnFraction && _warnedMonth != month)
            {
                _warnedMonth = month;
                _alert($"AI budget at {(double)spent / LimitMicroUsd:P0}: ${spent / 1e6:0.00} of ${LimitMicroUsd / 1e6:0.00} this month.");
            }
        }
    }
}
