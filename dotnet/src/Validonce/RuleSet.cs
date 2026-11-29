// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

using System.Text.Json;
using System.Text.Json.Nodes;

namespace Validonce;

/// <summary>A versioned list of rules: the value of <c>x-validonce</c>.</summary>
/// <param name="Version">The rule-format version. Only 1 exists.</param>
/// <param name="Rules">The rules, in evaluation order.</param>
public sealed record RuleSet(int Version, IReadOnlyList<Rule> Rules)
{
    /// <summary>The rule-format JSON object (the value of <c>x-validonce</c>).</summary>
    public JsonObject ToJson() => RuleJson.Write(this);

    /// <summary>The rule set's identity, <c>sha256-&lt;base64&gt;</c>, computed over <see cref="ToJson"/>: the form exporters publish.</summary>
    public string Hash() => RuleSetHash.Compute(ToJson());

    /// <summary>Parses rule-format JSON text.</summary>
    /// <exception cref="ValidonceFormatException">The text is not valid version-1 rule data.</exception>
    public static RuleSet Parse(string json)
    {
        JsonNode? node;
        try { node = JsonNode.Parse(json); }
        catch (JsonException e) { throw new ValidonceFormatException("invalid JSON: " + e.Message); }
        return Parse(node);
    }

    /// <summary>Parses the x-validonce object.</summary>
    public static RuleSet Parse(JsonNode? xValidonce)
    {
        if (xValidonce is not JsonObject o) throw new ValidonceFormatException("x-validonce must be an object");
        if (o["version"] is not JsonValue v || v.GetValueKind() != JsonValueKind.Number || Values.Num(v) != 1)
            throw new ValidonceFormatException("unsupported version: only version 1 is supported");
        Rule.Closed(o, "x-validonce", "version", "rules");
        if (o["rules"] is not JsonArray arr) throw new ValidonceFormatException("'rules' must be an array");
        var rules = arr.Select(Rule.Parse).ToList();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var r in rules)
            if (!seen.Add(r.Id)) throw new ValidonceFormatException($"duplicate rule id '{r.Id}'");
        return new RuleSet(1, rules);
    }
}
