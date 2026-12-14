// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import * as i0 from "@angular/core";
import {
  type AfterContentInit,
  DOCUMENT,
  ElementRef,
  inject,
  type OnDestroy,
  type OnInit,
  signal,
  type ɵɵDirectiveDeclaration,
  type ɵɵFactoryDeclaration,
  ɵɵngDeclareDirective,
  ɵɵngDeclareFactory,
} from "@angular/core";
import {
  type AbstractControl,
  type FormGroup,
  FormGroupDirective,
  FormResetEvent,
  FormSubmittedEvent,
  NgControl,
  type ValidationErrors,
  type ValidatorFn,
} from "@angular/forms";
import {
  type A11yOptions,
  createRequiredTracker,
  errorId,
  revealed,
  visuallyHiddenCss,
} from "./a11y";
import type { RulesLike } from "./deps";
import { evaluate } from "./evaluate";
import { ruleFields } from "./fields";
import { formatMessage } from "./messages";
import type { Rule } from "./types";

export interface GroupValidatorOptions {
  /**
   * Message catalog: rule message key -> text. `{name}` placeholders are
   * replaced from the issue params. A key with no entry gets the default text
   * for its rule kind (see `validonce/messages`), as `withRules` does.
   */
  messages?: Record<string, string>;
}

/** The error object set on the control an issue points at. */
export interface ValidonceControlError {
  ruleId: string;
  key: string;
  params: Record<string, unknown>;
  message: string;
}

function withoutValidonce(
  errors: ValidationErrors | null,
): ValidationErrors | null {
  if (errors === null || !("validonce" in errors)) return errors;
  const { validonce: _removed, ...rest } = errors;
  return Object.keys(rest).length === 0 ? null : rest;
}

/**
 * A `ValidatorFn` for a `FormGroup` (Reactive Forms) that evaluates validonce
 * rules (client side: `server_only` rules are skipped) against
 * `group.getRawValue()`.
 *
 * - Each issue sets `{ validonce: { ruleId, key, params, message } }` on the
 *   control at the issue's path (`group.get(path)`); other errors on that
 *   control are kept. When the issue no longer applies, only the `validonce`
 *   error is removed. If one control has several issues, the first wins.
 *   Paths with no control are ignored.
 * - The group's own error is `{ validonce: Issue[] }`, or `null` with no issues.
 * - The rules see the wire form of the value. Dates must be ISO strings
 *   (`YYYY-MM-DD`), which `<input type="date">` produces; an empty input is
 *   `""`, which counts as blank.
 * - For a nested group, put a validator on that group with that object's own
 *   rules; its issues are paths inside that group.
 *
 * Use one validator instance per group (it remembers which controls it marked).
 */
export function validonceGroupValidator(
  rules:
    | readonly Rule[]
    | { readonly rules: readonly Rule[] }
    | (() => readonly Rule[] | { readonly rules: readonly Rule[] }),
  options?: GroupValidatorOptions,
): ValidatorFn {
  // Read on every run, so a LiveRules, a signal or a function can change the rules; call
  // group.updateValueAndValidity() after a change to re-check (subscribe to a LiveRules for that).
  const current = (): readonly Rule[] => {
    const r = typeof rules === "function" ? rules() : rules;
    return Array.isArray(r)
      ? (r as readonly Rule[])
      : (r as { readonly rules: readonly Rule[] }).rules;
  };
  const marked = new Set<AbstractControl>();
  return (control: AbstractControl): ValidationErrors | null => {
    const group = control as FormGroup;
    if (typeof group.getRawValue !== "function") return null;
    const value: unknown = group.getRawValue();
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return null;
    const list = current();
    const issues = evaluate(list, value as Record<string, unknown>, {
      side: "client",
    });
    const now = new Map<AbstractControl, ValidonceControlError>();
    for (const issue of issues) {
      const target = group.get(issue.path);
      if (target === null || target === group || now.has(target)) continue;
      now.set(target, {
        ruleId: issue.ruleId,
        key: issue.key,
        params: issue.params,
        message: formatMessage(issue, options?.messages, list),
      });
    }
    for (const c of marked) {
      if (!now.has(c)) {
        c.setErrors(withoutValidonce(c.errors), { emitEvent: false });
        marked.delete(c);
      }
    }
    for (const [c, err] of now) {
      c.setErrors(
        { ...(c.errors ?? {}), validonce: err },
        { emitEvent: false },
      );
      marked.add(c);
    }
    return issues.length > 0 ? { validonce: issues } : null;
  };
}

// ---------------------------------------------------------------------------
// Accessibility directives
// ---------------------------------------------------------------------------
//
// `<form [formGroup]="form" [validonceForm]="rules">`, `<input formControlName="company" validonceField>`
// and `<p validonceError="company">` give a Reactive Form the required state, error timing, error
// wiring, status announcements and focus every validonce client has.
//
// This package is built with esbuild, not the Angular compiler, so the directives carry no
// decorators. They ship in Angular's partial-compilation format, written by hand: static `ɵfac` and
// `ɵdir` made with `ɵɵngDeclareFactory` and `ɵɵngDeclareDirective`, the same shape published Angular
// libraries use. The Angular CLI links them when an app is built (AOT), and the JIT compiler handles
// them in tests (`import "@angular/compiler"`).

// The partial declarations below are object literals passed straight to `ɵɵngDeclareFactory` and
// `ɵɵngDeclareDirective`, because the Angular linker reads them statically. They are cast with
// `as never`: the facade types leave out `minVersion`, which the linker and the JIT path require.
// `deps: []` means "construct with no arguments"; the constructors read what they need with `inject()`.

/** Options for `[validonceForm]`. */
export interface ValidonceA11yOptions extends A11yOptions {
  /** Focus the first invalid control after a failed submit. Default true. */
  focusOnInvalidSubmit?: boolean;
}

/**
 * The control error key a server error is stored under. After a 422, call
 * `control.setErrors({ server: "Company is required" })` (text, or `{ message }`): the field shows it
 * at once. The next edit clears it, as Angular does for any `setErrors`.
 */
export const SERVER_ERROR_KEY = "server";

/**
 * The text of the first error that has one: `server`, `validonce` (from
 * `validonceGroupValidator`), or any error whose value is a string or an object with a string
 * `message`. Undefined when none has text.
 */
export function controlErrorMessage(
  errors: ValidationErrors | null | undefined,
): string | undefined {
  if (!errors) return undefined;
  const text = (v: unknown): string | undefined => {
    if (typeof v === "string") return v === "" ? undefined : v;
    if (typeof v === "object" && v !== null) {
      const m = (v as { message?: unknown }).message;
      if (typeof m === "string" && m !== "") return m;
    }
    return undefined;
  };
  const server = text(errors[SERVER_ERROR_KEY]);
  if (server !== undefined) return server;
  for (const value of Object.values(errors)) {
    const t = text(value);
    if (t !== undefined) return t;
  }
  return undefined;
}

function rawPath(data: unknown, path: string): unknown {
  let cur = data;
  for (const part of path.split(".")) {
    if (typeof cur !== "object" || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function rulesArray(rules: RulesLike): readonly Rule[] {
  return Array.isArray(rules)
    ? (rules as readonly Rule[])
    : (rules as { rules: readonly Rule[] }).rules;
}

/**
 * `form[validonceForm]`: put it on the element that has `[formGroup]`.
 *
 * - `[validonceForm]` takes the rules (an array or a rule set); `[validonceOptions]` takes
 *   {@link ValidonceA11yOptions}.
 * - One required tracker per form. The required state of each field updates as values change
 *   (`requiredNames`), and the status region says "Company is now required." when another field's
 *   change makes a field required, or no longer required.
 * - The status region is the visually hidden element with `role="status"` that this directive adds
 *   to the form, or the form's own `[data-validonce-status]` element if it has one.
 * - After a failed submit, the first invalid control in document order gets focus.
 *
 * `exportAs: "validonceForm"` gives templates `focusFirstInvalid()`, for use after a server error.
 */
export class ValidonceFormDirective implements OnInit, OnDestroy {
  private readonly group = inject(FormGroupDirective, { self: true });
  private readonly host =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly doc = inject(DOCUMENT, { optional: true });
  private current: RulesLike = [];
  private ready = false;
  private tracker: ReturnType<typeof createRequiredTracker> | undefined;
  private watched: string[] = [];
  private before = new Map<string, string>();
  private readonly cleanup: Array<() => void> = [];
  private readonly fields = new Set<ValidonceFieldDirective>();
  private region: HTMLElement | undefined;
  private regionCreated = false;
  private ticket = 0;

  /** Options. Read when the form starts; changing them later has no effect. */
  options: ValidonceA11yOptions = {};

  /** The names of the fields the rules require for the current values. */
  readonly requiredNames = signal<ReadonlySet<string>>(new Set());
  /** True after a submit attempt, until the form is reset. */
  readonly submitted = signal(false);

  /** The rules. Setting new ones (after a stale-rules recovery) re-checks without announcing. */
  get rules(): RulesLike {
    return this.current;
  }
  set rules(next: RulesLike) {
    this.current = next;
    if (this.ready && this.tracker) {
      this.tracker.replaceRules(next);
      this.watched = this.clientFields();
      this.before = new Map();
      this.recompute();
    }
  }

  ngOnInit(): void {
    const form = this.group.form;
    this.tracker = createRequiredTracker(this.current, this.options);
    this.watched = this.clientFields();
    this.region = this.findRegion();
    this.ready = true;
    this.recompute();
    const values = form.valueChanges.subscribe(() => this.recompute());
    const events = form.events.subscribe((e) => {
      if (e instanceof FormSubmittedEvent) {
        this.submitted.set(true);
        if (this.options.focusOnInvalidSubmit !== false && form.invalid) {
          this.focusFirstInvalid();
        }
      } else if (e instanceof FormResetEvent) {
        this.submitted.set(false);
      }
    });
    this.cleanup.push(
      () => values.unsubscribe(),
      () => events.unsubscribe(),
    );
  }

  ngOnDestroy(): void {
    for (const fn of this.cleanup) fn();
    this.cleanup.length = 0;
    this.ticket++;
    if (this.regionCreated) this.region?.remove();
  }

  /** Focus the first invalid control in document order. */
  focusFirstInvalid(): void {
    const invalid = [...this.fields].filter((f) => f.control.invalid);
    invalid.sort((a, b) =>
      a.element.compareDocumentPosition(b.element) &
      Node.DOCUMENT_POSITION_FOLLOWING
        ? -1
        : 1,
    );
    invalid[0]?.element.focus();
  }

  /** @internal Used by `[validonceField]`. */
  register(field: ValidonceFieldDirective): () => void {
    this.fields.add(field);
    return () => {
      this.fields.delete(field);
    };
  }

  /** @internal Used by `[validonceError]`. */
  fieldNamed(name: string): ValidonceFieldDirective | undefined {
    for (const f of this.fields) if (f.name === name) return f;
    return undefined;
  }

  private clientFields(): string[] {
    const out = new Set<string>();
    for (const r of rulesArray(this.current)) {
      if (r.server_only) continue;
      for (const f of ruleFields(r)) out.add(f);
    }
    return [...out];
  }

  private recompute(): void {
    const tracker = this.tracker;
    if (!tracker) return;
    const data = this.group.form.getRawValue() as Record<string, unknown>;
    const now = new Map<string, string>();
    for (const f of this.watched) {
      now.set(f, JSON.stringify(rawPath(data, f)) ?? "");
    }
    const changed = [...now].filter(([f, v]) => this.before.get(f) !== v);
    this.before = now;
    const { state, announcement } = tracker.update(
      data,
      changed.length === 1 ? changed[0]?.[0] : undefined,
    );
    this.requiredNames.set(new Set(state.required));
    if (announcement !== "") this.announce(announcement);
  }

  private announce(text: string): void {
    const region = this.region;
    if (!region) return;
    const mine = ++this.ticket;
    // Clear first and write on a later tick: the same sentence twice is two DOM changes.
    region.textContent = "";
    void Promise.resolve().then(() => {
      if (mine === this.ticket) region.textContent = text;
    });
  }

  private findRegion(): HTMLElement | undefined {
    const existing = this.host.querySelector<HTMLElement>(
      "[data-validonce-status]",
    );
    const el = existing ?? this.doc?.createElement("div");
    if (!el) return undefined;
    if (!el.hasAttribute("role")) el.setAttribute("role", "status");
    if (!el.hasAttribute("aria-live")) el.setAttribute("aria-live", "polite");
    if (!el.hasAttribute("aria-atomic")) el.setAttribute("aria-atomic", "true");
    if (!existing) {
      el.setAttribute("data-validonce-status", "");
      el.style.cssText = visuallyHiddenCss;
      this.host.append(el);
      this.regionCreated = true;
    }
    return el;
  }

  static ɵfac: ɵɵFactoryDeclaration<ValidonceFormDirective, never> =
    ɵɵngDeclareFactory({
      minVersion: "12.0.0",
      version: "21.0.0",
      ngImport: i0,
      type: ValidonceFormDirective,
      deps: [],
      target: i0.ɵɵFactoryTarget.Directive,
    } as never) as never;
  static ɵdir: ɵɵDirectiveDeclaration<
    ValidonceFormDirective,
    "form[validonceForm]",
    ["validonceForm"],
    {
      rules: { alias: "validonceForm"; required: true };
      options: { alias: "validonceOptions"; required: false };
    },
    // biome-ignore lint/complexity/noBannedTypes: Angular's declaration type for "no outputs"
    {},
    never,
    never,
    true,
    never
  > = ɵɵngDeclareDirective({
    minVersion: "14.0.0",
    version: "21.0.0",
    ngImport: i0,
    isStandalone: true,
    type: ValidonceFormDirective,
    selector: "form[validonceForm]",
    inputs: {
      rules: {
        classPropertyName: "rules",
        publicName: "validonceForm",
        isSignal: false,
        isRequired: true,
        transformFunction: null,
      },
      options: {
        classPropertyName: "options",
        publicName: "validonceOptions",
        isSignal: false,
        isRequired: false,
        transformFunction: null,
      },
    },
    exportAs: ["validonceForm"],
  } as never) as never;
}

/**
 * `[validonceField]`: put it on a control that has `formControlName` (or `formControl`/`ngModel`)
 * inside a `form[validonceForm]`. Sets `aria-required` and `data-validonce-required` while a rule
 * requires the field (the native `required` attribute is not set), and `aria-invalid` and
 * `aria-describedby` while the field has an error that should be shown: once the control is
 * touched or the form was submitted (or at once with `reveal: "input"`), and always for a
 * `server` error (see {@link SERVER_ERROR_KEY}).
 *
 * The field's name comes from `formControlName` (a nested name is joined with dots, as the rules
 * write it). Give `validonceField="name"` to override it.
 */
export class ValidonceFieldDirective
  implements OnInit, AfterContentInit, OnDestroy
{
  /** @internal */
  readonly control = inject(NgControl, { self: true });
  private readonly form = inject(ValidonceFormDirective, { optional: true });
  /** @internal */
  readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private unregister: (() => void) | undefined;
  private stop: (() => void) | undefined;
  private readonly changes = signal(0);

  /** The field name, when `formControlName` does not give it. */
  fieldName = "";

  /** The name the rules use for this field. */
  get name(): string {
    if (this.fieldName !== "") return this.fieldName;
    const path = this.control.path;
    return path ? path.join(".") : String(this.control.name ?? "");
  }

  ngOnInit(): void {
    this.unregister = this.form?.register(this);
  }

  // The control is set by `formControlName` during change detection, which can be after this
  // directive's own `ngOnInit`, so the subscription waits until the content is initialised.
  ngAfterContentInit(): void {
    // Any control event (touched, value, status, a `setErrors` with events) schedules a check, so the
    // host bindings below update even with no zone.
    const sub = this.control.control?.events.subscribe(() =>
      this.changes.update((n) => n + 1),
    );
    this.stop = () => sub?.unsubscribe();
  }

  ngOnDestroy(): void {
    this.unregister?.();
    this.stop?.();
  }

  /** The error text to show, or undefined (nothing to show yet, or no error). */
  get message(): string | undefined {
    return this.shown ? controlErrorMessage(this.control.errors) : undefined;
  }

  /** The control has an error and it should be shown now. */
  get shown(): boolean {
    this.changes();
    const control = this.control.control;
    if (!control?.invalid) return false;
    if (this.control.errors?.[SERVER_ERROR_KEY] !== undefined) return true;
    return revealed(this.form?.options.reveal, {
      touched: control.touched,
      submitted: this.form?.submitted() ?? false,
    });
  }

  /** @internal host binding */
  get ariaInvalid(): "true" | null {
    return this.shown ? "true" : null;
  }
  /** @internal host binding */
  get ariaRequired(): "true" | null {
    return this.required ? "true" : null;
  }
  /** @internal host binding */
  get dataRequired(): "" | null {
    return this.required ? "" : null;
  }
  /** @internal host binding */
  get describedBy(): string | null {
    return this.shown ? errorId(this.name, this.form?.options.idPrefix) : null;
  }
  private get required(): boolean {
    return this.form?.requiredNames().has(this.name) ?? false;
  }

  static ɵfac: ɵɵFactoryDeclaration<ValidonceFieldDirective, never> =
    ɵɵngDeclareFactory({
      minVersion: "12.0.0",
      version: "21.0.0",
      ngImport: i0,
      type: ValidonceFieldDirective,
      deps: [],
      target: i0.ɵɵFactoryTarget.Directive,
    } as never) as never;
  static ɵdir: ɵɵDirectiveDeclaration<
    ValidonceFieldDirective,
    "[validonceField]",
    ["validonceField"],
    { fieldName: { alias: "validonceField"; required: false } },
    // biome-ignore lint/complexity/noBannedTypes: Angular's declaration type for "no outputs"
    {},
    never,
    never,
    true,
    never
  > = ɵɵngDeclareDirective({
    minVersion: "14.0.0",
    version: "21.0.0",
    ngImport: i0,
    isStandalone: true,
    type: ValidonceFieldDirective,
    selector: "[validonceField]",
    inputs: {
      fieldName: {
        classPropertyName: "fieldName",
        publicName: "validonceField",
        isSignal: false,
        isRequired: false,
        transformFunction: null,
      },
    },
    host: {
      properties: {
        "attr.aria-invalid": "ariaInvalid",
        "attr.aria-required": "ariaRequired",
        "attr.data-validonce-required": "dataRequired",
        "attr.aria-describedby": "describedBy",
      },
    },
    exportAs: ["validonceField"],
  } as never) as never;
}

/**
 * `[validonceError]="name"`: put it on the element that shows a field's error. Sets its `id` (the
 * one `[validonceField]` points `aria-describedby` at) and `aria-live="polite"`. Export it to get
 * the text:
 *
 *   <p validonceError="company" #err="validonceError" [hidden]="!err.message">{{ err.message }}</p>
 */
export class ValidonceErrorDirective {
  private readonly form = inject(ValidonceFormDirective, { optional: true });

  /** The field name. */
  fieldName = "";

  /** @internal host binding */
  get elementId(): string {
    return errorId(this.fieldName, this.form?.options.idPrefix);
  }

  /** The text to show now: the field's error once it is revealed, else "". */
  get message(): string {
    return this.form?.fieldNamed(this.fieldName)?.message ?? "";
  }

  static ɵfac: ɵɵFactoryDeclaration<ValidonceErrorDirective, never> =
    ɵɵngDeclareFactory({
      minVersion: "12.0.0",
      version: "21.0.0",
      ngImport: i0,
      type: ValidonceErrorDirective,
      deps: [],
      target: i0.ɵɵFactoryTarget.Directive,
    } as never) as never;
  static ɵdir: ɵɵDirectiveDeclaration<
    ValidonceErrorDirective,
    "[validonceError]",
    ["validonceError"],
    { fieldName: { alias: "validonceError"; required: true } },
    // biome-ignore lint/complexity/noBannedTypes: Angular's declaration type for "no outputs"
    {},
    never,
    never,
    true,
    never
  > = ɵɵngDeclareDirective({
    minVersion: "14.0.0",
    version: "21.0.0",
    ngImport: i0,
    isStandalone: true,
    type: ValidonceErrorDirective,
    selector: "[validonceError]",
    inputs: {
      fieldName: {
        classPropertyName: "fieldName",
        publicName: "validonceError",
        isSignal: false,
        isRequired: true,
        transformFunction: null,
      },
    },
    host: {
      attributes: { "aria-live": "polite" },
      properties: { id: "elementId" },
    },
    exportAs: ["validonceError"],
  } as never) as never;
}

/** The three directives, for a component's `imports`. */
export const VALIDONCE_DIRECTIVES = [
  ValidonceFormDirective,
  ValidonceFieldDirective,
  ValidonceErrorDirective,
] as const;
