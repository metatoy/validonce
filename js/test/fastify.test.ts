// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import swagger from "@fastify/swagger";
import { Type } from "@sinclair/typebox";
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import {
  ajvKeywords,
  rulesOf,
  swaggerRefResolver,
  validonceHook,
  withRules,
} from "../src/fastify";
import {
  type RulesPinningOptions,
  ruleSetHash,
  rulesHeaderValue,
} from "../src/index";
import { issuesFromProblemDetails } from "../src/server-errors";
import { signupRules } from "./fixtures/signup";

const Signup = withRules(
  Type.Object(
    {
      plan: Type.Union([Type.Literal("free"), Type.Literal("pro")]),
      company: Type.Union([Type.String(), Type.Null()]),
      email: Type.String({ minLength: 1 }),
      start: Type.String({ format: "date" }),
      end: Type.Union([Type.String({ format: "date" }), Type.Null()]),
      quantity: Type.Integer(),
    },
    { $id: "Signup" },
  ),
  signupRules,
);

async function build(options: RulesPinningOptions = {}) {
  const app = Fastify({ ajv: { customOptions: { keywords: ajvKeywords } } });
  await app.register(swagger, {
    openapi: { openapi: "3.1.0", info: { title: "t", version: "1" } },
    refResolver: swaggerRefResolver,
  });
  app.addSchema(Signup);
  app.post(
    "/signups",
    {
      schema: { body: { $ref: "Signup#" } },
      preHandler: validonceHook(Signup, options),
    },
    async () => ({ ok: true }),
  );
  await app.ready();
  return app;
}

const ok = {
  plan: "free",
  company: null,
  email: "a@example.test",
  start: "2026-03-10",
  end: null,
  quantity: 1,
};

describe("validonce/fastify", () => {
  it("accepts a valid body", async () => {
    const app = await build();
    const res = await app.inject({
      method: "POST",
      url: "/signups",
      payload: ok,
    });
    expect(res.statusCode).toBe(200);
  });

  it("replies 422 problem details listing every failing rule", async () => {
    const app = await build();
    const res = await app.inject({
      method: "POST",
      url: "/signups",
      payload: { ...ok, plan: "pro", end: "2026-03-01", quantity: 0 },
    });
    expect(res.statusCode).toBe(422);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    const body = res.json();
    expect(body).toMatchObject({ type: "about:blank", status: 422 });
    expect(issuesFromProblemDetails(body).map((i) => i.ruleId)).toEqual([
      "Signup.required_when.company",
      "Signup.compare.end",
      "Signup.compare.quantity",
    ]);
  });

  it("leaves field errors to Fastify's own validation", async () => {
    const app = await build();
    const res = await app.inject({
      method: "POST",
      url: "/signups",
      payload: { ...ok, email: "" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("publishes x-validonce on the component schema", async () => {
    const app = await build();
    const doc = app.swagger() as unknown as {
      components: { schemas: Record<string, { "x-validonce"?: unknown }> };
    };
    expect(doc.components.schemas.Signup?.["x-validonce"]).toEqual(signupRules);
  });

  it("rulesOf reads them back; validonceHook rejects a bare schema", () => {
    expect(rulesOf(Signup)).toEqual(signupRules);
    expect(rulesOf({})).toBeUndefined();
    expect(() => validonceHook({})).toThrow(TypeError);
  });
});

describe("Validonce-Rules (keeping clients current)", () => {
  const current = ruleSetHash(Signup["x-validonce"]);
  const old = ruleSetHash({ version: 1, rules: [] });
  const post = (
    app: Awaited<ReturnType<typeof build>>,
    payload: object,
    hash?: string,
  ) =>
    app.inject({
      method: "POST",
      url: "/signups",
      payload,
      headers: hash ? { "validonce-rules": rulesHeaderValue(hash) } : {},
    });

  it("hashes the rules exactly as @fastify/swagger publishes them", async () => {
    const app = await build({ mode: "enforce" });
    const doc = app.swagger() as unknown as {
      components: { schemas: Record<string, { "x-validonce": unknown }> };
    };
    expect(ruleSetHash(doc.components.schemas.Signup?.["x-validonce"])).toBe(
      current,
    );
  });

  it("enforce: a stale request gets 412 before the rules run; current and absent are handled", async () => {
    const app = await build({ mode: "enforce" });
    const stale = await post(app, { ...ok, plan: "pro" }, old);
    expect(stale.statusCode).toBe(412);
    expect(stale.headers["content-type"]).toContain("application/problem+json");
    expect(stale.json()).toMatchObject({
      status: 412,
      validonce: { current, submitted: [old] },
    });
    expect((await post(app, ok, current)).statusCode).toBe(200);
    expect((await post(app, ok)).statusCode).toBe(200);
    expect((await post(app, { ...ok, plan: "pro" }, current)).statusCode).toBe(
      422,
    );
  });

  it("report: a stale request is handled and flagged; off ignores the header", async () => {
    const seen: string[] = [];
    const app = await build({
      mode: "report",
      onStale: (c) => seen.push(c.outcome),
    });
    const r = await post(app, ok, old);
    expect(r.statusCode).toBe(200);
    expect(r.headers["validonce-rules-status"]).toBe(
      `stale; current=:${current.slice(7)}:`,
    );
    expect(seen).toEqual(["stale"]);
    const off = await build();
    expect(
      (await post(off, ok, old)).headers["validonce-rules-status"],
    ).toBeUndefined();
  });

  it("grace hashes, early notice and the rules in the 412 body", async () => {
    const app = await build({
      mode: "enforce",
      acceptHashes: [{ hash: old, until: "2999-01-01T00:00:00Z" }],
      exposeCurrent: true,
      includeRules: true,
    });
    const r = await post(app, ok, old);
    expect(r.statusCode).toBe(200);
    expect(r.headers["validonce-rules-current"]).toBe(
      rulesHeaderValue(current),
    );
    const other = ruleSetHash({
      version: 1,
      rules: [
        {
          id: "x",
          kind: "at_least_one_of",
          fields: ["a", "b"],
          message: { key: "k" },
        },
      ],
    });
    const s = await post(app, ok, other);
    expect(s.statusCode).toBe(412);
    expect(ruleSetHash(s.json().rules)).toBe(current);
  });
});
