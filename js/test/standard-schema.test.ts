// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { type } from "arktype";
import * as v from "valibot";
import { describe, expect, expectTypeOf, test } from "vitest";
import { z } from "zod";
import {
  evaluate,
  type Issue,
  liveRules,
  parseRuleSet,
  type Rule,
} from "../src/index";
import {
  type StandardSchemaV1,
  type ValidonceStandardIssue,
  withRules,
} from "../src/standard-schema";
import { withRules as zodWithRules } from "../src/zod";

const ruleSet = parseRuleSet({
  version: 1,
  rules: [
    {
      id: "Signup.required_when.company",
      kind: "required_when",
      field: "company",
      when: { eq: { field: "plan", value: "pro" } },
      message: { key: "rules.company_required" },
    },
    {
      id: "Signup.compare.end",
      kind: "compare",
      left: { field: "end" },
      op: "ge",
      right: { field: "start" },
      type: "date",
      message: { key: "rules.end_after_start" },
    },
    {
      id: "Signup.compare.quantity",
      kind: "compare",
      left: { field: "quantity" },
      op: "ge",
      right: { value: 1 },
      type: "number",
      message: { key: "rules.quantity_min", params: { min: 1 } },
    },
    {
      id: "Signup.required_when.server",
      kind: "required_when",
      field: "company",
      when: { present: { field: "plan" } },
      message: { key: "rules.server" },
      server_only: true,
    },
  ],
});

const messages = {
  "rules.company_required": "Company is required on the Pro plan",
  "rules.end_after_start": "End date must be on or after the start date",
  "rules.quantity_min": "Quantity must be at least {min}",
};

const zodSchema = z.object({
  plan: z.enum(["free", "pro"]),
  company: z.string().nullable(),
  email: z.string().min(1, "Email is required"),
  start: z.string().min(1),
  end: z.string().nullable(),
  quantity: z.number(),
});

const valibotSchema = v.object({
  plan: v.picklist(["free", "pro"]),
  company: v.nullable(v.string()),
  email: v.pipe(v.string(), v.minLength(1, "Email is required")),
  start: v.pipe(v.string(), v.minLength(1)),
  end: v.nullable(v.string()),
  quantity: v.number(),
});

// The same form in three validators.
const schemas: Record<string, StandardSchemaV1> = {
  zod: zodSchema,
  valibot: valibotSchema,
  arktype: type({
    plan: "'free' | 'pro'",
    company: "string | null",
    email: "string > 0",
    start: "string > 0",
    end: "string | null",
    quantity: "number",
  }),
};

const valid = {
  plan: "pro",
  company: "Example Co",
  email: "a@example.test",
  start: "2026-12-01",
  end: "2026-12-05",
  quantity: 2,
};
const cases: Record<string, Record<string, unknown>> = {
  valid,
  "pro without a company": { ...valid, company: null },
  "end before start, quantity 0": {
    ...valid,
    plan: "free",
    company: null,
    end: "2026-11-01",
    quantity: 0,
  },
  "a field error and a rule error": { ...valid, company: null, email: "" },
};

const pathKey = (path: StandardSchemaV1.Issue["path"]): string =>
  (path ?? []).map((s) => String(typeof s === "object" ? s.key : s)).join(".");

async function ruleIssues(
  schema: StandardSchemaV1,
  value: unknown,
): Promise<string[]> {
  const result = await schema["~standard"].validate(value);
  const texts = new Set(
    Object.values(messages).map((m) => m.replace("{min}", "1")),
  );
  return (result.issues ?? [])
    .filter((i) => texts.has(i.message))
    .map((i) => `${pathKey(i.path)}: ${i.message}`)
    .sort();
}

describe("withRules (Standard Schema)", () => {
  const reference = zodWithRules(zodSchema, ruleSet, { messages });

  for (const [name, schema] of Object.entries(schemas)) {
    describe(name, () => {
      const wrapped = withRules(schema, ruleSet, { messages });

      test("is a Standard Schema with vendor validonce", () => {
        expect(wrapped["~standard"].version).toBe(1);
        expect(wrapped["~standard"].vendor).toBe("validonce");
      });

      for (const [label, value] of Object.entries(cases)) {
        test(`${label}: the same rule errors as validonce/zod`, async () => {
          expect(await ruleIssues(wrapped, value)).toEqual(
            await ruleIssues(reference, value),
          );
        });
      }

      test("valid input returns the validator's value and no issues", async () => {
        const result = await wrapped["~standard"].validate(valid);
        expect(result.issues).toBeUndefined();
        expect((result as { value: unknown }).value).toEqual(valid);
      });

      test("a field error and a rule error come back together", async () => {
        const result = await wrapped["~standard"].validate(
          cases["a field error and a rule error"],
        );
        const paths = (result.issues ?? []).map((i) => pathKey(i.path));
        expect(paths).toContain("email");
        expect(paths).toContain("company");
      });
    });
  }

  test("a rule issue carries the rule id, key and params", async () => {
    const wrapped = withRules(schemas.valibot as StandardSchemaV1, ruleSet, {
      messages,
    });
    const result = await wrapped["~standard"].validate({
      ...valid,
      quantity: 0,
    });
    const issue = (result.issues ?? []).find(
      (i) => pathKey(i.path) === "quantity",
    ) as ValidonceStandardIssue;
    expect(issue.message).toBe("Quantity must be at least 1");
    expect(issue.validonce).toEqual({
      ruleId: "Signup.compare.quantity",
      key: "rules.quantity_min",
      params: { min: 1 },
    });
  });

  test("server_only rules are skipped", async () => {
    const wrapped = withRules(schemas.valibot as StandardSchemaV1, ruleSet);
    // Free plan, no company: only the server_only rule would object.
    const result = await wrapped["~standard"].validate({
      ...valid,
      plan: "free",
      company: null,
    });
    expect(result.issues).toBeUndefined();
  });

  test("accepts a plain rule array", async () => {
    const wrapped = withRules(schemas.zod as StandardSchemaV1, ruleSet.rules, {
      messages,
    });
    expect(await ruleIssues(wrapped, cases["pro without a company"])).toEqual([
      "company: Company is required on the Pro plan",
    ]);
  });

  test("a key with no message falls back to the default for the rule kind", async () => {
    const wrapped = withRules(schemas.zod as StandardSchemaV1, ruleSet);
    const result = await wrapped["~standard"].validate(
      cases["pro without a company"],
    );
    expect(result.issues?.[0]?.message).toBe("This field is required.");
  });

  test("live rules are read on every validation", async () => {
    const live = liveRules({ version: 1, rules: [ruleSet.rules[0]] });
    const wrapped = withRules(schemas.valibot as StandardSchemaV1, live, {
      messages,
    });
    const value = { ...valid, quantity: 0 };
    expect(await ruleIssues(wrapped, value)).toEqual([]);
    live.replace({ version: 1, rules: [ruleSet.rules[2]] });
    expect(await ruleIssues(wrapped, value)).toEqual([
      "quantity: Quantity must be at least 1",
    ]);
  });

  test("an async validator is awaited", async () => {
    const asyncSchema: StandardSchemaV1 = {
      "~standard": {
        version: 1,
        vendor: "test",
        validate: async (value) => ({ value }),
      },
    };
    const wrapped = withRules(asyncSchema, ruleSet, { messages });
    const pending = wrapped["~standard"].validate(
      cases["pro without a company"],
    );
    expect(pending).toBeInstanceOf(Promise);
    expect((await pending).issues?.map((i) => i.message)).toEqual([
      "Company is required on the Pro plan",
    ]);
  });

  test("a synchronous validator stays synchronous", () => {
    const wrapped = withRules(schemas.zod as StandardSchemaV1, ruleSet);
    expect(wrapped["~standard"].validate(valid)).not.toBeInstanceOf(Promise);
  });

  test("input that is not an object gets the validator's issues only", async () => {
    const wrapped = withRules(schemas.valibot as StandardSchemaV1, ruleSet);
    for (const value of [null, "text", 3, [valid]]) {
      const result = await wrapped["~standard"].validate(value);
      expect(result.issues?.length).toBeGreaterThan(0);
      expect(
        (result.issues ?? []).some((i) => "validonce" in (i as object)),
      ).toBe(false);
    }
  });

  test("rejects something that is not a Standard Schema", () => {
    for (const bad of [null, undefined, {}, { "~standard": { version: 2 } }]) {
      expect(() => withRules(bad as never, ruleSet)).toThrow(
        /Standard Schema v1/,
      );
    }
  });

  test("keeps the validator's input and output types", () => {
    const wrapped = withRules(zodSchema, ruleSet);
    expectTypeOf<StandardSchemaV1.InferOutput<typeof wrapped>>().toEqualTypeOf<
      z.output<typeof zodSchema>
    >();
    expectTypeOf<StandardSchemaV1.InferInput<typeof wrapped>>().toEqualTypeOf<
      z.input<typeof zodSchema>
    >();
  });
});

describe("form libraries that take a Standard Schema", () => {
  test("react-hook-form's standardSchemaResolver puts rule errors on their fields", async () => {
    const resolver = standardSchemaResolver(
      withRules(valibotSchema, ruleSet, { messages }),
    );
    const { errors } = await resolver(
      { ...valid, company: null, quantity: 0 } as never,
      undefined,
      { fields: {}, shouldUseNativeValidation: false } as never,
    );
    const e = errors as Record<string, { message?: string }>;
    expect(e.company?.message).toBe("Company is required on the Pro plan");
    expect(e.quantity?.message).toBe("Quantity must be at least 1");
  });
});

// Every conformance case, through the wrapper: the rule issues are exactly evaluate()'s.
interface Case {
  id: string;
  rules: Rule[];
  data: Record<string, unknown>;
}

function findRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, "conformance", "rules"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error("conformance/rules not found");
    dir = parent;
  }
}

describe("conformance cases through the Standard Schema wrapper", () => {
  const rulesDir = join(findRoot(), "conformance", "rules");
  const conformance: Case[] = readdirSync(rulesDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .flatMap(
      (f) =>
        (
          JSON.parse(readFileSync(join(rulesDir, f), "utf8")) as {
            cases: Case[];
          }
        ).cases,
    );
  // A validator that accepts anything, so only the rules speak.
  const anything: StandardSchemaV1 = {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: (value) => ({ value }),
    },
  };

  test("loads exactly 131 cases", () => {
    expect(conformance.length).toBe(131);
  });

  test("each case reports what evaluate reports on the client side", async () => {
    for (const c of conformance) {
      const expected: Issue[] = evaluate(c.rules, c.data, { side: "client" });
      const result = await withRules(anything, c.rules)["~standard"].validate(
        c.data,
      );
      const got = ((result.issues ?? []) as ValidonceStandardIssue[]).map(
        (i) => ({
          path: [...i.path],
          ruleId: i.validonce.ruleId,
          key: i.validonce.key,
          params: i.validonce.params,
        }),
      );
      expect(got, c.id).toEqual(
        expected.map((i) => ({
          path: i.path,
          ruleId: i.ruleId,
          key: i.key,
          params: i.params,
        })),
      );
    }
  });
});
