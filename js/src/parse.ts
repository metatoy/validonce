// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { parseDate, parseDateTime } from "./evaluate";
import { type Rule, type RuleSet, ValidonceFormatError } from "./types";

const KINDS = [
  "required_when",
  "compare",
  "at_least_one_of",
  "exactly_one_of",
  "all_or_none",
];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

const OPS = ["lt", "le", "gt", "ge", "eq", "ne"];
const TYPES = ["number", "string", "date", "datetime"];
const isScalar = (v: unknown) =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean";
const isField = (v: unknown) => typeof v === "string" && v !== "";
// A compare constant is a string or a number (the schema and the C# parser allow nothing else).
const isConstant = (v: unknown) =>
  typeof v === "string" || (typeof v === "number" && Number.isFinite(v));

const ID_RE = /^[A-Za-z0-9_.:-]+$/;
const COMMON_KEYS = ["id", "kind", "path", "message", "server_only"];
const KIND_KEYS: Record<string, string[]> = {
  required_when: ["field", "when"],
  compare: ["left", "op", "right", "type"],
  at_least_one_of: ["fields"],
  exactly_one_of: ["fields"],
  all_or_none: ["fields"],
};

// Objects in the format are closed: an unknown key is an error, not ignored (rule-format-v1 "Invalid rule sets").
function closed(
  obj: Record<string, unknown>,
  allowed: string[],
  where: string,
): void {
  const extra = Object.keys(obj).filter((k) => !allowed.includes(k));
  if (extra.length > 0)
    throw new ValidonceFormatError(
      `${where} has unknown key(s): ${extra.map((k) => `"${k}"`).join(", ")}`,
    );
}

// A compare constant must pass its own type check, or the rule always passes.
function constantFits(value: unknown, type: string): boolean {
  if (type === "number")
    return typeof value === "number" && Number.isFinite(value);
  if (type === "string") return typeof value === "string";
  if (type === "date") return parseDate(value) !== null;
  return parseDateTime(value) !== null;
}

// Conditions are checked here, like the C# parser does, so a malformed one is a format error at parse time and
// never a crash inside evaluate(). Shapes: rule-format-v1 "Conditions".
function checkCondition(c: unknown, where: string): void {
  if (!isObject(c) || Object.keys(c).length !== 1)
    throw new ValidonceFormatError(
      `${where} must be an object with exactly one key (eq, ne, in, present, absent, all, any, not)`,
    );
  const [op, body] = Object.entries(c)[0] as [string, unknown];
  const b = isObject(body) ? body : undefined;
  switch (op) {
    case "eq":
    case "ne":
      if (b) closed(b, ["field", "value"], `${where}.${op}`);
      if (!b || !isField(b.field) || !isScalar(b.value))
        throw new ValidonceFormatError(
          `${where}.${op} needs field and a string, number or boolean value`,
        );
      return;
    case "in":
      if (b) closed(b, ["field", "values"], `${where}.in`);
      if (
        !b ||
        !isField(b.field) ||
        !Array.isArray(b.values) ||
        b.values.length === 0 ||
        !b.values.every(isScalar)
      )
        throw new ValidonceFormatError(
          `${where}.in needs field and a non-empty values array of scalars`,
        );
      return;
    case "present":
    case "absent":
      if (b) closed(b, ["field"], `${where}.${op}`);
      if (!b || !isField(b.field))
        throw new ValidonceFormatError(`${where}.${op} needs field`);
      return;
    case "all":
    case "any":
      if (!Array.isArray(body) || body.length === 0)
        throw new ValidonceFormatError(
          `${where}.${op} needs a non-empty array of conditions`,
        );
      body.forEach((x, j) => {
        checkCondition(x, `${where}.${op}[${j}]`);
      });
      return;
    case "not":
      checkCondition(body, `${where}.not`);
      return;
    default:
      throw new ValidonceFormatError(`${where}: unknown condition "${op}"`);
  }
}

export function parseRuleSet(value: unknown): RuleSet {
  if (!isObject(value))
    throw new ValidonceFormatError("x-validonce must be an object");
  if (value.version !== 1) {
    throw new ValidonceFormatError(
      `unsupported version: ${String(value.version)}`,
    );
  }
  closed(value, ["version", "rules"], "x-validonce");
  if (!Array.isArray(value.rules))
    throw new ValidonceFormatError("rules must be an array");
  const ids = new Set<string>();
  value.rules.forEach((r: unknown, i: number) => {
    const at = `rules[${i}]`;
    if (!isObject(r)) throw new ValidonceFormatError(`${at} must be an object`);
    if (typeof r.id !== "string" || !ID_RE.test(r.id))
      throw new ValidonceFormatError(
        `${at}.id must be a non-empty string of letters, digits and _ . : -`,
      );
    if (ids.has(r.id))
      throw new ValidonceFormatError(`${at}: duplicate rule id "${r.id}"`);
    ids.add(r.id);
    if (typeof r.kind !== "string" || !KINDS.includes(r.kind))
      throw new ValidonceFormatError(`${at}.kind is unknown`);
    closed(r, [...COMMON_KEYS, ...(KIND_KEYS[r.kind] ?? [])], at);
    if (
      !isObject(r.message) ||
      typeof r.message.key !== "string" ||
      r.message.key === ""
    )
      throw new ValidonceFormatError(
        `${at}.message.key must be a non-empty string`,
      );
    closed(r.message, ["key", "params"], `${at}.message`);
    if (
      r.message.params !== undefined &&
      !(
        isObject(r.message.params) &&
        Object.values(r.message.params).every((v) => v === null || isScalar(v))
      )
    )
      throw new ValidonceFormatError(
        `${at}.message.params values must be strings, numbers, booleans or null`,
      );
    if ("path" in r && !isField(r.path))
      throw new ValidonceFormatError(`${at}.path must be a non-empty string`);
    if ("server_only" in r && typeof r.server_only !== "boolean")
      throw new ValidonceFormatError(`${at}.server_only must be a boolean`);
    if (r.kind === "required_when") {
      if (!isField(r.field) || !isObject(r.when))
        throw new ValidonceFormatError(`${at} needs field and when`);
      checkCondition(r.when, `${at}.when`);
    } else if (r.kind === "compare") {
      if (
        !isObject(r.left) ||
        !isField(r.left.field) ||
        !isObject(r.right) ||
        typeof r.op !== "string" ||
        typeof r.type !== "string"
      )
        throw new ValidonceFormatError(`${at} needs left, op, right and type`);
      closed(r.left, ["field"], `${at}.left`);
      if (!OPS.includes(r.op))
        throw new ValidonceFormatError(`${at}.op is unknown`);
      if (!TYPES.includes(r.type))
        throw new ValidonceFormatError(`${at}.type is unknown`);
      const right = r.right;
      if (
        !(
          Object.keys(right).length === 1 &&
          (isField(right.field) ||
            ("value" in right && isConstant(right.value)))
        )
      )
        throw new ValidonceFormatError(
          `${at}.right needs exactly one of field or a string/number value`,
        );
      if ("value" in right && !constantFits(right.value, r.type))
        throw new ValidonceFormatError(
          `${at}.right.value ${JSON.stringify(right.value)} is not a valid ${r.type} constant`,
        );
    } else if (
      !Array.isArray(r.fields) ||
      r.fields.length < 2 ||
      !r.fields.every(isField) ||
      new Set(r.fields).size !== r.fields.length
    ) {
      throw new ValidonceFormatError(
        `${at}.fields needs 2 or more distinct, non-empty field names`,
      );
    }
  });
  return { version: 1, rules: value.rules as Rule[] };
}
