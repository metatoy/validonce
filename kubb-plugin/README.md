# kubb-plugin-validonce

A [Kubb](https://kubb.dev) plugin that adds the cross-field rules from your OpenAPI document (`x-validonce`) to the Zod schemas `@kubb/plugin-zod` generates. It is the Kubb registry package for [validonce](https://github.com/metatoy/validonce): the plugin's code ships in the main `validonce` package as `validonce/kubb`, and this package exports it with the manifest and docs the registry reads.

## Install

```shell
kubb add metatoy/kubb-plugin-validonce
# or
npm install -D kubb-plugin-validonce
```

## Config

```ts
// kubb.config.ts
import { defineConfig } from "kubb/config";
import { pluginZod } from "@kubb/plugin-zod";
import { pluginValidonce } from "kubb-plugin-validonce";

export default defineConfig({
  input: "./openapi.json",
  output: { path: "./src/gen" },
  plugins: [pluginZod(), pluginValidonce()], // after pluginZod
});
```

Then import your schemas from `./gen/validonce.gen` instead of the plugin-zod output. Options, limits and how it works: [docs/overview.md](docs/overview.md) and the [generated clients guide](https://github.com/metatoy/validonce/blob/main/docs/client-codegen.md).

Apache-2.0, copyright 2026 Metatoy LLC.
