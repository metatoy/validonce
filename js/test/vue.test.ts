// @vitest-environment happy-dom
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { useForm, validate } from "vee-validate";
import { describe, expect, test, vi } from "vitest";
import { createApp, h, nextTick, reactive, ref, watch } from "vue";
import { z } from "zod";
import type { Rule } from "../src/types";
import {
  toVeeSchema,
  useValidonceA11y,
  veePath,
  watchDependents,
} from "../src/vue";
import { withRules } from "../src/zod";

const rules: Rule[] = [
  {
    id: "S.required_when.company",
    kind: "required_when",
    field: "company",
    when: { eq: { field: "plan", value: "pro" } },
    message: { key: "rules.company_required" },
  },
  {
    id: "S.compare.end",
    kind: "compare",
    left: { field: "end" },
    op: "ge",
    right: { field: "start" },
    type: "string",
    message: { key: "rules.end_after_start" },
  },
];

const schema = withRules(
  z.object({
    plan: z.enum(["free", "pro"]),
    company: z.string().nullable(),
    start: z.string(),
    end: z.string().nullable(),
  }),
  rules,
  { messages: { "rules.company_required": "Company is required" } },
);

describe("veePath", () => {
  test("joins keys, numbers become indexes, objects use key", () => {
    expect(veePath(["a", "b"])).toBe("a.b");
    expect(veePath(["items", 1, "end"])).toBe("items[1].end");
    expect(veePath([{ key: "a" }, { key: 0 }])).toBe("a[0]");
    expect(veePath(undefined)).toBe("");
  });
});

describe("toVeeSchema", () => {
  test("has the vee-validate brand and returns the parsed value", async () => {
    const typed = toVeeSchema(schema);
    expect(typed.__type).toBe("VVTypedSchema");
    const ok = { plan: "free" as const, company: null, start: "a", end: null };
    expect(await typed.parse(ok)).toEqual({ value: ok, errors: [] });
  });

  test("groups issues by path, rule errors with field errors", async () => {
    const res = await toVeeSchema(schema).parse({
      plan: "pro",
      company: null,
      start: "2026-03-10",
      end: "2026-03-01",
    } as never);
    expect(res.value).toBeUndefined();
    expect(res.errors).toEqual([
      { path: "company", errors: ["Company is required"] },
      { path: "end", errors: ["This value is not allowed here."] },
    ]);
  });

  test("a failed field type check and a rule error both appear", async () => {
    const res = await toVeeSchema(schema).parse({
      plan: "pro",
      company: null,
      start: 5,
      end: null,
    } as never);
    expect(res.errors.map((e) => e.path).sort()).toEqual(["company", "start"]);
  });

  test("works with vee-validate's own validate()", async () => {
    const bad = await validate(
      { plan: "pro", company: null, start: "a", end: null } as never,
      toVeeSchema(schema),
    );
    expect(bad.valid).toBe(false);
    expect(bad.errors).toEqual(["Company is required"]);
  });
});

describe("watchDependents", () => {
  function setup() {
    const values = reactive<Record<string, unknown>>({
      plan: "free",
      company: null,
      start: "",
      end: null,
    });
    const validateField = vi.fn(async () => ({}));
    const stop = watchDependents({ values, validateField }, rules);
    return { values, validateField, stop };
  }

  test("a changed field re-validates the fields that read it", async () => {
    const { values, validateField } = setup();
    values.plan = "pro";
    await nextTick();
    expect(validateField.mock.calls).toEqual([["company"]]);
    values.start = "2026-01-01";
    await nextTick();
    expect(validateField.mock.calls).toEqual([["company"], ["end"]]);
  });

  test("a field nothing depends on triggers nothing; no change, no call", async () => {
    const { values, validateField } = setup();
    values.company = "Example Co";
    values.end = "2026-02-01";
    values.plan = "free";
    await nextTick();
    expect(validateField).not.toHaveBeenCalled();
  });

  test("stop() ends the watchers", async () => {
    const { values, validateField, stop } = setup();
    stop();
    values.plan = "pro";
    await nextTick();
    expect(validateField).not.toHaveBeenCalled();
  });

  test("server_only rules are ignored", async () => {
    const values = reactive<Record<string, unknown>>({ a: 1, b: 1 });
    const validateField = vi.fn(async () => ({}));
    const serverOnly: Rule = {
      id: "S.c",
      kind: "compare",
      left: { field: "b" },
      op: "ge",
      right: { field: "a" },
      type: "number",
      server_only: true,
      message: { key: "k" },
    };
    watchDependents({ values, validateField }, [serverOnly]);
    values.a = 2;
    await nextTick();
    expect(validateField).not.toHaveBeenCalled();
  });

  test("in-place array changes re-validate (present on an array field)", async () => {
    const values = reactive<Record<string, unknown>>({
      tags: [],
      company: null,
    });
    const validateField = vi.fn(async () => ({}));
    const arrayRule: Rule = {
      id: "S.required_when.company",
      kind: "required_when",
      field: "company",
      when: { present: { field: "tags" } },
      message: { key: "k" },
    };
    watchDependents({ values, validateField }, [arrayRule]);
    (values.tags as string[]).push("a");
    await nextTick();
    expect(validateField.mock.calls).toEqual([["company"]]);
    (values.tags as string[]).splice(0);
    await nextTick();
    expect(validateField.mock.calls).toEqual([["company"], ["company"]]);
  });
});

describe("useValidonceA11y", () => {
  function fake() {
    const values = reactive<Record<string, unknown>>({
      plan: "free",
      company: null,
      start: "",
      end: null,
    });
    const errors = ref<Record<string, string | undefined>>({});
    const submitCount = ref(0);
    const touchedSet = new Set<string>();
    const form = {
      values,
      errors,
      submitCount,
      isFieldTouched: (n: string) => touchedSet.has(n),
      setFieldTouched: (n: string, t: boolean) => {
        if (t) touchedSet.add(n);
      },
    };
    return { values, errors, submitCount, form };
  }

  test("always-required fields are marked from the start and never announced", async () => {
    const { values, form } = fake();
    const a11y = useValidonceA11y(rules, form, {
      labels: { company: "Company" },
      required: ["email", "plan"],
    });
    expect(a11y.required.value).toEqual(["email", "plan"]);
    expect(a11y.field("email")["aria-required"]).toBe("true");
    expect(a11y.field("email")["data-validonce-required"]).toBe("");
    values.plan = "pro";
    await nextTick();
    await nextTick();
    expect(a11y.required.value).toEqual(["company", "email", "plan"]);
    values.plan = "free";
    await nextTick();
    await nextTick();
    expect(a11y.required.value).toEqual(["email", "plan"]);
    expect(a11y.status.value.text).toBe("Company is no longer required.");
  });

  test("required state appears at once and is announced", async () => {
    const { values, form } = fake();
    const a11y = useValidonceA11y(rules, form, {
      labels: { company: "Company" },
    });
    expect(a11y.required.value).toEqual([]);
    expect(a11y.field("company")["aria-required"]).toBeUndefined();
    values.plan = "pro";
    await nextTick();
    await nextTick();
    expect(a11y.required.value).toEqual(["company"]);
    const attrs = a11y.field("company");
    expect(attrs["aria-required"]).toBe("true");
    expect(attrs["data-validonce-required"]).toBe("");
    expect(attrs["aria-invalid"]).toBeUndefined();
    expect(a11y.status.value.text).toBe("Company is now required.");
    expect(a11y.status.value.props).toEqual({
      role: "status",
      "aria-live": "polite",
      "aria-atomic": "true",
    });
    values.plan = "free";
    await nextTick();
    await nextTick();
    expect(a11y.field("company")["aria-required"]).toBeUndefined();
    expect(a11y.status.value.text).toBe("Company is no longer required.");
  });

  test("the first state is not announced; announceRequired: false stays silent", async () => {
    const { values, form } = fake();
    values.plan = "pro";
    const a11y = useValidonceA11y(rules, form);
    expect(a11y.required.value).toEqual(["company"]);
    expect(a11y.status.value.text).toBe("");
    const quiet = fake();
    const q = useValidonceA11y(rules, quiet.form, { announceRequired: false });
    quiet.values.plan = "pro";
    await nextTick();
    await nextTick();
    expect(q.required.value).toEqual(["company"]);
    expect(q.status.value.text).toBe("");
  });

  test("the same sentence announced twice clears in between", async () => {
    const { values, form } = fake();
    const a11y = useValidonceA11y(rules, form, {
      labels: { company: "Company" },
    });
    const seen: string[] = [];
    const stop = watch(
      () => a11y.status.value.text,
      (t) => seen.push(t),
      { flush: "sync" },
    );
    values.plan = "pro";
    await nextTick();
    await nextTick();
    values.plan = "free";
    await nextTick();
    await nextTick();
    values.plan = "pro";
    await nextTick();
    await nextTick();
    stop();
    expect(seen).toEqual([
      "Company is now required.",
      "",
      "Company is no longer required.",
      "",
      "Company is now required.",
    ]);
  });

  test("blur reveal: an error waits for blur or submit, then follows typing", async () => {
    const { errors, submitCount, form } = fake();
    const a11y = useValidonceA11y(rules, form, { idPrefix: "error" });
    errors.value = { company: "Company is required" };
    expect(a11y.state("company")).toMatchObject({
      invalid: false,
      message: undefined,
      errorId: "error-company",
    });
    expect(a11y.field("company")["aria-invalid"]).toBeUndefined();
    a11y.field("company").onBlur();
    expect(a11y.state("company").invalid).toBe(true);
    expect(a11y.field("company")["aria-invalid"]).toBe("true");
    expect(a11y.field("company")["aria-describedby"]).toBe("error-company");
    expect(a11y.state("company").message).toBe("Company is required");
    // a field never blurred shows its error after a submit attempt
    errors.value = { company: "Company is required", end: "Bad end" };
    expect(a11y.state("end").invalid).toBe(false);
    submitCount.value = 1;
    expect(a11y.state("end").message).toBe("Bad end");
  });

  test('reveal: "input" shows errors at once', () => {
    const { errors, form } = fake();
    const a11y = useValidonceA11y(rules, form, { reveal: "input" });
    errors.value = { end: "Bad end" };
    expect(a11y.state("end").invalid).toBe(true);
  });

  test("a server error shows at once and wins", () => {
    const { form } = fake();
    const server = ref<Record<string, string>>({});
    const a11y = useValidonceA11y(rules, form, { serverErrors: server });
    expect(a11y.state("company").invalid).toBe(false);
    server.value = { company: "Server says no" };
    expect(a11y.state("company")).toMatchObject({
      invalid: true,
      message: "Server says no",
    });
  });

  test("watches only the fields client rules read; server_only rules are ignored", async () => {
    const { values, form } = fake();
    const serverOnly: Rule = {
      id: "S.c",
      kind: "required_when",
      field: "note",
      when: { eq: { field: "flag", value: true } },
      server_only: true,
      message: { key: "k" },
    };
    const a11y = useValidonceA11y([...rules, serverOnly], form);
    values.flag = true;
    await nextTick();
    await nextTick();
    expect(a11y.required.value).toEqual([]);
  });

  test("replaceRules swaps the rules and announces nothing", async () => {
    const { values, form } = fake();
    values.plan = "pro";
    const a11y = useValidonceA11y([], form);
    expect(a11y.required.value).toEqual([]);
    a11y.replaceRules(rules);
    await nextTick();
    expect(a11y.required.value).toEqual(["company"]);
    expect(a11y.status.value.text).toBe("");
  });

  test("works with vee-validate's useForm and focuses the first invalid control", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    let a11y!: ReturnType<typeof useValidonceA11y>;
    let submit!: (e?: Event) => Promise<void>;
    const app = createApp({
      setup() {
        // biome-ignore lint/correctness/useHookAtTopLevel: a Vue setup(), not React
        const form = useForm({
          validationSchema: toVeeSchema(schema),
          initialValues: { plan: "pro", company: null, start: "", end: null },
        });
        // biome-ignore lint/correctness/useHookAtTopLevel: a Vue setup(), not React
        a11y = useValidonceA11y(rules, form, {
          labels: { company: "Company" },
        });
        submit = form.handleSubmit(() => {}, a11y.onInvalidSubmit);
        return () =>
          h("form", [
            h("input", { id: "plan", ...a11y.field("plan") }),
            h("input", {
              id: "company",
              ...a11y.field("company"),
              onInput: (e: Event) =>
                form.setFieldValue(
                  "company",
                  (e.target as HTMLInputElement).value,
                ),
            }),
            h("p", a11y.error("company"), a11y.state("company").message),
          ]);
      },
    });
    app.mount(host);
    await nextTick();
    expect(a11y.required.value).toEqual(["company"]);
    const company = host.querySelector("#company") as HTMLInputElement;
    expect(company.getAttribute("aria-required")).toBe("true");
    expect(company.hasAttribute("aria-invalid")).toBe(false);
    await submit();
    await nextTick();
    await nextTick();
    expect(company.getAttribute("aria-invalid")).toBe("true");
    expect(company.getAttribute("aria-describedby")).toBe(
      "validonce-error-company",
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(document.activeElement).toBe(company);
    app.unmount();
    host.remove();
  });
});
