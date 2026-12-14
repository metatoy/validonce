// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { zodResolver } from "@hookform/resolvers/zod";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import {
  createRequiredTracker,
  requiredNow,
  withAlwaysRequired,
} from "../src/a11y";
import {
  changedField,
  createAnnouncer,
  dependentFields,
  fieldStateOf,
  liveOptions,
  registerDeps,
  watchedFields,
} from "../src/react-hook-form";
import type { Rule } from "../src/types";
import { withRules } from "../src/zod";

const rules: Rule[] = [
  {
    id: "S.required_when.company",
    kind: "required_when",
    field: "company",
    when: {
      all: [
        { eq: { field: "plan", value: "pro" } },
        { present: { field: "region" } },
      ],
    },
    message: { key: "k1" },
  },
  {
    id: "S.compare.end",
    kind: "compare",
    left: { field: "end" },
    op: "ge",
    right: { field: "start" },
    type: "string",
    message: { key: "k2" },
  },
  {
    id: "S.at_least_one_of.email",
    kind: "at_least_one_of",
    fields: ["email", "phone", "fax"],
    message: { key: "k3" },
  },
  {
    id: "S.server",
    kind: "compare",
    left: { field: "qty" },
    op: "ge",
    right: { value: 1 },
    type: "number",
    server_only: true,
    message: { key: "k4" },
  },
];

describe("dependentFields", () => {
  test("required_when, compare and group rules", () => {
    expect(dependentFields(rules)).toEqual({
      fax: ["email"],
      phone: ["email"],
      plan: ["company"],
      region: ["company"],
      start: ["end"],
    });
  });

  test("accepts a RuleSet; honours an explicit path", () => {
    const withPath: Rule = { ...(rules[1] as Rule), path: "start" };
    expect(dependentFields({ rules: [withPath] })).toEqual({ end: ["start"] });
  });
});

describe("registerDeps", () => {
  test("returns register options", () => {
    const deps = registerDeps(rules);
    expect(deps("plan")).toEqual({ deps: ["company"] });
    expect(deps("company")).toEqual({});
    expect(deps("toString")).toEqual({});
    const options = { required: false, ...deps("start") };
    expect(options.deps).toEqual(["end"]);
  });
});

// Rendering is not needed here: this checks the resolver (the validation that
// `deps` re-triggers) reports each dependent path for the same input.
test("resolver reports exactly the paths deps re-check", async () => {
  const schema = withRules(
    z.object({
      plan: z.string().optional(),
      region: z.string().optional(),
      company: z.string().optional(),
      start: z.string().optional(),
      end: z.string().optional(),
      email: z.string().optional(),
      phone: z.string().optional(),
      fax: z.string().optional(),
      qty: z.number().optional(),
    }),
    rules,
  );
  const res = await zodResolver(schema)(
    { plan: "pro", region: "x", start: "b", end: "a" } as never,
    undefined,
    { fields: {}, shouldUseNativeValidation: false } as never,
  );
  const errors = Object.keys(res.errors as object).sort();
  const reported = new Set(Object.values(dependentFields(rules)).flat());
  expect(errors).toEqual(["company", "email", "end"]);
  for (const e of errors) expect(reported.has(e)).toBe(true);
});

describe("useValidonceA11y helpers", () => {
  const a11yRules: Rule[] = [
    ...rules.filter((r) => r.id !== "S.server"),
    {
      id: "S.server_only.secret",
      kind: "required_when",
      field: "secret",
      when: { eq: { field: "mode", value: "x" } },
      message: { key: "k9" },
      server_only: true,
    },
  ];

  test("watchedFields lists only fields client-side rules read", () => {
    const names = watchedFields(a11yRules);
    expect(names).toEqual(
      [
        "company",
        "email",
        "end",
        "fax",
        "phone",
        "plan",
        "region",
        "start",
      ].sort(),
    );
    expect(names).not.toContain("secret");
    expect(names).not.toContain("mode");
    expect(watchedFields({ rules: a11yRules })).toEqual(names);
  });

  test("changedField names a single changed field", () => {
    const names = ["a", "b", "c"];
    expect(changedField(names, [1, 2, 3], [1, 9, 3])).toBe("b");
    expect(changedField(names, [1, 2, 3], [1, 2, 3])).toBeUndefined();
    expect(changedField(names, [1, 2, 3], [0, 9, 3])).toBeUndefined();
  });

  test("required state and announcement from the tracker", () => {
    const tracker = createRequiredTracker(a11yRules, {
      labels: { company: "Company" },
    });
    const base = { plan: "free", region: "eu" };
    expect(tracker.update(base).announcement).toBe("");
    const pro = tracker.update({ ...base, plan: "pro" }, "plan");
    expect(pro.state.required).toContain("company");
    expect(pro.announcement).toBe("Company is now required.");
    const back = tracker.update(base, "plan");
    expect(back.announcement).toBe("Company is no longer required.");
  });

  test("always-required fields come from the live options, merged and never announced", () => {
    const ref = {
      current: {
        required: ["start", "company"],
        labels: { company: "Company" },
      },
    };
    const tracker = createRequiredTracker(a11yRules, liveOptions(ref));
    const base = { plan: "free", region: "eu" };
    // company is listed, but a rule decides it: only start is always required.
    expect(tracker.update(base).state.required).toEqual(["start"]);
    expect(tracker.update({ ...base, plan: "pro" }, "plan").announcement).toBe(
      "Company is now required.",
    );
    expect(tracker.update(base, "plan").announcement).toBe(
      "Company is no longer required.",
    );
    expect(
      withAlwaysRequired(requiredNow(a11yRules, base), ["email"]).required,
    ).toEqual(["email"]);
  });

  test("an unrelated field announces nothing", () => {
    const tracker = createRequiredTracker(a11yRules, {
      labels: { company: "Company" },
    });
    const base = { plan: "pro", region: "eu" };
    tracker.update(base);
    expect(
      tracker.update({ ...base, start: "2026-01-01" }, "start").announcement,
    ).toBe("");
  });

  test("createAnnouncer clears, then sets on a later tick; the text stays clean", () => {
    vi.useFakeTimers();
    try {
      const seen: string[] = [];
      const a = createAnnouncer((t) => seen.push(t));
      a.announce("Company is now required.");
      a.announce("Company is now required.");
      expect(seen).toEqual(["", ""]);
      vi.runAllTimers();
      expect(seen).toEqual(["", "", "Company is now required."]);
      a.announce("");
      expect(seen.at(-1)).toBe("");
      a.announce("x");
      a.cancel();
      vi.runAllTimers();
      expect(seen.at(-1)).toBe("");
      expect(seen.join("")).not.toContain("\u200B");
    } finally {
      vi.useRealTimers();
    }
  });

  test("liveOptions: a later labels change is used without a bogus announcement", () => {
    const ref: { current: { labels: Record<string, string> } } = {
      current: { labels: { company: "Company" } },
    };
    const tracker = createRequiredTracker(a11yRules, liveOptions(ref));
    const base = { plan: "free", region: "eu" };
    expect(tracker.update(base).announcement).toBe("");
    ref.current = { labels: { company: "Firma" } };
    expect(tracker.update(base).announcement).toBe("");
    expect(
      tracker.update({ ...base, plan: "pro" }, "plan").announcement,
    ).toContain("Firma");
  });

  const err = { type: "required", message: "Company is required" };
  const base = { name: "company", required: true, error: err };

  test("blur reveal: hidden before touch, shown after touch or submit", () => {
    const before = fieldStateOf({
      ...base,
      touched: undefined,
      submitted: false,
    });
    expect(before.invalid).toBe(false);
    expect(before.message).toBeUndefined();
    expect(before.required).toBe(true);
    expect(
      fieldStateOf({ ...base, touched: true, submitted: false }),
    ).toMatchObject({
      invalid: true,
      message: "Company is required",
      errorId: "validonce-error-company",
    });
    expect(
      fieldStateOf({ ...base, touched: false, submitted: true }).invalid,
    ).toBe(true);
  });

  test("input reveal shows at once; no error is never invalid", () => {
    expect(
      fieldStateOf({
        ...base,
        touched: false,
        submitted: false,
        reveal: "input",
      }).invalid,
    ).toBe(true);
    expect(
      fieldStateOf({
        ...base,
        error: undefined,
        touched: true,
        submitted: true,
      }).invalid,
    ).toBe(false);
  });

  test("server errors are revealed at once", () => {
    const s = fieldStateOf({
      ...base,
      error: { type: "server", message: "Taken" },
      touched: false,
      submitted: false,
    });
    expect(s.invalid).toBe(true);
    expect(s.message).toBe("Taken");
  });

  test("idPrefix is used", () => {
    expect(
      fieldStateOf({ ...base, touched: true, submitted: false, idPrefix: "x" })
        .errorId,
    ).toBe("x-company");
  });
});
