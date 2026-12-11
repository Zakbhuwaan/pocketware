using System.Net.Http.Json;
using System.Text.Json.Nodes;

namespace Pocketware.Api.Ai;

/// <summary>Paid-tier list prices, USD per 1M tokens (ai.google.dev/gemini-api/docs/pricing, Dec 2026).</summary>
public sealed record ModelPrice(double Input, double OutputText, double OutputImage = 0);

public static class GeminiPricing
{
    public static readonly IReadOnlyDictionary<string, ModelPrice> Known = new Dictionary<string, ModelPrice>
    {
        ["gemini-3.1-flash-lite"] = new(0.25, 1.50),
        ["gemini-3.5-flash-lite"] = new(0.30, 2.50),
        ["gemini-3.1-flash-lite-image"] = new(0.25, 1.50, 30.00), // Nano Banana 2 Lite, ~$0.034 per 1K image
        ["gemini-3.1-flash-image"] = new(0.50, 3.00, 60.00),      // Nano Banana 2, ~$0.067 per 1K image
    };

    /// <summary>Refuses unknown models at startup, so nothing can be called without a known price.</summary>
    public static ModelPrice For(string model) => Known.TryGetValue(model, out var p) ? p
        : throw new InvalidOperationException($"No price on file for Gemini model '{model}'. Add it to GeminiPricing.Known first.");

    /// <summary>Cost of one call in millionths of a dollar, from the response's usageMetadata. Rounds up.</summary>
    public static long CostMicroUsd(ModelPrice p, JsonNode? usage)
    {
        long Int(string k) => usage?[k]?.GetValue<long>() ?? 0;
        var prompt = Int("promptTokenCount");
        var candidates = Int("candidatesTokenCount");
        var thoughts = Int("thoughtsTokenCount");
        long image = 0;
        if (usage?["candidatesTokensDetails"] is JsonArray details)
            foreach (var d in details)
                if (d?["modality"]?.GetValue<string>() == "IMAGE") image += d["tokenCount"]?.GetValue<long>() ?? 0;
        var text = Math.Max(0, candidates - image) + thoughts;
        // price per 1M tokens == micro-dollars per token
        return (long)Math.Ceiling(prompt * p.Input + text * p.OutputText + image * p.OutputImage);
    }
}

public sealed class GeminiException(string message, int status = 0) : Exception(message)
{
    public int Status { get; } = status;
    /// <summary>402: the Gemini project's prepaid balance is empty, so credits can't be drawn either.</summary>
    public bool BillingBlocked => Status == 402;
}

/// <summary>Thin wrapper over generateContent. Returns the response and what it cost.</summary>
public sealed class GeminiClient(HttpClient http, string apiKey)
{
    public async Task<(JsonNode Response, long CostMicroUsd)> GenerateAsync(string model, JsonObject body, CancellationToken ct)
    {
        using var req = new HttpRequestMessage(HttpMethod.Post,
            $"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent")
        { Content = JsonContent.Create(body) };
        req.Headers.Add("x-goog-api-key", apiKey);
        using var res = await http.SendAsync(req, ct);
        var text = await res.Content.ReadAsStringAsync(ct);
        if (!res.IsSuccessStatusCode)
            throw new GeminiException($"Gemini {model} returned {(int)res.StatusCode}: {Trim(text)}", (int)res.StatusCode);
        var json = JsonNode.Parse(text) ?? throw new GeminiException("Empty response from Gemini");
        return (json, GeminiPricing.CostMicroUsd(GeminiPricing.For(model), json["usageMetadata"]));
    }

    private static string Trim(string s) => s.Length > 300 ? s[..300] + "…" : s;
}
