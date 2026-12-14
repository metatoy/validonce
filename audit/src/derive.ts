// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { type Condition, evaluate, type Rule, requiredFields } from "validonce";
import type { Conditional, Scenario, Step } from "./scenario";

export interface Derivation {
  scenario: Scenario;
  /** What was derived and what was not, in plain sentences. */
  notes: string[];
}

type Data = Record<string, unknown>;

/** The control a rule condition can be driven from: an `eq` or `in` on one field. */
function trigger(c: Condition): { field: string; value: string } | undefined {
  if ("eq" in c) return { field: c.eq.field, value: String(c.eq.value) };
  if ("in" in c && c.in.values.length > 0) return { field: c.in.field, value: String(c.in.values[0]) };
  return undefined;
}

/**
 * Fills in `conditional` and `invalid` from the `x-validonce` rules when the scenario leaves
 * them out. Uses `requiredFields` and `evaluate` to confirm every derived step, so a step that
 * does not do what the rule says is dropped, not guessed.
 *
 * Derived: `required_when` whose condition is `eq` or `in` on a field in the scenario
 * (conditional: set the trigger value, undo by restoring the field's valid value; invalid: set
 * the trigger and blank the target), and `at_least_one_of` / `exactly_one_of` (invalid: blank
 * every member).
 * Not derived: `compare`, `all_or_none`, `server_only` rules, any other condition shape
 * (`all`, `any`, `not`, `ne`, `present`, `absent`), fields the scenario does not list, and
 * `required` (the always-required list stays in the scenario). `serverError` is never derived.
 */
export function deriveFromRules(scenario: Scenario, rules: readonly Rule[]): Derivation {
  const notes: string[] = [];
  const out: Scenario = { ...scenario };
  const names = new Set(Object.keys(scenario.fields));
  const base: Data = {};
  for (const [n, f] of Object.entries(scenario.fields)) base[n] = f.validValue;

  const clientRules = rules.filter((r) => r.server_only !== true);
  if (clientRules.length !== rules.length) notes.push("server_only rules are skipped: the browser cannot enforce them.");
  const baseIssues = evaluate(clientRules, base, { side: "client" });
  if (baseIssues.length > 0) {
    notes.push(`The scenario's validValue set already breaks rule(s) ${baseIssues.map((i) => i.ruleId).join(", ")}; derivation may be unreliable.`);
  }
  const skipped = (r: Rule, why: string) => notes.push(`Rule "${r.id}" (${r.kind}) not derived: ${why}.`);

  if (scenario.conditional === undefined) {
    const found: Conditional[] = [];
    for (const r of clientRules) {
      if (r.kind !== "required_when") continue;
      const t = trigger(r.when);
      if (t === undefined) { skipped(r, "its condition is not an eq or in"); continue; }
      if (!names.has(t.field) || !names.has(r.field) || t.field === r.field) { skipped(r, "its trigger or target field is not in the scenario"); continue; }
      const on = requiredFields(clientRules, { ...base, [t.field]: t.value }, { side: "client" }).required;
      const off = requiredFields(clientRules, base, { side: "client" }).required;
      if (!on.includes(r.field) || off.includes(r.field)) { skipped(r, "the trigger value does not toggle the target against the scenario's valid values"); continue; }
      const baseVal = scenario.fields[t.field]?.validValue;
      found.push({
        trigger: [{ fill: t.field, value: t.value }],
        target: r.field,
        undo: [{ fill: t.field, value: typeof baseVal === "boolean" ? String(baseVal) : (baseVal ?? "") }],
      });
    }
    if (found.length > 0) { out.conditional = found; notes.push(`Derived ${found.length} conditional case(s) from required_when rules.`); }
  }

  if (scenario.invalid === undefined) {
    const steps: Step[] = [];
    const data: Data = { ...base };
    const derived = new Set<string>();
    const setField = (f: string, v: string) => { steps.push({ fill: f, value: v }); data[f] = v; };
    for (const r of clientRules) {
      if (r.kind === "required_when") {
        const t = trigger(r.when);
        if (t === undefined || !names.has(t.field) || !names.has(r.field) || t.field === r.field) continue;
        setField(t.field, t.value);
        setField(r.field, "");
        derived.add(r.id);
      } else if (r.kind === "at_least_one_of" || r.kind === "exactly_one_of") {
        if (!r.fields.every((f) => names.has(f))) { skipped(r, "a member field is not in the scenario"); continue; }
        for (const f of r.fields) setField(f, "");
        derived.add(r.id);
      } else if (r.kind === "compare") skipped(r, "compare rules need values chosen per type");
      else skipped(r, "all_or_none is not derived");
    }
    const expected = [...new Set(
      evaluate(clientRules, data, { side: "client" })
        .filter((i) => derived.has(i.ruleId))
        .map((i) => i.path[0])
        .filter((p): p is string => p !== undefined && names.has(p)),
    )];
    if (expected.length > 0) {
      out.invalid = [{ steps, fields: expected }];
      notes.push(`Derived invalid steps for field(s) ${expected.join(", ")} from rules ${[...derived].join(", ")}.`);
    } else notes.push("No invalid case could be derived from the rules.");
  }
  return { scenario: out, notes };
}
