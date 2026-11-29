// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package com.metatoy.validonce;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Keeping clients current (rule format v1, "Keeping clients current"): the client sends the hashes of the
 * rule sets it validated with in {@code Validonce-Rules}; the server compares them with the hash of the rule
 * set it enforces. Every backend uses {@link #check}; the shared cases in {@code conformance/pinning/} pin
 * the decision.
 */
public final class RulesPinning {
    private RulesPinning() {}

    public static final String HEADER = "Validonce-Rules";
    public static final String STATUS_HEADER = "Validonce-Rules-Status";
    public static final String CURRENT_HEADER = "Validonce-Rules-Current";
    public static final String STALE_RULES_TYPE = "https://schemas.metatoy.com/validonce/problems/stale-rules";

    /** How a server treats the header: no check (default), flag stale requests, or reject them with 412. */
    public enum Mode { OFF, REPORT, ENFORCE }

    /** Absent: no usable header. Current: a submitted hash is current or accepted. Stale: none is. */
    public enum Outcome { ABSENT, CURRENT, STALE }

    /** An extra hash treated as current (grace after a deploy), until {@code until} when it is not null. */
    public record AcceptHash(String hash, Instant until) {
        public static AcceptHash of(String hash) {
            return new AcceptHash(hash, null);
        }
    }

    /** The decision for one request. */
    public record Check(Outcome outcome, String current, List<String> submitted) {}

    private static final Pattern MEMBER =
            Pattern.compile("^:([A-Za-z0-9+/]*={0,2}):((?:;[a-z*][a-z0-9_.*-]*(?:=[^;,]*)?)*)$");
    private static final Pattern UNTIL =
            Pattern.compile("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d+)?(Z|[+-]\\d{2}:\\d{2})$");

    /**
     * Parses a {@code Validonce-Rules} value (an RFC 9651 List of byte sequences) into {@code sha256-<base64>}
     * hashes, or null when it is missing, empty or does not parse.
     */
    public static List<String> parseHeader(String value) {
        if (value == null) return null;
        String trimmed = trimOws(value);
        if (trimmed.isEmpty()) return null;
        List<String> out = new ArrayList<>();
        for (String raw : trimmed.split(",", -1)) {
            Matcher m = MEMBER.matcher(trimOws(raw));
            if (!m.matches()) return null;
            String alg = null;
            String[] params = m.group(2).split(";", -1);
            for (int i = 1; i < params.length; i++) {
                if (params[i].equals("alg") || params[i].startsWith("alg=")) {
                    alg = params[i];
                    break;
                }
            }
            if (alg != null && !alg.equals("alg=sha-256")) continue;
            String body = m.group(1).replaceAll("=+$", "");
            if (body.length() % 4 == 1) return null;
            byte[] digest;
            try {
                digest = Base64.getDecoder().decode(body + "=".repeat((4 - body.length() % 4) % 4));
            } catch (IllegalArgumentException e) {
                return null;
            }
            if (digest.length != 32) continue;
            out.add("sha256-" + Base64.getEncoder().encodeToString(digest));
        }
        return out.isEmpty() ? null : out;
    }

    /** Decides whether a request's rules are current. {@code current} is the server's hash. */
    public static Check check(String header, String current, List<AcceptHash> acceptHashes, Instant now) {
        List<String> submitted = parseHeader(header);
        if (submitted == null) return new Check(Outcome.ABSENT, current, List.of());
        Instant instant = now == null ? Instant.now() : now;
        Set<String> ok = new HashSet<>();
        ok.add(current);
        if (acceptHashes != null) {
            for (AcceptHash a : acceptHashes) {
                if (a.until() == null || instant.isBefore(a.until())) ok.add(a.hash());
            }
        }
        boolean isCurrent = submitted.stream().anyMatch(ok::contains);
        return new Check(isCurrent ? Outcome.CURRENT : Outcome.STALE, current, List.copyOf(submitted));
    }

    public static Check check(String header, String current) {
        return check(header, current, List.of(), null);
    }

    /** Parses an accepted hash's expiry: an RFC 3339 datetime with an offset. */
    public static Instant parseUntil(String until) {
        try {
            if (until != null && UNTIL.matcher(until).matches()) return OffsetDateTime.parse(until).toInstant();
        } catch (DateTimeParseException e) {
            // fall through
        }
        throw new ValidonceFormatException("acceptHashes: '" + until + "' is not a datetime with an offset");
    }

    /** {@code sha256-<base64>} as a Structured Field byte sequence, {@code :<base64>:}. */
    public static String toByteSequence(String hash) {
        if (!hash.startsWith("sha256-")) throw new ValidonceFormatException("not a sha256 hash: " + hash);
        return ":" + hash.substring("sha256-".length()) + ":";
    }

    /** The {@code Validonce-Rules} value a client sends. */
    public static String headerValue(String... hashes) {
        List<String> parts = new ArrayList<>();
        for (String h : hashes) parts.add(toByteSequence(h));
        return String.join(", ", parts);
    }

    /** The {@code Validonce-Rules-Status} value for a stale request. */
    public static String statusValue(String current) {
        return "stale; current=" + toByteSequence(current);
    }

    /** The 412 body (application/problem+json) for a stale request in enforce mode. */
    public static ObjectNode staleProblem(Check check, JsonNode rules, String openApi) {
        JsonNodeFactory f = JsonNodeFactory.instance;
        ObjectNode body = f.objectNode();
        body.put("type", STALE_RULES_TYPE);
        body.put("title", "The rules this request was checked with are out of date.");
        body.put("status", 412);
        ObjectNode v = body.putObject("validonce");
        v.put("current", check.current());
        check.submitted().forEach(v.putArray("submitted")::add);
        if (rules != null) body.set("rules", rules.deepCopy());
        if (openApi != null) body.put("openapi", openApi);
        return body;
    }

    private static String trimOws(String s) {
        int a = 0;
        int b = s.length();
        while (a < b && (s.charAt(a) == ' ' || s.charAt(a) == '\t')) a++;
        while (b > a && (s.charAt(b - 1) == ' ' || s.charAt(b - 1) == '\t')) b--;
        return s.substring(a, b);
    }
}
