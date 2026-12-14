// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CheckResult, type Report, runAudit } from "../src/audit";
import { deriveFromRules } from "../src/derive";
import { summarize } from "../src/report";
import { AuditError, checkTarget } from "../src/safety";
import { parseScenario, type Scenario } from "../src/scenario";

const dir = join(fileURLToPath(new URL(".", import.meta.url)), "fixtures");
let server: Server;
let base = "";

beforeAll(async () => {
  // Every fixture is read once, up front; a request only picks one of them by
  // name, so nothing from the request ever reaches a file path.
  const pages = new Map<string, Buffer>();
  for (const file of readdirSync(dir)) {
    if (/^[a-z0-9-]+\.html$/.test(file)) pages.set(`/${file}`, readFileSync(join(dir, file)));
  }
  server = createServer((req, res) => {
    const page = pages.get((req.url ?? "").replace(/\?.*$/, ""));
    if (page === undefined) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** Every fixture shares this form; only the page's behaviour differs. */
const scenario: Scenario = parseScenario({
  form: "#f",
  fields: {
    name: { selector: "#name", validValue: "Ada" },
    email: { selector: "#email", validValue: "ada@example.test" },
    plan: { selector: "#plan", validValue: "free" },
    company: { selector: "#company", validValue: "Acme" },
  },
  required: ["name", "email"],
  conditional: [
    { trigger: [{ select: "plan", value: "business" }], target: "company", undo: [{ select: "plan", value: "free" }] },
  ],
  invalid: { steps: [{ fill: "name", value: "" }, { fill: "email", value: "nope" }], fields: ["name", "email"] },
  submit: "#go",
  serverError: { steps: [{ fill: "email", value: "taken@example.test" }], fields: ["email"] },
});

const cache = new Map<string, Report>();
async function audit(fixture: string): Promise<Report> {
  let r = cache.get(fixture);
  if (!r) {
    r = await runAudit({ url: `${base}/${fixture}.html`, scenario });
    cache.set(fixture, r);
  }
  return r;
}
const status = (r: Report, id: string): string => (r.checks.find((c: CheckResult) => c.id === id) as CheckResult).status;

// Each row: a page that must pass the check, then one that must fail it.
const pairs: [string, string, string][] = [
  ["V1", "ideal", "v1-fail"],
  ["V2", "v2-pass-errormessage", "v2-fail"],
  ["V3", "ideal", "v3-fail"],
  ["V4", "v4-pass-summary", "v4-fail"],
  ["V5", "ideal", "v5-fail"],
  ["V6", "ideal", "v6-fail-never"],
  ["V9", "ideal", "v9-fail"],
];

describe("each check passes its good page and fails its bad page", () => {
  for (const [id, good, bad] of pairs) {
    it(`${id}: ${good} passes`, async () => {
      expect(status(await audit(good), id)).toBe("pass");
    });
    it(`${id}: ${bad} fails`, async () => {
      expect(status(await audit(bad), id)).toBe("fail");
    });
  }

  it("V6 fails a field that is always required, and one that stays required after undo", async () => {
    expect(status(await audit("v6-fail-always"), "V6")).toBe("fail");
    expect(status(await audit("v6-fail-no-undo"), "V6")).toBe("fail");
  });

  it("the ideal page passes every scored check", async () => {
    const r = await audit("ideal");
    for (const id of ["V1", "V2", "V3", "V4", "V5", "V6", "V9"]) expect(status(r, id)).toBe("pass");
    expect(r.score).toEqual({ passed: 7, failed: 0, applicable: 7 });
  });

  it("a broken page breaks only the intended check", async () => {
    const r = await audit("v5-fail");
    expect(r.checks.filter((c) => c.scored && c.status === "fail").map((c) => c.id)).toEqual(["V5"]);
    expect(r.score).toEqual({ passed: 6, failed: 1, applicable: 7 });
  });
});

describe("warnings and reports that are not scored", () => {
  it("V7 flags generic error text and accepts helpful text", async () => {
    expect(status(await audit("v7-fail"), "V7")).toBe("fail");
    expect(status(await audit("ideal"), "V7")).toBe("pass");
    expect((await audit("v7-fail")).checks.find((c) => c.id === "V7")?.scored).toBe(false);
  });

  it("V8 reports an error shown before interaction", async () => {
    expect(status(await audit("v8-fail"), "V8")).toBe("fail");
    expect(status(await audit("ideal"), "V8")).toBe("pass");
    expect((await audit("v8-fail")).score.failed).toBe(0);
  });

  it("axe splits form-related violations from the rest", async () => {
    const bad = await audit("axe-fail");
    expect(bad.axe.formRelated.map((v) => v.id)).toContain("label");
    const good = await audit("ideal");
    expect(good.axe.formRelated).toEqual([]);
  });

  it("the report has the documented shape and never says compliant", async () => {
    const r = await audit("ideal");
    expect(Object.keys(r).sort()).toEqual(["axe", "checks", "notes", "score", "startedAt", "tool", "url", "version"]);
    expect(r.tool).toBe("validonce-audit");
    const text = JSON.stringify(r) + summarize(r);
    expect(text.toLowerCase()).not.toContain("compliant");
    for (const c of r.checks) expect(c.evidence).toBeDefined();
  });

  it("checks are n/a when the scenario has nothing for them", async () => {
    const r = await runAudit({
      url: `${base}/ideal.html`,
      scenario: parseScenario({ form: "#f", fields: { name: { selector: "#name", validValue: "Ada" } }, submit: "#go" }),
    });
    expect(r.checks.filter((c) => c.status === "n/a").map((c) => c.id).sort()).toEqual(["V1", "V2", "V3", "V4", "V5", "V6", "V7", "V9"]);
    expect(r.score).toEqual({ passed: 0, failed: 0, applicable: 0 });
  });
});

describe("safety", () => {
  it("allows local targets and refuses others without --allow-remote", () => {
    for (const u of ["http://localhost:3000/", "http://127.0.0.1/", "http://[::1]:8080/", "http://app.localhost/", "https://forms.test/x"]) {
      expect(() => checkTarget(u)).not.toThrow();
    }
    expect(() => checkTarget("https://example.com/form")).toThrow(AuditError);
    expect(() => checkTarget("https://example.com/form", ["other.example.com"])).toThrow(AuditError);
    expect(() => checkTarget("https://example.com/form", ["example.com"])).not.toThrow();
    expect(() => checkTarget("http://localhost.evil.example/")).toThrow(AuditError);
    expect(() => checkTarget("file:///etc/passwd")).toThrow(AuditError);
  });

  it("refuses to run against a remote host", async () => {
    await expect(runAudit({ url: "https://example.com/", scenario })).rejects.toThrow(/allow-remote example\.com/);
  });

  it("refuses scenario fields that are password controls", async () => {
    const sc = parseScenario({ form: "#f", fields: { pw: { selector: "#pw", validValue: "x" } }, submit: "#go" });
    await expect(runAudit({ url: `${base}/refuse-password.html`, scenario: sc })).rejects.toThrow(/password/);
  });
});

describe("scenario and derivation from rules", () => {
  it("rejects a scenario that names an unknown field", () => {
    expect(() => parseScenario({ form: "#f", fields: { a: { selector: "#a", validValue: "" } }, submit: "#go", required: ["b"] })).toThrow(AuditError);
  });

  const rules = [
    { id: "company-needed", kind: "required_when", field: "company", when: { eq: { field: "plan", value: "business" } }, message: { key: "company.required" } },
    { id: "cmp", kind: "compare", left: { field: "name" }, op: "ne", right: { field: "email" }, type: "string", message: { key: "x" } },
  ] as const;
  const bare = parseScenario({
    form: "#f",
    fields: {
      name: { selector: "#name", validValue: "Ada" },
      email: { selector: "#email", validValue: "ada@example.test" },
      plan: { selector: "#plan", validValue: "free" },
      company: { selector: "#company", validValue: "Acme" },
    },
    submit: "#go",
  });

  it("derives conditional and invalid cases from required_when, and says what it skipped", () => {
    const d = deriveFromRules(bare, rules as never);
    expect(d.scenario.conditional).toEqual([
      { trigger: [{ fill: "plan", value: "business" }], target: "company", undo: [{ fill: "plan", value: "free" }] },
    ]);
    expect(d.scenario.invalid?.fields).toEqual(["company"]);
    expect(d.notes.join(" ")).toMatch(/cmp.*not derived/);
  });

  it("keeps cases the scenario already has", () => {
    const d = deriveFromRules(scenario, rules as never);
    expect(d.scenario.conditional).toBe(scenario.conditional);
    expect(d.scenario.invalid).toBe(scenario.invalid);
  });

  it("an audit driven only by derived cases passes the ideal page and fails a broken one", async () => {
    const d = deriveFromRules(bare, rules as never);
    const good = await runAudit({ url: `${base}/ideal.html`, scenario: d.scenario, notes: d.notes });
    expect(["V1", "V2", "V3", "V4", "V6"].map((id) => status(good, id))).toEqual(["pass", "pass", "pass", "pass", "pass"]);
    const bad = await runAudit({ url: `${base}/v6-fail-never.html`, scenario: d.scenario });
    expect(status(bad, "V6")).toBe("fail");
  });
});
