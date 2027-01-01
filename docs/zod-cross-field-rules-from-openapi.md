---
description: "Most OpenAPI-to-Zod generators drop conditional required fields and can't compare two fields. validonce adds those rules from your server to the generated Zod schema."
---

# Cross-field validation in Zod from an OpenAPI document

Yes, but usually not from the generator alone. Zod schemas generated from OpenAPI carry the field rules: type, required, length and pattern. Most generators drop conditional required fields (`if`/`then`, "required when another field has a value"), and standard JSON Schema has no way to compare two fields. validonce publishes those rules in your OpenAPI document and adds them to the generated Zod schema.

You write each rule once on the server. The Zod schema in the browser enforces the same rule, and the server's 422 lands on the same field.

## Add cross-field rules to generated Zod schemas

Your server publishes the rule in the OpenAPI document, next to the schema it belongs to. This one makes `company` required on the Pro plan:

```json
"x-validonce": { "version": 1, "rules": [
  { "id": "Signup.required_when.company", "kind": "required_when", "field": "company",
    "when": { "eq": { "field": "plan", "value": "pro" } },
    "message": { "key": "rules.company_required" } } ] }
```

kubb, Hey API and orval each have a validonce plugin. After generation it writes one extra file, `validonce.gen.ts`, that re-exports every schema with the rules attached. With Hey API, you change one import:

```ts
// before: import { zSignup } from "./gen/zod.gen";
import { zSignup } from "./gen/validonce.gen"; // same schema, plus the cross-field rules
```

See [Generated clients](client-codegen.md) for the kubb, Hey API and orval setups, and `npx validonce wrap` for other generators.

## The problem

Take a sign-up form with a plan field. Choose the Pro plan, and now a company name is required. That rule lives on the server.

Zod can check this with a `refine` or `superRefine`, but someone has to write it by hand. Then there are two copies of one rule, kept by two teams. A few releases later someone changes one copy and not the other. The form tells you everything is fine, and the server says no.

If you generate your Zod schemas from OpenAPI, you still hit this. Generators typically turn type, required, length, enum and `pattern` into Zod, because those are standard JSON Schema keywords. JSON Schema can express "required when the plan is Pro" with `if`/`then`, but it cannot compare two fields ("end after start"), and most generators don't carry `if`/`then` into Zod. orval, for example, [lists `if`/`then`/`else` as having no Zod counterpart](https://orval.dev/docs/guides/zod/).

## Without a generator: add the rules at runtime

1. **The server writes the rule once** and publishes it in its OpenAPI document under `x-validonce`. [How it works](how-it-works.md) shows the format. The FastAPI version is in [Keep frontend and backend validation in sync](sync-frontend-backend-validation.md).
2. **The client loads the rules** for a schema with `rulesFromOpenApi`.
3. **`withRules` adds them to your Zod object schema.** It returns one Zod issue per failing rule, on the rule's target field.

<!-- from examples/react-form/src/App.tsx -->
```ts
const rs = rulesFromOpenApi(doc, "Signup");
if (!rs) throw new Error("no x-validonce rules for Signup");
```

<!-- from examples/react-form/src/App.tsx -->
```ts
const messages: Catalog = {
  "rules.company_required": "Company is required on the Pro plan",
  "rules.end_after_start": "End date must be on or after the start date",
  "rules.quantity_min": "Quantity must be at least {min}",
};
```

<!-- from examples/react-form/src/App.tsx -->
```ts
const baseSchema = z.object({
  plan: z.enum(["free", "pro"]),
  company: z.string().nullable(),
  email: z.string().min(1, "Email is required").email("Enter a valid email"),
  start: z.string().min(1, "Start date is required"),
  end: z.string().nullable(),
  quantity: z.number("Quantity is required"),
});
```

<!-- from examples/react-form/src/App.tsx -->
```tsx
const schema = useMemo(
  () => withRules(baseSchema, rules, { messages }),
  [rules],
);
```

Pass `schema` to `zodResolver` from `@hookform/resolvers/zod`. The messages are keys, so the server sends `rules.company_required` and your catalog turns it into text. The full form, with the server error handling, is in [client-react.md](client-react.md).

Zod 4 skips object refinements while any field fails, so a hand-written `refine` shows errors one at a time. `withRules` always runs and evaluates the raw input, so rule errors appear together with field errors.

## What stays on the server

The server is the authority. A browser can skip a check or hold old rules, so the server evaluates every rule on every request. If it rejects something the form accepted, `issuesFromResponse` from `validonce/server-errors` maps the 422 body onto the same field.

Some checks do not move to the browser:

- Arithmetic between fields, such as `a + b == total`.
- Comparisons with the current time.
- Anything that calls a database, such as "this email is already taken".

## When validonce is not the right tool

- You have one or two rules. A hand-written `superRefine` needs no new dependency.
- Your API is described in Protobuf. protovalidate covers that and can express more logic. See [how validonce compares](comparison.md).
- Your rules need arbitrary logic. validonce has five rule kinds and no expression language.
- You use Zod 3. validonce needs Zod 4.

## Try it

- [The playground](https://playground.metatoy.com) runs every backend with a React, Angular, Vue or plain form.
- Getting started: [FastAPI](getting-started-fastapi.md), [ASP.NET Core](getting-started-aspnet.md), [Fastify](getting-started-fastify.md), [NestJS](getting-started-nestjs.md), [Go](getting-started-go.md), [Spring Boot](getting-started-spring.md).
- [How it works](how-it-works.md).
