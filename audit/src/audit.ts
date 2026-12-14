// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "playwright-core";
import { launch } from "./browser";
import { type ControlState, focusInfo, inspectControl, scanErrors } from "./inspect";
import { AuditError, checkTarget, isLocalTarget } from "./safety";
import type { ExpectInvalid, Scenario, Step } from "./scenario";
import { VERSION } from "./version";

export type Status = "pass" | "fail" | "n/a";

export interface CheckResult {
  id: string;
  title: string;
  status: Status;
  /** V1 to V6 and V9 count toward the score; V7 and V8 are reported only. */
  scored: boolean;
  evidence: unknown;
}

export interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: { target: string; html: string }[];
}

export interface Report {
  tool: "validonce-audit";
  version: string;
  url: string;
  startedAt: string;
  checks: CheckResult[];
  score: { passed: number; failed: number; applicable: number };
  axe: { formRelated: AxeViolation[]; other: AxeViolation[] };
  notes: string[];
}

export interface AuditOptions {
  url: string;
  scenario: Scenario;
  /** Hosts allowed beyond the local defaults (exact names). */
  allowRemote?: string[];
  /** Notes to carry into the report (for example what was derived from rules). */
  notes?: string[];
  /** Pause after a click or submit so scripts can react. Default 250 ms. */
  settleMs?: number;
  /**
   * Type the scenario's own test values into password fields. Only honoured for a
   * local target (localhost, 127.0.0.1, [::1], *.localhost, *.test), never with
   * --allow-remote: the audit is for local copies, and a password typed there is a
   * test value from the scenario, never a real one.
   */
  testPasswords?: boolean;
}

const TITLES: Record<string, string> = {
  V1: "An invalid field is marked invalid",
  V2: "The error text is tied to its field",
  V3: "The error is announced",
  V4: "Focus goes to the problem after a failed submit",
  V5: "Required fields are exposed as required",
  V6: "A field that becomes required says so before you fail",
  V7: "The error says how to fix it (warning, not scored)",
  V8: "No error before the user has done anything (reported, not scored)",
  V9: "A server rejection lands on the field",
};

const FORM_AXE = /^(label|aria-|form-field-|select-name|input-)/;

const GENERIC = new Set(["invalid", "invalid value", "invalid input", "error", "required", "this field is required", "not allowed"]);
const UNSPACED_SCRIPT = /[฀-๿぀-ヿ㐀-鿿가-힯]/u;

/** The error text heuristic (V7), after the message lint: generic words, or fewer than three words. */
export function weakMessage(text: string): string | undefined {
  const norm = text.trim().toLowerCase().replace(/[\s.!?,;:…]+$/u, "");
  if (GENERIC.has(norm)) return `generic text "${text}"`;
  if (!UNSPACED_SCRIPT.test(text) && text.split(/\s+/u).filter((w) => w !== "").length < 3) return `fewer than three words: "${text}"`;
  return undefined;
}

const hasRequired = (s: ControlState): boolean => s.requiredAttr || s.ariaRequired === "true";

function goodTargets(s: ControlState) {
  return s.targets.filter((t) => t.exists && t.visible && t.text !== "");
}

const attrs = (s: ControlState) => ({
  selector: s.selector, found: s.found, required: s.requiredAttr, ariaRequired: s.ariaRequired,
  ariaInvalid: s.ariaInvalid, ariaDescribedby: s.describedby, ariaErrormessage: s.errormessage,
});

function check(id: string, status: Status, evidence: unknown, scored = !["V7", "V8"].includes(id)): CheckResult {
  return { id, title: TITLES[id] ?? id, status, scored, evidence };
}

class Driver {
  /** The selector of the last control a step touched (where "key:Enter" is pressed). */
  lastSel = "";

  constructor(
    private page: Page,
    private sc: Scenario,
    private url: string,
    private settleMs: number,
    private allowPasswords = false,
  ) {}

  /** A step or check names a field (a key of "fields") or a CSS/Playwright selector. */
  sel(name: string): string {
    return this.sc.fields[name]?.selector ?? name;
  }

  async load(): Promise<void> {
    await this.page.goto(this.url, { waitUntil: "load" });
    if (this.sc.before) await this.run(this.sc.before);
    await this.page.waitForSelector(this.sc.form, { state: "attached" });
    this.lastSel = "";
  }

  settle(extra = 0): Promise<void> {
    return this.page.waitForTimeout(this.settleMs + extra);
  }

  state(name: string): Promise<ControlState> {
    return this.page.evaluate(inspectControl, this.sel(name));
  }

  private async guard(selector: string): Promise<void> {
    const s = await this.page.evaluate(inspectControl, selector);
    if (!this.allowPasswords && (s.type === "password" || s.autocomplete.includes("password"))) {
      throw new AuditError(`Refusing to type into a password field (${selector}). The audit never enters passwords; remove it from the scenario.`);
    }
  }

  /** Never touches a password control. */
  async setSel(sel: string, value: string | boolean): Promise<void> {
    await this.guard(sel);
    const loc = this.page.locator(sel).first();
    const s = await this.page.evaluate(inspectControl, sel);
    this.lastSel = sel;
    if (s.tag === "select") {
      await loc.selectOption(String(value));
    } else if (s.type === "checkbox" || s.type === "radio") {
      const on = value === true || !["", "false", "0", "no", "off"].includes(String(value).toLowerCase());
      await loc.setChecked(on);
    } else {
      await loc.fill(String(value));
    }
  }

  async setField(name: string, value: string | boolean): Promise<void> {
    if (this.sc.fields[name] === undefined) throw new AuditError(`Unknown field "${name}"`);
    await this.setSel(this.sel(name), value);
  }

  async fillValid(skipped: string[]): Promise<void> {
    for (const [name, f] of Object.entries(this.sc.fields)) {
      try {
        await this.setField(name, f.validValue);
      } catch (e) {
        if (e instanceof AuditError) throw e;
        skipped.push(name);
      }
    }
  }

  async run(steps: Step[]): Promise<void> {
    for (const step of steps) {
      if ("click" in step) { await this.page.locator(this.sel(step.click)).first().click(); await this.settle(); continue; }
      if ("waitFor" in step) { await this.page.waitForSelector(this.sel(step.waitFor), { state: "visible" }); continue; }
      if ("press" in step) { await this.page.keyboard.press(step.press); await this.settle(); continue; }
      const name = Object.values(step)[0] as string;
      const sel = this.sel(name);
      if ("fill" in step || "select" in step) await this.setSel(sel, step.value);
      else if ("check" in step) { await this.guard(sel); this.lastSel = sel; await this.page.locator(sel).first().check(); }
      else if ("uncheck" in step) { await this.guard(sel); this.lastSel = sel; await this.page.locator(sel).first().uncheck(); }
      else { this.lastSel = sel; await this.page.locator(sel).first().blur(); }
      await this.page.waitForTimeout(30);
    }
  }

  isKeySubmit(): boolean {
    return this.sc.submit.startsWith("key:");
  }

  async submitDisabled(): Promise<boolean> {
    if (this.isKeySubmit()) return false;
    try {
      return await this.page.locator(this.sc.submit).first().isDisabled({ timeout: 1000 });
    } catch (e) {
      return false;
    }
  }

  async submit(extra = 0): Promise<void> {
    if (this.isKeySubmit()) {
      const target = this.lastSel !== "" ? this.lastSel : (Object.values(this.sc.fields)[0]?.selector ?? "");
      if (target !== "") await this.page.locator(target).first().focus();
      await this.page.keyboard.press(this.sc.submit.slice(4));
    } else {
      await this.page.locator(this.sc.submit).first().click();
    }
    await this.settle(extra);
  }

  async axe(): Promise<{ formRelated: AxeViolation[]; other: AxeViolation[] }> {
    const res = await new AxeBuilder({ page: this.page }).include(this.sc.form).analyze();
    const all: AxeViolation[] = res.violations.map((v) => ({
      id: v.id, impact: v.impact ?? null, help: v.help,
      nodes: v.nodes.map((n) => ({ target: n.target.join(" "), html: n.html.slice(0, 200) })),
    }));
    return { formRelated: all.filter((v) => FORM_AXE.test(v.id)), other: all.filter((v) => !FORM_AXE.test(v.id)) };
  }
}

function v1(states: Record<string, ControlState>): CheckResult {
  const rows = Object.entries(states).map(([field, s]) => ({ field, ...attrs(s), ok: s.found && s.ariaInvalid === "true" }));
  return check("V1", rows.every((r) => r.ok) ? "pass" : "fail", rows);
}

function v2(states: Record<string, ControlState>): CheckResult {
  const rows = Object.entries(states).map(([field, s]) => ({
    field, ...attrs(s), targets: s.targets, ok: goodTargets(s).length > 0,
  }));
  return check("V2", rows.every((r) => r.ok) ? "pass" : "fail", rows);
}

function v3(states: Record<string, ControlState>): CheckResult {
  const rows = Object.entries(states).map(([field, s]) => {
    const live = goodTargets(s).map((t) => t.live).find((l) => l !== null) ?? null;
    return { field, selector: s.selector, live, focused: s.focused, ok: live !== null || s.focused };
  });
  return check("V3", rows.every((r) => r.ok) ? "pass" : "fail", rows);
}

function skippedAll(ids: string[], why: string): CheckResult[] {
  return ids.map((id) => check(id, "n/a", { reason: why }));
}

async function expectedPass(d: Driver, page: Page, sc: Scenario, exp: ExpectInvalid, skipped: string[], extra: number) {
  await d.load();
  await d.fillValid(skipped);
  if (exp.enable) await d.run(exp.enable);
  await d.run(exp.steps);
  let mode = d.isKeySubmit() ? "key" : "clicked";
  if (sc.submitDisabledWhenInvalid === true && (await d.submitDisabled())) {
    // The form refuses by disabling submit; do not click. Blur the last control so touched-mode forms show their errors.
    mode = "not-submitted-disabled";
    if (d.lastSel !== "") await page.locator(d.lastSel).first().blur().catch(() => undefined);
    await d.settle(extra);
  } else {
    await d.submit(extra);
  }
  const states: Record<string, ControlState> = {};
  for (const f of exp.fields) states[f] = await d.state(f);
  const focus = await page.evaluate(focusInfo, exp.fields.map((f) => d.sel(f)));
  return { states, focus, mode };
}

/** Runs every check against one form and returns the report. Throws AuditError when it must not run. */
export async function runAudit(opts: AuditOptions): Promise<Report> {
  checkTarget(opts.url, opts.allowRemote);
  const sc = opts.scenario;
  const startedAt = new Date().toISOString();
  const notes = [...(opts.notes ?? [])];
  const checks: CheckResult[] = [];
  let axe: Report["axe"] = { formRelated: [], other: [] };

  const browser = await launch();
  try {
    const context = await browser.newContext();
    if (sc.cookies && sc.cookies.length > 0) await context.addCookies(sc.cookies);
    if (sc.note !== undefined) notes.push(`Scenario note: ${sc.note}`);
    await context.addInitScript("globalThis.__name = globalThis.__name || ((t) => t);");
    const page = await context.newPage();
    page.setDefaultTimeout(3000);
    const allowPasswords = opts.testPasswords === true && isLocalTarget(opts.url);
    if (opts.testPasswords === true && !allowPasswords) {
      throw new AuditError("--test-passwords is only allowed for a local target, not with --allow-remote.");
    }
    const d = new Driver(page, sc, opts.url, opts.settleMs ?? 250, allowPasswords);
    const skipped: string[] = [];

    // Fresh load: V8 (error before interaction), V5 (required exposed), password guard.
    await d.load();
    for (const name of Object.keys(sc.fields)) await d.state(name).then((s) => {
      if (!allowPasswords && (s.type === "password" || s.autocomplete.includes("password"))) {
        throw new AuditError(`Refusing to audit: scenario field "${name}" is a password control (${s.selector}). The audit never enters passwords.`);
      }
    });
    const early = await page.evaluate(scanErrors, sc.form);
    checks.push(check("V8", early.length === 0 ? "pass" : "fail", { errorsBeforeInteraction: early }));
    const grouped = new Set((sc.groups ?? []).flatMap((g) => g.fields));
    const required = (sc.required ?? []).filter((n) => !grouped.has(n));
    if (grouped.size > 0) notes.push(`V5 does not require each member of a one-of group (${[...grouped].join(", ")}); the group carries the rule.`);
    if (required.length > 0) {
      const rows = [];
      for (const name of required) {
        const s = await d.state(name);
        rows.push({ field: name, ...attrs(s), ok: s.found && hasRequired(s) });
      }
      checks.push(check("V5", rows.every((r) => r.ok) ? "pass" : "fail", rows));
    } else checks.push(...skippedAll(["V5"], grouped.size > 0 ? "the scenario's required state is carried by a one-of group, not by each member" : "the scenario lists no required fields"));

    // V6: each conditional case on a fresh load, before any submit.
    if (sc.conditional && sc.conditional.length > 0) {
      const rows = [];
      for (const c of sc.conditional) {
        await d.load();
        const sel = d.sel(c.target);
        const before = await d.state(c.target);
        await d.run(c.trigger);
        const after = await d.state(c.target);
        await d.run(c.undo);
        const undone = await d.state(c.target);
        const row = {
          target: c.target, selector: sel,
          before: attrs(before), afterTrigger: attrs(after), afterUndo: attrs(undone),
          alreadyRequiredBeforeTrigger: hasRequired(before),
          ok: after.found && !hasRequired(before) && hasRequired(after) && !hasRequired(undone),
        };
        rows.push(row);
      }
      checks.push(check("V6", rows.every((r) => r.ok) ? "pass" : "fail", rows));
    } else checks.push(...skippedAll(["V6"], "the scenario has no conditional case"));

    // V1 to V4 and V7: each invalid case on a fresh load, then a submit (or none, when submit is disabled).
    if (sc.invalid && sc.invalid.length > 0) {
      const many = sc.invalid.length > 1;
      const states: Record<string, ControlState> = {};
      const focusRows: unknown[] = [];
      let focusOk = true;
      const errors: { case: string; error: string }[] = [];
      for (const [i, c] of sc.invalid.entries()) {
        const label = c.name ?? `case ${i + 1}`;
        try {
          const r = await expectedPass(d, page, sc, c, skipped, 0);
          for (const [f, st] of Object.entries(r.states)) states[many ? `${label}: ${f}` : f] = st;
          focusOk = focusOk && (r.focus.onFirstInvalid || r.focus.summaryLink !== null);
          focusRows.push({ case: label, mode: r.mode, ...r.focus });
          if (r.mode === "not-submitted-disabled") notes.push(`${label}: submit was disabled after the invalid steps, so the form refused it; V1 to V4 were evaluated without clicking.`);
          if (i === 0) axe = await d.axe();
        } catch (e) {
          if (e instanceof AuditError) throw e;
          errors.push({ case: label, error: e instanceof Error ? e.message : String(e) });
        }
      }
      if (errors.length > 0) {
        for (const e of errors) notes.push(`Could not observe invalid case "${e.case}": ${e.error.split("\n")[0]}`);
        for (const id of ["V1", "V2", "V3", "V4"]) checks.push(check(id, "fail", { error: "could not observe the form after submit", cases: errors, observed: Object.keys(states) }));
        checks.push(check("V7", "n/a", { reason: "no error observed" }));
      } else {
        checks.push(v1(states), v2(states), v3(states));
        checks.push(check("V4", focusOk ? "pass" : "fail", many ? focusRows : focusRows[0]));
        const texts = Object.entries(states).map(([field, s]) => ({ field, text: goodTargets(s)[0]?.text ?? "" }));
        const weak = texts.map((t) => ({ ...t, problem: t.text === "" ? "no error text found" : weakMessage(t.text) })).filter((t) => t.problem !== undefined);
        checks.push(check("V7", weak.length === 0 ? "pass" : "fail", { texts, weak }));
      }
      if (axe.formRelated.length === 0 && axe.other.length === 0 && errors.length > 0) {
        try { await d.load(); axe = await d.axe(); } catch (e) { notes.push("axe could not run after the failed case."); }
      }
    } else {
      checks.push(...skippedAll(["V1", "V2", "V3", "V4", "V7"], "the scenario has no invalid case"));
      try { axe = await d.axe(); } catch (e) { notes.push("axe could not run."); }
    }

    // V9: the server rejects; same assertions as V1 and V2.
    if (sc.serverError) {
      try {
        const { states } = await expectedPass(d, page, sc, sc.serverError, skipped, 300);
        const a = v1(states);
        const b = v2(states);
        checks.push(check("V9", a.status === "pass" && b.status === "pass" ? "pass" : "fail", { v1: a.evidence, v2: b.evidence }));
      } catch (e) {
        if (e instanceof AuditError) throw e;
        checks.push(check("V9", "fail", { error: `could not observe the form after the server response: ${e instanceof Error ? e.message : String(e)}` }));
      }
    } else checks.push(...skippedAll(["V9"], "the scenario has no serverError case"));

    if (skipped.length > 0) notes.push(`Could not set a valid value on: ${[...new Set(skipped)].join(", ")} (not interactable); left as the page had them.`);
  } finally {
    await browser.close();
  }

  const order = ["V1", "V2", "V3", "V4", "V5", "V6", "V7", "V8", "V9"];
  checks.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const scored = checks.filter((c) => c.scored && c.status !== "n/a");
  const passed = scored.filter((c) => c.status === "pass").length;
  return {
    tool: "validonce-audit", version: VERSION, url: opts.url, startedAt, checks,
    score: { passed, failed: scored.length - passed, applicable: scored.length },
    axe, notes,
  };
}
