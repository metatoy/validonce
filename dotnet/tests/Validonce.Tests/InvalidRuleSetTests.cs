// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

using System.Text.Json.Nodes;
using Validonce;
using Xunit;

namespace Validonce.Tests;

/// <summary>conformance/invalid: rule sets every parser must reject (rule-format-v1 "Invalid rule sets").</summary>
public class InvalidRuleSetTests
{
    private static readonly Lazy<IReadOnlyDictionary<string, JsonNode?>> All = new(Load);

    private static IReadOnlyDictionary<string, JsonNode?> Load()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !Directory.Exists(Path.Combine(dir.FullName, "conformance", "invalid"))) dir = dir.Parent;
        if (dir is null) throw new InvalidOperationException("conformance/invalid not found");
        var cases = new Dictionary<string, JsonNode?>(StringComparer.Ordinal);
        foreach (var f in Directory.GetFiles(Path.Combine(dir.FullName, "conformance", "invalid"), "*.json").OrderBy(f => f, StringComparer.Ordinal))
            foreach (var c in JsonNode.Parse(File.ReadAllText(f))!["cases"]!.AsArray())
                cases.Add(c!["id"]!.GetValue<string>(), c["ruleSet"]?.DeepClone());
        return cases;
    }

    public static IEnumerable<object[]> Ids() => All.Value.Keys.Select(id => new object[] { id });

    [Fact]
    public void LoadsExactly43Cases() => Assert.Equal(43, All.Value.Count);

    [Fact]
    public void RejectsAnIdWithATrailingNewline() =>
        // .NET's $ matches before a final newline; ids must match the whole string.
        Assert.Throws<ValidonceFormatException>(() => RuleSet.Parse(
            """{"version":1,"rules":[{"id":"a\n","kind":"at_least_one_of","fields":["x","y"],"message":{"key":"k"}}]}"""));

    [Theory]
    [MemberData(nameof(Ids))]
    public void IsRejected(string id) =>
        Assert.Throws<ValidonceFormatException>(() => RuleSet.Parse(All.Value[id]?.DeepClone()));
}
