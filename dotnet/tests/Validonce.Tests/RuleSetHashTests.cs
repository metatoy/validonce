// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

using System.Text.Json.Nodes;
using Validonce;
using Xunit;

namespace Validonce.Tests;

/// <summary>conformance/hash: rule-set identity, the same cases every language runs.</summary>
public class RuleSetHashTests
{
    private static string Root()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "conformance", "hash"))) dir = dir.Parent;
        return dir?.FullName ?? throw new InvalidOperationException("conformance/hash not found");
    }

    private static JsonArray Cases(string file) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(Root(), "conformance", "hash", file)))!["cases"]!.AsArray();

    public static IEnumerable<object[]> RuleSetIds() => Cases("rule-sets.json").Select(c => new object[] { c!["id"]!.GetValue<string>() });
    public static IEnumerable<object[]> GoldenIds() => Cases("golden.json").Select(c => new object[] { c!["id"]!.GetValue<string>() });

    private static JsonNode Case(string file, string id) => Cases(file).Single(c => c!["id"]!.GetValue<string>() == id)!;

    [Fact]
    public void LoadsExactly20RuleSetCasesAnd6GoldenDocuments()
    {
        Assert.Equal(20, Cases("rule-sets.json").Count);
        Assert.Equal(6, Cases("golden.json").Count);
        Assert.Equal(400, Cases("numbers.json").Count);
    }

    [Fact]
    public void SerializesEveryNumberAsEcmaScriptDoes()
    {
        var wrong = Cases("numbers.json")
            .Where(c => RuleSetHash.CanonicalJson(c!["value"]) != c["canonical"]!.GetValue<string>())
            .Select(c => $"{c!["id"]}: {RuleSetHash.CanonicalJson(c["value"])} != {c["canonical"]}")
            .ToList();
        Assert.Empty(wrong);
    }

    [Theory]
    [MemberData(nameof(RuleSetIds))]
    public void HashesTheRuleSet(string id)
    {
        var c = Case("rule-sets.json", id);
        Assert.Equal(c["canonical"]!.GetValue<string>(), RuleSetHash.CanonicalJson(c["ruleSet"]));
        Assert.Equal(c["hash"]!.GetValue<string>(), RuleSetHash.Compute(c["ruleSet"]));
    }

    [Theory]
    [MemberData(nameof(GoldenIds))]
    public void HashesEveryRuleSetInTheGoldenDocument(string id)
    {
        var c = Case("golden.json", id);
        var doc = JsonNode.Parse(File.ReadAllText(Path.Combine(Root(), "conformance", "golden", c["document"]!.GetValue<string>())));
        var want = c["hashes"]!.AsObject().ToDictionary(kv => kv.Key, kv => kv.Value!.GetValue<string>());
        Assert.Equal(want, RuleSetHash.ComputeAll(doc));
    }

    [Fact]
    public void RejectsAnInvalidRuleSet() =>
        Assert.Throws<ValidonceFormatException>(() => RuleSetHash.Compute(JsonNode.Parse("""{"version":1,"rules":[{"id":"x","kind":"nope"}]}""")));

    [Fact]
    public void TypedNumbersBuiltInCodeHashLikeParsedOnes()
    {
        var built = new JsonObject
        {
            ["version"] = 1,
            ["rules"] = new JsonArray(new JsonObject
            {
                ["id"] = "R", ["kind"] = "at_least_one_of", ["fields"] = new JsonArray("a", "b"),
                ["message"] = new JsonObject { ["key"] = "k", ["params"] = new JsonObject { ["i"] = 100, ["d"] = 1.5m, ["f"] = -0.0 } },
            }),
        };
        var parsed = JsonNode.Parse("""{"version":1,"rules":[{"id":"R","kind":"at_least_one_of","fields":["a","b"],"message":{"key":"k","params":{"i":1E2,"d":1.50,"f":0}}}]}""");
        Assert.Equal(RuleSetHash.Compute(parsed), RuleSetHash.Compute(built));
    }

    [Fact]
    public void ParsedRuleSetHashesLikeItsJson()
    {
        var node = Case("rule-sets.json", "hash-015");
        Assert.Equal(node["hash"]!.GetValue<string>(), RuleSet.Parse(node["ruleSet"]).Hash());
    }
}
