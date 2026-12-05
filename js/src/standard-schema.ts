// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// validonce rules on any Standard Schema validator (https://standardschema.dev): Zod, Valibot,
// ArkType and the rest. The result is itself a Standard Schema, so every form library that
// takes one (TanStack Form, react-hook-form's standard-schema resolver, ...) can use it.

import { evaluate } from "./evaluate";
import { type Catalog, formatMessage } from "./messages";
import type { Rule } from "./types";

/**
 * The Standard Schema v1 interface, copied from the specification (it is meant to be copied, so
 * no package is needed).
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly "~standard": StandardSchemaV1.Props<Input, Output>;
}

export declare namespace StandardSchemaV1 {
  interface Props<Input = unknown, Output = Input> {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (
      value: unknown,
    ) => Result<Output> | Promise<Result<Output>>;
    readonly types?: Types<Input, Output> | undefined;
  }
  type Result<Output> = SuccessResult<Output> | FailureResult;
  interface SuccessResult<Output> {
    readonly value: Output;
    readonly issues?: undefined;
  }
  interface FailureResult {
    readonly issues: ReadonlyArray<Issue>;
  }
  interface Issue {
    readonly message: string;
    readonly path?: ReadonlyArray<PropertyKey | PathSegment> | undefined;
  }
  interface PathSegment {
    readonly key: PropertyKey;
  }
  interface Types<Input = unknown, Output = Input> {
    readonly input: Input;
    readonly output: Output;
  }
  type InferInput<Schema extends StandardSchemaV1> = NonNullable<
    Schema["~standard"]["types"]
  >["input"];
  type InferOutput<Schema extends StandardSchemaV1> = NonNullable<
    Schema["~standard"]["types"]
  >["output"];
}

export interface WithRulesOptions {
  /**
   * Message catalog: rule message key -> text. `{name}` placeholders are
   * replaced from the issue params. A key with no entry falls back to the
   * default message for the rule's kind (see `formatMessage`).
   */
  messages?: Catalog;
}

/** An issue made by a rule. `validonce` carries what the rule reported. */
export interface ValidonceStandardIssue extends StandardSchemaV1.Issue {
  readonly path: ReadonlyArray<string>;
  readonly validonce: {
    readonly ruleId: string;
    readonly key: string;
    readonly params: Record<string, unknown>;
  };
}

/**
 * Add validonce rules to any Standard Schema v1 validator (client side: rules marked
 * `server_only` are skipped). Returns a Standard Schema with the same input and output types.
 *
 * The rules evaluate the RAW input, not the validator's output, and they run whether or not the
 * validator itself reported issues. So a field error and a rule error show together, exactly as
 * with `withRules` from `validonce/zod`.
 *
 * The rules are read on every validation, so a `liveRules()` holder can be replaced while a form
 * is open.
 *
 * A Standard Schema cannot be inspected, so unlike the Zod binding this cannot check that every
 * field a rule names exists in the schema.
 */
export function withRules<Schema extends StandardSchemaV1>(
  schema: Schema,
  rules: readonly Rule[] | { readonly rules: readonly Rule[] },
  options?: WithRulesOptions,
): StandardSchemaV1<
  StandardSchemaV1.InferInput<Schema>,
  StandardSchemaV1.InferOutput<Schema>
> {
  const inner = (schema as Partial<StandardSchemaV1> | null | undefined)?.[
    "~standard"
  ];
  if (inner?.version !== 1 || typeof inner.validate !== "function") {
    throw new TypeError(
      "validonce: withRules needs a Standard Schema v1 validator (an object with a '~standard' property)",
    );
  }
  type Output = StandardSchemaV1.InferOutput<Schema>;
  const current = (): readonly Rule[] =>
    Array.isArray(rules)
      ? (rules as readonly Rule[])
      : (rules as { readonly rules: readonly Rule[] }).rules;

  const addRuleIssues = (
    value: unknown,
    result: StandardSchemaV1.Result<Output>,
  ): StandardSchemaV1.Result<Output> => {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return result;
    const list = current();
    const issues: ValidonceStandardIssue[] = evaluate(
      list,
      value as Record<string, unknown>,
      { side: "client" },
    ).map((issue) => ({
      message: formatMessage(issue, options?.messages, list),
      path: issue.path,
      validonce: {
        ruleId: issue.ruleId,
        key: issue.key,
        params: issue.params,
      },
    }));
    if (issues.length === 0) return result;
    return { issues: [...(result.issues ?? []), ...issues] };
  };

  return {
    "~standard": {
      version: 1,
      vendor: "validonce",
      validate(value) {
        const result = inner.validate(value) as
          | StandardSchemaV1.Result<Output>
          | Promise<StandardSchemaV1.Result<Output>>;
        return result instanceof Promise
          ? result.then((r) => addRuleIssues(value, r))
          : addRuleIssues(value, result);
      },
      types: inner.types as
        | StandardSchemaV1.Types<StandardSchemaV1.InferInput<Schema>, Output>
        | undefined,
    },
  };
}
