# Cross-field validation in kubb, orval and Hey API generated Zod schemas

kubb, orval and Hey API turn your OpenAPI document into Zod schemas with the field rules (types, enums, formats, required). validonce has a plugin for each one that adds your server's cross-field rules to those generated schemas, so the form enforces rules like "company is required on the Pro plan".

The plugin runs after generation and writes one extra file, `validonce.gen.ts`, next to the generator's output. It exports every schema under the same name, with the rules attached where the OpenAPI schema has `x-validonce`. You change one import. The generator's own files are never modified.

## The problem

Take a sign-up form with a plan field. Choose the Pro plan, and now a company name is required. That rule lives on the server.

Your generator reads the OpenAPI document and writes the Zod schema. It typically handles type, required, length, enum and `pattern`, because those are standard JSON Schema keywords. JSON Schema can express "required when the plan is Pro" with `if`/`then`, but it cannot compare two fields, and generators don't carry conditional rules into the Zod schema they write, so the generated schema has no such check. Someone then writes the rule again by hand in the browser, and now there are two copies of one rule. The form says yes. The server says no.

The longer explanation, with `withRules` in a hand-written Zod schema, is in [Cross-field validation in Zod from an OpenAPI document](zod-cross-field-rules-from-openapi.md). The server side is in [Keep frontend and backend validation in sync](sync-frontend-backend-validation.md).

## kubb

```sh
npm install validonce
```

<!-- adapted from examples/codegen-clients/kubb/kubb.config.ts (input path only) -->
```ts
import { adapterOas } from "@kubb/adapter-oas";
import { pluginZod } from "@kubb/plugin-zod";
import { defineConfig } from "kubb/config";
import { pluginValidonce } from "validonce/kubb";

export default defineConfig({
  root: ".",
  input: "./openapi.json",
  adapter: adapterOas(),
  output: { path: "./src/gen", clean: true },
  plugins: [
    pluginZod({ output: { path: "./schemas.ts" } }),
    // After pluginZod: writes src/gen/validonce.gen.ts, the same schemas with the rules attached.
    pluginValidonce(),
  ],
});
```

Import `signupSchema` from `src/gen/validonce.gen.ts` instead of `schemas.ts`. It is a Zod schema that rejects a Pro sign-up with no company. The plugin must come after `pluginZod`. The same plugin is also published as `kubb-plugin-validonce` for the kubb extension registry.

## orval

```sh
npm install validonce
```

<!-- adapted from examples/codegen-clients/orval/orval.config.mjs (input path only) -->
```js
import { withValidonce } from "validonce/orval";

// Zod schemas from orval, then validonce.gen.ts next to them (same names, rules attached).
export default withValidonce({
  signup: {
    input: "./openapi.json",
    output: {
      client: "zod",
      mode: "single",
      target: "./src/gen/schemas.ts",
      override: { zod: { generateReusableSchemas: true, version: 4 } },
    },
  },
});
```

Import `Signup` from `src/gen/validonce.gen.ts`. It keeps orval's export names and enforces the rule. `withValidonce` keeps any hooks you already have, and the validonce hook runs last.

## Hey API

```sh
npm install validonce
```

<!-- adapted from examples/codegen-clients/hey-api/openapi-ts.config.ts (input path only) -->
```ts
import { defineConfig } from "@hey-api/openapi-ts";
import { validonce } from "validonce/hey-api";

export default defineConfig({
  input: "./openapi.json",
  output: "src/gen",
  plugins: ["zod", validonce()],
});
```

Import `zSignup` from `src/gen/validonce.gen.ts` instead of `zod.gen.ts`. It is a Zod schema that enforces the rule.

## Requirements and limits

- The schemas are Zod 4. orval needs `version: 4` (Zod 3 output and the `mini` variant are rejected). Hey API stops with an error on `compatibilityVersion: 3` or `mini`.
- kubb 5.46.0 or later, or kubb 6 from `6.0.0-beta.4`, with a local OpenAPI JSON file as input.
- orval 8.
- `@hey-api/openapi-ts` 0.99.x. Its plugin API is still 0.x, so the supported range is narrow.
- The generators need Node 22.18 or later. The rest of validonce still supports Node 20.
- Per-operation aliases of a schema (orval `PostSignupsBody`, kubb `postSignupsBodySchema`) stay unwrapped, with a warning. Import the component schema.
- Schemas that are not objects (`allOf` intersections, unions) are re-exported unchanged, with a warning.
- For a generator without a plugin, `npx validonce wrap` does the same job. See the reference below.

## What stays on the server

The server is the authority and checks every request. Some checks do not move to the browser: arithmetic between fields, comparisons with the current time, and anything that calls a database.

## More

- [Generated clients: kubb, Hey API, orval](client-codegen.md) is the full reference.
- [Cross-field validation in Zod from an OpenAPI document](zod-cross-field-rules-from-openapi.md)
- [Keep frontend and backend validation in sync](sync-frontend-backend-validation.md)
- [The playground](https://playground.metatoy.com) runs every backend and frontend pairing in the browser.
