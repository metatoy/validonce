// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Validonce;

/// <summary>
/// Rule-set identity (rule format v1, "Rule-set identity"): SHA-256 over the RFC 8785 (JCS) form of an
/// <c>x-validonce</c> value, written as <c>sha256-&lt;base64&gt;</c> (standard base64 with padding, as in
/// Subresource Integrity).
/// </summary>
public static class RuleSetHash
{
    private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);

    /// <summary>
    /// The identity of a rule set. The value must be a valid rule set (it is parsed first); it is hashed
    /// exactly as given, so hash the <c>x-validonce</c> value as it is published.
    /// </summary>
    /// <exception cref="ValidonceFormatException">The value is not a valid rule set.</exception>
    public static string Compute(JsonNode? xValidonce)
    {
        RuleSet.Parse(xValidonce);
        byte[] bytes;
        try { bytes = StrictUtf8.GetBytes(CanonicalJson(xValidonce)); }
        catch (EncoderFallbackException) { throw new ValidonceFormatException("a string in a rule set is not valid Unicode"); }
        return "sha256-" + Convert.ToBase64String(SHA256.HashData(bytes));
    }

    /// <summary>The hash of every rule set in an OpenAPI 3.x document, keyed by component schema name.</summary>
    public static IReadOnlyDictionary<string, string> ComputeAll(JsonNode? openApiDocument)
    {
        var result = new SortedDictionary<string, string>(StringComparer.Ordinal);
        if (openApiDocument?["components"]?["schemas"] is not JsonObject schemas) return result;
        foreach (var (name, schema) in schemas)
            if (schema is JsonObject s && s.ContainsKey("x-validonce"))
                result[name] = Compute(s["x-validonce"]);
        return result;
    }

    /// <summary>
    /// RFC 8785: keys sorted by UTF-16 code units, no whitespace, ECMAScript string and number forms.
    /// Every number is an IEEE 754 double, so <c>1.0</c> is <c>1</c> and <c>-0</c> is <c>0</c>.
    /// </summary>
    public static string CanonicalJson(JsonNode? value)
    {
        var sb = new StringBuilder();
        Write(sb, value);
        return sb.ToString();
    }

    private static void Write(StringBuilder sb, JsonNode? node)
    {
        switch (node)
        {
            case null: sb.Append("null"); return;
            case JsonArray a:
                sb.Append('[');
                for (var i = 0; i < a.Count; i++) { if (i > 0) sb.Append(','); Write(sb, a[i]); }
                sb.Append(']');
                return;
            case JsonObject o:
                sb.Append('{');
                var first = true;
                foreach (var key in o.Select(kv => kv.Key).OrderBy(k => k, StringComparer.Ordinal))
                {
                    if (!first) sb.Append(',');
                    first = false;
                    WriteString(sb, key);
                    sb.Append(':');
                    Write(sb, o[key]);
                }
                sb.Append('}');
                return;
            case JsonValue v:
                switch (v.GetValueKind())
                {
                    case JsonValueKind.True: sb.Append("true"); return;
                    case JsonValueKind.False: sb.Append("false"); return;
                    case JsonValueKind.Null: sb.Append("null"); return;
                    case JsonValueKind.String: WriteString(sb, v.GetValue<string>()); return;
                    case JsonValueKind.Number: sb.Append(Number(Values.Num(v))); return; // also typed (int, decimal) values built in code
                }
                break;
        }
        throw new ValidonceFormatException("cannot canonicalize this JSON value");
    }

    private static void WriteString(StringBuilder sb, string s)
    {
        sb.Append('"');
        foreach (var c in s)
        {
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    else sb.Append(c);
                    break;
            }
        }
        sb.Append('"');
    }

    /// <summary>ECMAScript Number::toString for a finite double. "R" gives the shortest round-trip digits.</summary>
    internal static string Number(double x)
    {
        if (!double.IsFinite(x)) throw new ValidonceFormatException("a number in a rule set must be finite");
        if (x == 0) return "0";
        if (x < 0) return "-" + Number(-x);
        var r = x.ToString("R", CultureInfo.InvariantCulture);
        var e = 0;
        var ei = r.IndexOfAny(['E', 'e']);
        if (ei >= 0) { e = int.Parse(r[(ei + 1)..], CultureInfo.InvariantCulture); r = r[..ei]; }
        var dot = r.IndexOf('.');
        var intPart = dot < 0 ? r : r[..dot];
        var digits = dot < 0 ? r : intPart + r[(dot + 1)..];
        var n = intPart.Length + e;
        var lead = 0;
        while (lead < digits.Length - 1 && digits[lead] == '0') lead++;
        digits = digits[lead..].TrimEnd('0');
        n -= lead;
        return EcmaScript(digits, n);
    }

    /// <summary>Lays out digits s (no leading or trailing zeros) with decimal exponent n as ECMAScript does.</summary>
    internal static string EcmaScript(string s, int n)
    {
        var k = s.Length;
        if (k <= n && n <= 21) return s + new string('0', n - k);
        if (0 < n && n <= 21) return s[..n] + "." + s[n..];
        if (-6 < n && n <= 0) return "0." + new string('0', -n) + s;
        var exp = n - 1;
        var mantissa = k == 1 ? s : s[..1] + "." + s[1..];
        return mantissa + "e" + (exp >= 0 ? "+" : "-") + Math.Abs(exp).ToString(CultureInfo.InvariantCulture);
    }
}
