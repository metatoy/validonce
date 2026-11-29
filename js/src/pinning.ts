// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Keeping clients current (rule-format-v1 "Transport", "Keeping clients current"): the client sends the
// hashes of the rule sets it validated with in `Validonce-Rules`; the server compares them with the hash
// of the rule set it enforces. Every backend uses checkRules, so they all decide the same way, and the
// shared cases in conformance/pinning/ pin the decision.

import { ruleSetHash } from "./hash";
import { ValidonceFormatError } from "./types";

export const RULES_HEADER = "Validonce-Rules";
export const RULES_STATUS_HEADER = "Validonce-Rules-Status";
export const RULES_CURRENT_HEADER = "Validonce-Rules-Current";
export const STALE_RULES_TYPE =
  "https://schemas.metatoy.com/validonce/problems/stale-rules";

/** off: no check. report: answer normally, flag stale requests. enforce: reject stale requests with 412. */
export type RulesMode = "off" | "report" | "enforce";

/** An extra hash treated as current (grace after a deploy), optionally only until an instant. */
export type AcceptHash = string | { hash: string; until: string };

export interface RulesCheckOptions {
  acceptHashes?: readonly AcceptHash[];
  /** The time used for `until`; defaults to now. */
  now?: Date;
}

export interface RulesCheck {
  /** absent: no usable header. current: a submitted hash is current or accepted. stale: none is. */
  outcome: "absent" | "current" | "stale";
  /** The hashes the client sent, as `sha256-<base64>`, in header order. */
  submitted: string[];
  /** The server's current hash. */
  current: string;
}

// An RFC 3339 datetime with an offset; without one, "until" would depend on the server's time zone.
const UNTIL =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const MEMBER =
  /^:([A-Za-z0-9+/]*={0,2}):((?:;[a-z*][a-z0-9_.*-]*(?:=[^;,]*)?)*)$/;

/**
 * Parses a `Validonce-Rules` value, an RFC 9651 List of byte sequences (`:<base64>:, :<base64>:`).
 * Returns the SHA-256 digests as `sha256-<base64>`, or null when the header is missing, empty or does not
 * parse (RFC 9651: a field that fails to parse is ignored). A member is skipped when it is not 32 bytes or
 * has an `alg` parameter other than the token `sha-256`.
 */
export function parseRulesHeader(
  value: string | null | undefined,
): string[] | null {
  if (value == null) return null;
  const trimmed = trimOws(value);
  if (trimmed === "") return null;
  const out: string[] = [];
  for (const raw of trimmed.split(",")) {
    const m = MEMBER.exec(trimOws(raw));
    if (!m) return null;
    const b64 = m[1] ?? "";
    const params = (m[2] ?? "").split(";").slice(1);
    const alg = params.find((p) => p === "alg" || p.startsWith("alg="));
    if (alg !== undefined && alg !== "alg=sha-256") continue;
    const bytes = decodeBase64(b64);
    if (bytes === null) return null;
    if (bytes.length !== 32) continue;
    out.push(`sha256-${encodeBase64(bytes)}`);
  }
  return out.length ? out : null;
}

/** Strips spaces and tabs (HTTP OWS) from both ends; a loop, as a regex here backtracks on long runs. */
function trimOws(s: string): string {
  let a = 0;
  let b = s.length;
  while (a < b && (s[a] === " " || s[a] === "\t")) a++;
  while (b > a && (s[b - 1] === " " || s[b - 1] === "\t")) b--;
  return s.slice(a, b);
}

/** Decides whether a request's rules are current. `current` is the server's `sha256-<base64>` hash. */
export function checkRules(
  header: string | null | undefined,
  current: string,
  options: RulesCheckOptions = {},
): RulesCheck {
  const submitted = parseRulesHeader(header);
  if (!submitted) return { outcome: "absent", submitted: [], current };
  const now = (options.now ?? new Date()).getTime();
  const ok = new Set([current]);
  for (const a of options.acceptHashes ?? []) {
    if (typeof a === "string") ok.add(a);
    else {
      const until = UNTIL.test(a.until) ? Date.parse(a.until) : Number.NaN;
      if (Number.isNaN(until))
        throw new ValidonceFormatError(
          `acceptHashes: "${a.until}" is not a datetime with an offset`,
        );
      if (now < until) ok.add(a.hash);
    }
  }
  return {
    outcome: submitted.some((h) => ok.has(h)) ? "current" : "stale",
    submitted,
    current,
  };
}

/** A `sha256-<base64>` hash as a Structured Field byte sequence, `:<base64>:`. */
export function hashToByteSequence(hash: string): string {
  if (!hash.startsWith("sha256-"))
    throw new ValidonceFormatError(`not a sha256 hash: ${hash}`);
  return `:${hash.slice("sha256-".length)}:`;
}

/** The `Validonce-Rules` value a client sends for the rule sets it validated with. */
export function rulesHeaderValue(...hashes: string[]): string {
  return hashes.map(hashToByteSequence).join(", ");
}

/** The `Validonce-Rules-Status` value for a stale request: `stale; current=:<base64>:`. */
export function rulesStatusValue(current: string): string {
  return `stale; current=${hashToByteSequence(current)}`;
}

/** The 412 body for a stale request in enforce mode (application/problem+json). */
export interface StaleRulesProblem {
  type: typeof STALE_RULES_TYPE;
  title: string;
  status: 412;
  validonce: { current: string; submitted: string[] };
  rules?: unknown;
  openapi?: string;
}

export function staleRulesProblem(
  check: RulesCheck,
  extra: { rules?: unknown; openapi?: string } = {},
): StaleRulesProblem {
  return {
    type: STALE_RULES_TYPE,
    title: "The rules this request was checked with are out of date.",
    status: 412,
    validonce: { current: check.current, submitted: check.submitted },
    ...(extra.rules !== undefined ? { rules: extra.rules } : {}),
    ...(extra.openapi !== undefined ? { openapi: extra.openapi } : {}),
  };
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64(s: string): Uint8Array | null {
  const body = s.replace(/=+$/, "");
  if (body.length % 4 === 1) return null;
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of body) {
    const v = B64.indexOf(ch);
    if (v < 0) return null;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 255);
    }
  }
  return new Uint8Array(out);
}

function encodeBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n =
      ((bytes[i] ?? 0) << 16) |
      ((bytes[i + 1] ?? 0) << 8) |
      (bytes[i + 2] ?? 0);
    out += B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63);
    out += i + 1 < bytes.length ? B64.charAt((n >> 6) & 63) : "=";
    out += i + 2 < bytes.length ? B64.charAt(n & 63) : "=";
  }
  return out;
}

/** Server options for the `Validonce-Rules` check (Fastify, NestJS). */
export interface RulesPinningOptions {
  /** off (default): no check. report: answer, and flag stale requests. enforce: answer stale requests with 412. */
  mode?: RulesMode;
  /** Extra hashes treated as current, such as the previous release's. */
  acceptHashes?: readonly AcceptHash[];
  /** In report and enforce modes, add `Validonce-Rules-Current` to every response of a route with rules. */
  exposeCurrent?: boolean;
  /** Put the current rule set in the 412 body (`rules`). */
  includeRules?: boolean;
  /** A URL of the current OpenAPI document, put in the 412 body (`openapi`). */
  openapi?: string;
  /** Called for every stale request in report and enforce modes, for logs or metrics. */
  onStale?: (check: RulesCheck) => void;
}

/** What a server should do with one request: headers to add, and a 412 body when it must reject. */
export interface RulesPinningResult {
  headers: Record<string, string>;
  reject?: StaleRulesProblem;
}

const published = new WeakMap<object, string>();

/**
 * Runs the `Validonce-Rules` check for one request against the rule set the route enforces (as it is
 * published in the OpenAPI document). `header` is the raw header value; several field lines are joined
 * with commas, as HTTP requires.
 */
export function applyRulesPinning(
  header: string | readonly string[] | undefined,
  ruleSet: object,
  options: RulesPinningOptions = {},
): RulesPinningResult {
  const mode = options.mode ?? "off";
  if (mode === "off") return { headers: {} };
  let current = published.get(ruleSet);
  if (current === undefined) {
    current = ruleSetHash(ruleSet);
    published.set(ruleSet, current);
  }
  const headers: Record<string, string> = {};
  if (options.exposeCurrent)
    headers[RULES_CURRENT_HEADER] = rulesHeaderValue(current);
  const value = typeof header === "string" ? header : header?.join(", ");
  const check = checkRules(value, current, {
    acceptHashes: options.acceptHashes,
  });
  if (check.outcome !== "stale") return { headers };
  options.onStale?.(check);
  if (mode === "report")
    return {
      headers: { ...headers, [RULES_STATUS_HEADER]: rulesStatusValue(current) },
    };
  return {
    headers,
    reject: staleRulesProblem(check, {
      ...(options.includeRules ? { rules: ruleSet } : {}),
      ...(options.openapi !== undefined ? { openapi: options.openapi } : {}),
    }),
  };
}
