// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { useEffect, useMemo, useRef, useState } from "react";
import { type UseFormReturn, useWatch } from "react-hook-form";
import {
  type A11yApi,
  type A11yOptions,
  createRequiredTracker,
  errorId,
  errorProps,
  type FieldState,
  fieldA11y,
  type RequiredTracker,
  type Reveal,
  requiredNow,
  revealed,
  statusProps,
} from "./a11y";
import { dependentFields, type RulesLike } from "./deps";
import { ruleFields } from "./fields";
import type { Rule } from "./types";

export { dependentFields };

/**
 * `register` options for one field: `{ deps: [...] }`, or `{}` when nothing
 * depends on it. Spread into `register`:
 *
 *   const deps = registerDeps(rules);
 *   <input {...register("plan", { ...deps("plan") })} />
 */
export function registerDeps<TName extends string = string>(
  rules: RulesLike,
): (name: TName) => { deps?: TName[] } {
  const map = dependentFields(rules);
  return (name) => {
    const d = Object.hasOwn(map, name) ? map[name] : undefined;
    // The rules come from the server, so their field names are the form's wire names.
    return d ? { deps: [...d] as TName[] } : {};
  };
}

// ---------------------------------------------------------------------------
// Accessibility: required state, error wiring, announcements.
// ---------------------------------------------------------------------------

/** Options for {@link useValidonceA11y}. */
export interface UseValidonceA11yOptions extends A11yOptions {
  /**
   * `"invalid"` (default) sets `aria-describedby` only while the field is
   * invalid; `"always"` sets it always, for an error element that is always rendered.
   */
  describe?: "invalid" | "always";
}

/**
 * The names the client-side rules read, sorted. `server_only` rules are left out,
 * so the form never watches a field only the server needs.
 */
export function watchedFields(rules: RulesLike): string[] {
  const list: readonly Rule[] = Array.isArray(rules)
    ? (rules as readonly Rule[])
    : (rules as { rules: readonly Rule[] }).rules;
  const out = new Set<string>();
  for (const rule of list) {
    if (rule.server_only === true) continue;
    for (const f of ruleFields(rule)) out.add(f);
  }
  return [...out].sort();
}

/**
 * The one field whose value differs between two watched value lists, or
 * undefined when none or several differ (a reset, or a setValue on many fields).
 */
export function changedField(
  names: readonly string[],
  previous: readonly unknown[],
  next: readonly unknown[],
): string | undefined {
  let found: string | undefined;
  for (let i = 0; i < names.length; i++) {
    if (Object.is(previous[i], next[i])) continue;
    if (found !== undefined) return undefined;
    found = names[i];
  }
  return found;
}

const ZWSP = "\u200B";

/**
 * The status text for a new announcement. A screen reader speaks a live region
 * only when its text changes, so when the new sentence equals the current one, a
 * zero-width space is toggled on the end to make the text differ. An empty
 * announcement keeps the current text.
 */
export function nextStatusText(current: string, announcement: string): string {
  if (announcement === "") return current;
  if (current.replace(ZWSP, "") === announcement) {
    return current.endsWith(ZWSP) ? announcement : announcement + ZWSP;
  }
  return announcement;
}

/** An error the way react-hook-form stores it: `{ type, message }`. */
export interface FormError {
  type?: string;
  message?: unknown;
}

/**
 * The {@link FieldState} for a field. Pure: the hook passes what it reads from
 * `formState`. An error is shown when its reveal rule says so, or when the
 * server set it (`type: "server"`).
 */
export function fieldStateOf(input: {
  name: string;
  required: boolean;
  error: FormError | undefined;
  touched: boolean | undefined;
  submitted: boolean;
  reveal?: Reveal;
  idPrefix?: string;
}): FieldState {
  const { error } = input;
  const shown =
    error !== undefined &&
    (error.type === "server" ||
      revealed(input.reveal, {
        touched: input.touched === true,
        submitted: input.submitted,
      }));
  return {
    name: input.name,
    invalid: shown,
    required: input.required,
    errorId: errorId(input.name, input.idPrefix),
    message:
      shown && typeof error?.message === "string" ? error.message : undefined,
  };
}

function at(tree: unknown, name: string): unknown {
  let node = tree;
  for (const key of name.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

/**
 * Accessible required state, error wiring and announcements for a
 * react-hook-form form, driven by the server's rules.
 *
 *   const form = useForm({ resolver: zodResolver(schema) });
 *   const a11y = useValidonceA11y(rules, form, { labels: { company: "Company" } });
 *   <input {...form.register("company")} {...a11y.field("company")} />
 *   <p {...a11y.error("company")}>{a11y.state("company").message}</p>
 *   <div {...a11y.status.props} style={visuallyHiddenStyle}>{a11y.status.text}</div>
 *
 * It watches only the fields the client-side rules read, so typing in another
 * field re-renders nothing extra. It reads `form.formState`, which subscribes
 * the component to `errors`, `touchedFields`, `isSubmitted` and `submitCount`.
 * It does not set a react-hook-form `mode`. Keep `shouldFocusError` on (the
 * default) so a failed submit focuses the first invalid control.
 *
 * Errors with `type: "server"` (set with `form.setError(name, { type: "server",
 * message })` after a 422) are shown at once.
 */
export function useValidonceA11y(
  rules: RulesLike,
  // biome-ignore lint/suspicious/noExplicitAny: the form's value type is the caller's
  form: UseFormReturn<any, any, any>,
  options?: UseValidonceA11yOptions,
): A11yApi {
  const names = useMemo(() => watchedFields(rules), [rules]);
  const values = useWatch({ control: form.control, name: names }) as unknown[];
  const { errors, touchedFields, isSubmitted, submitCount } = form.formState;

  const tracker = useRef<RequiredTracker | null>(null);
  const trackedRules = useRef(rules);
  const previous = useRef<unknown[] | undefined>(undefined);
  const [text, setText] = useState("");

  tracker.current ??= createRequiredTracker(rules, options);

  const data = useMemo(() => {
    const d: Record<string, unknown> = {};
    names.forEach((n, i) => {
      d[n] = values[i];
    });
    return d;
  }, [names, values]);

  // Required state is computed in render so a field's attributes are right on
  // the same render as the value that caused them. The tracker only works out
  // what to announce.
  const state = useMemo(() => requiredNow(rules, data), [rules, data]);

  useEffect(() => {
    const t = tracker.current;
    if (t === null) return;
    if (trackedRules.current !== rules) {
      trackedRules.current = rules;
      t.replaceRules(rules);
      previous.current = undefined;
    }
    const before = previous.current;
    if (
      before !== undefined &&
      names.every((_, i) => Object.is(before[i], values[i]))
    ) {
      return;
    }
    const changed =
      before === undefined ? undefined : changedField(names, before, values);
    previous.current = [...values];
    const { announcement } = t.update(data, changed);
    if (announcement !== "")
      setText((current) => nextStatusText(current, announcement));
  });

  const submitted = isSubmitted || submitCount > 0;
  const required = new Set(state.required);

  function stateOf(name: string): FieldState {
    return fieldStateOf({
      name,
      required: required.has(name),
      error: at(errors, name) as FormError | undefined,
      touched: at(touchedFields, name) as boolean | undefined,
      submitted,
      reveal: options?.reveal,
      idPrefix: options?.idPrefix,
    });
  }

  return {
    state: stateOf,
    field: (name) => fieldA11y(stateOf(name), { describe: options?.describe }),
    error: (name) => errorProps(errorId(name, options?.idPrefix)),
    status: { props: statusProps(), text },
    required: state.required,
    groups: state.groups,
  };
}
