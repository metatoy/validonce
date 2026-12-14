// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  parseRuleSet,
  type RequiredState,
  type Rule,
  requiredFields,
} from "../src/index";

interface Case {
  id: string;
  description: string;
  rules: Rule[];
  data: Record<string, unknown>;
  side?: "server" | "client";
  expect: RequiredState;
}

function findRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, "conformance", "required"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) throw new Error("conformance/required not found");
    dir = parent;
  }
}

const cases = (
  JSON.parse(
    readFileSync(
      join(findRoot(), "conformance", "required", "cases.json"),
      "utf8",
    ),
  ) as { cases: Case[] }
).cases;

describe("requiredFields (conformance/required)", () => {
  it("has the expected number of cases", () => {
    expect(cases.length).toBe(14);
  });

  for (const c of cases) {
    it(`${c.id}: ${c.description}`, () => {
      // Every fixture rule set must be a valid rule set.
      const { rules } = parseRuleSet({ version: 1, rules: c.rules });
      expect(
        requiredFields(rules, c.data, c.side ? { side: c.side } : undefined),
      ).toEqual(c.expect);
    });
  }

  it("does not change the rules or the data", () => {
    const first = cases[0] as Case;
    const rules = JSON.parse(JSON.stringify(first.rules)) as Rule[];
    const data = { ...first.data };
    requiredFields(rules, data);
    expect(rules).toEqual(first.rules);
    expect(data).toEqual(first.data);
  });
});
