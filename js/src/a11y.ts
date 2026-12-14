// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Accessibility helpers shared by every client: the ARIA attributes a field and
// its error element get, when an error is first shown, and what to announce
// when a rule changes which fields are required. Framework-neutral: no DOM and
// no framework imports. The DOM, React, Vue and Angular helpers build on it, so
// they behave the same way.

import type { RulesLike } from "./deps";
import {
  type RequiredGroup,
  type RequiredState,
  requiredFields,
} from "./evaluate";
import { type Catalog, formatStatus } from "./messages";
import type { Rule } from "./types";

/**
 * When a field's error first appears: after the user leaves the field or
 * submits (`"blur"`, the default), or as they type (`"input"`).
 */
export type Reveal = "blur" | "input";

export type Labels =
  | Readonly<Record<string, string>>
  | ((name: string) => string | undefined);

export interface A11yOptions {
  /** Default `"blur"`. */
  reveal?: Reveal;
  /**
   * Say "<label> is now required" in a status region when another field makes
   * a field required (and "no longer required" when it stops). Default true.
   */
  announceRequired?: boolean;
  /** Field labels for announcements. A missing label falls back to the name. */
  labels?: Labels;
  /** Catalog for the status text (`validonce.required_now` and so on). */
  messages?: Catalog;
  /** Prefix of generated error element ids. Default `"validonce-error"`. */
  idPrefix?: string;
  /**
   * Fields that are always required, such as the schema's own `required` list
   * (`requiredFromOpenApi`). They are marked from the start, merged into `required`, and
   * never announced, since they never change. Rule-based required state is unaffected.
   */
  required?: readonly string[];
}

/** What a client knows about one field, free of any framework. */
export interface FieldState {
  name: string;
  /** The field has an error and it should be shown now. */
  invalid: boolean;
  /** A rule requires the field for the current values. */
  required: boolean;
  /** The id of the element that holds this field's error text. */
  errorId: string;
  /** The error text while `invalid`, else undefined. */
  message: string | undefined;
}

/** Attributes for the control. Keys with no value are left out. */
export interface FieldAttributes {
  "aria-invalid"?: "true";
  "aria-required"?: "true";
  "aria-describedby"?: string;
  /** Styling hook for a visible required marker. */
  "data-validonce-required"?: "";
}

/** Attributes for the element that holds a field's error text. */
export interface ErrorAttributes {
  id: string;
  "aria-live": "polite";
}

/** Attributes for the one status region a form uses for announcements. */
export interface StatusAttributes {
  role: "status";
  "aria-live": "polite";
  "aria-atomic": "true";
}

/** The shape every framework helper returns. */
export interface A11yApi {
  /** Spread onto the control. */
  field(name: string): FieldAttributes;
  /** Spread onto the element that shows the field's error. */
  error(name: string): ErrorAttributes;
  /** Plain state, for component libraries that take `error` and `required`. */
  state(name: string): FieldState;
  /** The status region: spread `props`, render `text` inside. */
  status: { props: StatusAttributes; text: string };
  /** Fields required right now, sorted. */
  required: readonly string[];
  /** "Fill in one of these" rules, in rule order. */
  groups: readonly RequiredGroup[];
}

export const DEFAULT_ID_PREFIX = "validonce-error";

/** Inline style that hides an element visually but keeps it announced. */
export const visuallyHiddenStyle: Readonly<Record<string, string>> = {
  position: "absolute",
  width: "1px",
  height: "1px",
  margin: "-1px",
  padding: "0",
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
  border: "0",
};

/** The same style as CSS text, for `style=""` and `cssText`. */
export const visuallyHiddenCss =
  "position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0";

/** A stable, id-safe id for a field's error element. */
export function errorId(
  name: string,
  prefix: string = DEFAULT_ID_PREFIX,
): string {
  return `${prefix}-${name.replace(/[^A-Za-z0-9_-]/g, "-")}`;
}

/**
 * The control's attributes for a state.
 *
 * `aria-describedby` points at the error element only while the field is
 * invalid, so it never names an element that is not on the page. Pass
 * `describe: "always"` when the error element is always rendered.
 */
export function fieldA11y(
  state: Pick<FieldState, "invalid" | "required" | "errorId">,
  options?: { describe?: "invalid" | "always" },
): FieldAttributes {
  const out: FieldAttributes = {};
  if (state.invalid) out["aria-invalid"] = "true";
  if (state.required) {
    out["aria-required"] = "true";
    out["data-validonce-required"] = "";
  }
  if (state.invalid || options?.describe === "always") {
    out["aria-describedby"] = state.errorId;
  }
  return out;
}

/** The error element's attributes. Its text is announced when it appears. */
export function errorProps(id: string): ErrorAttributes {
  return { id, "aria-live": "polite" };
}

/** The status region's attributes. Hide it with `visuallyHiddenStyle`. */
export function statusProps(): StatusAttributes {
  return { role: "status", "aria-live": "polite", "aria-atomic": "true" };
}

/** Whether a field's error should be shown yet. */
export function revealed(
  reveal: Reveal | undefined,
  field: { touched?: boolean; submitted?: boolean },
): boolean {
  if (reveal === "input") return true;
  return field.touched === true || field.submitted === true;
}

function rulesOf(rules: RulesLike): readonly Rule[] {
  return Array.isArray(rules)
    ? (rules as readonly Rule[])
    : (rules as { rules: readonly Rule[] }).rules;
}

/** `requiredFields` for the client side, from an array or a rule set. */
export function requiredNow(
  rules: RulesLike,
  data: Record<string, unknown>,
): RequiredState {
  return requiredFields(rulesOf(rules), data, { side: "client" });
}

/**
 * `state` with the always-required names added to `required` (sorted, no duplicates).
 * Returns `state` itself when `always` is empty or adds nothing.
 */
/**
 * Fields whose requiredness a rule decides: the target of a `required_when`, and every
 * member of an `all_or_none`, `at_least_one_of` or `exactly_one_of`. Server-only rules
 * count too: the server still applies them.
 */
export function ruleControlledFields(rules: RulesLike): Set<string> {
  const out = new Set<string>();
  for (const rule of rulesOf(rules)) {
    if (rule.kind === "required_when") out.add(rule.field);
    else if (rule.kind !== "compare") for (const f of rule.fields) out.add(f);
  }
  return out;
}

/**
 * Adds always-required fields to a required state. A field a rule controls is left
 * out even when listed: some servers list every non-nullable field in the schema's
 * `required` (ASP.NET does for a non-nullable string), but a rule such as "company is
 * required when the plan is Pro" is what decides it.
 */
export function withAlwaysRequired(
  state: RequiredState,
  always: readonly string[] | undefined,
  controlled?: ReadonlySet<string>,
): RequiredState {
  if (always === undefined || always.length === 0) return state;
  const extra = controlled ? always.filter((f) => !controlled.has(f)) : always;
  const merged = [...new Set([...state.required, ...extra])].sort();
  if (merged.length === state.required.length) return state;
  return { ...state, required: merged };
}

/** Which fields became required, and which stopped, between two states. */
export function requiredChanges(
  previous: readonly string[],
  next: readonly string[],
): { added: string[]; removed: string[] } {
  const before = new Set(previous);
  const after = new Set(next);
  return {
    added: next.filter((f) => !before.has(f)),
    removed: previous.filter((f) => !after.has(f)),
  };
}

function labelOf(name: string, labels: Labels | undefined): string {
  if (labels === undefined) return name;
  const label =
    typeof labels === "function"
      ? labels(name)
      : Object.hasOwn(labels, name)
        ? labels[name]
        : undefined;
  return label === undefined || label === "" ? name : label;
}

/** The sentence(s) to announce for a change, or "" when nothing changed. */
export function requiredAnnouncement(
  changes: { added: readonly string[]; removed: readonly string[] },
  options?: Pick<A11yOptions, "labels" | "messages">,
): string {
  const parts: string[] = [];
  for (const name of changes.added) {
    parts.push(
      formatStatus(
        "validonce.required_now",
        { label: labelOf(name, options?.labels) },
        options?.messages,
      ),
    );
  }
  for (const name of changes.removed) {
    parts.push(
      formatStatus(
        "validonce.required_no_longer",
        { label: labelOf(name, options?.labels) },
        options?.messages,
      ),
    );
  }
  return parts.join(" ");
}

export interface RequiredTracker {
  /**
   * Recompute for new values. `announcement` is the text to put in the status
   * region: "" when nothing changed, on the first call, and when
   * `announceRequired` is off. `changed` names the field the user just edited;
   * it is left out of the announcement, since they are already on it.
   */
  update(
    data: Record<string, unknown>,
    changed?: string,
  ): { state: RequiredState; announcement: string };
  /** The last computed state. */
  current(): RequiredState;
  /** Swap the rules (after a stale-rules recovery). The next update announces nothing. */
  replaceRules(rules: RulesLike): void;
}

/**
 * Keeps the required state across changes and works out what to announce.
 * Every client uses one per form, so they announce the same things.
 */
export function createRequiredTracker(
  rules: RulesLike,
  options?: Pick<
    A11yOptions,
    "announceRequired" | "labels" | "messages" | "required"
  >,
): RequiredTracker {
  let active = rules;
  let last: RequiredState | undefined;
  return {
    update(data, changed) {
      const state = withAlwaysRequired(
        requiredNow(active, data),
        options?.required,
        ruleControlledFields(active),
      );
      let announcement = "";
      if (last !== undefined && options?.announceRequired !== false) {
        const changes = requiredChanges(last.required, state.required);
        announcement = requiredAnnouncement(
          {
            added: changes.added.filter((f) => f !== changed),
            removed: changes.removed.filter((f) => f !== changed),
          },
          options,
        );
      }
      last = state;
      return { state, announcement };
    },
    current() {
      return (
        last ??
        withAlwaysRequired({ required: [], groups: [] }, options?.required)
      );
    },
    replaceRules(next) {
      active = next;
      last = undefined;
    },
  };
}
