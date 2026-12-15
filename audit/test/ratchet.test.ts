// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compare } from "../scripts/ratchet.mjs";

const report = (statuses: Record<string, string>, formRelated: unknown[] = []) => ({
  checks: Object.entries(statuses).map(([id, status]) => ({ id, status })),
  axe: { formRelated, other: [] },
});
const all = (status: string) => Object.fromEntries(["V1", "V2", "V3", "V4", "V5", "V6", "V9"].map((c) => [c, status]));

describe("ratchet compare", () => {
  const expected = { a: { ...all("pass"), V4: "fail" } };

  it("accepts a report that matches", () => {
    const r = compare(expected, () => report({ ...all("pass"), V4: "fail" }));
    expect(r.regressions).toEqual([]);
    expect(r.improvements).toEqual([]);
  });

  it("fails when a passing check stops passing", () => {
    const r = compare(expected, () => report({ ...all("pass"), V4: "fail", V2: "fail" }));
    expect(r.regressions).toEqual(["a V2: expected pass, got fail"]);
  });

  it("treats a missing or n/a check as a regression when it was passing", () => {
    const r = compare(expected, () => report({ V1: "n/a" }));
    expect(r.regressions).toContain("a V1: expected pass, got n/a");
    expect(r.regressions).toContain("a V2: expected pass, got missing");
  });

  it("allows a known failure to keep failing and notes one that now passes", () => {
    const r = compare(expected, () => report(all("pass")));
    expect(r.regressions).toEqual([]);
    expect(r.improvements).toEqual(["a V4: was fail, now passes"]);
  });

  it("fails on a form-related axe violation, even when every check passes", () => {
    const r = compare(expected, () => report({ ...all("pass") }, [{ id: "label" }]));
    expect(r.regressions).toEqual(["a axe: 1 form-related violation(s): label"]);
  });

  it("fails when a form has no report", () => {
    expect(compare(expected, () => undefined).regressions).toEqual(["a: no report"]);
  });
});

describe("ratchet command", () => {
  const script = new URL("../scripts/ratchet.mjs", import.meta.url).pathname;
  const setup = (statuses: Record<string, string>) => {
    const dir = mkdtempSync(join(tmpdir(), "ratchet-"));
    writeFileSync(join(dir, "expected.json"), JSON.stringify({ a: all("pass") }));
    writeFileSync(join(dir, "a.json"), JSON.stringify(report(statuses)));
    return dir;
  };

  it("exits 0 with no regression", () => {
    const dir = setup(all("pass"));
    const out = execFileSync("node", [script, join(dir, "expected.json"), dir], { encoding: "utf8" });
    expect(out).toContain("No regressions.");
  });

  it("exits 1 on a regression and prints it", () => {
    const dir = setup({ ...all("pass"), V3: "fail" });
    const r = spawnSync("node", [script, join(dir, "expected.json"), dir], { encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("a V3: expected pass, got fail");
  });
});
