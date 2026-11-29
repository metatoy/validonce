// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type AcceptHash,
  checkRules,
  rulesHeaderValue,
  rulesStatusValue,
  STALE_RULES_TYPE,
  staleRulesProblem,
} from "../src/index";

interface Case {
  id: string;
  description: string;
  current: string;
  header: string | null;
  acceptHashes?: AcceptHash[];
  now: string;
  expect: { outcome: string; submitted: string[] };
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cases = (
  JSON.parse(
    readFileSync(join(root, "conformance", "pinning", "check.json"), "utf8"),
  ) as { cases: Case[] }
).cases;

it("loads exactly 22 pinning cases", () => {
  expect(cases.length).toBe(22);
});

describe.each(cases.map((c) => [c.id, c] as const))("%s", (_id, c) => {
  it(c.description, () => {
    const got = checkRules(c.header, c.current, {
      acceptHashes: c.acceptHashes,
      now: new Date(c.now),
    });
    expect({ outcome: got.outcome, submitted: got.submitted }).toEqual(
      c.expect,
    );
  });
});

it("writes the header, the status value and the 412 body", () => {
  const h = "sha256-HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=";
  expect(rulesHeaderValue(h, h)).toBe(
    ":HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=:, :HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=:",
  );
  expect(rulesStatusValue(h)).toBe(
    "stale; current=:HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=:",
  );
  const p = staleRulesProblem({
    outcome: "stale",
    submitted: ["sha256-x"],
    current: h,
  });
  expect(p).toEqual({
    type: STALE_RULES_TYPE,
    title: "The rules this request was checked with are out of date.",
    status: 412,
    validonce: { current: h, submitted: ["sha256-x"] },
  });
});

it("parses a header with a long run of tabs in linear time", () => {
  const value = `:${"A".repeat(43)}=:${"\t".repeat(100_000)}x`;
  const t0 = performance.now();
  expect(checkRules(value, "sha256-x").outcome).toBe("absent");
  expect(performance.now() - t0).toBeLessThan(200);
});
