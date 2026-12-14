// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Accessible required state, error wiring and announcements for TanStack Form.
// There is no adapter for it: this short hook builds what `validonce/a11y` needs from
// TanStack's own state. Copy it into your app and adjust it.

import { useEffect, useMemo, useRef, useState } from "react";
import {
  type A11yApi,
  type A11yOptions,
  createRequiredTracker,
  errorId,
  errorProps,
  type FieldState,
  fieldA11y,
  requiredNow,
  revealed,
  statusProps,
  ruleControlledFields,
  withAlwaysRequired,
} from "validonce/a11y";
import type { RulesLike } from "validonce/deps";

/** The part of `form.state` the hook reads. */
interface FormSnapshot {
  values: Record<string, unknown>;
  submissionAttempts: number;
  fieldMeta: Record<string, { isBlurred: boolean; errors: unknown[] } | undefined>;
}

/** A validator error is a Standard Schema issue; a server error is already a string. */
function text(error: unknown): string | undefined {
  if (typeof error === "string") return error;
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : undefined;
}

/**
 * Use it with the form's state: `useA11y(rules, useStore(form.store, (s) => s), options)`.
 * Errors follow `options.reveal`: shown once the field has lost focus (TanStack's
 * `isBlurred`, set by `field.handleBlur`) or the form was submitted, then they update as the user
 * types. The server's 422 comes back through the form's validators, so it is shown after the
 * submit that made it.
 */
export function useA11y(rules: RulesLike, form: FormSnapshot, options?: A11yOptions): A11yApi {
  const { required, groups } = useMemo(
    () =>
      withAlwaysRequired(
        requiredNow(rules, form.values),
        options?.required,
        ruleControlledFields(rules),
      ),
    [rules, form.values, options?.required],
  );

  // The tracker works out what to announce when another field's change moves a field in or out
  // of "required". The text is cleared first so the same sentence is announced again.
  const tracker = useRef(createRequiredTracker(rules, options));
  const previous = useRef<Record<string, unknown>>(form.values);
  const [announced, setText] = useState("");
  useEffect(() => {
    const changed = Object.keys(form.values).find((k) => !Object.is(previous.current[k], form.values[k]));
    previous.current = form.values;
    const { announcement } = tracker.current.update(form.values, changed);
    if (announcement === "") return;
    setText("");
    setTimeout(() => setText(announcement), 50);
  }, [form.values]);

  const submitted = form.submissionAttempts > 0;

  function state(name: string): FieldState {
    const meta = form.fieldMeta[name];
    const error = text(meta?.errors[0]);
    const shown = error !== undefined && revealed(options?.reveal, { touched: meta?.isBlurred, submitted });
    return {
      name,
      invalid: shown,
      required: required.includes(name),
      errorId: errorId(name, options?.idPrefix),
      message: shown ? error : undefined,
    };
  }

  return {
    state,
    field: (name) => fieldA11y(state(name)),
    error: (name) => errorProps(errorId(name, options?.idPrefix)),
    status: { props: statusProps(), text: announced },
    required,
    groups,
  };
}
