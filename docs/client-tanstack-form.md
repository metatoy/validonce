# Client: TanStack Form

> **Try it first:** [the playground with TanStack Form](https://playground.metatoy.com/?backend=aspnet&frontend=tanstack) runs this frontend live against ASP.NET Core, FastAPI, Fastify, NestJS, Go, Spring Boot or a Kubernetes CRD.

Use the server's rules in a [TanStack Form](https://tanstack.com/form) form with Zod 4. There is nothing to install beyond `validonce`: TanStack Form takes a Zod schema as a validator, and `withRules` returns one. The same code works against every validonce backend.

```sh
pnpm add validonce zod @tanstack/react-form
```

This guide uses React (`@tanstack/react-form`). The example form runs in CI against ASP.NET Core and FastAPI.

## 1. Load the rules

```ts
import { rulesFromOpenApi } from "validonce/openapi";

const doc: unknown = await (await fetch("http://localhost:5080/openapi/v1.json")).json();
const rules = rulesFromOpenApi(doc, "Signup"); // RuleSet | undefined
if (!rules) throw new Error("no x-validonce rules for Signup");
```

FastAPI serves `/openapi.json`, ASP.NET Core serves `/openapi/v1.json`. For FastAPI, `rulesFromOpenApi` also finds `Signup-Input`. To skip the fetch, run `npx validonce extract openapi.json -o src/rules.gen.ts` at build time.

## 2. Pass them to the form

Attach the rules to an ordinary Zod schema, and give that schema to the form as its validator:

```tsx
import { useForm } from "@tanstack/react-form";
import { useMemo } from "react";
import { withRules } from "validonce/zod";
import { z } from "zod";

const messages: Record<string, string> = {
  "rules.company_required": "Company is required on the Pro plan",
  "rules.end_after_start": "End date must be on or after the start date",
  "rules.quantity_min": "Quantity must be at least {min}",
};

const baseSchema = z.object({
  plan: z.enum(["free", "pro"]),
  company: z.string().nullable(),
  email: z.string().min(1, "Email is required").email("Enter a valid email"),
  start: z.string().min(1, "Start date is required"),
  end: z.string().nullable(),
  quantity: z.number("Quantity is required"),
});
type FormValues = z.input<typeof baseSchema>;

const schema = useMemo(() => withRules(baseSchema, rules, { messages }), [rules]);
const form = useForm({
  defaultValues: { plan: "free", company: null, email: "", start: "", end: null, quantity: 1 } as FormValues,
  validators: { onChange: schema, onSubmit: schema },
});
```

**Put the schema on the form, not on a field.** A rule reads more than one field, so it belongs to the form's `validators`. TanStack Form then puts each error on the field the rule names:

```tsx
<form.Field name="company">
  {(field) => (
    <>
      <label>
        Company
        <input
          value={field.state.value ?? ""}
          onChange={(e) => field.handleChange(e.target.value === "" ? null : e.target.value)}
        />
      </label>
      <p>{field.state.meta.errors[0]?.message}</p>
    </>
  )}
</form.Field>
```

`{min}` is filled from the rule's params. A key with no entry in `messages` falls back to a default text for the rule kind. Blank inputs must become `null` for nullable fields, or the Zod type check fails first.

## 3. Dependent fields need no wiring

The form-level validator runs on every change, so a field that depends on another one follows it. Choose the Pro plan and the Company error appears; move the start date earlier and the End error clears. There is nothing like react-hook-form's `deps` to set up.

The other side of that: every error is present from the first change, including "Email is required" on a field the user has not reached. Decide when to show one. The example shows a field's error once the user has changed that field, changed a field a rule links it to, or tried to send the form. `dependentFields(rules)` gives the links:

```tsx
import { dependentFields } from "validonce/deps";

const links = dependentFields(rules); // { plan: ["company"], start: ["end"] }

<form.Subscribe selector={(state) => {
  const meta = state.fieldMeta.company;
  const reached = state.submissionAttempts > 0 || meta?.isDirty || state.fieldMeta.plan?.isDirty;
  return reached ? meta?.errors[0]?.message : undefined;
}}>
  {(error) => <p hidden={!error}>{error}</p>}
</form.Subscribe>
```

## 4. Show server errors

The server can still reject a request the browser accepted. Send the form in `onSubmitAsync` and return the server's errors as `fields`; TanStack Form shows them on the same fields:

```tsx
import { fieldErrorsFromIssues, issuesFromResponse } from "validonce/server-errors";

const form = useForm({
  defaultValues,
  validators: {
    onChange: schema,
    onSubmit: schema,
    onSubmitAsync: async ({ value }) => {
      const res = await fetch("http://localhost:5080/signups", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(value),
      });
      if (res.ok) return undefined;
      const body: unknown = await res.json().catch(() => null);
      return { fields: fieldErrorsFromIssues(issuesFromResponse(body), messages, rules) };
    },
  },
});
```

`onSubmitAsync` only runs when the `onSubmit` check passes, so an invalid form is never sent. A server error is a string and a validator error is an object with a `message`, so read both when you show one:

```ts
const text = (e: unknown) => (typeof e === "string" ? e : (e as { message?: string } | undefined)?.message);
```

`issuesFromResponse` detects the body shape of each backend. The two shapes are shown in the [React guide](client-react.md#the-two-422-shapes).

## 5. Keep the rules current

A tab left open keeps the rules it loaded. With the server's check turned on (see [Keeping clients current](keeping-clients-current.md)), send the hash of the form's rules and recover when the server answers 412:

```tsx
import { isStaleRules, liveRules, recoverStaleRules, rulesHeader } from "validonce";

const live = useMemo(() => liveRules(rules, { schema: "Signup" }), [rules]);
const schema = useMemo(() => withRules(baseSchema, live, { messages }), [live]);

onSubmitAsync: async ({ value, formApi }) => {
  const res = await fetch("http://localhost:5080/signups", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...rulesHeader(live) },
    body: JSON.stringify(value),
  });
  if (res.ok) return undefined;
  const body: unknown = await res.json().catch(() => null);
  if (isStaleRules(res.status, body) && (await recoverStaleRules(live, body))) {
    void formApi.validate("change"); // re-check what the user typed against the new rules
    return "The server's rules changed. Check the highlighted fields and send again.";
  }
  return { fields: fieldErrorsFromIssues(issuesFromResponse(body), messages, live) };
},
```

The schema reads `live` on every check, so the next validation uses the new rules. The user's input stays, the new error shows under its field, and the form-level message is in `form.state.errors`. Once the user fixes the field, the message clears and the form can be sent again.

## Gotchas

- **Form-level, not field-level.** A `withRules` schema in a field's own `validators` only sees that field's value, so no rule can run there.
- **Show `errors[0]`.** After a failed submit, a field can hold the submit error and the change error at the same time.
- **Dates are ISO strings.** Use `isoDate()` from `validonce/zod` (or `z.string()`) with `<input type="date">` (`YYYY-MM-DD`), not `z.date()`.
- **Numbers:** pass a number to the form. For an empty `<input type="number">`, set `Number.NaN` so the field's own check reports it.
- `withRules` throws if a rule names a field the schema does not have. This catches renames early.
- Rules marked `server_only` are skipped in the browser.
- An empty string counts as blank, like `null`, `[]` and a missing key.

## Other TanStack Form adapters

The Vue, Solid, Svelte and Angular adapters take the same form-level validators, so the same schema should work there. Only the React adapter is tested here.

## Accessibility

There is no TanStack Form adapter. The example has a short hook, `useA11y`, built on `validonce/a11y` and TanStack's own state; copy [useA11y.ts](../examples/tanstack-form/src/useA11y.ts) into your app and adjust it. Errors are shown once the field has lost focus (TanStack's `isBlurred`, set by `field.handleBlur`) or the form was submitted.

<!-- from examples/tanstack-form/src/App.tsx -->
```tsx
const state = useStore(form.store, (s) => s);
const a11y = useA11y(rules, state, {
  idPrefix: "error",
  labels: { company: "Company", end: "End date", quantity: "Quantity" },
});
```

<!-- from examples/tanstack-form/src/App.tsx -->
```tsx
a11y: { ...a11y.field(name), onBlur: f.handleBlur },
...
<p {...a11y.error(name)} className="error" hidden={!message}>
  {message}
</p>
```

Pass `onBlur: f.handleBlur` on every control, or errors never become visible before a submit. Errors now appear after the user leaves a field (or submits), then update as they type. To keep the earlier as-you-type timing, pass `reveal: "input"`.

Details, options and the WCAG criteria it helps you meet: [Accessible forms](accessibility.md). Working form: [examples/tanstack-form](../examples/tanstack-form/src/App.tsx).

## Migrate with an agent

If the form's cross-field checks are Zod `refine` or `superRefine`, an agent can replace them with `withRules`. The [Zod guide](../skills/validonce-migrate/references/zod.md) maps each check. See [Migrating with an agent](agentic-migration.md).

Full working form: [examples/tanstack-form](../examples/tanstack-form/src/App.tsx). Package reference: [js/README.md](../js/README.md).
