// @vitest-environment happy-dom
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import "@angular/compiler";
import {
  Component,
  Injector,
  provideZonelessChangeDetection,
  signal,
} from "@angular/core";
import { TestBed } from "@angular/core/testing";
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from "@angular/forms";
import { form, validateStandardSchema } from "@angular/forms/signals";
import {
  BrowserTestingModule,
  platformBrowserTesting,
} from "@angular/platform-browser/testing";
import { beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { validonceGroupValidator } from "../src/angular";
import {
  controlErrorMessage,
  SERVER_ERROR_KEY,
  VALIDONCE_DIRECTIVES,
  type ValidonceA11yOptions,
  ValidonceFormDirective,
} from "../src/angular-a11y";
import type { Rule } from "../src/types";
import { withRules } from "../src/zod";

const rules: Rule[] = [
  {
    id: "Signup.required_when.company",
    kind: "required_when",
    field: "company",
    when: { eq: { field: "plan", value: "pro" } },
    message: { key: "rules.company_required" },
  },
  {
    id: "Trip.compare.end",
    kind: "compare",
    left: { field: "end" },
    op: "ge",
    right: { field: "start" },
    type: "date",
    message: { key: "rules.end_after_start", params: { min: "start" } },
  },
];
const messages = {
  "rules.company_required": "Company is required",
  "rules.end_after_start": "End must not be before {min}",
};

beforeAll(() => {
  TestBed.initTestEnvironment(BrowserTestingModule, platformBrowserTesting());
  TestBed.configureTestingModule({
    providers: [provideZonelessChangeDetection()],
  });
});

const msgs = (errs: { message?: string }[]) => errs.map((e) => e.message);

describe("Signal Forms + validateStandardSchema + withRules", () => {
  const Schema = z.object({
    plan: z.string(),
    company: z.string(),
    start: z.string(),
    end: z.string(),
  });
  const make = () => {
    const model = signal({ plan: "free", company: "", start: "", end: "" });
    const f = form(
      model,
      (p) => validateStandardSchema(p, withRules(Schema, rules, { messages })),
      { injector: TestBed.inject(Injector) },
    );
    return { model, f };
  };

  it("required_when error appears and clears when only plan changes", () => {
    const { model, f } = make();
    expect(f.company().errors()).toEqual([]);
    model.update((m) => ({ ...m, plan: "pro" }));
    expect(msgs(f.company().errors())).toEqual(["Company is required"]);
    model.update((m) => ({ ...m, plan: "free" }));
    expect(f.company().errors()).toEqual([]);
  });

  it("compare error follows start", () => {
    const { model, f } = make();
    model.update((m) => ({ ...m, start: "2026-05-10", end: "2026-05-01" }));
    expect(msgs(f.end().errors())).toEqual(["End must not be before start"]);
    model.update((m) => ({ ...m, start: "2026-04-01" }));
    expect(f.end().errors()).toEqual([]);
  });
});

describe("validonceGroupValidator (Reactive Forms)", () => {
  const make = () =>
    new FormGroup(
      {
        plan: new FormControl("free", { nonNullable: true }),
        company: new FormControl("", { nonNullable: true }),
        start: new FormControl(""),
        end: new FormControl(""),
      },
      { validators: validonceGroupValidator(rules, { messages }) },
    );

  it("sets and clears the error on the company control", () => {
    const g = make();
    expect(g.valid).toBe(true);
    g.controls.plan.setValue("pro");
    expect(g.controls.company.errors).toEqual({
      validonce: {
        ruleId: "Signup.required_when.company",
        key: "rules.company_required",
        params: {},
        message: "Company is required",
      },
    });
    expect(g.controls.plan.errors).toBeNull();
    expect(g.errors?.validonce).toHaveLength(1);
    expect(g.invalid).toBe(true);
    g.controls.plan.setValue("free");
    expect(g.controls.company.errors).toBeNull();
    expect(g.errors).toBeNull();
    expect(g.valid).toBe(true);
  });

  it("keeps other errors on the control and removes only validonce", () => {
    const g = new FormGroup(
      {
        plan: new FormControl("pro"),
        company: new FormControl("", [Validators.minLength(3)]),
      },
      { validators: validonceGroupValidator(rules) },
    );
    g.controls.company.setErrors({ other: true });
    g.updateValueAndValidity();
    expect(Object.keys(g.controls.company.errors ?? {}).sort()).toEqual([
      "other",
      "validonce",
    ]);
    g.controls.plan.setValue("free");
    expect(g.controls.company.errors).toEqual({ other: true });
  });

  it("compare: error on end when start changes", () => {
    const g = make();
    g.patchValue({ start: "2026-05-10", end: "2026-05-01" });
    expect(g.controls.end.errors?.validonce.message).toBe(
      "End must not be before start",
    );
    g.controls.start.setValue("2026-04-01");
    expect(g.controls.end.errors).toBeNull();
  });

  it("ignores paths with no control and resolves nested paths", () => {
    const orphan: Rule[] = [
      {
        id: "x",
        kind: "at_least_one_of",
        fields: ["nope", "b"],
        message: { key: "k" },
      },
    ];
    const g = new FormGroup(
      { b: new FormControl("") },
      { validators: validonceGroupValidator(orphan) },
    );
    expect(g.errors?.validonce).toHaveLength(1);
    expect(g.controls.b.errors).toBeNull();
    const inner = new FormGroup(
      { company: new FormControl(""), plan: new FormControl("pro") },
      { validators: validonceGroupValidator(rules) },
    );
    const outer = new FormGroup({ inner });
    expect(inner.controls.company.errors?.validonce.key).toBe(
      "rules.company_required",
    );
    expect(outer.invalid).toBe(true);
  });
});

describe("accessibility directives", () => {
  const template = `
    <form [formGroup]="form" [validonceForm]="rules()" [validonceOptions]="options" (ngSubmit)="submits = submits + 1">
      <select id="plan" formControlName="plan" validonceField>
        <option value="free">free</option>
        <option value="pro">pro</option>
      </select>
      <input id="company" formControlName="company" validonceField />
      <p validonceError="company" #ce="validonceError">{{ ce.message }}</p>
      <input id="start" type="date" formControlName="start" validonceField />
      <input id="end" type="date" formControlName="end" validonceField />
      <p validonceError="end" #ee="validonceError">{{ ee.message }}</p>
    </form>`;

  async function setup(
    options: ValidonceA11yOptions = {
      idPrefix: "error",
      labels: { company: "Company" },
    },
    tpl = template,
  ) {
    class Host {
      rules = signal<Rule[]>(rules);
      options = options;
      submits = 0;
      form = new FormGroup(
        {
          plan: new FormControl("free"),
          company: new FormControl(""),
          start: new FormControl(""),
          end: new FormControl(""),
        },
        {
          validators: validonceGroupValidator(() => this.rules(), { messages }),
        },
      );
    }
    const Decorated = Component({
      selector: "test-host",
      imports: [ReactiveFormsModule, VALIDONCE_DIRECTIVES],
      template: tpl,
    })(Host);
    const fixture = TestBed.createComponent(Decorated);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const host = fixture.componentInstance as Host;
    const q = (id: string) => root.querySelector(`#${id}`) as HTMLElement;
    const settle = async () => {
      await fixture.whenStable();
      await Promise.resolve();
      await fixture.whenStable();
    };
    const status = () =>
      root.querySelector("[data-validonce-status]") as HTMLElement;
    return { fixture, root, host, q, settle, status };
  }

  it("marks a field required at once, without the native attribute, and announces it", async () => {
    const { host, q, settle, status } = await setup();
    expect(q("company").hasAttribute("aria-required")).toBe(false);
    host.form.controls.plan.setValue("pro");
    await settle();
    expect(q("company").getAttribute("aria-required")).toBe("true");
    expect(q("company").hasAttribute("data-validonce-required")).toBe(true);
    expect(q("company").hasAttribute("required")).toBe(false);
    expect(status().textContent).toBe("Company is now required.");
    host.form.controls.plan.setValue("free");
    await settle();
    expect(q("company").hasAttribute("aria-required")).toBe(false);
    expect(q("company").hasAttribute("data-validonce-required")).toBe(false);
    expect(status().textContent).toBe("Company is no longer required.");
  });

  it("marks always-required fields from the start and never announces them", async () => {
    const { host, q, settle, status } = await setup({
      idPrefix: "error",
      labels: { company: "Company" },
      required: ["start"],
    });
    await settle();
    expect(q("start").getAttribute("aria-required")).toBe("true");
    expect(q("start").hasAttribute("data-validonce-required")).toBe(true);
    expect(q("company").hasAttribute("aria-required")).toBe(false);
    host.form.controls.plan.setValue("pro");
    await settle();
    expect(status().textContent).toBe("Company is now required.");
    expect(q("start").getAttribute("aria-required")).toBe("true");
  });

  it("adds one visually hidden status region with the right attributes", async () => {
    const { root, status } = await setup();
    expect(root.querySelectorAll("[data-validonce-status]")).toHaveLength(1);
    expect(status().getAttribute("role")).toBe("status");
    expect(status().getAttribute("aria-live")).toBe("polite");
    expect(status().getAttribute("aria-atomic")).toBe("true");
    expect(status().style.position).toBe("absolute");
  });

  it("reuses a [data-validonce-status] element the form already has", async () => {
    const { host, root, settle } = await setup(
      { labels: { company: "Company" } },
      template.replace(
        "</form>",
        '<div data-validonce-status id="mine"></div></form>',
      ),
    );
    expect(root.querySelectorAll("[data-validonce-status]")).toHaveLength(1);
    host.form.controls.plan.setValue("pro");
    await settle();
    const mine = root.querySelector("#mine") as HTMLElement;
    expect(mine.textContent).toBe("Company is now required.");
    expect(mine.getAttribute("role")).toBe("status");
  });

  it("announceRequired: false keeps the region silent", async () => {
    const { host, q, settle, status } = await setup({
      announceRequired: false,
    });
    host.form.controls.plan.setValue("pro");
    await settle();
    expect(q("company").getAttribute("aria-required")).toBe("true");
    expect(status().textContent).toBe("");
  });

  it("announces the same sentence twice by clearing in between", async () => {
    const { host, settle, status } = await setup();
    const seen: string[] = [];
    const observer = new MutationObserver(() =>
      seen.push(status().textContent ?? ""),
    );
    observer.observe(status(), { childList: true, characterData: true });
    for (const plan of ["pro", "free", "pro"]) {
      host.form.controls.plan.setValue(plan);
      await settle();
      await new Promise((r) => setTimeout(r, 0));
    }
    observer.disconnect();
    expect(seen.filter((t) => t === "Company is now required.")).toHaveLength(
      2,
    );
    expect(seen).toContain("");
  });

  it("an error waits for blur: choosing Pro does not show Company's error", async () => {
    const { host, q, settle } = await setup();
    host.form.controls.plan.setValue("pro");
    await settle();
    expect(q("company").hasAttribute("aria-invalid")).toBe(false);
    expect(q("company").hasAttribute("aria-describedby")).toBe(false);
    expect(q("error-company").textContent).toBe("");
    q("company").dispatchEvent(new Event("blur"));
    await settle();
    expect(q("company").getAttribute("aria-invalid")).toBe("true");
    expect(q("company").getAttribute("aria-describedby")).toBe("error-company");
    expect(q("error-company").textContent).toBe("Company is required");
    // from now on it follows typing
    (q("company") as HTMLInputElement).value = "Example Co";
    q("company").dispatchEvent(new Event("input"));
    await settle();
    expect(q("company").hasAttribute("aria-invalid")).toBe(false);
    expect(q("error-company").textContent).toBe("");
  });

  it("the error element gets the id and aria-live", async () => {
    const { q } = await setup();
    expect(q("error-company").getAttribute("id")).toBe("error-company");
    expect(q("error-company").getAttribute("aria-live")).toBe("polite");
  });

  it("default ids use the library prefix", async () => {
    const { q, host, settle } = await setup({});
    expect(q("validonce-error-company").getAttribute("id")).toBe(
      "validonce-error-company",
    );
    host.form.controls.plan.setValue("pro");
    q("company").dispatchEvent(new Event("blur"));
    await settle();
    expect(q("company").getAttribute("aria-describedby")).toBe(
      "validonce-error-company",
    );
  });

  it('reveal: "input" shows an error as the user types', async () => {
    const { host, q, settle } = await setup({ reveal: "input" });
    host.form.controls.plan.setValue("pro");
    await settle();
    expect(q("company").getAttribute("aria-invalid")).toBe("true");
  });

  it("a submit attempt reveals every error and focuses the first invalid control in document order", async () => {
    const { host, root, q, settle } = await setup();
    document.body.append(root);
    host.form.controls.plan.setValue("pro");
    host.form.controls.start.setValue("2026-03-10");
    host.form.controls.end.setValue("2026-03-01");
    await settle();
    expect(q("end").hasAttribute("aria-invalid")).toBe(false);
    root.querySelector("form")?.dispatchEvent(new Event("submit"));
    await settle();
    expect(host.submits).toBe(1);
    expect(q("company").getAttribute("aria-invalid")).toBe("true");
    expect(q("end").getAttribute("aria-invalid")).toBe("true");
    expect(q("error-end").textContent).toBe("End must not be before start");
    expect(document.activeElement).toBe(q("company"));
    root.remove();
  });

  it("focusOnInvalidSubmit: false leaves focus alone", async () => {
    const { host, root, q, settle } = await setup({
      focusOnInvalidSubmit: false,
    });
    document.body.append(root);
    host.form.controls.plan.setValue("pro");
    await settle();
    root.querySelector("form")?.dispatchEvent(new Event("submit"));
    await settle();
    expect(document.activeElement).not.toBe(q("company"));
    root.remove();
  });

  it("a server error is shown at once, and focusFirstInvalid reaches it", async () => {
    const { fixture, host, root, q, settle } = await setup();
    document.body.append(root);
    host.form.controls.end.setErrors({ [SERVER_ERROR_KEY]: "Server: bad end" });
    await settle();
    expect(q("end").getAttribute("aria-invalid")).toBe("true");
    expect(q("end").getAttribute("aria-describedby")).toBe("error-end");
    expect(q("error-end").textContent).toBe("Server: bad end");
    const directive = fixture.debugElement.children[0]?.injector.get(
      ValidonceFormDirective,
    );
    directive?.focusFirstInvalid();
    expect(document.activeElement).toBe(q("end"));
    root.remove();
  });

  it("new rules replace the old ones without announcing", async () => {
    const { host, q, settle, status } = await setup();
    host.form.controls.plan.setValue("pro");
    await settle();
    host.rules.set([]);
    await settle();
    expect(q("company").hasAttribute("aria-required")).toBe(false);
    expect(status().textContent).toBe("Company is now required.");
  });

  it("the status region is removed with the form", async () => {
    const { fixture, root } = await setup();
    expect(root.querySelector("[data-validonce-status]")).not.toBeNull();
    fixture.destroy();
    expect(document.querySelector("[data-validonce-status]")).toBeNull();
  });
});

describe("controlErrorMessage", () => {
  it("prefers a server error, then any error with text", () => {
    expect(controlErrorMessage(null)).toBeUndefined();
    expect(controlErrorMessage({ required: true })).toBeUndefined();
    expect(controlErrorMessage({ required: { message: "Needed" } })).toBe(
      "Needed",
    );
    expect(controlErrorMessage({ a: "A text", server: "Server text" })).toBe(
      "Server text",
    );
    expect(controlErrorMessage({ validonce: { message: "From rule" } })).toBe(
      "From rule",
    );
  });
});
