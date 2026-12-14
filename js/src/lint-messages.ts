// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { type Catalog, defaultMessages } from "./messages";
import type { Rule } from "./types";

/** One finding of {@link lintMessages}. Always a warning: the rules still work. */
export interface MessageProblem {
  severity: "warning";
  /**
   * `message_missing`: the catalog has no entry for the rule's message key, so the
   * generic per-kind default shows.
   * `message_generic`: the catalog has an entry, but it is generic or too short to tell
   * the user how to fix the problem (WCAG 3.3.3, Error Suggestion).
   */
  code: "message_missing" | "message_generic";
  ruleId: string;
  /** The rule's message key. */
  key: string;
  /** A plain sentence a developer can act on. */
  message: string;
}

/**
 * Catalog texts that are generic whatever the wording around them. Compared after
 * normalising (trim, lower-case, trailing punctuation dropped), together with every
 * value of `defaultMessages`.
 */
const GENERIC_TEXTS: readonly string[] = [
  "invalid",
  "invalid value",
  "invalid input",
  "error",
  "required",
  "this field is required",
  "this value is not allowed here",
  "not allowed",
];

const TRAILING = new Set([".", "!", "?", ",", ";", ":", "…"]);

// Trim, lower-case and drop trailing punctuation and spaces. A loop, not a
// regular expression anchored at the end, so long input stays linear.
function normalise(text: string): string {
  const chars = Array.from(text.trim().toLowerCase());
  let end = chars.length;
  while (end > 0) {
    const c = chars[end - 1] as string;
    if (!TRAILING.has(c) && c.trim() !== "") break;
    end--;
  }
  return chars.slice(0, end).join("");
}

// Built on first use, not at import: messages.ts re-exports this module, so
// `defaultMessages` may not be initialised yet while the modules load.
function genericTexts(): ReadonlySet<string> {
  return new Set([
    ...GENERIC_TEXTS,
    ...Object.values(defaultMessages).map(normalise),
  ]);
}

// Scripts written without spaces between words: Han, Hiragana, Katakana, Hangul, Thai.
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;

function wordCount(text: string): number {
  return text.split(/\s+/u).filter((w) => w !== "").length;
}

// A short message is only judged by word count when words are space-delimited.
function tooShort(text: string): boolean {
  return !UNSPACED.test(text) && wordCount(text) < 3;
}

/**
 * Flags rules whose users will see a missing or generic error message. Pure and
 * deterministic; reads only `rules` and `catalog`.
 *
 * For each rule (server-only rules included, since the server's message reaches the user
 * too), at most one problem per code, in rule order:
 *
 * - `message_missing`: a `catalog` was given and has no own property named
 *   `rule.message.key` (or its value is not a string), so the generic default for the
 *   rule's kind shows. With no `catalog` this code is never reported.
 * - `message_generic`: the catalog has a text for the key and, after trimming,
 *   lower-casing and dropping trailing punctuation (`. ! ? , ; :` and `…`) and whitespace,
 *   that text equals a value of `defaultMessages`, or one of: "invalid", "invalid value",
 *   "invalid input", "error", "required", "this field is required",
 *   "this value is not allowed here", "not allowed"; or it has fewer than three words
 *   (split on whitespace; this test is skipped for text containing Han, Hiragana,
 *   Katakana, Hangul or Thai characters, which are not space-delimited). Nothing else is
 *   judged. The generic-text list is English: texts in other languages are checked
 *   only against `defaultMessages` values and, when space-delimited, the word count.
 *
 * @param rules The rules to check (a `RuleSet`'s `rules`).
 * @param catalog Message catalog (key to text), as passed to `formatMessage`.
 */
export function lintMessages(
  rules: readonly Rule[],
  catalog?: Catalog,
): MessageProblem[] {
  const problems: MessageProblem[] = [];
  if (catalog === undefined) return problems;
  const generic = genericTexts();
  for (const rule of rules) {
    const key = rule.message.key;
    const text = Object.hasOwn(catalog, key) ? catalog[key] : undefined;
    if (typeof text !== "string") {
      problems.push({
        severity: "warning",
        code: "message_missing",
        ruleId: rule.id,
        key,
        message: `Rule "${rule.id}": the catalog has no text for "${key}", so users will see the generic default. Add a message that says how to fix the problem.`,
      });
    } else if (generic.has(normalise(text)) || tooShort(text)) {
      problems.push({
        severity: "warning",
        code: "message_generic",
        ruleId: rule.id,
        key,
        message: `Rule "${rule.id}": the text for "${key}" ("${text}") is generic or too short. Say what is wrong and how to fix it.`,
      });
    }
  }
  return problems;
}
