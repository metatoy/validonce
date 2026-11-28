// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  evaluate,
  type Issue,
  parseRuleSet,
  type Rule,
  ValidonceFormatError,
} from "../src/index";

interface Case {
  id: string;
  description: string;
  rules: Rule[];
  data: Record<string, unknown>;
  expect: Issue[];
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

const rulesDir = join(findRoot(), "conformance", "rules");
const cases: Case[] = readdirSync(rulesDir)
  .filter((f) => f.endsWith(".json"))
  .sort()
  .flatMap(
    (f) =>
      (JSON.parse(readFileSync(join(rulesDir, f), "utf8")) as { cases: Case[] })
        .cases,
  );

it("loads exactly 131 cases", () => {
  expect(cases.length).toBe(131);
});

describe.each(cases.map((c) => [c.id, c] as const))("%s", (_id, c) => {
  it("server", () => {
    expect(evaluate(c.rules, c.data, { side: "server" })).toEqual(c.expect);
  });
  it("client", () => {
    const serverOnly = new Set(
      c.rules.filter((r) => r.server_only === true).map((r) => r.id),
    );
    const expected = c.expect.filter((i) => !serverOnly.has(i.ruleId));
    expect(evaluate(c.rules, c.data, { side: "client" })).toEqual(expected);
  });
});

it("parses every valid case's rules", () => {
  for (const c of cases)
    expect(() => parseRuleSet({ version: 1, rules: c.rules })).not.toThrow();
});

const invalidDir = join(findRoot(), "conformance", "invalid");
const invalid: { id: string; description: string; ruleSet: unknown }[] =
  readdirSync(invalidDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .flatMap(
      (f) =>
        (
          JSON.parse(readFileSync(join(invalidDir, f), "utf8")) as {
            cases: typeof invalid;
          }
        ).cases,
    );

it("loads exactly 43 invalid cases", () => {
  expect(invalid.length).toBe(43);
});

describe.each(invalid.map((c) => [c.id, c] as const))(
  "invalid %s",
  (_id, c) => {
    it(`rejects: ${c.description}`, () => {
      expect(() => parseRuleSet(c.ruleSet)).toThrow(ValidonceFormatError);
    });
  },
);
