// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { Type } from "@sinclair/typebox";
import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { validonceGroupValidator } from "../src/angular";
import {
  ajvKeywords,
  validonceHook,
  withRules as withServerRules,
} from "../src/fastify";
import {
  isBehind,
  isStaleRules,
  liveRules,
  recoverStaleRules,
  ruleSetHash,
  rulesHeader,
  rulesHeaderValue,
  staleRulesFrom,
  staleRulesProblem,
  watchRules,
} from "../src/index";
import type { RuleSet } from "../src/types";
import { withRules } from "../src/zod";

const v1: RuleSet = {
  version: 1,
  rules: [
    {
      id: "S.company",
      kind: "required_when",
      field: "company",
      when: { eq: { field: "plan", value: "pro" } },
      message: { key: "company_required" },
    },
  ],
};
// v2 adds a rule: a business account also needs a phone number.
const v2: RuleSet = {
  version: 1,
  rules: [
    ...v1.rules,
    {
      id: "S.phone",
      kind: "required_when",
      field: "phone",
      when: { eq: { field: "plan", value: "pro" } },
      message: { key: "phone_required" },
    },
  ],
};
const values = { plan: "pro", company: "Acme", phone: "" };

afterEach(() => {
  vi.useRealTimers();
});

describe("liveRules", () => {
  it("replaces rules, notifies once per change and ignores the same rules", () => {
    const live = liveRules(v1, { schema: "Signup" });
    const seen: string[] = [];
    live.subscribe((l) => seen.push(l.hash));
    expect(live.hash).toBe(ruleSetHash(v1));
    expect(live.replace(structuredClone(v1))).toBe(false);
    expect(live.replace(v2)).toBe(true);
    expect(live.rules).toHaveLength(2);
    expect(seen).toEqual([ruleSetHash(v2)]);
  });

  it("builds the request header from live rules or plain rule sets", () => {
    const live = liveRules(v1);
    expect(rulesHeader(live, v2)).toEqual({
      "Validonce-Rules": rulesHeaderValue(ruleSetHash(v1), ruleSetHash(v2)),
    });
  });

  it("withRules and the Angular validator read the current rules on every run", () => {
    const live = liveRules(v1);
    const schema = withRules(
      z.object({ plan: z.string(), company: z.string(), phone: z.string() }),
      live,
    );
    expect(schema.safeParse(values).success).toBe(true);
    live.replace(v2);
    const r = schema.safeParse(values);
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path.join("."))).toEqual(["phone"]);

    let rules: RuleSet = v1;
    const validator = validonceGroupValidator(() => rules);
    const group = { getRawValue: () => values, get: () => null } as never;
    expect(validator(group)).toBeNull();
    rules = v2;
    expect(validator(group)).not.toBeNull();
  });
});

describe("stale-rules 412", () => {
  const check = {
    outcome: "stale" as const,
    current: ruleSetHash(v2),
    submitted: [ruleSetHash(v1)],
  };

  it("reads the problem, and FastAPI's default wrapping", () => {
    const body = staleRulesProblem(check, { openapi: "/openapi.json" });
    expect(isStaleRules(412, body)).toBe(true);
    expect(isStaleRules(422, body)).toBe(false);
    expect(staleRulesFrom({ detail: body })).toEqual({
      current: check.current,
      submitted: check.submitted,
      openapi: "/openapi.json",
    });
    expect(staleRulesFrom({ status: 422, validonce: [] })).toBeUndefined();
  });

  it("recovers from the rules in the body, or by refetching the document", async () => {
    const a = liveRules(v1, { schema: "Signup" });
    expect(
      await recoverStaleRules(a, staleRulesProblem(check, { rules: v2 })),
    ).toBe(true);
    expect(a.hash).toBe(ruleSetHash(v2));

    const b = liveRules(v1, { schema: "Signup" });
    const fetch = vi.fn(async () =>
      Response.json({
        components: { schemas: { Signup: { "x-validonce": v2 } } },
      }),
    );
    expect(
      await recoverStaleRules(
        b,
        staleRulesProblem(check, { openapi: "/openapi.json" }),
        { fetch },
      ),
    ).toBe(true);
    expect(fetch).toHaveBeenCalledWith("/openapi.json", { cache: "no-store" });
    expect(b.hash).toBe(ruleSetHash(v2));
  });

  it("notices early from Validonce-Rules-Current", () => {
    const live = liveRules(v1);
    const headers = (v: string | null) => ({ get: () => v });
    expect(isBehind(live, headers(rulesHeaderValue(ruleSetHash(v2))))).toBe(
      true,
    );
    expect(isBehind(live, headers(rulesHeaderValue(ruleSetHash(v1))))).toBe(
      false,
    );
    expect(isBehind(live, headers(null))).toBe(false);
  });
});

describe("watchRules", () => {
  it("polls with If-None-Match and swaps the rules when the document changes", async () => {
    vi.useFakeTimers();
    const live = liveRules(v1, { schema: "Signup" });
    const calls: (string | undefined)[] = [];
    let doc: RuleSet = v1;
    const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const tag = (init?.headers as Record<string, string> | undefined)?.[
        "If-None-Match"
      ];
      calls.push(tag);
      const etag = `"${ruleSetHash(doc)}"`;
      if (tag === etag) return new Response(null, { status: 304 });
      return Response.json(
        { components: { schemas: { Signup: { "x-validonce": doc } } } },
        { headers: { ETag: etag } },
      );
    }) as unknown as typeof globalThis.fetch;
    const stop = watchRules("/openapi.json", live, {
      interval: 1000,
      onFocus: false,
      fetch,
    });
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(live.hash).toBe(ruleSetHash(v1));
    doc = v2;
    await vi.advanceTimersByTimeAsync(1000);
    expect(live.hash).toBe(ruleSetHash(v2));
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toHaveLength(3);
    expect(calls[1]).toBe(`"${ruleSetHash(v1)}"`);
  });
});

describe("end to end: an enforcing server and a stale form", () => {
  it("412, recover from the body, re-check the same values, show the new error, then succeed", async () => {
    const Signup = withServerRules(
      Type.Object(
        { plan: Type.String(), company: Type.String(), phone: Type.String() },
        { $id: "Signup" },
      ),
      v2,
    );
    const app = Fastify({ ajv: { customOptions: { keywords: ajvKeywords } } });
    app.post(
      "/signups",
      {
        preHandler: validonceHook(Signup, {
          mode: "enforce",
          includeRules: true,
        }),
      },
      async () => ({
        ok: true,
      }),
    );
    await app.ready();

    const live = liveRules(v1, { schema: "Signup" });
    const form = withRules(
      z.object({ plan: z.string(), company: z.string(), phone: z.string() }),
      live,
    );
    const submit = (body: object) =>
      app.inject({
        method: "POST",
        url: "/signups",
        payload: body,
        headers: { ...rulesHeader(live) },
      });

    expect(form.safeParse(values).success).toBe(true); // the old rules pass
    const first = await submit(values);
    expect(first.statusCode).toBe(412);
    expect(await recoverStaleRules(live, first.json())).toBe(true);
    const checked = form.safeParse(values); // the same values, now with the server's rules
    expect(checked.error?.issues.map((i) => i.path.join("."))).toEqual([
      "phone",
    ]);
    const fixed = { ...values, phone: "555-0100" };
    expect(form.safeParse(fixed).success).toBe(true);
    expect((await submit(fixed)).statusCode).toBe(200);
  });
});
