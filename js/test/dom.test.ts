// @vitest-environment happy-dom
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { afterEach, describe, expect, it, vi } from "vitest";
import { attachRules, readForm } from "../src/dom";
import { liveRules } from "../src/live";
import type { Rule } from "../src/types";

const rules = [
  {
    id: "S.company",
    kind: "required_when",
    field: "company",
    when: { eq: { field: "plan", value: "pro" } },
    message: { key: "rules.company_required" },
  },
  {
    id: "S.end",
    kind: "compare",
    left: { field: "end" },
    op: "ge",
    right: { field: "start" },
    type: "date",
    message: { key: "rules.end_after_start" },
  },
  {
    id: "S.qty",
    kind: "compare",
    left: { field: "quantity" },
    op: "ge",
    right: { value: 1 },
    type: "number",
    message: { key: "rules.quantity_min", params: { min: 1 } },
  },
] as Rule[];

const messages = {
  "rules.company_required": "Company is required",
  "rules.end_after_start": "End must not precede start",
  "rules.quantity_min": "At least {min}",
};

function build(): HTMLFormElement {
  document.body.innerHTML = `
    <form>
      <label>Plan <select name="plan"><option value="free">free</option><option value="pro">pro</option></select></label>
      <label>Company <input name="company"></label>
      <label>Start <input type="date" name="start"></label>
      <label>End <input type="date" name="end"></label>
      <label>Qty <input type="number" name="quantity" value="1"></label>
      <label><input type="checkbox" name="agree"> Agree</label>
      <button type="submit">Go</button>
    </form>`;
  return document.querySelector("form") as HTMLFormElement;
}

const field = (f: HTMLFormElement, n: string) =>
  f.elements.namedItem(n) as HTMLInputElement;

function input(form: HTMLFormElement, name: string, value: string) {
  const el = field(form, name);
  el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("readForm", () => {
  it("reads number, date, empty and checkbox values", () => {
    const form = build();
    input(form, "start", "2026-03-10");
    input(form, "quantity", "2.5");
    field(form, "agree").checked = true;
    expect(readForm(form)).toEqual({
      plan: "free",
      company: null,
      start: "2026-03-10",
      end: null,
      quantity: 2.5,
      agree: true,
    });
    input(form, "quantity", "");
    field(form, "agree").checked = false;
    expect(readForm(form).quantity).toBeNull();
    expect(readForm(form).agree).toBe(false);
  });
});

describe("attachRules", () => {
  it("sets validity, text, aria-invalid and a linked live region", () => {
    const form = build();
    attachRules(form, rules, { messages, reveal: "input" });
    input(form, "plan", "pro");
    const company = field(form, "company");
    expect(company.validationMessage).toBe("Company is required");
    expect(company.getAttribute("aria-invalid")).toBe("true");
    const id = company.getAttribute("aria-describedby") as string;
    const err = document.getElementById(id) as HTMLElement;
    expect(err.textContent).toBe("Company is required");
    expect(err.hidden).toBe(false);
    expect(err.style.cssText).toBe("");
    expect(err.getAttribute("aria-live")).toBe("polite");
    input(form, "company", "Example Co");
    expect(company.validationMessage).toBe("");
    expect(company.hasAttribute("aria-invalid")).toBe(false);
    // A created slot is never `hidden`: it stays rendered, visually hidden while empty.
    expect(err.hidden).toBe(false);
    expect(err.textContent).toBe("");
    expect(err.style.cssText).not.toBe("");
  });

  it("uses an existing [data-validonce-error] element", () => {
    const form = build();
    const p = document.createElement("p");
    p.setAttribute("data-validonce-error", "company");
    p.hidden = true;
    field(form, "company").closest("label")?.after(p);
    attachRules(form, rules, { messages, reveal: "input" });
    input(form, "plan", "pro");
    expect(p.textContent).toBe("Company is required");
    expect(form.querySelectorAll("[data-validonce-error]").length).toBe(1);
  });

  it("clears a stale custom message on every control before re-validating", () => {
    const form = build();
    const a = attachRules(form, rules, { messages });
    field(form, "company").setCustomValidity("stale");
    a.validate();
    expect(field(form, "company").validationMessage).toBe("");
  });

  it("changing start re-checks end without touching end", () => {
    const form = build();
    attachRules(form, rules, { messages, reveal: "input" });
    input(form, "start", "2026-03-10");
    input(form, "end", "2026-03-01");
    const end = field(form, "end");
    expect(end.validationMessage).toBe("End must not precede start");
    let touched = 0;
    end.addEventListener("input", () => touched++);
    end.addEventListener("change", () => touched++);
    input(form, "start", "2026-02-01");
    expect(touched).toBe(0);
    expect(end.validationMessage).toBe("");
    expect(end.hasAttribute("aria-invalid")).toBe(false);
  });

  it("blocks an invalid submit and lets a valid one through", () => {
    const form = build();
    attachRules(form, rules, { messages, reportValidity: false });
    input(form, "plan", "pro");
    input(form, "quantity", "0");
    const bad = new Event("submit", { cancelable: true, bubbles: true });
    form.dispatchEvent(bad);
    expect(bad.defaultPrevented).toBe(true);
    expect(field(form, "quantity").validationMessage).toBe("At least 1");
    input(form, "company", "Example Co");
    input(form, "quantity", "2");
    const ok = new Event("submit", { cancelable: true, bubbles: true });
    form.dispatchEvent(ok);
    expect(ok.defaultPrevented).toBe(false);
  });

  it("applies server errors (ASP.NET and FastAPI) in the same places", () => {
    const form = build();
    const a = attachRules(form, rules, { messages });
    const shown = a.applyServerErrors({
      validonce: [
        {
          path: ["company"],
          ruleId: "S.company",
          key: "rules.company_required",
          params: {},
        },
      ],
    });
    expect(shown).toEqual({ company: "Company is required" });
    expect(field(form, "company").validationMessage).toBe(
      "Company is required",
    );
    expect(field(form, "company").getAttribute("aria-invalid")).toBe("true");
    a.applyServerErrors({
      detail: [
        {
          type: "validonce.compare",
          loc: ["body", "quantity"],
          msg: "x",
          ctx: {
            ruleId: "S.qty",
            key: "rules.quantity_min",
            params: { min: 1 },
          },
        },
      ],
    });
    expect(field(form, "company").validationMessage).toBe("");
    expect(field(form, "quantity").validationMessage).toBe("At least 1");
    input(form, "quantity", "3");
    expect(field(form, "quantity").validationMessage).toBe("");
  });

  it("drives a form-associated custom element through ElementInternals", () => {
    const form = build();
    const calls: unknown[][] = [];
    const el = document.createElement("div") as unknown as HTMLElement &
      Record<string, unknown>;
    el.name = "company";
    el.value = "";
    el.internals = { setValidity: (...a: unknown[]) => calls.push(a) };
    // happy-dom lists only native controls in form.elements; add the element by hand.
    field(form, "company").closest("label")?.remove();
    form.append(el);
    const native = Object.getOwnPropertyDescriptor(
      Object.getPrototypeOf(form),
      "elements",
    );
    Object.defineProperty(form, "elements", {
      configurable: true,
      get: () => [
        ...((native?.get?.call(form) as Iterable<Element>) ?? []),
        el,
      ],
    });
    attachRules(form, rules, { messages, reveal: "input" });
    const plan = form.querySelector("[name=plan]") as HTMLSelectElement;
    plan.value = "pro";
    plan.dispatchEvent(new Event("input", { bubbles: true }));
    const last = calls.at(-1) as unknown[];
    expect(last[0]).toEqual({ customError: true });
    expect(last[1]).toBe("Company is required");
    expect(el.getAttribute("aria-invalid")).toBe("true");
  });

  it("detach removes listeners, messages and attributes", () => {
    const form = build();
    const a = attachRules(form, rules, { messages });
    input(form, "plan", "pro");
    a.detach();
    const company = field(form, "company");
    expect(company.validationMessage).toBe("");
    expect(company.hasAttribute("aria-invalid")).toBe(false);
    expect(company.hasAttribute("aria-describedby")).toBe(false);
    expect(form.querySelectorAll("[data-validonce-error]").length).toBe(0);
    input(form, "plan", "pro");
    expect(company.validationMessage).toBe("");
    const ev = new Event("submit", { cancelable: true, bubbles: true });
    form.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
  });
});

describe("<validonce-form>", () => {
  it("attaches rules set as a property to the slotted form", async () => {
    const { defineValidonceForm } = await import("../src/dom-element");
    defineValidonceForm();
    document.body.innerHTML = `<validonce-form reveal="input"><form>
      <select name="plan"><option value="free">free</option><option value="pro">pro</option></select>
      <input name="company"></form></validonce-form>`;
    const host = document.querySelector("validonce-form") as HTMLElement &
      Record<string, unknown>;
    host.messages = messages;
    host.rules = rules;
    const form = document.querySelector("form") as HTMLFormElement;
    const plan = form.querySelector("[name=plan]") as HTMLSelectElement;
    plan.value = "pro";
    plan.dispatchEvent(new Event("input", { bubbles: true }));
    const company = form.querySelector("[name=company]") as HTMLInputElement;
    expect(company.validationMessage).toBe("Company is required");
  });

  const flush = () => new Promise((r) => setTimeout(r, 0));
  const other = [
    {
      id: "O.company",
      kind: "required_when",
      field: "company",
      when: { eq: { field: "plan", value: "pro" } },
      message: { key: "other.msg" },
    },
  ];
  const doc = (rs: unknown) => ({ version: 1, rules: rs });

  async function mount(attrs: string) {
    const { defineValidonceForm } = await import("../src/dom-element");
    defineValidonceForm();
    document.body.innerHTML = `<validonce-form reveal="input" ${attrs}><form>
      <select name="plan"><option value="free">free</option><option value="pro">pro</option></select>
      <input name="company"></form></validonce-form>`;
    const host = document.querySelector("validonce-form") as HTMLElement &
      Record<string, unknown>;
    const form = document.querySelector("form") as HTMLFormElement;
    const pick = () => {
      const plan = form.querySelector("[name=plan]") as HTMLSelectElement;
      plan.value = "pro";
      plan.dispatchEvent(new Event("input", { bubbles: true }));
      return (form.querySelector("[name=company]") as HTMLInputElement)
        .validationMessage;
    };
    return { host, form, pick };
  }

  it("a rules assignment invalidates a pending rules-url fetch", async () => {
    let resolve: (v: unknown) => void = () => {};
    vi.stubGlobal(
      "fetch",
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    const { host, pick } = await mount('rules-url="/r.json"');
    host.messages = messages;
    host.rules = rules;
    resolve({ json: async () => doc(other) });
    await flush();
    expect(pick()).toBe("Company is required");
    vi.unstubAllGlobals();
  });

  it("changing rules-url after a load reloads and rebinds", async () => {
    const urls: Record<string, unknown> = {
      "/a.json": doc(other),
      "/b.json": doc(rules),
    };
    vi.stubGlobal("fetch", async (u: string) => ({
      json: async () => urls[u],
    }));
    const { host, pick } = await mount('rules-url="/a.json"');
    host.messages = { ...messages, "other.msg": "From A" };
    await flush();
    host.setAttribute("rules-url", "/b.json");
    await flush();
    expect(pick()).toBe("Company is required");
    vi.unstubAllGlobals();
  });

  it("recoverStaleRules refetches rules-url after a stale 412 and re-checks the typed values", async () => {
    let served: unknown = doc(other);
    const calls: unknown[] = [];
    vi.stubGlobal("fetch", async (_u: string, init?: unknown) => {
      calls.push(init);
      return { json: async () => served };
    });
    const { host, form } = await mount('rules-url="/a.json"');
    host.messages = messages;
    await flush();
    const plan = form.querySelector("[name=plan]") as HTMLSelectElement;
    plan.value = "pro";
    const before = (host.rulesHeader as () => Record<string, string>)();
    served = doc(rules);
    const stale = {
      type: "https://schemas.metatoy.com/validonce/problems/stale-rules",
      status: 412,
      validonce: { current: "sha256-x", submitted: [] },
    };
    expect(
      await (host.recoverStaleRules as (b: unknown) => Promise<boolean>)(stale),
    ).toBe(true);
    expect(calls.at(-1)).toEqual({ cache: "no-store" });
    expect(plan.value).toBe("pro");
    expect(
      (form.querySelector("[name=company]") as HTMLInputElement)
        .validationMessage,
    ).toBe("Company is required");
    expect((host.rulesHeader as () => Record<string, string>)()).not.toEqual(
      before,
    );
    expect(
      await (host.recoverStaleRules as (b: unknown) => Promise<boolean>)({
        status: 422,
      }),
    ).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe("replacing rules (keeping clients current)", () => {
  const qty = rules.slice(2, 3);
  it("a LiveRules replace re-checks the form as it is, keeping the values", () => {
    const form = build();
    const live = liveRules({ version: 1, rules: qty });
    const attached = attachRules(form, live, {
      messages,
      reportValidity: false,
    });
    field(form, "plan").value = "pro";
    input(form, "company", "");
    expect(attached.validate().valid).toBe(true);
    live.replace({ version: 1, rules });
    expect(field(form, "plan").value).toBe("pro");
    expect(field(form, "company").getAttribute("aria-invalid")).toBe("true");
    expect(
      form.querySelector('[data-validonce-error="company"]')?.textContent,
    ).toBe("Company is required");
    attached.detach();
    live.replace({ version: 1, rules: qty });
    expect(field(form, "company").getAttribute("aria-invalid")).toBeNull();
  });

  it("replaceRules swaps plain rules and returns the new result", () => {
    const form = build();
    const attached = attachRules(form, qty, {
      messages,
      reportValidity: false,
    });
    field(form, "plan").value = "pro";
    const result = attached.replaceRules(rules);
    expect(result.valid).toBe(false);
    expect(result.errors.company).toBe("Company is required");
  });
});

// ---- Accessibility: reveal timing, required state, status region, focus ----

function blur(form: HTMLFormElement, name: string) {
  field(form, name).dispatchEvent(
    new Event("focusout", { bubbles: true, composed: true }),
  );
}
const submit = (form: HTMLFormElement) => {
  const ev = new Event("submit", { cancelable: true, bubbles: true });
  form.dispatchEvent(ev);
  return ev;
};
const slot = (form: HTMLFormElement, name: string) =>
  form.querySelector(`[data-validonce-error="${name}"]`) as HTMLElement | null;
const statusOf = (form: HTMLFormElement) =>
  form.querySelector("[data-validonce-status]") as HTMLElement | null;

describe("reveal timing", () => {
  it("shows nothing while typing, then the error after blur, then live", () => {
    const form = build();
    attachRules(form, rules, { messages });
    input(form, "quantity", "0");
    expect(field(form, "quantity").validationMessage).toBe("");
    expect(field(form, "quantity").hasAttribute("aria-invalid")).toBe(false);
    blur(form, "quantity");
    expect(field(form, "quantity").validationMessage).toBe("At least 1");
    expect(field(form, "quantity").getAttribute("aria-invalid")).toBe("true");
    input(form, "quantity", "3");
    expect(field(form, "quantity").validationMessage).toBe("");
    input(form, "quantity", "0");
    expect(field(form, "quantity").validationMessage).toBe("At least 1");
  });

  it('reveal: "input" shows the error as the user types', () => {
    const form = build();
    attachRules(form, rules, { messages, reveal: "input" });
    input(form, "quantity", "0");
    expect(field(form, "quantity").validationMessage).toBe("At least 1");
  });

  it("does not reveal a dependent field early, but marks it required", () => {
    const form = build();
    attachRules(form, rules, { messages });
    input(form, "plan", "pro");
    const company = field(form, "company");
    expect(company.getAttribute("aria-required")).toBe("true");
    expect(company.hasAttribute("aria-invalid")).toBe(false);
    expect(company.validationMessage).toBe("");
    blur(form, "company");
    expect(company.getAttribute("aria-invalid")).toBe("true");
  });

  it("a submit attempt and validate() reveal every field", () => {
    const form = build();
    const a = attachRules(form, rules, { messages, reportValidity: false });
    input(form, "plan", "pro");
    input(form, "quantity", "0");
    expect(submit(form).defaultPrevented).toBe(true);
    expect(field(form, "company").getAttribute("aria-invalid")).toBe("true");
    expect(field(form, "quantity").getAttribute("aria-invalid")).toBe("true");
    const form2 = build();
    const b = attachRules(form2, rules, { messages });
    input(form2, "quantity", "0");
    b.validate();
    expect(field(form2, "quantity").getAttribute("aria-invalid")).toBe("true");
    a.detach();
  });

  it("server errors are shown at once", () => {
    const form = build();
    const a = attachRules(form, rules, { messages });
    a.applyServerErrors({
      validonce: [
        {
          path: ["company"],
          ruleId: "S.company",
          key: "rules.company_required",
          params: {},
        },
      ],
    });
    expect(field(form, "company").getAttribute("aria-invalid")).toBe("true");
    expect(slot(form, "company")?.textContent).toBe("Company is required");
  });

  it("keeps a server error when the user only leaves the field, clears it on an edit", () => {
    const form = build();
    const a = attachRules(form, rules, { messages });
    a.applyServerErrors({
      validonce: [
        {
          path: ["company"],
          ruleId: "S.company",
          key: "rules.company_required",
          params: {},
        },
      ],
    });
    blur(form, "company");
    expect(slot(form, "company")?.textContent).toBe("Company is required");
    expect(field(form, "company").getAttribute("aria-invalid")).toBe("true");
    // Another field's edit does not clear it either.
    input(form, "plan", "free");
    expect(slot(form, "company")?.textContent).toBe("Company is required");
    // Editing the field itself hands it back to the client rules.
    input(form, "company", "Acme");
    expect(field(form, "company").hasAttribute("aria-invalid")).toBe(false);
    a.detach();
  });

  it("gives generated error elements id-safe ids", () => {
    const form = build();
    const a = attachRules(form, rules, { messages });
    input(form, "plan", "pro");
    a.validate();
    const id = field(form, "company").getAttribute("aria-describedby") ?? "";
    expect(id).toMatch(/^[A-Za-z0-9_-]+( [A-Za-z0-9_-]+)*$/);
    a.detach();
  });
});

describe("required state", () => {
  it("toggles aria-required and data-validonce-required on and off", () => {
    const form = build();
    attachRules(form, rules, { messages });
    const company = field(form, "company");
    expect(company.hasAttribute("aria-required")).toBe(false);
    input(form, "plan", "pro");
    expect(company.getAttribute("aria-required")).toBe("true");
    expect(company.hasAttribute("data-validonce-required")).toBe(true);
    expect(company.hasAttribute("required")).toBe(false);
    input(form, "plan", "free");
    expect(company.hasAttribute("aria-required")).toBe(false);
    expect(company.hasAttribute("data-validonce-required")).toBe(false);
  });

  it("marks always-required fields from the start, and detach() restores", () => {
    const form = build();
    const start = field(form, "start");
    const a = attachRules(form, rules, { messages, required: ["start"] });
    expect(start.getAttribute("aria-required")).toBe("true");
    expect(start.hasAttribute("data-validonce-required")).toBe(true);
    expect(start.hasAttribute("required")).toBe(false);
    // A rule changing never unmarks it.
    input(form, "plan", "pro");
    input(form, "plan", "free");
    expect(start.getAttribute("aria-required")).toBe("true");
    // Only the rule-required field is announced, never the always-required one.
    expect(
      form.querySelector("[data-validonce-status]")?.textContent,
    ).not.toMatch(/Start/);
    a.detach();
    expect(start.hasAttribute("aria-required")).toBe(false);
    expect(start.hasAttribute("data-validonce-required")).toBe(false);
  });

  it("leaves an author's aria-required on an always-required field alone", () => {
    const form = build();
    const start = field(form, "start");
    start.setAttribute("aria-required", "true");
    const a = attachRules(form, rules, { messages, required: ["start"] });
    a.detach();
    expect(start.getAttribute("aria-required")).toBe("true");
  });

  it("leaves a required or aria-required the author set alone", () => {
    const form = build();
    const company = field(form, "company");
    company.setAttribute("aria-required", "true");
    const start = field(form, "start");
    start.setAttribute("required", "");
    attachRules(form, rules, { messages, nativeRequired: true });
    input(form, "plan", "pro");
    expect(company.hasAttribute("required")).toBe(true); // nativeRequired set it
    input(form, "plan", "free");
    expect(company.getAttribute("aria-required")).toBe("true"); // the author's
    expect(company.hasAttribute("required")).toBe(false);
    expect(start.hasAttribute("required")).toBe(true);
  });

  it("sets the native required attribute only with nativeRequired", () => {
    const form = build();
    const a = attachRules(form, rules, { messages, nativeRequired: true });
    input(form, "plan", "pro");
    expect(field(form, "company").hasAttribute("required")).toBe(true);
    input(form, "plan", "free");
    expect(field(form, "company").hasAttribute("required")).toBe(false);
    input(form, "plan", "pro");
    a.detach();
    expect(field(form, "company").hasAttribute("required")).toBe(false);
  });

  it("markRequired: false leaves the ARIA attributes off", () => {
    const form = build();
    attachRules(form, rules, { messages, markRequired: false });
    input(form, "plan", "pro");
    expect(field(form, "company").hasAttribute("aria-required")).toBe(false);
  });
});

describe("status region", () => {
  it("creates a hidden region and announces a field becoming required", () => {
    const form = build();
    attachRules(form, rules, { messages });
    const status = statusOf(form) as HTMLElement;
    expect(status.getAttribute("role")).toBe("status");
    expect(status.getAttribute("aria-live")).toBe("polite");
    expect(status.getAttribute("aria-atomic")).toBe("true");
    expect(status.style.cssText).toContain("clip-path");
    expect(status.textContent).toBe("");
    input(form, "plan", "pro");
    expect(status.textContent).toBe("Company is now required.");
    input(form, "plan", "free");
    expect(status.textContent).toBe("Company is no longer required.");
  });

  it("uses an existing region and adds missing attributes", () => {
    const form = build();
    const mine = document.createElement("div");
    mine.setAttribute("data-validonce-status", "");
    form.append(mine);
    const a = attachRules(form, rules, { messages });
    expect(form.querySelectorAll("[data-validonce-status]").length).toBe(1);
    expect(mine.getAttribute("role")).toBe("status");
    input(form, "plan", "pro");
    expect(mine.textContent).toBe("Company is now required.");
    a.detach();
    expect(mine.hasAttribute("role")).toBe(false);
    expect(mine.textContent).toBe("");
  });

  it("announceRequired: false makes no region", () => {
    const form = build();
    attachRules(form, rules, { messages, announceRequired: false });
    expect(statusOf(form)).toBeNull();
  });

  it("uses labels: the option first, else the label text without a trailing *", () => {
    const form = build();
    field(form, "company").closest("label")?.setAttribute("for", "x");
    attachRules(form, rules, { messages });
    input(form, "plan", "pro");
    expect(statusOf(form)?.textContent).toBe("Company is now required.");
    const form2 = build();
    field(form2, "company").setAttribute("aria-label", "Firm *");
    attachRules(form2, rules, { messages, labels: { company: "Employer" } });
    input(form2, "plan", "pro");
    expect(statusOf(form2)?.textContent).toBe("Employer is now required.");
    const form3 = build();
    const l = field(form3, "company").closest("label") as HTMLElement;
    l.innerHTML = 'Company * <input name="company">';
    attachRules(form3, rules, { messages });
    input(form3, "plan", "pro");
    expect(statusOf(form3)?.textContent).toBe("Company is now required.");
  });
});

describe("focus", () => {
  it("focuses the first invalid control after a failed submit", () => {
    const form = build();
    attachRules(form, rules, { messages, reportValidity: false });
    input(form, "plan", "pro");
    input(form, "quantity", "0");
    submit(form);
    expect(document.activeElement).toBe(field(form, "company"));
  });

  it("focusInvalid: false leaves focus alone", () => {
    const form = build();
    attachRules(form, rules, {
      messages,
      reportValidity: false,
      focusInvalid: false,
    });
    input(form, "plan", "pro");
    submit(form);
    expect(document.activeElement).not.toBe(field(form, "company"));
  });
});

describe("detach and replaceRules (a11y)", () => {
  it("detach restores every attribute and removes a created region", () => {
    const form = build();
    const before = form.innerHTML;
    const a = attachRules(form, rules, { messages, nativeRequired: true });
    input(form, "plan", "pro");
    blur(form, "company");
    a.detach();
    expect(statusOf(form)).toBeNull();
    for (const n of ["company", "quantity", "start"]) {
      const el = field(form, n);
      for (const attr of [
        "aria-required",
        "aria-invalid",
        "aria-describedby",
        "data-validonce-required",
        "required",
      ])
        expect(el.hasAttribute(attr)).toBe(false);
    }
    expect(form.innerHTML.replace(/ selected=""/g, "")).toBe(
      before.replace(/ selected=""/g, ""),
    );
  });

  it("replaceRules updates the required marks and recomputes", () => {
    const form = build();
    const a = attachRules(form, rules.slice(1), { messages });
    field(form, "plan").value = "pro";
    expect(field(form, "company").hasAttribute("aria-required")).toBe(false);
    a.replaceRules(rules);
    expect(field(form, "company").getAttribute("aria-required")).toBe("true");
    expect(statusOf(form)?.textContent).toBe(""); // a swap announces nothing
    a.replaceRules(rules.slice(1));
    expect(field(form, "company").hasAttribute("aria-required")).toBe(false);
  });
});

describe("group rules", () => {
  it("points a shared fieldset at the group error slot", () => {
    document.body.innerHTML = `<form><fieldset aria-describedby="hint">
      <input name="email"><input name="phone"></fieldset></form>`;
    const form = document.querySelector("form") as HTMLFormElement;
    const group = [
      {
        id: "G.contact",
        kind: "at_least_one_of",
        fields: ["email", "phone"],
        message: { key: "g.msg" },
      },
    ] as Rule[];
    const a = attachRules(form, group, { messages: { "g.msg": "Give one" } });
    const fs = form.querySelector("fieldset") as HTMLElement;
    const id = slot(form, "email")?.id as string;
    expect(id).toBeTruthy();
    expect(fs.getAttribute("aria-describedby")).toBe(`hint ${id}`);
    a.detach();
    expect(fs.getAttribute("aria-describedby")).toBe("hint");
  });
});

describe("error slot rendering and late controls", () => {
  it("an author slot keeps toggling hidden and detach restores it exactly", () => {
    const form = build();
    const p = document.createElement("p");
    p.setAttribute("data-validonce-error", "company");
    p.hidden = true;
    p.textContent = "orig";
    field(form, "company").closest("label")?.after(p);
    const a = attachRules(form, rules, { messages, reveal: "input" });
    input(form, "plan", "pro");
    expect(p.hidden).toBe(false);
    expect(p.style.cssText).toBe("");
    a.detach();
    expect(p.hidden).toBe(true);
    expect(p.textContent).toBe("orig");
    expect(p.hasAttribute("id")).toBe(false);
    expect(p.hasAttribute("aria-live")).toBe(false);
  });

  it("detach removes a created slot", () => {
    const form = build();
    const a = attachRules(form, rules, { messages, reveal: "input" });
    input(form, "plan", "pro");
    expect(form.querySelectorAll("[data-validonce-error]").length).toBe(1);
    a.detach();
    expect(form.querySelectorAll("[data-validonce-error]").length).toBe(0);
  });

  it("marks a control added after attach without waiting for input", async () => {
    const form = build();
    const company = field(form, "company");
    company.closest("label")?.remove();
    const a = attachRules(form, rules, { messages });
    input(form, "plan", "pro");
    const late = document.createElement("input");
    late.name = "company";
    form.append(late);
    await new Promise((r) => setTimeout(r, 0));
    expect(late.getAttribute("aria-required")).toBe("true");
    a.detach();
    expect(late.hasAttribute("aria-required")).toBe(false);
    const again = document.createElement("input");
    again.name = "company";
    form.append(again);
    await new Promise((r) => setTimeout(r, 0));
    expect(again.hasAttribute("aria-required")).toBe(false);
  });

  it("does nothing where MutationObserver is undefined", () => {
    const form = build();
    vi.stubGlobal("MutationObserver", undefined);
    try {
      const a = attachRules(form, rules, { messages });
      a.detach();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
