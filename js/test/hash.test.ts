// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sha256 } from "../src/hash";
import {
  canonicalJson,
  ruleSetHash,
  ruleSetsHashes,
  ValidonceFormatError,
} from "../src/index";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const load = (f: string) =>
  (
    JSON.parse(readFileSync(join(root, "conformance", "hash", f), "utf8")) as {
      cases: Record<string, unknown>[];
    }
  ).cases;
const ruleSets = load("rule-sets.json") as {
  id: string;
  ruleSet: unknown;
  canonical: string;
  hash: string;
}[];
const golden = load("golden.json") as {
  id: string;
  document: string;
  hashes: Record<string, string>;
}[];

const numbers = load("numbers.json") as {
  id: string;
  value: number;
  canonical: string;
}[];

it("loads exactly 20 rule-set cases, 6 golden documents and 400 numbers", () => {
  expect(ruleSets.length).toBe(20);
  expect(golden.length).toBe(6);
  expect(numbers.length).toBe(400);
});

it("serializes every number as ECMAScript does", () => {
  expect(
    numbers
      .filter((c) => canonicalJson(c.value) !== c.canonical)
      .map((c) => c.id),
  ).toEqual([]);
});

describe.each(ruleSets.map((c) => [c.id, c] as const))("%s", (_id, c) => {
  it("canonical form and hash", () => {
    expect(canonicalJson(c.ruleSet)).toBe(c.canonical);
    expect(ruleSetHash(c.ruleSet)).toBe(c.hash);
  });
});

describe.each(golden.map((c) => [c.id, c] as const))("%s", (_id, c) => {
  it("hashes every rule set in the document", () => {
    const doc = JSON.parse(
      readFileSync(join(root, "conformance", "golden", c.document), "utf8"),
    );
    expect(ruleSetsHashes(doc)).toEqual(c.hashes);
  });
});

it("rejects an invalid rule set and a non-finite number", () => {
  expect(() =>
    ruleSetHash({ version: 1, rules: [{ id: "x", kind: "nope" }] }),
  ).toThrow(ValidonceFormatError);
  expect(() => canonicalJson(Number.NaN)).toThrow(ValidonceFormatError);
});

it("the built-in SHA-256 matches node:crypto across block boundaries", () => {
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
    const bytes = new Uint8Array(n).map((_, i) => (i * 31 + 7) & 255);
    const want = createHash("sha256").update(bytes).digest("hex");
    expect(Buffer.from(sha256(bytes)).toString("hex"), `length ${n}`).toBe(
      want,
    );
  }
});
