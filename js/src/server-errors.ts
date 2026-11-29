// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { type Catalog, formatMessage, type RuleKinds } from "./messages";
import type { Issue } from "./types";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function toIssue(path: unknown, o: unknown): Issue | undefined {
  if (!isRecord(o)) return undefined;
  if (typeof o.ruleId !== "string" || typeof o.key !== "string")
    return undefined;
  if (!Array.isArray(path)) return undefined;
  const params = isRecord(o.params) ? o.params : {};
  return {
    path: path.map((p) => String(p)),
    ruleId: o.ruleId,
    key: o.key,
    params,
  };
}

/** Issues from a FastAPI 422 body `{detail: [...]}`; non-validonce entries are ignored. */
export function issuesFromFastApi(body: unknown): Issue[] {
  if (!isRecord(body) || !Array.isArray(body.detail)) return [];
  const out: Issue[] = [];
  for (const entry of body.detail) {
    if (!isRecord(entry)) continue;
    if (typeof entry.type !== "string" || !entry.type.startsWith("validonce."))
      continue;
    const loc = Array.isArray(entry.loc) ? entry.loc : [];
    const path = loc[0] === "body" ? loc.slice(1) : loc;
    const issue = toIssue(path, entry.ctx);
    if (issue) out.push(issue);
  }
  return out;
}

/** Issues from an ASP.NET ProblemDetails body carrying a top-level `validonce` extension. */
export function issuesFromProblemDetails(body: unknown): Issue[] {
  if (!isRecord(body) || !Array.isArray(body.validonce)) return [];
  const out: Issue[] = [];
  for (const entry of body.validonce) {
    if (!isRecord(entry)) continue;
    const issue = toIssue(entry.path, entry);
    if (issue) out.push(issue);
  }
  return out;
}

const STALE_TYPE = "https://schemas.metatoy.com/validonce/problems/stale-rules";

/** What a stale-rules 412 says (rule-format-v1 "Keeping clients current"). */
export interface StaleRules {
  /** The server's current hash. */
  current: string;
  /** The hashes the request sent. */
  submitted: string[];
  /** The current rule set, when the server includes it. */
  rules?: unknown;
  /** Where to fetch the current OpenAPI document, when the server says. */
  openapi?: string;
}

/**
 * The stale-rules details in a 412 body, or undefined for anything else. Also reads FastAPI's default
 * `{ detail: problem }` wrapping, for apps without the problem+json handler.
 */
export function staleRulesFrom(body: unknown): StaleRules | undefined {
  const p =
    isRecord(body) && isRecord(body.detail) && body.type === undefined
      ? body.detail
      : body;
  if (!isRecord(p) || p.type !== STALE_TYPE || !isRecord(p.validonce))
    return undefined;
  const v = p.validonce;
  if (typeof v.current !== "string") return undefined;
  return {
    current: v.current,
    submitted: Array.isArray(v.submitted)
      ? v.submitted.filter((s): s is string => typeof s === "string")
      : [],
    ...(p.rules !== undefined ? { rules: p.rules } : {}),
    ...(typeof p.openapi === "string" ? { openapi: p.openapi } : {}),
  };
}

/** True for a stale-rules 412: the request was checked with rules the server no longer enforces. */
export function isStaleRules(status: number, body: unknown): boolean {
  return status === 412 && staleRulesFrom(body) !== undefined;
}

/** Detects FastAPI or ProblemDetails; returns [] for anything else (a stale-rules 412 included). */
export function issuesFromResponse(body: unknown): Issue[] {
  if (!isRecord(body)) return [];
  if (Array.isArray(body.detail)) return issuesFromFastApi(body);
  if (Array.isArray(body.validonce)) return issuesFromProblemDetails(body);
  return [];
}

/**
 * Dotted-path -> message map (first issue per path wins). Text comes from
 * `formatMessage`: the catalog, else (when `rules` is given) the default for
 * the rule's kind, else the key. Pass the same `rules` as `withRules` for
 * identical text.
 */
export function fieldErrorsFromIssues(
  issues: readonly Issue[],
  messages?: Catalog,
  rules?: RuleKinds,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of issues) {
    const name = issue.path.join(".");
    if (Object.hasOwn(out, name)) continue;
    out[name] = formatMessage(issue, messages, rules);
  }
  return out;
}
