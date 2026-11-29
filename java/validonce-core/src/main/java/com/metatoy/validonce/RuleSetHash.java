// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce;

import com.fasterxml.jackson.databind.JsonNode;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * Rule-set identity (rule format v1, "Rule-set identity"): SHA-256 over the RFC 8785 (JCS) form of an
 * {@code x-validonce} value, written as {@code sha256-<base64>} (standard base64 with padding, as in
 * Subresource Integrity).
 */
public final class RuleSetHash {
    private RuleSetHash() {}

    /**
     * The identity of a rule set. The value must be a valid rule set (it is parsed first); it is hashed
     * exactly as given, so hash the {@code x-validonce} value as it is published.
     *
     * @throws ValidonceFormatException the value is not a valid rule set
     */
    public static String of(JsonNode xValidonce) {
        RuleSet.fromJson(xValidonce);
        ByteBuffer bytes;
        try {
            bytes = StandardCharsets.UTF_8.newEncoder()
                    .onMalformedInput(CodingErrorAction.REPORT)
                    .onUnmappableCharacter(CodingErrorAction.REPORT)
                    .encode(CharBuffer.wrap(canonicalJson(xValidonce)));
        } catch (CharacterCodingException e) {
            throw new ValidonceFormatException("a string in a rule set is not valid Unicode");
        }
        try {
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            sha.update(bytes);
            return "sha256-" + Base64.getEncoder().encodeToString(sha.digest());
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is required on every Java platform", e);
        }
    }

    /** The hash of every rule set in an OpenAPI 3.x document, keyed by component schema name. */
    public static Map<String, String> all(JsonNode openApiDocument) {
        Map<String, String> out = new TreeMap<>();
        JsonNode schemas = openApiDocument == null ? null : openApiDocument.path("components").path("schemas");
        if (schemas == null || !schemas.isObject()) return out;
        for (Map.Entry<String, JsonNode> e : schemas.properties()) {
            if (e.getValue().isObject() && e.getValue().has("x-validonce")) {
                out.put(e.getKey(), of(e.getValue().get("x-validonce")));
            }
        }
        return out;
    }

    /**
     * RFC 8785: keys sorted by UTF-16 code units, no whitespace, ECMAScript string and number forms. Every
     * number is an IEEE 754 double, so {@code 1.0} is {@code 1} and {@code -0} is {@code 0}.
     */
    public static String canonicalJson(JsonNode value) {
        StringBuilder sb = new StringBuilder();
        write(sb, value);
        return sb.toString();
    }

    private static void write(StringBuilder sb, JsonNode n) {
        if (n == null || n.isNull()) {
            sb.append("null");
        } else if (n.isBoolean()) {
            sb.append(n.booleanValue());
        } else if (n.isNumber()) {
            sb.append(number(n.doubleValue()));
        } else if (n.isTextual()) {
            string(sb, n.textValue());
        } else if (n.isArray()) {
            sb.append('[');
            for (int i = 0; i < n.size(); i++) {
                if (i > 0) sb.append(',');
                write(sb, n.get(i));
            }
            sb.append(']');
        } else if (n.isObject()) {
            List<String> keys = new ArrayList<>();
            n.fieldNames().forEachRemaining(keys::add);
            Collections.sort(keys); // String.compareTo orders by UTF-16 code units, as JCS requires
            sb.append('{');
            for (int i = 0; i < keys.size(); i++) {
                if (i > 0) sb.append(',');
                string(sb, keys.get(i));
                sb.append(':');
                write(sb, n.get(keys.get(i)));
            }
            sb.append('}');
        } else {
            throw new ValidonceFormatException("cannot canonicalize this JSON value");
        }
    }

    private static void string(StringBuilder sb, String s) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\b': sb.append("\\b"); break;
                case '\f': sb.append("\\f"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        sb.append('"');
    }

    /**
     * ECMAScript Number::toString for a finite double. Double.toString gives the shortest round-trip
     * digits from JDK 19 on (this library targets 21).
     */
    static String number(double x) {
        if (!Double.isFinite(x)) throw new ValidonceFormatException("a number in a rule set must be finite");
        if (x == 0) return "0";
        if (x < 0) return "-" + number(-x);
        String r = Double.toString(x); // "123.456", "1.0E21", "1.0E-7"
        int e = 0;
        int ei = r.indexOf('E');
        if (ei >= 0) {
            e = Integer.parseInt(r.substring(ei + 1));
            r = r.substring(0, ei);
        }
        int dot = r.indexOf('.');
        String intPart = dot < 0 ? r : r.substring(0, dot);
        String digits = dot < 0 ? r : intPart + r.substring(dot + 1);
        int n = intPart.length() + e;
        int lead = 0;
        while (lead < digits.length() - 1 && digits.charAt(lead) == '0') lead++;
        digits = digits.substring(lead).replaceAll("0+$", "");
        n -= lead;
        if (digits.length() == 2) {
            // Double.toString always prints two digits; a single digit may also round-trip
            // (5e-324 prints as "4.9E-324"). ECMAScript takes the shortest, the closest of those.
            String one = oneDigit(x, digits, n);
            if (one != null) return one;
        }
        return layout(digits, n);
    }

    private static String oneDigit(double x, String digits, int n) {
        int d = digits.charAt(0) - '0';
        java.math.BigDecimal exact = new java.math.BigDecimal(x);
        String best = null;
        java.math.BigDecimal bestDist = null;
        for (int c = d; c <= d + 1; c++) {
            String s = c == 10 ? "1" : Integer.toString(c);
            int m = c == 10 ? n + 1 : n;
            java.math.BigDecimal v = new java.math.BigDecimal(new java.math.BigInteger(s), 1 - m);
            if (v.doubleValue() != x) continue;
            java.math.BigDecimal dist = v.subtract(exact).abs();
            if (bestDist == null || dist.compareTo(bestDist) < 0) {
                best = layout(s, m);
                bestDist = dist;
            }
        }
        return best;
    }

    private static String layout(String s, int n) {
        int k = s.length();
        if (k <= n && n <= 21) return s + "0".repeat(n - k);
        if (0 < n && n <= 21) return s.substring(0, n) + "." + s.substring(n);
        if (-6 < n && n <= 0) return "0." + "0".repeat(-n) + s;
        int exp = n - 1;
        String m = k == 1 ? s : s.charAt(0) + "." + s.substring(1);
        return m + "e" + (exp >= 0 ? "+" : "-") + Math.abs(exp);
    }
}
