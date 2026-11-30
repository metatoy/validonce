// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Lines of pretty-printed text, each optionally tagged with a rule id, and the matching of rule ids
// to lines of a backend's source.

export interface Line {
  text: string;
  /** The rule id this line belongs to. */
  tag?: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isPrim = (v: unknown) => v === null || typeof v !== "object";

/**
 * Pretty-print JSON as lines. Arrays of plain values stay on one line. `tagOf` names the rule an
 * object belongs to; every line inside that object carries the tag.
 */
export function prettyLines(value: unknown, tagOf: (o: Obj) => string | undefined): Line[] {
  const out: Line[] = [];
  const walk = (v: unknown, depth: number, prefix: string, comma: string, tag?: string) => {
    const pad = "  ".repeat(depth);
    if (Array.isArray(v)) {
      if (v.every(isPrim)) {
        out.push({ text: `${pad}${prefix}[${v.map((x) => JSON.stringify(x)).join(", ")}]${comma}`, tag });
        return;
      }
      out.push({ text: `${pad}${prefix}[`, tag });
      v.forEach((x, i) => {
        walk(x, depth + 1, "", i < v.length - 1 ? "," : "", tag);
      });
      out.push({ text: `${pad}]${comma}`, tag });
    } else if (isObj(v)) {
      const t = tagOf(v) ?? tag;
      const entries = Object.entries(v);
      if (entries.length === 0) {
        out.push({ text: `${pad}${prefix}{}${comma}`, tag: t });
        return;
      }
      out.push({ text: `${pad}${prefix}{`, tag: t });
      entries.forEach(([k, x], i) => {
        walk(x, depth + 1, `${JSON.stringify(k)}: `, i < entries.length - 1 ? "," : "", t);
      });
      out.push({ text: `${pad}}${comma}`, tag: t });
    } else {
      out.push({ text: `${pad}${prefix}${JSON.stringify(v)}${comma}`, tag });
    }
  };
  walk(value, 0, "", "");
  return out;
}

/** The rule id carried by an x-validonce rule, a 422 issue, or a FastAPI detail entry. */
export function ruleIdOf(o: Obj): string | undefined {
  const ctx = isObj(o.ctx) ? o.ctx : undefined;
  for (const c of [o.ruleId, o.rule, o.id, ctx?.ruleId, ctx?.rule_id]) {
    if (typeof c === "string" && c.startsWith("Contact.")) return c;
    if (typeof c === "string" && c.startsWith("k8s.")) return c;
  }
  return undefined;
}

export type Kind = "at_least_one_of" | "all_or_none" | "required_when" | "compare";
export const KINDS: readonly Kind[] = ["at_least_one_of", "all_or_none", "required_when", "compare"];

// How each kind appears in the sources (names differ per language: AtLeastOneOf, at_least_one_of,
// atLeastOneOf; the rule that requires a field; a comparison).
const STARTS: Record<Kind, RegExp> = {
  at_least_one_of: /at_?least_?one_?of/i,
  all_or_none: /all_?or_?none/i,
  required_when: /require/i,
  compare: /compare|\bCmp\(|\.ge\(/i,
};

const depthDelta = (s: string) => {
  let d = 0;
  for (const ch of s.replace(/"(?:[^"\\]|\\.)*"/g, "")) {
    if (ch === "(" || ch === "{" || ch === "[") d++;
    else if (ch === ")" || ch === "}" || ch === "]") d--;
  }
  return d;
};

/**
 * Line ranges (inclusive) of each rule in a backend's source. The Kubernetes snippet is YAML with one
 * `- rule:` block per rule, in contract order; the others are matched by the rule's call and extended
 * to the closing bracket.
 */
export function ruleRanges(backend: string, code: string): Partial<Record<Kind, [number, number]>> {
  const lines = code.split("\n");
  const out: Partial<Record<Kind, [number, number]>> = {};
  if (backend === "k8s") {
    const starts = lines.flatMap((l, i) => (/^\s*- rule:/.test(l) ? [i] : []));
    starts.forEach((s, n) => {
      const kind = KINDS[n];
      if (kind) out[kind] = [s, (starts[n + 1] ?? lines.length) - 1];
    });
    return out;
  }
  const body = lines.map((l) => l.replace(/(\/\/|#).*$/, ""));
  for (const kind of KINDS) {
    // A rule's call line: matches its name and is not the model/field declaration.
    const start = body.findIndex(
      (l, i) =>
        STARTS[kind].test(l) &&
        /\(/.test(l) &&
        !/^\s*(class|public|record|def)\b/.test(l) &&
        !Object.values(out).some((r) => r && i >= r[0] && i <= r[1]),
    );
    if (start < 0) continue;
    let depth = 0;
    let end = start;
    for (let i = start; i < body.length; i++) {
      depth += depthDelta(body[i] as string);
      end = i;
      if (depth <= 0) break;
    }
    out[kind] = [start, end];
  }
  return out;
}

// ---------------------------------------------------------------------------
// The compact x-validonce view: one rule per one or two lines
// ---------------------------------------------------------------------------

/** Inline JSON with spaces: `{ "a": 1, "b": ["x", "y"] }`. */
function inline(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(inline).join(", ")}]`;
  if (isObj(v)) {
    const parts = Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${inline(x)}`);
    return parts.length ? `{ ${parts.join(", ")} }` : "{}";
  }
  return JSON.stringify(v);
}

/**
 * `"Contact": { "x-validonce": { "version": 1, "rules": [ ... ]}}` with each rule packed onto as few
 * lines as fit `width` characters, every line tagged with the rule's id.
 */
export function compactRulesLines(rules: { version: number; rules: Record<string, unknown>[] }, width = 88): Line[] {
  const out: Line[] = [
    { text: '"Contact": { "x-validonce": { "version": ' + `${rules.version}, "rules": [` },
  ];
  rules.rules.forEach((rule, i) => {
    const tag = ruleIdOf(rule);
    const tokens = Object.entries(rule).map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`);
    const last = i === rules.rules.length - 1;
    let current = "  { ";
    const rows: string[] = [];
    tokens.forEach((t, n) => {
      const piece = n < tokens.length - 1 ? `${t}, ` : t;
      if (current.trim().length > 1 && (current + piece).length > width) {
        rows.push(current.trimEnd());
        current = "    ";
      }
      current += piece;
    });
    rows.push(`${current} }${last ? "" : ","}`);
    for (const text of rows) out.push({ text, tag });
  });
  out.push({ text: "]}}" });
  return out;
}

// ---------------------------------------------------------------------------
// The tab-vs-server diff: only the rules that differ, only the keys that changed
// ---------------------------------------------------------------------------

export interface DiffLine {
  text: string;
  /** "old": only the tab has it; "new": only the server has it; "same": context. */
  change: "old" | "new" | "same";
}

/**
 * The rules that differ between the tab's rule set and the server's, matched by id. A changed rule
 * shows its id, then each changed key twice (the tab's value, struck, and the server's). A rule only
 * one side has shows whole.
 */
export function ruleDiff(
  tab: { rules: Record<string, unknown>[] },
  server: { rules: Record<string, unknown>[] },
): DiffLine[] {
  const out: DiffLine[] = [];
  const byId = (list: Record<string, unknown>[]) => new Map(list.map((r) => [String(r.id), r]));
  const mine = byId(tab.rules);
  const theirs = byId(server.rules);
  for (const [id, s] of theirs) {
    const t = mine.get(id);
    if (!t) {
      out.push({ text: `{ ${inline(s).slice(2)}`, change: "new" });
      continue;
    }
    if (inline(t) === inline(s)) continue;
    out.push({ text: `{ "id": ${JSON.stringify(id)},`, change: "same" });
    const keys = [...new Set([...Object.keys(t), ...Object.keys(s)])].filter((k) => k !== "id");
    for (const k of keys) {
      const a = k in t ? `  ${JSON.stringify(k)}: ${inline(t[k])}` : undefined;
      const b = k in s ? `  ${JSON.stringify(k)}: ${inline(s[k])}` : undefined;
      if (a === b) continue;
      if (a) out.push({ text: a, change: "old" });
      if (b) out.push({ text: b, change: "new" });
    }
    out.push({ text: "}", change: "same" });
  }
  for (const [id, t] of mine) {
    if (!theirs.has(id)) out.push({ text: `{ ${inline(t).slice(2)}`, change: "old" });
  }
  return out;
}
