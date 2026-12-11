using System.Text.Json.Nodes;
using Microsoft.Extensions.Time.Testing;
using Pocketware.Api.Ai;
using Pocketware.Api.Usage;

namespace Pocketware.Api.Tests;

public sealed class AiPipelineTests : IDisposable
{
    private readonly string _db = Path.Combine(Path.GetTempPath(), $"pw-ai-{Guid.NewGuid():N}.db");
    private readonly FakeTimeProvider _clock = new(new DateTimeOffset(2026, 12, 10, 12, 0, 0, TimeSpan.Zero));
    private readonly List<string> _alerts = [];
    private readonly UsageLedger _ledger;
    private readonly AiBudget _budget;
    private static readonly string[] Cats = ["T-shirt", "Pants", "Socks", "Shoes", "Vest", "Cap", "Sunglasses"];

    public AiPipelineTests()
    {
        _ledger = new UsageLedger(_db);
        _budget = new AiBudget(_ledger, _clock, usdPerMonth: 1, warnFraction: 0.8, _alerts.Add);
    }

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        foreach (var f in new[] { _db, _db + "-wal", _db + "-shm" }) File.Delete(f);
    }

    [Fact]
    public void Budget_reserves_then_settles_to_actual_cost()
    {
        Assert.True(_budget.TryReserve(120_000));
        Assert.Equal(120_000, _budget.SpentThisMonthMicroUsd());
        _budget.Settle(120_000, 34_000);
        Assert.Equal(34_000, _budget.SpentThisMonthMicroUsd());
    }

    [Fact]
    public void Budget_refuses_a_call_that_would_pass_the_cap_and_alerts_once()
    {
        Assert.True(_budget.TryReserve(950_000));
        Assert.False(_budget.TryReserve(60_000));
        Assert.False(_budget.TryReserve(60_000));
        Assert.Equal(950_000, _budget.SpentThisMonthMicroUsd()); // refused calls record nothing
        Assert.Single(_alerts, a => a.StartsWith("AI budget reached"));
    }

    [Fact]
    public void Budget_warns_once_past_the_warning_fraction()
    {
        _budget.TryReserve(100_000); _budget.Settle(100_000, 850_000);
        _budget.TryReserve(10_000); _budget.Settle(10_000, 10_000);
        Assert.Single(_alerts, a => a.StartsWith("AI budget at"));
    }

    [Fact]
    public void Budget_resets_with_the_new_month()
    {
        Assert.True(_budget.TryReserve(1_000_000));
        Assert.False(_budget.TryReserve(1));
        _clock.SetUtcNow(new DateTimeOffset(2027, 1, 1, 0, 0, 1, TimeSpan.Zero));
        Assert.True(_budget.TryReserve(1));
    }

    [Fact]
    public void Budget_cannot_be_configured_above_the_credit_ceiling() =>
        Assert.Throws<InvalidOperationException>(() => new AiBudget(_ledger, _clock, 50, 0.8));

    [Fact]
    public void Cost_counts_image_tokens_at_the_image_price()
    {
        var usage = JsonNode.Parse("""
            {"promptTokenCount":1300,"candidatesTokenCount":1130,"thoughtsTokenCount":100,
             "candidatesTokensDetails":[{"modality":"IMAGE","tokenCount":1120},{"modality":"TEXT","tokenCount":10}]}
            """);
        var cost = GeminiPricing.CostMicroUsd(GeminiPricing.For("gemini-3.1-flash-lite-image"), usage);
        // 1300*0.25 + (10+100)*1.5 + 1120*30 = 325 + 165 + 33600
        Assert.Equal(34_090, cost);
    }

    [Fact]
    public void Unknown_models_are_refused() =>
        Assert.Throws<InvalidOperationException>(() => GeminiPricing.For("some-new-model"));

    [Theory]
    [InlineData("#2E7D32", "#FF00FF")] // green shirt -> not shot on green
    [InlineData("#C2185B", "#00FF00")] // magenta-ish -> green
    [InlineData("#1565C0", "#FF00FF")] // blue -> not shot on blue
    public void Key_colour_is_far_from_the_item(string itemColor, string expected) =>
        Assert.Equal(expected, ItemAnalyzer.PickKeyColor([itemColor]).Hex);

    [Fact]
    public void Classification_is_mapped_onto_the_apps_categories()
    {
        var res = Wrap("""{"isWearable":true,"category":"t-shirt","name":"Navy striped tee","colors":["#1A237E","nope","#FFFFFF"],"pattern":"striped","confidence":0.93}""");
        var c = ItemAnalyzer.ParseClassification(res, Cats);
        Assert.Equal("T-shirt", c.Category);
        Assert.Equal(["#1A237E", "#FFFFFF"], c.Colors);
        Assert.True(c.IsWearable);
    }

    [Fact]
    public void Unknown_category_becomes_Other()
    {
        var c = ItemAnalyzer.ParseClassification(Wrap("""{"isWearable":true,"category":"Scarf","name":"Red scarf","colors":[],"pattern":"solid","confidence":0.8}"""), Cats);
        Assert.Equal("Other", c.Category);
    }

    [Fact]
    public void Same_category_always_gets_the_same_pose() =>
        Assert.Equal(ItemAnalyzer.PoseFor("T-shirt"), ItemAnalyzer.PoseFor("t-shirt"));

    private static JsonNode Wrap(string json) =>
        new JsonObject { ["candidates"] = new JsonArray(new JsonObject { ["content"] = new JsonObject { ["parts"] = new JsonArray(new JsonObject { ["text"] = json }) } }) };
}
