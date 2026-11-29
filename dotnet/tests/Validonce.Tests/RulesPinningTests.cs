// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

using System.Text.Json.Nodes;
using Validonce;
using Xunit;

namespace Validonce.Tests;

/// <summary>conformance/pinning: the server-side decision, the same cases every language runs.</summary>
public class RulesPinningTests
{
    private static JsonArray Cases()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "conformance", "pinning"))) dir = dir.Parent;
        return JsonNode.Parse(File.ReadAllText(Path.Combine(dir!.FullName, "conformance", "pinning", "check.json")))!["cases"]!.AsArray();
    }

    public static IEnumerable<object[]> Ids() => Cases().Select(c => new object[] { c!["id"]!.GetValue<string>() });

    [Fact]
    public void LoadsExactly22Cases() => Assert.Equal(22, Cases().Count);

    [Theory]
    [MemberData(nameof(Ids))]
    public void Decides(string id)
    {
        var c = Cases().Single(x => x!["id"]!.GetValue<string>() == id)!;
        var accept = (c["acceptHashes"]?.AsArray() ?? []).Select(a => a is JsonObject o
            ? new AcceptHash(o["hash"]!.GetValue<string>(), RulesPinning.ParseUntil(o["until"]!.GetValue<string>()))
            : new AcceptHash(a!.GetValue<string>()));
        var got = RulesPinning.Check(c["header"]?.GetValue<string>(), c["current"]!.GetValue<string>(), accept,
            RulesPinning.ParseUntil(c["now"]!.GetValue<string>()));
        Assert.Equal(c["expect"]!["outcome"]!.GetValue<string>(), got.Outcome.ToString().ToLowerInvariant());
        Assert.Equal(c["expect"]!["submitted"]!.AsArray().Select(s => s!.GetValue<string>()), got.Submitted);
    }

    [Fact]
    public void WritesHeaderStatusAndProblem()
    {
        const string h = "sha256-HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=";
        Assert.Equal(":HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=:", RulesPinning.HeaderValue(h));
        Assert.Equal("stale; current=:HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=:", RulesPinning.StatusValue(h));
        var p = RulesPinning.StaleProblem(new RulesCheck(RulesOutcome.Stale, h, ["sha256-x"]));
        Assert.Equal(412, p["status"]!.GetValue<int>());
        Assert.Equal(RulesPinning.StaleRulesType, p["type"]!.GetValue<string>());
    }

    [Fact]
    public void UntilNeedsAnOffset() =>
        Assert.Throws<ValidonceFormatException>(() => RulesPinning.ParseUntil("2026-12-01T00:00:00"));
}
