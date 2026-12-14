// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { parseRuleSet } from "./parse";
import { type RuleSet, ValidonceFormatError } from "./types";

function schemasOf(document: unknown): Record<string, unknown> {
  const components =
    typeof document === "object" && document !== null
      ? (document as { components?: unknown }).components
      : undefined;
  const schemas =
    typeof components === "object" && components !== null
      ? (components as { schemas?: unknown }).schemas
      : undefined;
  if (typeof schemas !== "object" || schemas === null || Array.isArray(schemas))
    return {};
  return schemas as Record<string, unknown>;
}

function ruleSetOf(schema: unknown, name: string): RuleSet | undefined {
  if (typeof schema !== "object" || schema === null) return undefined;
  const raw = (schema as Record<string, unknown>)["x-validonce"];
  if (raw === undefined) return undefined;
  try {
    return parseRuleSet(raw);
  } catch (e) {
    if (e instanceof ValidonceFormatError)
      throw new ValidonceFormatError(`${name}: ${e.message}`);
    throw e;
  }
}

/**
 * The RuleSet in `components.schemas[schemaName]["x-validonce"]`, or undefined.
 * When the exact name is missing, `${schemaName}-Input` is tried: FastAPI splits a model used
 * for both requests and responses into `Name-Input` and `Name-Output`, and only the input
 * schema carries the rules.
 */
export function rulesFromOpenApi(
  document: unknown,
  schemaName: string,
): RuleSet | undefined {
  const schemas = schemasOf(document);
  for (const name of [schemaName, `${schemaName}-Input`]) {
    if (Object.hasOwn(schemas, name)) return ruleSetOf(schemas[name], name);
  }
  return undefined;
}

/**
 * The fields that are always required: the schema's own top-level `required` list, minus any
 * field a rule in the same schema's `x-validonce` decides (a `required_when` target, or a member
 * of `all_or_none`, `at_least_one_of`, `exactly_one_of`). Some servers list every non-nullable
 * field in `required` (ASP.NET does for a non-nullable string) even when a rule makes it required
 * only sometimes; the rule wins. Resolves the name the way {@link rulesFromOpenApi} does (`Name`,
 * then `Name-Input`). Returns [] when the schema or its list is absent. Pass it as the `required`
 * option of the accessibility helpers so those fields carry `aria-required` from the start.
 */
export function requiredFromOpenApi(
  document: unknown,
  schemaName: string,
): string[] {
  const schemas = schemasOf(document);
  for (const name of [schemaName, `${schemaName}-Input`]) {
    if (!Object.hasOwn(schemas, name)) continue;
    const schema = schemas[name];
    const list =
      typeof schema === "object" && schema !== null
        ? (schema as { required?: unknown }).required
        : undefined;
    if (!Array.isArray(list)) return [];
    const controlled = new Set<string>();
    for (const rule of ruleSetOf(schema, name)?.rules ?? []) {
      if (rule.kind === "required_when") controlled.add(rule.field);
      else if (rule.kind !== "compare")
        for (const f of rule.fields) controlled.add(f);
    }
    return list.filter(
      (f): f is string => typeof f === "string" && !controlled.has(f),
    );
  }
  return [];
}

/** Every schema's RuleSet, keyed by schema name. Schemas without rules are omitted. */
export function allRulesFromOpenApi(
  document: unknown,
): Record<string, RuleSet> {
  const out: Record<string, RuleSet> = {};
  for (const [name, schema] of Object.entries(schemasOf(document))) {
    const rs = ruleSetOf(schema, name);
    if (rs) out[name] = rs;
  }
  return out;
}
