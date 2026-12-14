// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Browser-native form validation from validonce rules: plain HTML forms, Lit, Stencil and
// any other web-component stack. No framework, no runtime dependencies.

import {
  createRequiredTracker,
  errorId,
  type Labels,
  type Reveal,
  statusProps,
  visuallyHiddenCss,
} from "./a11y";
import { dependentFields } from "./deps";
import { evaluate } from "./evaluate";
import { isLiveRules } from "./live";
import type { Catalog } from "./messages";
import { fieldErrorsFromIssues, issuesFromResponse } from "./server-errors";
import type { Rule } from "./types";

export type RulesInput = readonly Rule[] | { readonly rules: readonly Rule[] };

export interface AttachOptions {
  /** Message catalog: rule message key -> text, with `{param}` placeholders. */
  messages?: Catalog;
  /**
   * Call `form.reportValidity()` when a submit is blocked (default true). The text is
   * rendered into the linked error element either way.
   */
  reportValidity?: boolean;
  /**
   * When a field's error first shows: `"blur"` (default) after the user leaves the field or a
   * submit is attempted, then on every input; `"input"` shows it as they type.
   */
  reveal?: Reveal;
  /**
   * Put `aria-required="true"` and `data-validonce-required` on a control while the rules
   * require it for the current values (default true). A `required` or `aria-required` the page
   * author set is never touched.
   */
  markRequired?: boolean;
  /** Also toggle the native `required` attribute (default false). */
  nativeRequired?: boolean;
  /**
   * Announce "<label> is now required." (and "no longer required") in a status region when
   * another field's change makes a field required or not (default true).
   */
  announceRequired?: boolean;
  /**
   * After a failed submit, focus the first invalid control in document order (default true).
   * With `reportValidity` on, the browser already does this.
   */
  focusInvalid?: boolean;
  /**
   * Field labels for announcements. Default: the control's accessible name (`aria-label`, else
   * its `<label>` text with any trailing `*` removed), else the field name.
   */
  labels?: Labels;
  /**
   * Fields that are always required, such as the schema's own `required` list
   * (`requiredFromOpenApi`). They are marked like a rule-required field from the start and are
   * never announced. A `required` or `aria-required` the page set is left as it is.
   */
  required?: readonly string[];
}

export interface ValidationResult {
  valid: boolean;
  /** Field name -> message, first issue per field. */
  errors: Record<string, string>;
}

export interface Attached {
  /** Read the form, evaluate the client rules, and show every error. */
  validate(): ValidationResult;
  /** Show the issues in a 422 response body (ASP.NET or FastAPI) in the same places. */
  applyServerErrors(body: unknown): Record<string, string>;
  /**
   * Swap in new rules (after a stale-rules 412, say) and re-validate what is in the form now; the
   * values are kept. With a LiveRules this happens by itself on `replace`.
   */
  replaceRules(rules: RulesInput): ValidationResult;
  /** Remove listeners, messages and the attributes this library added. */
  detach(): void;
}

/** A form-associated custom element that exposes its `ElementInternals` as `internals`. */
type Control = HTMLElement & {
  name?: string;
  type?: string;
  value?: unknown;
  checked?: boolean;
  setCustomValidity?: (message: string) => void;
  internals?: ElementInternals;
};

const SKIP_TAGS = new Set(["BUTTON", "FIELDSET", "OBJECT", "OUTPUT"]);
const SKIP_TYPES = new Set(["submit", "button", "reset", "image", "file"]);

function nameOf(el: Element): string {
  return (el as Control).name ?? el.getAttribute("name") ?? "";
}

function listRules(rules: RulesInput): readonly Rule[] {
  return Array.isArray(rules)
    ? (rules as readonly Rule[])
    : (rules as { rules: readonly Rule[] }).rules;
}

/** Named, value-carrying controls of a form, grouped by name in document order. */
function controlsByName(form: HTMLFormElement): Map<string, Control[]> {
  const out = new Map<string, Control[]>();
  for (const el of Array.from(form.elements)) {
    const c = el as Control;
    const name = nameOf(c);
    if (!name || SKIP_TAGS.has(c.tagName)) continue;
    if (typeof c.type === "string" && SKIP_TYPES.has(c.type)) continue;
    const list = out.get(name) ?? [];
    list.push(c);
    out.set(name, list);
  }
  return out;
}

function readOne(c: Control): unknown {
  const type = typeof c.type === "string" ? c.type : "";
  if (type === "checkbox") return c.checked === true;
  if (type === "number" || type === "range") {
    const raw = String(c.value ?? "").trim();
    if (raw === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  if (type === "select-multiple") {
    const sel = c as unknown as HTMLSelectElement;
    return Array.from(sel.selectedOptions).map((o) => o.value);
  }
  const v = c.value;
  if (v === undefined || v === null) return null;
  if (typeof v === "string") return v === "" ? null : v;
  return v;
}

/**
 * The form's values, as the rules see them: number inputs give a number or null, date
 * inputs the ISO string, empty text null, a checkbox a boolean, a radio group the checked
 * value. Several checkboxes with one name give the array of checked values.
 */
export function readForm(form: HTMLFormElement): Record<string, unknown> {
  const data: Record<string, unknown> = {};
  for (const [name, list] of controlsByName(form)) {
    const first = list[0] as Control;
    if (first.type === "radio") {
      const on = list.find((c) => c.checked === true);
      data[name] = on ? (on.value ?? null) : null;
    } else if (first.type === "checkbox" && list.length > 1) {
      data[name] = list.filter((c) => c.checked === true).map((c) => c.value);
    } else {
      data[name] = readOne(first);
    }
  }
  return data;
}

interface ErrorSlot {
  el: HTMLElement;
  created: boolean;
  hidden: boolean;
  text: string;
  hadId: boolean;
  liveSet: boolean;
}

function findErrorElement(
  form: HTMLFormElement,
  name: string,
  control: Control,
): HTMLElement | null {
  const root = form.getRootNode() as Document | ShadowRoot;
  for (const el of Array.from(
    form.querySelectorAll("[data-validonce-error]"),
  )) {
    if (el.getAttribute("data-validonce-error") === name)
      return el as HTMLElement;
  }
  const described = control.getAttribute("aria-describedby");
  if (described) {
    for (const id of described.split(/\s+/)) {
      const el = id ? root.getElementById?.(id) : null;
      if (el) return el as HTMLElement;
    }
  }
  return null;
}

function cleanLabelText(label: Element): string {
  const clone = label.cloneNode(true) as Element;
  for (const x of Array.from(
    clone.querySelectorAll(
      "input,select,textarea,button,output,[name],[data-validonce-error]",
    ),
  ))
    x.remove();
  return (clone.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\*$/, "")
    .trim();
}

/** The control's accessible name: aria-label, else its label's text; "" when neither. */
function accessibleName(form: HTMLFormElement, c: Control): string {
  const aria = c.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  const id = c.getAttribute("id");
  if (id) {
    const root = form.getRootNode() as Document | ShadowRoot;
    for (const l of Array.from(root.querySelectorAll("label"))) {
      if (l.getAttribute("for") === id) {
        const t = cleanLabelText(l);
        if (t) return t;
      }
    }
  }
  const wrap = c.closest("label");
  return wrap ? cleanLabelText(wrap) : "";
}

interface Marks {
  aria: boolean;
  data: boolean;
  native: boolean;
}

/**
 * Bind rules to a form. Errors are written with `setCustomValidity` on the failing
 * control (so `validationMessage`, `:invalid` and `reportValidity()` all work) and as text
 * in an error element linked with `aria-describedby`.
 *
 * The error element is, in order: `[data-validonce-error="<name>"]` inside the form; an
 * element the control's `aria-describedby` already points at; else one created after the
 * control's `<label>` (or the control). A form-associated custom element must expose its
 * `ElementInternals` as `internals` (or implement `setCustomValidity`).
 */
export function attachRules(
  form: HTMLFormElement,
  rules: RulesInput,
  options: AttachOptions = {},
): Attached {
  let ruleList = listRules(rules);
  const messages = options.messages;
  let deps = dependentFields(ruleList);
  const slots = new Map<string, ErrorSlot>();
  const addedDescribedBy = new Map<Control, string>();
  let counter = 0;
  const revealMode: Reveal = options.reveal ?? "blur";
  const touched = new Set<string>();
  // Fields showing a server error: kept until the user edits that field (a blur alone must not clear it).
  const serverHeld = new Set<string>();
  let submitted = false;
  const marks = new Map<Control, Marks>();
  const groupTokens = new Map<Element, string[]>();

  function labelFor(name: string): string | undefined {
    const l = options.labels;
    const explicit =
      typeof l === "function"
        ? l(name)
        : l && Object.hasOwn(l, name)
          ? l[name]
          : undefined;
    if (explicit) return explicit;
    const c = control(name);
    return c ? accessibleName(form, c) || undefined : undefined;
  }
  const tracker = createRequiredTracker(ruleList, {
    announceRequired: options.announceRequired,
    required: options.required,
    labels: labelFor,
    messages,
  });

  // The status region: the author's `[data-validonce-status]`, or one made here.
  let status: HTMLElement | null = null;
  let statusCreated = false;
  let statusText = "";
  const statusAdded: string[] = [];
  if (options.announceRequired !== false) {
    status = form.querySelector<HTMLElement>("[data-validonce-status]");
    if (status) {
      statusText = status.textContent ?? "";
      for (const [k, v] of Object.entries(statusProps())) {
        if (!status.hasAttribute(k)) {
          status.setAttribute(k, v);
          statusAdded.push(k);
        }
      }
    } else {
      status = form.ownerDocument.createElement("div");
      status.setAttribute("data-validonce-status", "");
      for (const [k, v] of Object.entries(statusProps()))
        status.setAttribute(k, v);
      status.style.cssText = visuallyHiddenCss;
      form.append(status);
      statusCreated = true;
    }
  }

  function revealedNow(name: string): boolean {
    return revealMode === "input" || submitted || touched.has(name);
  }

  function control(name: string): Control | undefined {
    return controlsByName(form).get(name)?.[0];
  }

  function slotFor(name: string, c: Control): ErrorSlot {
    const have = slots.get(name);
    if (have) return have;
    let el = findErrorElement(form, name, c);
    let created = false;
    if (!el) {
      el = form.ownerDocument.createElement("p");
      el.setAttribute("data-validonce-error", name);
      // Rendered, not `hidden`: a live region that is added or un-hidden together with its
      // text is missed by some screen readers. Hidden visually while empty instead.
      el.style.cssText = visuallyHiddenCss;
      const anchor = c.closest("label") ?? c;
      anchor.after(el);
      created = true;
    }
    const slot: ErrorSlot = {
      el,
      created,
      hidden: Boolean(el.hidden),
      text: el.textContent ?? "",
      hadId: el.id !== "",
      liveSet: el.hasAttribute("aria-live"),
    };
    if (!el.id) el.id = `${errorId(name)}-${++counter}`;
    if (!slot.liveSet) el.setAttribute("aria-live", "polite");
    const tokens = (c.getAttribute("aria-describedby") ?? "")
      .split(/\s+/)
      .filter(Boolean);
    if (!tokens.includes(el.id)) {
      c.setAttribute("aria-describedby", [...tokens, el.id].join(" "));
      addedDescribedBy.set(c, el.id);
    }
    slots.set(name, slot);
    return slot;
  }

  function setNative(c: Control, message: string): void {
    if (typeof c.setCustomValidity === "function") {
      c.setCustomValidity(message);
      return;
    }
    const internals = c.internals;
    if (internals) {
      if (message === "") {
        internals.setValidity({});
      } else {
        // customError must be true: WebKit ignores a message set with other flags only.
        const anchor = c.shadowRoot?.querySelector("input,select,textarea");
        internals.setValidity(
          { customError: true },
          message,
          (anchor as HTMLElement | null) ?? undefined,
        );
      }
    }
  }

  function show(name: string, message: string | null): void {
    const c = control(name);
    if (!c) return;
    const text = message ?? "";
    setNative(c, text);
    if (text) {
      c.setAttribute("aria-invalid", "true");
      const slot = slotFor(name, c);
      slot.el.textContent = text;
      // A slot made here stays in the accessibility tree and only changes its text and
      // visibility. An author's slot keeps today's behaviour (`hidden` toggled): we do
      // not know how their CSS shows it, and a `hidden` they wrote may carry layout.
      if (slot.created) slot.el.style.cssText = "";
      else slot.el.hidden = false;
    } else {
      c.removeAttribute("aria-invalid");
      const slot = slots.get(name);
      if (slot) {
        slot.el.textContent = "";
        if (slot.created) slot.el.style.cssText = visuallyHiddenCss;
        else slot.el.hidden = true;
      }
    }
  }

  function clearAll(): void {
    for (const name of controlsByName(form).keys()) show(name, null);
  }

  function applyRequired(required: readonly string[]): void {
    const want = new Set(required);
    for (const [name, list] of controlsByName(form)) {
      for (const c of list) {
        const m = marks.get(c) ?? { aria: false, data: false, native: false };
        if (want.has(name)) {
          if (options.markRequired !== false) {
            if (!m.aria && !c.hasAttribute("aria-required")) {
              c.setAttribute("aria-required", "true");
              m.aria = true;
            }
            if (!m.data && !c.hasAttribute("data-validonce-required")) {
              c.setAttribute("data-validonce-required", "");
              m.data = true;
            }
          }
          if (
            options.nativeRequired === true &&
            !m.native &&
            !c.hasAttribute("required")
          ) {
            c.setAttribute("required", "");
            m.native = true;
          }
          marks.set(c, m);
        } else if (marks.has(c)) {
          unmark(c, m);
        }
      }
    }
  }

  function unmark(c: Control, m: Marks): void {
    if (m.aria) c.removeAttribute("aria-required");
    if (m.data) c.removeAttribute("data-validonce-required");
    if (m.native) c.removeAttribute("required");
    marks.delete(c);
  }

  // Point a shared <fieldset> at the error slot of an at_least_one_of / exactly_one_of rule.
  function clearGroups(): void {
    for (const [fs, ids] of groupTokens) {
      const left = (fs.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter((t) => t && !ids.includes(t));
      if (left.length) fs.setAttribute("aria-describedby", left.join(" "));
      else fs.removeAttribute("aria-describedby");
    }
    groupTokens.clear();
  }

  function syncGroups(groups: readonly { ruleId: string; fields: string[] }[]) {
    clearGroups();
    for (const g of groups) {
      const rule = ruleList.find((r) => r.id === g.ruleId);
      const target = ((rule as { path?: string } | undefined)?.path ??
        g.fields[0]) as string | undefined;
      const members = g.fields.flatMap(
        (f) => controlsByName(form).get(f) ?? [],
      );
      const holder = target ? control(target) : undefined;
      if (!holder || members.length === 0) continue;
      const sets = new Set(members.map((c) => c.closest("fieldset")));
      const fs = sets.size === 1 ? [...sets][0] : null;
      if (!fs) continue;
      const id = slotFor(target as string, holder).el.id;
      const tokens = (fs.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter(Boolean);
      if (tokens.includes(id)) continue;
      fs.setAttribute("aria-describedby", [...tokens, id].join(" "));
      groupTokens.set(fs, [...(groupTokens.get(fs) ?? []), id]);
    }
  }

  function updateRequired(changed?: string): void {
    const { state, announcement } = tracker.update(readForm(form), changed);
    applyRequired(state.required);
    if (status && announcement) status.textContent = announcement;
  }

  // Show what should be showing: revealed fields get their error, the rest stay clear.
  function refresh(errors: Record<string, string>): void {
    clearAll();
    for (const [name, text] of Object.entries(errors)) {
      if (revealedNow(name)) show(name, text);
    }
  }

  function replaceRules(next: RulesInput): ValidationResult {
    ruleList = listRules(next);
    deps = dependentFields(ruleList);
    tracker.replaceRules(ruleList);
    updateRequired();
    syncGroups(tracker.current().groups);
    const errors = evaluateNow();
    refresh(errors);
    return { valid: Object.keys(errors).length === 0, errors };
  }

  const unsubscribe = isLiveRules(rules)
    ? rules.subscribe((live) => {
        replaceRules(live.rules);
      })
    : undefined;

  function evaluateNow(): Record<string, string> {
    const issues = evaluate(ruleList, readForm(form), { side: "client" });
    return fieldErrorsFromIssues(issues, messages, ruleList);
  }

  function validate(): ValidationResult {
    submitted = true;
    const errors = evaluateNow();
    clearAll();
    serverHeld.clear();
    for (const [name, text] of Object.entries(errors)) show(name, text);
    return { valid: Object.keys(errors).length === 0, errors };
  }

  function applyServerErrors(body: unknown): Record<string, string> {
    const issues = issuesFromResponse(body);
    const errors = fieldErrorsFromIssues(issues, messages, ruleList);
    clearAll();
    for (const [name, text] of Object.entries(errors)) {
      touched.add(name);
      serverHeld.add(name);
      show(name, text);
    }
    return errors;
  }

  // Re-check one field and the fields whose rules read it; leave the rest as they are.
  function recheck(name: string): void {
    const errors = evaluateNow();
    for (const n of [name, ...(deps[name] ?? [])]) {
      if (serverHeld.has(n)) continue;
      show(n, revealedNow(n) ? (errors[n] ?? null) : null);
    }
  }

  function fieldOf(e: Event): string {
    const t = e.target as Element | null;
    if (!t || !form.contains(t)) return "";
    const name = nameOf(t);
    return name && controlsByName(form).has(name) ? name : "";
  }

  function onInput(e: Event): void {
    const name = fieldOf(e);
    if (!name) return;
    serverHeld.delete(name);
    updateRequired(name);
    recheck(name);
  }

  function onFocusOut(e: Event): void {
    const name = fieldOf(e);
    if (!name) return;
    touched.add(name);
    recheck(name);
  }

  function focusFirstInvalid(errors: Record<string, string>): void {
    for (const [name, list] of controlsByName(form)) {
      if (!Object.hasOwn(errors, name)) continue;
      const c = list[0] as Control;
      const root = form.getRootNode() as Document | ShadowRoot;
      if (root.activeElement !== c) c.focus();
      return;
    }
  }

  function onSubmit(e: Event): void {
    const { valid, errors } = validate();
    if (!valid) {
      e.preventDefault();
      if (options.reportValidity !== false) form.reportValidity();
      if (options.focusInvalid !== false) focusFirstInvalid(errors);
    }
  }

  form.addEventListener("input", onInput);
  form.addEventListener("change", onInput);
  form.addEventListener("focusout", onFocusOut);
  form.addEventListener("submit", onSubmit);

  updateRequired();
  syncGroups(tracker.current().groups);

  // Controls a framework renders after attach get their required marks at once, not on the
  // next input. Marks only: no announcement, no validation.
  const observer =
    typeof MutationObserver === "function"
      ? new MutationObserver(() => applyRequired(tracker.current().required))
      : undefined;
  observer?.observe(form, { childList: true, subtree: true });

  function detach(): void {
    observer?.disconnect();
    unsubscribe?.();
    form.removeEventListener("input", onInput);
    form.removeEventListener("change", onInput);
    form.removeEventListener("focusout", onFocusOut);
    form.removeEventListener("submit", onSubmit);
    clearAll();
    clearGroups();
    for (const [c, m] of [...marks]) unmark(c, m);
    if (status) {
      if (statusCreated) status.remove();
      else {
        for (const k of statusAdded) status.removeAttribute(k);
        status.textContent = statusText;
      }
    }
    for (const [c, id] of addedDescribedBy) {
      const left = (c.getAttribute("aria-describedby") ?? "")
        .split(/\s+/)
        .filter((t) => t && t !== id);
      if (left.length) c.setAttribute("aria-describedby", left.join(" "));
      else c.removeAttribute("aria-describedby");
    }
    addedDescribedBy.clear();
    for (const slot of slots.values()) {
      if (slot.created) {
        slot.el.remove();
        continue;
      }
      slot.el.textContent = slot.text;
      slot.el.hidden = slot.hidden;
      if (!slot.hadId) slot.el.removeAttribute("id");
      if (!slot.liveSet) slot.el.removeAttribute("aria-live");
    }
    slots.clear();
  }

  return { validate, applyServerErrors, replaceRules, detach };
}
