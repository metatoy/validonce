// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC
import { test } from "node:test";
import assert from "node:assert/strict";
import { decide, denied } from "./dependabot-policy.mjs";
import { classify, render, recentlyMerged, HOLD_LABEL, LOCKFILE_MISMATCH } from "./dependabot-report.mjs";

const meta = (updateType, ecosystem, ...dependencyNames) => ({ updateType, ecosystem, dependencyNames });

test("policy: minor and patch updates auto-merge", () => {
  assert.equal(decide(meta("version-update:semver-patch", "npm_and_yarn", "vitest")).action, "automerge");
  assert.equal(decide(meta("version-update:semver-minor", "nuget", "FluentValidation")).action, "automerge");
  assert.equal(decide(meta("version-update:semver-minor", "uv", "pydantic", "ruff")).action, "automerge");
});

test("policy: majors are held", () => {
  const d = decide(meta("version-update:semver-major", "npm_and_yarn", "joi"));
  assert.equal(d.action, "hold");
  assert.match(d.reason, /major/);
});

test("policy: GitHub Actions auto-merge even on a major", () => {
  assert.equal(decide(meta("version-update:semver-major", "github_actions", "actions/checkout")).action, "automerge");
});

test("policy: deny-listed dependencies are held whatever the bump", () => {
  for (const name of ["typescript", "zod", "@angular/core", "@angular/forms"]) {
    const d = decide(meta("version-update:semver-patch", "npm_and_yarn", "vitest", name));
    assert.equal(d.action, "hold", name);
    assert.match(d.reason, new RegExp(name.replace("/", "\\/")));
  }
  assert.equal(denied("angular"), undefined);
  assert.equal(denied("zod-to-json-schema"), undefined);
});

test("policy: missing or unknown metadata is held", () => {
  assert.equal(decide(meta("", "npm_and_yarn")).action, "hold");
  assert.equal(decide(meta("", "npm_and_yarn", "vitest")).action, "hold");
  assert.equal(decide(meta("version-update:semver-minor", "npm_and_yarn", " ", "")).action, "hold");
});

const NOW = Date.parse("2026-12-04T08:00:00Z");
const pr = (over = {}) => ({
  number: 84,
  title: "Bump the npm-minor-patch group with 15 updates",
  html_url: "https://github.com/metatoy/validonce/pull/84",
  created_at: "2026-11-30T09:00:00Z",
  labels: [],
  auto_merge: null,
  ...over,
});
const run = (name, conclusion, status = "completed") => ({ name, status, conclusion, html_url: `https://x/${name}` });

test("report: a dropped-overrides failure is recognised from the log", () => {
  const log = `Run pnpm install --frozen-lockfile\n ${LOCKFILE_MISMATCH}  Cannot proceed with the frozen installation.`;
  const c = classify(pr(), [run("js (20)", "failure"), run("golden", "success")], log, NOW);
  assert.equal(c.state, "lockfile");
  assert.equal(c.check, "js (20)");
});

test("report: other failures, holds, queued and plain open", () => {
  assert.equal(classify(pr(), [run("dotnet (10.0.x)", "failure")], "error CS0246", NOW).state, "failing");
  assert.equal(classify(pr({ labels: [{ name: HOLD_LABEL }] }), [], "", NOW).state, "needs-person");
  assert.equal(classify(pr({ auto_merge: { merge_method: "squash" } }), [run("js (20)", null, "in_progress")], "", NOW).state, "queued");
  assert.equal(classify(pr(), [run("js (20)", "success")], "", NOW).state, "no-automerge");
  assert.equal(classify(pr(), [run("skipped", "skipped")], "", NOW).state, "no-automerge");
});

test("report: stale after seven days", () => {
  assert.equal(classify(pr({ created_at: "2026-11-30T09:00:00Z" }), [], "", NOW).stale, false);
  const old = classify(pr({ created_at: "2026-11-20T09:00:00Z" }), [], "", NOW);
  assert.equal(old.stale, true);
  assert.equal(old.ageDays, 13);
});

test("report: merged in the last 24 hours, Dependabot only", () => {
  const closed = [
    { number: 83, title: "a", user: { login: "dependabot[bot]" }, merged_at: "2026-12-03T20:00:00Z" },
    { number: 82, title: "b", user: { login: "dependabot[bot]" }, merged_at: "2026-12-01T20:00:00Z" },
    { number: 81, title: "c", user: { login: "nhunsaker" }, merged_at: "2026-12-03T21:00:00Z" },
    { number: 80, title: "d", user: { login: "dependabot[bot]" }, merged_at: null },
  ];
  assert.deepEqual(recentlyMerged(closed, NOW).map((p) => p.number), [83]);
});

test("render: says nothing needs you when only queued PRs are open", () => {
  const body = render({ open: [{ number: 1, title: "x", url: "u", state: "queued", ageDays: 0 }], merged: [], now: NOW });
  assert.match(body, /Nothing needs you/);
  assert.match(body, /### Queued/);
  assert.match(body, /- none/);
});

test("render: counts and lists PRs that need a look", () => {
  const open = [
    { number: 84, title: "npm group", url: "u84", state: "lockfile", check: "js (20)", checkUrl: "c", ageDays: 4 },
    { number: 85, title: "joi 18", url: "u85", state: "needs-person", ageDays: 9, stale: true },
  ];
  const body = render({ open, merged: [], now: NOW });
  assert.match(body, /2 pull requests need a look/);
  assert.match(body, /\[#84\]\(u84\) npm group · \[js \(20\)\]\(c\)/);
  assert.match(body, /stale, open 9 days/);
});
