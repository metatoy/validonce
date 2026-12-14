// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { AuditError } from "./safety";

export type Step =
  | { fill: string; value: string }
  | { select: string; value: string }
  | { check: string }
  | { uncheck: string }
  | { blur: string }
  | { click: string };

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
  steps: Step[];
  /** Names of the fields that must end up invalid. */
  fields: string[];
}

export interface Scenario {
  form: string;
  fields: Record<string, FieldSpec>;
  required?: string[];
  conditional?: Conditional[];
  invalid?: ExpectInvalid;
  submit: string;
  serverError?: ExpectInvalid;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const str = (v: unknown, what: string): string => {
  if (typeof v !== "string" || v === "") throw new AuditError(`Scenario: ${what} must be a non-empty string`);
  return v;
};

function parseStep(v: unknown, where: string, fields: Record<string, FieldSpec>): Step {
  if (!isObj(v)) throw new AuditError(`Scenario: ${where} must be an object`);
  const keys = ["fill", "select", "check", "uncheck", "blur", "click"].filter((k) => k in v);
  if (keys.length !== 1) throw new AuditError(`Scenario: ${where} needs exactly one of fill, select, check, uncheck, blur, click`);
  const k = keys[0] as string;
  const target = str(v[k], `${where}.${k}`);
  if (k !== "click" && !Object.hasOwn(fields, target)) {
    throw new AuditError(`Scenario: ${where}.${k} names "${target}", which is not in "fields"`);
  }
  if (k === "fill" || k === "select") {
    if (typeof v.value !== "string") throw new AuditError(`Scenario: ${where}.value must be a string`);
    return { [k]: target, value: v.value } as Step;
  }
  return { [k]: target } as Step;
}

function parseSteps(v: unknown, where: string, fields: Record<string, FieldSpec>): Step[] {
  if (!Array.isArray(v)) throw new AuditError(`Scenario: ${where} must be a list of steps`);
  return v.map((s, i) => parseStep(s, `${where}[${i}]`, fields));
}

function parseExpect(v: unknown, where: string, fields: Record<string, FieldSpec>): ExpectInvalid {
  if (!isObj(v)) throw new AuditError(`Scenario: ${where} must be an object with steps and fields`);
  const names = v.fields;
  if (!Array.isArray(names) || names.length === 0) throw new AuditError(`Scenario: ${where}.fields must list the expected invalid fields`);
  for (const n of names) {
    if (typeof n !== "string" || !Object.hasOwn(fields, n)) throw new AuditError(`Scenario: ${where}.fields names "${String(n)}", which is not in "fields"`);
  }
  return { steps: parseSteps(v.steps, `${where}.steps`, fields), fields: names as string[] };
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
    if (!Array.isArray(raw.conditional)) throw new AuditError('Scenario: "conditional" must be a list');
    out.conditional = raw.conditional.map((c, i) => {
      if (!isObj(c)) throw new AuditError(`Scenario: conditional[${i}] must be an object`);
      const target = str(c.target, `conditional[${i}].target`);
      if (!Object.hasOwn(fields, target)) throw new AuditError(`Scenario: conditional[${i}].target names "${target}", which is not in "fields"`);
      return {
        trigger: parseSteps(c.trigger, `conditional[${i}].trigger`, fields),
        target,
        undo: parseSteps(c.undo, `conditional[${i}].undo`, fields),
      };
    });
  }
  if (raw.invalid !== undefined) out.invalid = parseExpect(raw.invalid, "invalid", fields);
  if (raw.serverError !== undefined) out.serverError = parseExpect(raw.serverError, "serverError", fields);
  return out;
}
