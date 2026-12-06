# Client: React Native

> **Try it first:** [examples/react-native-form](../examples/react-native-form) is an Expo app with the playground's Contact form. It runs against the live FastAPI backend at `play-fastapi.metatoy.com`; `pnpm --dir examples/react-native-form ios` opens it in the iOS simulator.

Use the server's rules in a React Native form with react-hook-form and Zod 4. It is the same package and the same code as the [React client](client-react.md). Only the inputs change. The package runs on Hermes, React Native's JavaScript engine: CI runs the full conformance suite and a `withRules` + Zod test under the Hermes engine on every change.

```sh
npx expo install validonce zod react-hook-form @hookform/resolvers
```

Use validonce 0.6.1 or later. Earlier versions only had the `import` export condition, so Jest (which resolves with `require`) could not find `validonce/zod`. Metro was fine.

## 1. Load the rules

An app can be offline, and old builds stay installed for months. Fetch the rules from the server's OpenAPI document when the app starts, and ship a copy for when the fetch fails:

```ts
import { liveRules, type RuleSet } from "validonce";
import { rulesFromOpenApi } from "validonce/openapi";
import bundled from "./rules.fallback.json"; // written at build time, see below

export async function loadRules(api: string) {
  try {
    const res = await fetch(`${api}/openapi.json`);
    const rules = rulesFromOpenApi(await res.json(), "Contact");
    if (!rules) throw new Error("no x-validonce rules for Contact");
    return liveRules(rules, { schema: "Contact" });
  } catch {
    return liveRules(bundled as RuleSet, { schema: "Contact" });
  }
}
```

Write the fallback file in your build, for example with a small script that runs `rulesFromOpenApi` on the document and saves the result (the example's is [scripts/fetch-rules.mjs](../examples/react-native-form/scripts/fetch-rules.mjs)), or with `npx validonce extract openapi.json -o src/rules.gen.ts`. Either way the server checks every request again, so a stale copy never lets bad data through. It only changes what the form shows.

`liveRules` holds rules you can replace later (see step 5). A plain `RuleSet` works too if you never replace them.

## 2. Attach them to a Zod schema

```tsx
import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo } from "react";
import { useForm } from "react-hook-form";
import type { LiveRules } from "validonce";
import { isoDate, withRules } from "validonce/zod";
import { z } from "zod";

const messages: Record<string, string> = {
  "rules.contact_email_or_phone": "Enter an email or a phone number",
  "rules.address_all_or_none": "Fill in street, city and postal code together",
  "rules.postal_code_required_us": "Postal code is required in the US",
  "rules.available_to_after_from": "Available to must be on or after available from",
};

const baseSchema = z.object({
  email: z.email("Enter a valid email").nullable(),
  phone: z.string().nullable(),
  street: z.string().nullable(),
  city: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.enum(["US", "CA", "GB", "other"]),
  availableFrom: isoDate().nullable(),
  availableTo: isoDate().nullable(),
});
type ContactValues = z.input<typeof baseSchema>;

function ContactForm({ live }: { live: LiveRules }) {
  const schema = useMemo(() => withRules(baseSchema, live, { messages }), [live]);
  const form = useForm<ContactValues>({ resolver: zodResolver(schema), mode: "onTouched" });
  // ...
}
```

React Native has no `register`: inputs are controlled. Use `Controller`, and turn an empty text field into `null`, or the nullable fields fail their type check first:

```tsx
import { Controller } from "react-hook-form";
import { Text, TextInput } from "react-native";

<Controller
  control={form.control}
  name="postalCode"
  render={({ field }) => (
    <TextInput
      value={field.value ?? ""}
      onBlur={field.onBlur}
      onChangeText={(text) => field.onChange(text.trim() === "" ? null : text)}
    />
  )}
/>
{form.formState.errors.postalCode && <Text>{form.formState.errors.postalCode.message}</Text>}
```

## 3. Show server errors

The server can still reject what the form accepted. Map its 422 body onto the same fields:

```ts
import { fieldErrorsFromIssues, issuesFromResponse } from "validonce/server-errors";

const res = await fetch(`${api}/contacts`, {
  method: "POST",
  headers: { "Content-Type": "application/json", ...rulesHeader(live) },
  body: JSON.stringify(values),
});
if (!res.ok) {
  const body: unknown = await res.json().catch(() => null);
  const serverErrors = fieldErrorsFromIssues(issuesFromResponse(body), messages, live.rules);
  // { postalCode: "Postal code is required in the US" }
}
```

Both 422 shapes (FastAPI's `detail` and the ASP.NET `validonce` body) are covered; see [the React guide](client-react.md#the-two-422-shapes).

## 4. Re-check dependent fields

A rule like "postal code is required in the US" reads `country`, so changing the country must re-check the postal code. `registerDeps` gives each field the `deps` option, which `Controller` takes in `rules`:

```tsx
import { registerDeps } from "validonce/react-hook-form";

const deps = useMemo(() => registerDeps<keyof ContactValues>(live), [live]);

<Controller control={form.control} name="country" rules={deps("country")} render={/* ... */} />
// changing country re-checks postalCode
```

## 5. When the server's rules change

App store releases are slow, so a phone can hold old rules for a long time. Send the `Validonce-Rules` header (`rulesHeader(live)` above) and handle the 412 a server in `enforce` mode answers with. The [Keeping clients current](keeping-clients-current.md) guide explains the modes.

```ts
import { isStaleRules, recoverStaleRules } from "validonce";

useEffect(() => live.subscribe(() => void form.trigger()), [live, form]); // re-check after a swap

if (res.status === 412) {
  const body = await res.json();
  if (isStaleRules(res.status, body)) await recoverStaleRules(live, body, { openapi: `${api}/openapi.json` });
}
```

`recoverStaleRules` takes the new rules from the 412 body or refetches the document, then replaces them. The values the user typed stay in the form, and the new errors appear. Resubmitting is up to you. The example app has a switch that sends the form to the playground's `/contacts/next/enforce` route, whose rules differ, so you can watch the recovery happen.

## Testing

The form logic runs in Jest with the `jest-expo` preset; no device needed. Call the resolver directly:

```ts
const resolve = zodResolver(withRules(baseSchema, live, { messages }));
const { errors } = await resolve(values, undefined, { fields: {}, shouldUseNativeValidation: false });
expect(errors.email?.message).toBe("Enter an email or a phone number");
```

The example's tests are in [test/contact.test.ts](../examples/react-native-form/test/contact.test.ts).

## Gotchas

- **Hermes has no `crypto.subtle`.** The rule-set hash behind `rulesHeader` is computed in plain JavaScript, so nothing extra is needed. `TextEncoder` is used, which Hermes has.
- **Zod's fast path.** Zod 4 compiles parsers with `new Function` when the engine allows it and falls back when it doesn't. CI runs the Zod test both ways under Hermes (`z.config({ jitless: true })` for the second run).
- **Dates are `YYYY-MM-DD` strings.** React Native has no date input. Use a text field or a date picker that gives a string, and `isoDate()` from `validonce/zod` for the field check.
- **Use the wire names.** The rules name the JSON fields (`postalCode`), so the form's field names must match them.
- **Monorepos with pnpm:** Expo's Metro config finds workspace packages by itself (SDK 52 and later). If you see "Unable to resolve validonce", check that the package is a dependency of the app itself, not only of the workspace root.

## Migrate with an agent

The wiring is the React wiring with `Controller` instead of `register`, so the React path works: the [Zod guide](../skills/validonce-migrate/references/zod.md) maps `refine` and `superRefine` checks to `withRules`, and `generate_code` with targets `zod` and `react-hook-form` writes the schema and the `deps` map. See [Migrating with an agent](agentic-migration.md). A dedicated `react-native` target is planned.

Full working app: [examples/react-native-form](../examples/react-native-form/App.tsx). Package reference: [js/README.md](../js/README.md).
