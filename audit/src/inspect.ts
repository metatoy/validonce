// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Functions in this file run INSIDE the page (Playwright serialises them), so each one must be
// self-contained: no imports, no references to module-level values.

export interface ErrorTarget {
  id: string;
  via: "aria-errormessage" | "aria-describedby";
  exists: boolean;
  visible: boolean;
  text: string;
  /** The live-region marker that covers the element, or null. */
  live: string | null;
  selector: string;
}

export interface ControlState {
  selector: string;
  found: boolean;
  tag: string;
  type: string;
  autocomplete: string;
  required: boolean;
  requiredAttr: boolean;
  ariaRequired: string | null;
  ariaInvalid: string | null;
  describedby: string | null;
  errormessage: string | null;
  focused: boolean;
  targets: ErrorTarget[];
}

export function inspectControl(selector: string): ControlState {
  const el = document.querySelector(selector) as HTMLElement | null;
  const empty: ControlState = {
    selector, found: false, tag: "", type: "", autocomplete: "", required: false, requiredAttr: false,
    ariaRequired: null, ariaInvalid: null, describedby: null, errormessage: null, focused: false, targets: [],
  };
  if (el === null) return empty;
  const describe = (e: Element): string => {
    const id = e.getAttribute("id");
    if (id) return `${e.tagName.toLowerCase()}#${id}`;
    const name = e.getAttribute("name");
    return name ? `${e.tagName.toLowerCase()}[name=${name}]` : e.tagName.toLowerCase();
  };
  const visible = (e: Element): boolean => {
    const s = getComputedStyle(e);
    return e.getClientRects().length > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const live = (e: Element): string | null => {
    for (let n: Element | null = e; n !== null; n = n.parentElement) {
      const al = n.getAttribute("aria-live");
      if (al === "polite" || al === "assertive") return `aria-live=${al} on ${describe(n)}`;
      if (al === "off") return null;
      const role = n.getAttribute("role");
      if (role === "alert" || role === "status") return `role=${role} on ${describe(n)}`;
    }
    return null;
  };
  const targets: ErrorTarget[] = [];
  const collect = (attr: "aria-errormessage" | "aria-describedby") => {
    const v = el.getAttribute(attr);
    if (v === null) return;
    for (const id of v.split(/\s+/).filter((x) => x !== "")) {
      const t = document.getElementById(id);
      targets.push({
        id, via: attr, exists: t !== null,
        visible: t !== null && visible(t),
        text: t === null ? "" : (t.textContent ?? "").replace(/\s+/g, " ").trim(),
        live: t === null ? null : live(t),
        selector: `#${id}`,
      });
    }
  };
  collect("aria-errormessage");
  collect("aria-describedby");
  const input = el as HTMLInputElement;
  return {
    selector, found: true, tag: el.tagName.toLowerCase(), type: (input.type ?? "").toLowerCase(),
    autocomplete: (el.getAttribute("autocomplete") ?? "").toLowerCase(),
    required: input.required === true || el.getAttribute("aria-required") === "true",
    requiredAttr: el.hasAttribute("required"),
    ariaRequired: el.getAttribute("aria-required"),
    ariaInvalid: el.getAttribute("aria-invalid"),
    describedby: el.getAttribute("aria-describedby"),
    errormessage: el.getAttribute("aria-errormessage"),
    focused: document.activeElement === el, targets,
  };
}

export interface FocusInfo {
  firstInvalid: string | null;
  active: string;
  onFirstInvalid: boolean;
  /** The focused element is (or holds) a link to the first invalid control. */
  summaryLink: string | null;
}

/** Where focus is, against the first of `selectors` in document order. */
export function focusInfo(selectors: string[]): FocusInfo {
  const describe = (e: Element): string => {
    const id = e.getAttribute("id");
    return id ? `${e.tagName.toLowerCase()}#${id}` : e.tagName.toLowerCase();
  };
  const els = selectors.map((s) => document.querySelector(s)).filter((e): e is Element => e !== null);
  els.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  const first = els[0] ?? null;
  const a = document.activeElement;
  let summaryLink: string | null = null;
  if (first !== null && a !== null && a !== first && a !== document.body && first.id !== "") {
    const href = `#${first.id}`;
    const link = a.matches(`a[href="${href}"]`) ? a : a.querySelector(`a[href="${href}"]`);
    if (link !== null) summaryLink = describe(a);
  }
  return {
    firstInvalid: first === null ? null : describe(first),
    active: a === null ? "none" : describe(a),
    onFirstInvalid: first !== null && a === first,
    summaryLink,
  };
}

/** Errors visible right now: visible alerts with text, invalid controls and their linked messages. */
export function scanErrors(formSelector: string): { selector: string; text: string }[] {
  const out: { selector: string; text: string }[] = [];
  const describe = (e: Element): string => {
    const id = e.getAttribute("id");
    return id ? `${e.tagName.toLowerCase()}#${id}` : e.tagName.toLowerCase();
  };
  const visible = (e: Element): boolean => {
    const s = getComputedStyle(e);
    return e.getClientRects().length > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const text = (e: Element): string => (e.textContent ?? "").replace(/\s+/g, " ").trim();
  const seen = new Set<Element>();
  const add = (e: Element, t: string) => {
    if (seen.has(e)) return;
    seen.add(e);
    out.push({ selector: describe(e), text: t });
  };
  for (const e of Array.from(document.querySelectorAll('[role="alert"]'))) {
    if (visible(e) && text(e) !== "") add(e, text(e));
  }
  const form = document.querySelector(formSelector);
  if (form !== null) {
    for (const c of Array.from(form.querySelectorAll('[aria-invalid="true"]'))) {
      add(c, "aria-invalid=true");
      const ref = c.getAttribute("aria-errormessage");
      for (const id of (ref ?? "").split(/\s+/).filter((x) => x !== "")) {
        const t = document.getElementById(id);
        if (t !== null && visible(t) && text(t) !== "") add(t, text(t));
      }
    }
  }
  return out;
}
