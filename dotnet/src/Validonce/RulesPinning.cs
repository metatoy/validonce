// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

using System.Globalization;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace Validonce;

/// <summary>How a server treats the <c>Validonce-Rules</c> request header.</summary>
public enum RulesMode
{
    /// <summary>No check (the default).</summary>
    Off,
    /// <summary>Answer normally; flag a stale request with <c>Validonce-Rules-Status</c>.</summary>
    Report,
    /// <summary>Reject a stale request with 412 before the handler runs.</summary>
    Enforce,
}

/// <summary>The outcome of comparing a request's <c>Validonce-Rules</c> header with the server's rule set.</summary>
public enum RulesOutcome
{
    /// <summary>No usable header: allowed in every mode.</summary>
    Absent,
    /// <summary>A submitted hash is the current one, or an accepted one.</summary>
    Current,
    /// <summary>The client validated with other rules.</summary>
    Stale,
}

/// <summary>An extra hash treated as current (grace after a deploy), optionally only until <paramref name="Until"/>.</summary>
public sealed record AcceptHash(string Hash, DateTimeOffset? Until = null)
{
    /// <summary>A hash accepted without an expiry.</summary>
    public static implicit operator AcceptHash(string hash) => new(hash);
}

/// <summary>The decision for one request.</summary>
public sealed record RulesCheck(RulesOutcome Outcome, string Current, IReadOnlyList<string> Submitted);

/// <summary>
/// Keeping clients current (rule format v1, "Keeping clients current"). Every backend uses
/// <see cref="Check"/>; the shared cases in <c>conformance/pinning/</c> pin the decision.
/// </summary>
public static class RulesPinning
{
    /// <summary>The request header with the hashes the client validated with.</summary>
    public const string Header = "Validonce-Rules";
    /// <summary>The response header that flags a stale request in report mode.</summary>
    public const string StatusHeader = "Validonce-Rules-Status";
    /// <summary>The optional response header with the current hash on every response.</summary>
    public const string CurrentHeader = "Validonce-Rules-Current";
    /// <summary>The problem type of the 412 response.</summary>
    public const string StaleRulesType = "https://schemas.metatoy.com/validonce/problems/stale-rules";

    private static readonly Regex Member = new(@"^:([A-Za-z0-9+/]*={0,2}):((?:;[a-z*][a-z0-9_.*-]*(?:=[^;,]*)?)*)\z", RegexOptions.CultureInvariant);

    /// <summary>
    /// Parses a <c>Validonce-Rules</c> value (an RFC 9651 List of byte sequences) into <c>sha256-&lt;base64&gt;</c>
    /// hashes, or null when it is missing, empty or does not parse.
    /// </summary>
    public static IReadOnlyList<string>? ParseHeader(string? value)
    {
        if (value is null) return null;
        var trimmed = value.Trim(' ', '\t');
        if (trimmed.Length == 0) return null;
        var result = new List<string>();
        foreach (var raw in trimmed.Split(','))
        {
            var m = Member.Match(raw.Trim(' ', '\t'));
            if (!m.Success) return null;
            var alg = m.Groups[2].Value.Split(';').Skip(1).FirstOrDefault(p => p == "alg" || p.StartsWith("alg=", StringComparison.Ordinal));
            if (alg is not null && alg != "alg=sha-256") continue;
            var body = m.Groups[1].Value.TrimEnd('=');
            if (body.Length % 4 == 1) return null;
            byte[] digest;
            try { digest = Convert.FromBase64String(body + new string('=', (4 - body.Length % 4) % 4)); }
            catch (FormatException) { return null; }
            if (digest.Length != 32) continue;
            result.Add("sha256-" + Convert.ToBase64String(digest));
        }
        return result.Count > 0 ? result : null;
    }

    /// <summary>Decides whether a request's rules are current. <paramref name="current"/> is the server's hash.</summary>
    public static RulesCheck Check(string? header, string current, IEnumerable<AcceptHash>? acceptHashes = null, DateTimeOffset? now = null)
    {
        var submitted = ParseHeader(header);
        if (submitted is null) return new RulesCheck(RulesOutcome.Absent, current, []);
        var instant = now ?? DateTimeOffset.UtcNow;
        var ok = new HashSet<string>(StringComparer.Ordinal) { current };
        foreach (var a in acceptHashes ?? [])
            if (a.Until is null || instant < a.Until) ok.Add(a.Hash);
        return new RulesCheck(submitted.Any(ok.Contains) ? RulesOutcome.Current : RulesOutcome.Stale, current, submitted);
    }

    /// <summary>
    /// Parses an accepted hash's expiry: an RFC 3339 datetime with an offset (without one it would depend on the
    /// server's time zone).
    /// </summary>
    public static DateTimeOffset ParseUntil(string until)
    {
        if (!Regex.IsMatch(until, @"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})\z", RegexOptions.CultureInvariant)
            || !DateTimeOffset.TryParse(until, CultureInfo.InvariantCulture, DateTimeStyles.None, out var v))
            throw new ValidonceFormatException($"acceptHashes: '{until}' is not a datetime with an offset");
        return v;
    }

    /// <summary><c>sha256-&lt;base64&gt;</c> as a Structured Field byte sequence, <c>:&lt;base64&gt;:</c>.</summary>
    public static string ToByteSequence(string hash) =>
        hash.StartsWith("sha256-", StringComparison.Ordinal)
            ? ":" + hash["sha256-".Length..] + ":"
            : throw new ValidonceFormatException($"not a sha256 hash: {hash}");

    /// <summary>The <c>Validonce-Rules</c> value a client sends.</summary>
    public static string HeaderValue(params string[] hashes) => string.Join(", ", hashes.Select(ToByteSequence));

    /// <summary>The <c>Validonce-Rules-Status</c> value for a stale request.</summary>
    public static string StatusValue(string current) => "stale; current=" + ToByteSequence(current);

    /// <summary>The 412 body (application/problem+json) for a stale request in enforce mode.</summary>
    public static JsonObject StaleProblem(RulesCheck check, JsonNode? rules = null, string? openApi = null)
    {
        var body = new JsonObject
        {
            ["type"] = StaleRulesType,
            ["title"] = "The rules this request was checked with are out of date.",
            ["status"] = 412,
            ["validonce"] = new JsonObject
            {
                ["current"] = check.Current,
                ["submitted"] = new JsonArray(check.Submitted.Select(s => (JsonNode)JsonValue.Create(s)!).ToArray()),
            },
        };
        if (rules is not null) body["rules"] = rules.DeepClone();
        if (openApi is not null) body["openapi"] = openApi;
        return body;
    }
}
