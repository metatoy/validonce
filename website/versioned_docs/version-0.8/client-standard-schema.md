# Client: Valibot, ArkType and any Standard Schema validator

Use the server's rules with whichever validator your form already has. `withRules` from `validonce/standard-schema` wraps any [Standard Schema](https://standardschema.dev) validator (Valibot, ArkType, Zod and others) and returns a Standard Schema, so every form library that takes one can use it.

```sh
pnpm add validonce
```

No validator is required by validonce itself here. If you use Zod, [`validonce/zod`](client-react.md) is the closer fit: it returns a real Zod schema and checks that every field a rule names exists.

## 1. Load the rules

```ts
import { rulesFromOpenApi } from "validonce/openapi";

const doc: unknown = await (await fetch("http://localhost:5080/openapi/v1.json")).json();
const rules = rulesFromOpenApi(doc, "Signup"); // RuleSet | undefined
if (!rules) throw new Error("no x-validonce rules for Signup");
```

FastAPI serves `/openapi.json`, ASP.NET Core serves `/openapi/v1.json`. To skip the fetch, run `npx validonce extract openapi.json -o src/rules.gen.ts` at build time.

## 2. Wrap your schema

With Valibot:

```ts
import * as v from "valibot";
import { withRules } from "validonce/standard-schema";

const messages: Record<string, string> = {
  "rules.company_required": "Company is required on the Pro plan",
  "rules.end_after_start": "End date must be on or after the start date",
  "rules.quantity_min": "Quantity must be at least {min}",
};

const baseSchema = v.object({
  plan: v.picklist(["free", "pro"]),
  company: v.nullable(v.string()),
  email: v.pipe(v.string(), v.minLength(1, "Email is required")),
  start: v.pipe(v.string(), v.minLength(1, "Start date is required")),
  end: v.nullable(v.string()),
  quantity: v.number(),
});

const schema = withRules(baseSchema, rules, { messages });
```

With ArkType, only the base schema changes:

```ts
import { type } from "arktype";

const baseSchema = type({
  plan: "'free' | 'pro'",
  company: "string | null",
  email: "string > 0",
  start: "string > 0",
  end: "string | null",
  quantity: "number",
});

const schema = withRules(baseSchema, rules, { messages });
```

The result keeps the input and output types of the schema you passed. `{min}` is filled from the rule's params, and a key with no entry in `messages` falls back to a default text for the rule kind.

## 3. Give it to your form library

TanStack Form takes it as a form-level validator. The rest is the same as in the [TanStack Form guide](client-tanstack-form.md):

```tsx
import { useForm } from "@tanstack/react-form";

const form = useForm({
  defaultValues,
  validators: { onChange: schema, onSubmit: schema },
});
```

react-hook-form takes it through its Standard Schema resolver:

```tsx
import { standardSchemaResolver } from "@hookform/resolvers/standard-schema";
import { useForm } from "react-hook-form";

const form = useForm({ resolver: standardSchemaResolver(schema) });
```

With react-hook-form, add `registerDeps` from `validonce/react-hook-form` so a field re-checks when a field it depends on changes (see the [React guide](client-react.md#4-re-check-dependent-fields)).

## 4. Server errors and stale rules

These do not depend on the validator. Map a 422 with `fieldErrorsFromIssues(issuesFromResponse(body), messages, rules)` from `validonce/server-errors`, as in the [React guide](client-react.md#3-show-server-errors).

To keep an open form current, pass a `liveRules(...)` holder instead of the rule set. The wrapper reads the rules on every validation, so after `recoverStaleRules` the next check uses the new ones. See [Keeping clients current](keeping-clients-current.md).

## What a rule issue looks like

A Standard Schema issue has a `message` and a `path`. A rule's issue also carries what the rule reported:

```ts
{
  message: "Quantity must be at least 1",
  path: ["quantity"],
  validonce: { ruleId: "Signup.compare.quantity", key: "rules.quantity_min", params: { min: 1 } },
}
```

## How it behaves

- **The rules read the raw input**, not the validator's output, and they run whether or not the validator reported issues. A field error and a rule error come back together.
- **The same answers as the Zod binding.** The rules are evaluated by the same code, held to the same conformance suite.
- **An asynchronous validator stays asynchronous**, and a synchronous one stays synchronous.
- Rules marked `server_only` are skipped in the browser.
- Input that is not an object gets the validator's issues only.

## Gotchas

- **No field check.** A Standard Schema cannot be inspected, so a rule that names a field your schema does not have is not caught when you call `withRules`. The Zod binding does catch it.
- **Dates are ISO strings.** Keep date fields as strings (`YYYY-MM-DD`); a `Date` object is not a date to the rules.
- **Transforms.** If your schema transforms a value (trims, coerces), the rules still see what the user entered, not the transformed value.
- An empty string counts as blank, like `null`, `[]` and a missing key.

Package reference: [js/README.md](../js/README.md).
