# validonce

Adds the cross-field rules from your OpenAPI document to the Zod schemas that plugin-zod generates. Rules such as "company is required when the plan is pro" or "the end date is on or after the start date" live on the server, under `x-validonce` on each schema, and generators ignore them. This plugin carries them into the form.

## How it works

After plugin-zod has generated its schemas, the plugin adds one more file, `validonce.gen.ts`, next to them. It re-exports every schema under the same name, and wraps each one whose OpenAPI schema has `x-validonce` with `withRules` from `validonce/zod`. Change one import from the plugin-zod output to `./validonce.gen`, and the form checks the server's cross-field rules before submit. plugin-zod's own files are never changed.

The rules are copied at generation time, so there is no runtime fetch, and a rule change shows up in code review.

```typescript [kubb.config.ts]
import { defineConfig } from 'kubb/config'
import { pluginZod } from '@kubb/plugin-zod'
import { pluginValidonce } from 'kubb-plugin-validonce'

export default defineConfig({
  input: './openapi.json',
  output: { path: './src/gen' },
  plugins: [pluginZod(), pluginValidonce()],
})
```

```typescript [signup-form.ts]
import { signupSchema } from './gen/validonce.gen'
```

## Setup

- Kubb 5.46.0 or later, or Kubb 6 from `6.0.0-beta.4`.
- plugin-zod, listed before this plugin.
- `input` must be a path to a local OpenAPI JSON file. The plugin reads that file to find the rules.
- The generated file imports `validonce` and `zod` (version 4), so the app needs both.

## Options

- `zod`: the file or directory plugin-zod writes, relative to the output path. Defaults to `schemas.ts` when plugin-zod writes that file, otherwise `zod`, plugin-zod's default.
- `output`: the file to write, relative to the output path. Defaults to `validonce.gen.ts`.
- `map`: schema name to Zod export name, such as `{ Signup: 'signupInputSchema' }`, for exports that do not follow plugin-zod's default naming.

## Limits

- A remote URL or a YAML input is not supported yet.
- Schemas used only inline in an operation, with no named component, stay unwrapped, and generation prints a warning.
- The plugin writes only the file set by `output` and uses no network.

The rule format, the server side for ASP.NET Core, FastAPI, Fastify, NestJS, Go and Spring Boot, and the other frontends are documented at <https://validonce.metatoy.com>.
