// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Keeping clients current, the client side (rule-format-v1 "Keeping clients current"). A form holds its
// rules in a LiveRules; withRules, validonceGroupValidator and attachRules read the current rules each
// time they validate, so swapping them never rebuilds the form or loses what the user typed.

import { ruleSetHash } from "./hash";
import { parseRuleSet } from "./parse";
import {
  parseRulesHeader,
  RULES_CURRENT_HEADER,
  RULES_HEADER,
  rulesHeaderValue,
} from "./pinning";
import { staleRulesFrom } from "./server-errors";
import type { Rule, RuleSet } from "./types";

/** A rule set that can be replaced while a form is open. */
export interface LiveRules {
  /** The current rule set, as published (`{ version, rules }`). */
  readonly ruleSet: RuleSet;
  /** The current rules (what the framework helpers evaluate). */
  readonly rules: readonly Rule[];
  /** `sha256-<base64>` of the current rule set. */
  readonly hash: string;
  /** The OpenAPI component schema these rules belong to, when known. */
  readonly schema: string | undefined;
  /** Swap in a new rule set. Returns false (and notifies nobody) when it has the same hash. */
  replace(next: unknown): boolean;
  /** Called after every replace; returns an unsubscribe function. */
  subscribe(listener: (rules: LiveRules) => void): () => void;
}

const LIVE = Symbol.for("validonce.liveRules");

/** True for a value made by {@link liveRules}. */
export function isLiveRules(value: unknown): value is LiveRules {
  return typeof value === "object" && value !== null && LIVE in value;
}

/**
 * Holds a rule set that can be replaced later. Pass it wherever rules are accepted (`withRules`,
 * `validonceGroupValidator`, `attachRules`); after `replace`, the next validation uses the new rules.
 * `schema` names the OpenAPI component the rules come from, which `recoverStaleRules` and `watchRules`
 * use to find them in a refetched document.
 */
export function liveRules(
  initial: unknown,
  options: { schema?: string } = {},
): LiveRules {
  let set = parseRuleSet(initial);
  let hash = ruleSetHash(set);
  const listeners = new Set<(rules: LiveRules) => void>();
  const live: LiveRules & { [LIVE]: true } = {
    [LIVE]: true,
    get ruleSet() {
      return set;
    },
    get rules() {
      return set.rules;
    },
    get hash() {
      return hash;
    },
    schema: options.schema,
    replace(next: unknown): boolean {
      const parsed = parseRuleSet(next);
      const h = ruleSetHash(parsed);
      if (h === hash) return false;
      set = parsed;
      hash = h;
      for (const l of [...listeners]) l(live);
      return true;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return live;
}

/**
 * The request header that tells the server which rules a request was checked with:
 * `fetch(url, { headers: { ...rulesHeader(signupRules), "content-type": "application/json" } })`.
 */
export function rulesHeader(
  ...sources: (LiveRules | RuleSet)[]
): Record<string, string> {
  const hashes = sources.map((s) => (isLiveRules(s) ? s.hash : ruleSetHash(s)));
  return { [RULES_HEADER]: rulesHeaderValue(...hashes) };
}

/** The rule set of one component schema in an OpenAPI document, or undefined. */
export function rulesFromDocument(
  document: unknown,
  schema: string,
): RuleSet | undefined {
  const s = (
    document as { components?: { schemas?: Record<string, unknown> } } | null
  )?.components?.schemas?.[schema];
  if (typeof s !== "object" || s === null || !("x-validonce" in s))
    return undefined;
  return parseRuleSet((s as Record<string, unknown>)["x-validonce"]);
}

export interface RecoverOptions {
  /** Where to fetch the OpenAPI document when the 412 carries no rules (default: the body's `openapi`). */
  openapi?: string;
  fetch?: typeof fetch;
}

/**
 * Recovery from a stale-rules 412: take the current rules from the body, or refetch the OpenAPI
 * document and read `live.schema` from it, then `live.replace` them. Returns true when the rules
 * changed. It never touches the form's values: re-validate them afterwards (the framework helpers do
 * so on replace) and show the new errors. A retry, or a reload, is the app's choice.
 */
export async function recoverStaleRules(
  live: LiveRules,
  body: unknown,
  options: RecoverOptions = {},
): Promise<boolean> {
  const stale = staleRulesFrom(body);
  if (!stale) return false;
  if (stale.rules !== undefined) return live.replace(stale.rules);
  const url = options.openapi ?? stale.openapi;
  if (!url || !live.schema)
    throw new Error(
      "recoverStaleRules: the 412 has no rules; give liveRules a schema and an OpenAPI URL to refetch",
    );
  const res = await (options.fetch ?? fetch)(url, { cache: "no-store" });
  if (!res.ok)
    throw new Error(`recoverStaleRules: GET ${url} answered ${res.status}`);
  const next = rulesFromDocument(await res.json(), live.schema);
  if (!next)
    throw new Error(
      `recoverStaleRules: ${url} has no rules for ${live.schema}`,
    );
  return live.replace(next);
}

/**
 * True when a response's `Validonce-Rules-Current` header (sent by servers with early notice on) names a
 * rule set other than `live`'s; false when it matches or is missing.
 */
export function isBehind(
  live: LiveRules,
  headers: { get(name: string): string | null },
): boolean {
  const current = parseRulesHeader(headers.get(RULES_CURRENT_HEADER));
  return current !== null && !current.includes(live.hash);
}

export interface WatchOptions {
  /** Poll every this many milliseconds (default 5 minutes; 0 turns polling off). */
  interval?: number;
  /** Also check when the page becomes visible again (default true, browsers only). */
  onFocus?: boolean;
  fetch?: typeof fetch;
}

/**
 * Keeps `live` up to date with an OpenAPI document, before the user submits: polls `url` with
 * `If-None-Match`, and on a changed document replaces the rules of `live.schema`. Returns a stop
 * function.
 */
export function watchRules(
  url: string,
  live: LiveRules,
  options: WatchOptions = {},
): () => void {
  if (!live.schema)
    throw new Error(
      "watchRules: give liveRules a schema to read from the document",
    );
  const schema = live.schema;
  const doFetch = options.fetch ?? fetch;
  let etag: string | null = null;
  let stopped = false;
  async function check(): Promise<void> {
    if (stopped) return;
    try {
      const res = await doFetch(url, {
        headers: etag ? { "If-None-Match": etag } : {},
        cache: "no-cache",
      });
      if (res.status === 304 || !res.ok) return;
      etag = res.headers.get("ETag");
      const next = rulesFromDocument(await res.json(), schema);
      if (next) live.replace(next);
    } catch {
      // Offline or a bad document: keep the rules we have and try again later.
    }
  }
  const interval = options.interval ?? 5 * 60_000;
  const timer = interval > 0 ? setInterval(check, interval) : undefined;
  const doc = (globalThis as { document?: Document }).document;
  const onVisible = () => {
    if (doc?.visibilityState === "visible") void check();
  };
  if (options.onFocus !== false)
    doc?.addEventListener("visibilitychange", onVisible);
  return () => {
    stopped = true;
    if (timer !== undefined) clearInterval(timer);
    doc?.removeEventListener("visibilitychange", onVisible);
  };
}
