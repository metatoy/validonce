// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { AuditError } from "./safety";

export type Step =
  | { fill: string; value: string }
  | { select: string; value: string }
  | { check: string }
  | { uncheck: string }
  | { blur: string }
  | { click: string }
  | { press: string }
  | { waitFor: string };

export interface FieldSpec {
  selector: string;
  validValue: string | boolean;
  label?: string;
}

export interface Conditional {
  trigger: Step[];
  target: string;
  undo: Step[];
}

export interface ExpectInvalid {
  /** Case name (the sets format's `invalid[].name`). */
  name?: string;
  /** Steps run after the form holds every valid value (V9: after `enable`). */
  steps: Step[];
  /** Steps run before `steps` (serverError.enable). */
  enable?: Step[];
  /** Names of the fields that must end up invalid. */
  fields: string[];
}

export interface Group {
  rule: string;
  fields: string[];
}

export interface Cookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  url?: string;
}

export interface Scenario {
  form: string;
  fields: Record<string, FieldSpec>;
  required?: string[];
  conditional?: Conditional[];
  /** One or more invalid cases; each runs on a fresh load. */
  invalid?: ExpectInvalid[];
  /** A selector, or "key:Enter" to press a key in the last field touched. */
  submit: string;
  serverError?: ExpectInvalid;
  /** Set before navigation. */
  cookies?: Cookie[];
  /** Steps run after every navigation (to reach the form). */
  before?: Step[];
  /** One-of groups: the group, not each member, carries the rule. */
  groups?: Group[];
  /** A disabled submit after the invalid steps counts as the form refusing. */
  submitDisabledWhenInvalid?: boolean;
  /** The scenario's free-text note, carried into the report. */
  note?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const str = (v: unknown, what: string): string => {
  if (typeof v !== "string" || v === "") throw new AuditError(`Scenario: ${what} must be a non-empty string`);
  return v;
};

const STEP_KEYS = ["fill", "select", "check", "uncheck", "blur", "click", "press", "waitFor"];

/** A step names a field (a key of "fields") or a selector; both are kept as written and resolved at run time. */
function parseStep(v: unknown, where: string): Step {
  if (!isObj(v)) throw new AuditError(`Scenario: ${where} must be an object`);
  const keys = STEP_KEYS.filter((k) => k in v);
  if (keys.length !== 1) throw new AuditError(`Scenario: ${where} needs exactly one of ${STEP_KEYS.join(", ")}`);
  const k = keys[0] as string;
  const target = str(v[k], `${where}.${k}`);
  if (k === "fill" || k === "select") {
    if (typeof v.value !== "string") throw new AuditError(`Scenario: ${where}.value must be a string`);
    return { [k]: target, value: v.value } as Step;
  }
  return { [k]: target } as Step;
}

function parseSteps(v: unknown, where: string): Step[] {
  if (!Array.isArray(v)) throw new AuditError(`Scenario: ${where} must be a list of steps`);
  return v.map((s, i) => parseStep(s, `${where}[${i}]`));
}

function parseExpect(v: unknown, where: string, fields: Record<string, FieldSpec>, namesKey: "fields" | "expectInvalid"): ExpectInvalid {
  if (!isObj(v)) throw new AuditError(`Scenario: ${where} must be an object with steps and ${namesKey}`);
  const names = v[namesKey] ?? v.fields ?? v.expectInvalid;
  if (!Array.isArray(names) || names.length === 0) throw new AuditError(`Scenario: ${where}.${namesKey} must list the expected invalid fields`);
  for (const n of names) {
    if (typeof n !== "string" || !Object.hasOwn(fields, n)) throw new AuditError(`Scenario: ${where}.${namesKey} names "${String(n)}", which is not in "fields"`);
  }
  const out: ExpectInvalid = { steps: parseSteps(v.steps, `${where}.steps`), fields: names as string[] };
  if (typeof v.name === "string") out.name = v.name;
  if (v.enable !== undefined) out.enable = parseSteps(v.enable, `${where}.enable`);
  return out;
}

/** Validates a parsed scenario file. Throws AuditError with a plain message. */
export function parseScenario(raw: unknown): Scenario {
  if (!isObj(raw)) throw new AuditError("Scenario: the file must contain a JSON object");
  const form = str(raw.form, "form");
  const submit = str(raw.submit, "submit");
  if (!isObj(raw.fields) || Object.keys(raw.fields).length === 0) throw new AuditError('Scenario: "fields" must be an object with at least one field');
  const fields: Record<string, FieldSpec> = {};
  for (const [name, f] of Object.entries(raw.fields)) {
    if (!isObj(f)) throw new AuditError(`Scenario: fields.${name} must be an object`);
    const vv = f.validValue;
    if (typeof vv !== "string" && typeof vv !== "boolean") throw new AuditError(`Scenario: fields.${name}.validValue must be a string or boolean`);
    const spec: FieldSpec = { selector: str(f.selector, `fields.${name}.selector`), validValue: vv };
    if (typeof f.label === "string") spec.label = f.label;
    fields[name] = spec;
  }
  const out: Scenario = { form, fields, submit };
  if (raw.required !== undefined) {
    if (!Array.isArray(raw.required)) throw new AuditError('Scenario: "required" must be a list of field names');
    for (const n of raw.required) {
      if (typeof n !== "string" || !Object.hasOwn(fields, n)) throw new AuditError(`Scenario: required names "${String(n)}", which is not in "fields"`);
    }
    out.required = raw.required as string[];
  }
  if (raw.conditional !== undefined) {
    const list = raw.conditional === null ? [] : Array.isArray(raw.conditional) ? raw.conditional : [raw.conditional];
    out.conditional = list.map((c, i) => {
      if (!isObj(c)) throw new AuditError(`Scenario: conditional[${i}] must be an object`);
      const target = str(c.target, `conditional[${i}].target`);
      if (!Object.hasOwn(fields, target)) throw new AuditError(`Scenario: conditional[${i}].target names "${target}", which is not in "fields"`);
      return {
        trigger: parseSteps(c.trigger, `conditional[${i}].trigger`),
        target,
        undo: parseSteps(c.undo, `conditional[${i}].undo`),
      };
    });
  }
  if (raw.invalid !== undefined) {
    // Today's format is one object with "fields"; the sets format is a list of {name, steps, expectInvalid}.
    const list = Array.isArray(raw.invalid) ? raw.invalid : [raw.invalid];
    out.invalid = list.map((c, i) => parseExpect(c, Array.isArray(raw.invalid) ? `invalid[${i}]` : "invalid", fields, "fields"));
  }
  if (raw.serverError !== undefined) out.serverError = parseExpect(raw.serverError, "serverError", fields, "fields");
  if (raw.cookies !== undefined && raw.cookies !== null) {
    if (!Array.isArray(raw.cookies)) throw new AuditError('Scenario: "cookies" must be a list');
    out.cookies = raw.cookies.map((c, i) => {
      if (!isObj(c)) throw new AuditError(`Scenario: cookies[${i}] must be an object`);
      const ck: Cookie = { name: str(c.name, `cookies[${i}].name`), value: typeof c.value === "string" ? c.value : "" };
      if (typeof c.domain === "string") ck.domain = c.domain;
      if (typeof c.path === "string") ck.path = c.path;
      if (typeof c.url === "string") ck.url = c.url;
      if (ck.url === undefined && ck.domain === undefined) throw new AuditError(`Scenario: cookies[${i}] needs a domain or a url`);
      if (ck.domain !== undefined && ck.path === undefined) ck.path = "/";
      return ck;
    });
  }
  if (raw.before !== undefined && raw.before !== null) out.before = parseSteps(raw.before, "before");
  if (raw.groups !== undefined && raw.groups !== null) {
    if (!Array.isArray(raw.groups)) throw new AuditError('Scenario: "groups" must be a list');
    out.groups = raw.groups.map((g, i) => {
      if (!isObj(g)) throw new AuditError(`Scenario: groups[${i}] must be an object`);
      const members = Array.isArray(g.fields) ? g.fields.filter((x): x is string => typeof x === "string") : [];
      return { rule: typeof g.rule === "string" ? g.rule : "one_of", fields: members };
    });
  }
  if (raw.submitDisabledWhenInvalid !== undefined) out.submitDisabledWhenInvalid = raw.submitDisabledWhenInvalid === true;
  if (typeof raw._note === "string") out.note = raw._note;
  return out;
}
