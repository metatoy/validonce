# Changelog

All notable changes to validonce. Versions follow semantic versioning; before 1.0, minor versions may include breaking changes.

## Unreleased

### Changed
- **`validonce/kubb` and `kubb-plugin-validonce` need Kubb 5.46.0 or later, and also run on Kubb 6 from `6.0.0-beta.4`.** The plugin adds `validonce.gen.ts` to the Kubb build instead of writing it afterwards. The file is therefore part of dry runs, `--check` and Kubb's list of written files, and warnings appear in Kubb's own output.
- With plugin-zod's per-schema layout, `validonce.gen.ts` re-exports each schema file instead of `./zod/index`. The exported names are the same.

### Removed
- `writeCompanion` from `validonce/kubb`, which read the Zod output from disk. Use `pluginValidonce()`, or `npx validonce wrap` outside Kubb.

## 0.8.0 (2026-12-14)

Accessible forms. Every client now tells assistive technology what the rules mean while the user fills the form: which fields are required (including the moment a rule makes one required), which are invalid and why, with errors announced and focus moved to the first problem after a failed submit.

### Added
- **Accessible forms in every client.** The forms tell assistive technology what the rules mean while the user fills them in, not only after a failed submit. This helps you meet WCAG 1.3.1, 3.3.1, 3.3.2, 3.3.3, 4.1.2 and 4.1.3; labels, contrast and the rest stay with your app. Guide: [docs/accessibility.md](docs/accessibility.md).
  - **`requiredFields(rules, data)`:** which fields the rules require for the current values (`required_when`; `all_or_none` once one member is filled; the one-of rules as groups). Shared cases in `conformance/required`.
  - **`validonce/a11y`:** framework-neutral helpers for the field and error attributes, error timing, and the "Company is now required." announcements.
  - **Plain HTML (`attachRules`, `<validonce-form>`):** `aria-required` and `data-validonce-required` follow the rules, a status region announces changes, focus goes to the first invalid control after a failed submit, and `detach()` restores everything. New options: `reveal`, `markRequired`, `nativeRequired`, `announceRequired`, `focusInvalid`, `labels`.
  - **React and Vue:** `useValidonceA11y(rules, form)` in `validonce/react-hook-form` and `validonce/vue`.
  - **TanStack Form:** a short reference hook in `examples/tanstack-form`.
  - **Angular:** a new entry, `validonce/angular-a11y`, with `[validonceForm]`, `[validonceField]` and `[validonceError]` directives. `validonce/angular` is unchanged.
  - **Always-required fields:** `requiredFromOpenApi(doc, schema)` in `validonce/openapi` reads the schema's `required` list, and every client takes it as a `required` option, so those fields carry `aria-required` from the start. A field a rule decides is left out, even when the schema lists it (ASP.NET lists every non-nullable property).
  - **Message check (WCAG 3.3.3):** `lintMessages(rules, catalog)` in `validonce/messages`, `validonce lint-messages`, and an optional `messages` input on the MCP `check_rules` tool warn about missing or generic error messages. Warnings never fail a rule set.

### Changed
- **Errors appear after the user leaves a field (or submits), then update as they type.** Before, they appeared as the user typed. `reveal: "input"` keeps the earlier timing.
- **The Angular example uses Reactive Forms** (it used Signal Forms).
- **Error elements validonce creates stay rendered** (visually hidden while empty), so screen readers announce their text reliably; controls added after `attachRules` get their required marks at once.
- **`lintMessages`** skips the word-count test for text written without spaces (Japanese, Chinese, Korean, Thai); its list of generic messages is English.

### Fixed
- **Generator plugins write only inside their output directory.** The kubb plugin's `output`, and the Hey API and orval plugins' `fileName`, are refused when they resolve outside the output directory (`../x.ts`, an absolute path elsewhere). Before, they were written where given. (From the Kubb registry review.)
- **kubb plugin:** a `$&` or `$'` in a generated file path no longer corrupts `validonce.gen.ts` (the import header is inserted with a function, not a replacement string).
- **`validonce wrap` and the generator plugins:** a schema named `constructor` or `toString` no longer fails, because `map` is read by own key only.

### In the repository, not in the packages
- **`kubb-plugin-validonce` 0.7.1** (the Kubb registry package): refuses an `output` that is absolute or climbs out with `..`, with any validonce 0.7.x, and is published from CI with npm provenance.
- **`validonce-mcp` 0.3.1**: listed in the official MCP registry. It adds `mcpName` to `package.json` and a `server.json`; no behaviour change. A manually started workflow, `publish-mcp-registry.yml`, publishes the listing after the version is live on npm.

## 0.7.0 (2026-12-05)

Validators beyond Zod, and TanStack Form. `validonce/standard-schema` adds the server's rules to a Valibot, ArkType or any Standard Schema validator, and TanStack Form works with the rules as they are.

### Added
- **`validonce/standard-schema`:** `withRules` for any [Standard Schema](https://standardschema.dev) validator (Valibot, ArkType, Zod and others). It returns a Standard Schema with the same input and output types, so form libraries that take one (TanStack Form, react-hook-form's `standardSchemaResolver`) can use the server's rules without Zod. The rules evaluate the raw input and run alongside the validator's own checks, as in `validonce/zod`, and `liveRules` holders are read on every validation. Guide: [docs/client-standard-schema.md](docs/client-standard-schema.md).

### In the repository, not in the packages
- **Migration runner (Claude Code plugin, `skills/validonce-migrate/scripts/run-js.mjs`):** the `@nestjs/common` shim now exports `HttpException`. `validonce/nestjs` has imported it since 0.6, so bundling a migrated class-validator model failed and the whole-model check reported "the migrated validator could not run" for every NestJS migration. The rule-level check was not affected. Plugin version 0.2.1 carries it.
- **TanStack Form:** the guide [docs/client-tanstack-form.md](docs/client-tanstack-form.md) and an example, `examples/tanstack-form`. A `withRules` Zod schema works as TanStack Form's form-level validator with no new code: rule errors land on their fields, dependent fields follow on every change, a server 422 goes back onto the same fields through `onSubmitAsync`, and stale rules are recovered with `liveRules`. The example runs the React example's browser tests unchanged, against ASP.NET Core and FastAPI in CI. The playground has TanStack Form as a fifth frontend (`?frontend=tanstack`), held to the same frame contract tests as the others.

## 0.6.1 (2026-12-05)

React Native. The npm package now resolves under Jest and `jest-expo`, and the repository adds a React Native guide, an Expo example and the conformance suite under the Hermes engine in CI.

### Fixed
- **npm package exports:** every `exports` entry now has a `default` condition beside `import`. Tools that resolve with `require` (Jest, including `jest-expo` for React Native) could not find `validonce` or its subpaths. Bundlers that use `import` (Vite, Angular, Metro) resolve the same files as before.

### In the repository, not in the packages
- **React Native:** the guide [docs/client-react-native.md](docs/client-react-native.md) and an Expo example, `examples/react-native-form` (the playground's Contact form: rules from the server's OpenAPI document with a bundled fallback, server errors under the fields, recovery from a stale-rules 412). CI runs the conformance suite (131 cases, both sides, plus the hash vectors) and a `withRules` + Zod test under the Hermes engine in a new `js-hermes` job, with the example's typecheck and Jest tests.
- **`validonce-mcp` 0.3.0** covers 0.6: `suggest_client_wiring` adds sending the `Validonce-Rules` header and recovering from a stale-rules 412 for every frontend, and the server snippets from `generate_code` note that the check is off by default and how to turn it on. The Claude Code plugin runs the latest `validonce-mcp`, so it picks this up without a plugin update.

## 0.6.0 (2026-11-29)

Keeping clients current. A client can hold old rules: a bundled copy, a cached OpenAPI document, a tab left open across a deploy. In 0.6 a client sends a hash of the rules it checked with; a server can report or refuse a stale request (off by default), and the client swaps in the current rules without losing what the user typed. Rule format v1 is marked stable.

### Added
- **Rule-set identity:** a hash of a rule set's content, so a client and a server can check they hold the same rules. SHA-256 over the RFC 8785 (JCS) form of the `x-validonce` value, written `sha256-<base64>` as in Subresource Integrity. In every language, with no new dependencies:
  - TypeScript: `ruleSetHash`, `ruleSetsHashes`, `canonicalJson`. Synchronous, with its own SHA-256, so it also runs in React Native.
  - Python: `rule_set_hash`, `rule_sets_hashes`, `canonical_json`.
  - C#: `RuleSetHash.Compute`, `ComputeAll`, `CanonicalJson`, and `RuleSet.Hash()`.
  - Go: `RuleSetHash`, `RuleSetsHashes`, `CanonicalJSON`, and `RuleSet.Hash()`.
  - Java: `RuleSetHash.of`, `all`, `canonicalJson`, and `RuleSet.hash()`.
- **Keeping clients current, the core:** each language decides whether a request's `Validonce-Rules` header is absent, current or stale, with grace hashes that can expire, and builds the 412 `stale-rules` problem and the header values (`checkRules`, `check_rules`, `RulesPinning.Check`, `CheckRules`, `RulesPinning.check`). 22 shared cases in `conformance/pinning/` (schema `pinning-case-v1.json`). The problem type's URL explains it: https://schemas.metatoy.com/validonce/problems/stale-rules. Every backend can now use it, off by default:
  - **ASP.NET Core:** `ValidonceOptions.Rules = RulesMode.Report | Enforce`, with `AcceptHashes`, `ExposeCurrentHash`, `IncludeRulesWhenStale`, `OpenApiUrl` and `OnStaleRules`. Runs in `WithValidonce()` and the MVC filter, before validation.
  - **Fastify:** `validonceHook(schema, { mode, acceptHashes, exposeCurrent, includeRules, openapi, onStale })`.
  - **NestJS:** `@UseGuards(new ValidonceRulesGuard(Signup, { mode: "enforce" }))`. Guards run before pipes; `ValidonceExceptionFilter` also sends the 412 as problem details.
  - **FastAPI:** `Depends(rules_check(Signup, mode="enforce"))` and `add_rules_exception_handler(app)` (`validonce.fastapi`, extra `validonce[fastapi]`). Dependencies run before body validation.
  - **Go / Huma:** `humaonce.RulesCheck(rules, humaonce.RulesOptions{Mode: validonce.RulesEnforce})` as an operation middleware.
  - **Spring Boot:** `validonce.rules.mode=report|enforce`, `validonce.rules.accept-hashes[n].hash/until`, `expose-current`, `include-rules`, `openapi`; an interceptor that runs before the body is read; a `StaleRulesListener` bean for metrics.
- **Keeping clients current, the TypeScript client:**
  - `liveRules(rules, { schema })` holds rules that can be swapped while a form is open. `withRules` (Zod, so react-hook-form and VeeValidate too), `validonceGroupValidator` (Angular; it also takes a signal or function) and `attachRules` read the current rules each time they validate, so a swap never rebuilds the form or loses input. `attachRules` re-checks the form on its own and gains `replaceRules()`.
  - `rulesHeader(live)` builds the `Validonce-Rules` header.
  - `isStaleRules(status, body)` and `staleRulesFrom(body)` read the 412, including FastAPI's default `{ detail }` wrapping.
  - `recoverStaleRules(live, body)` takes the rules from the 412 or refetches the OpenAPI document, then swaps them.
  - `watchRules(url, live)` polls the document with `If-None-Match`, and `isBehind(live, response.headers)` reads `Validonce-Rules-Current`.
  - `<validonce-form>` gains `rulesHeader()` and `recoverStaleRules(body)`.
  - `validonce wrap` (and the kubb, Hey API and orval plugins) also writes `_hashes` and `rulesHeaderFor("Signup")`.
- Shared cases in `conformance/hash/`: 20 rule sets, 400 numbers and the golden documents' hashes (schema: `hash-case-v1.json`). The expected values agree with an independent JCS implementation.
- **CLI:** `validonce hash <openapi|URL|rules file>` prints each schema's rule-set hash (for a server's grace hashes). `validonce check --against <server OpenAPI> --rules <bundled rules>` exits 1 when bundled rules drift from the server's, so CI catches stale clients. `validonce extract` TypeScript output also exports `hashes`.
- **Per-route modes:** ASP.NET `[ValidonceRules(...)]` and `.WithValidonceRules(...)`; Spring `@ValidonceRulesMode(...)`. They override the global settings.
- **`dialect-oas31-v1.json`:** OpenAPI 3.1's default dialect plus the validonce vocabulary. This is now the one to set as `jsonSchemaDialect`, because `dialect-v1.json` replaces OpenAPI's dialect and drops `discriminator`, `xml`, `externalDocs` and `example`. `dialect-v1.json` stays for plain JSON Schema.
- **`meta/rules-v1.json`:** the vocabulary's own meta-schema; both dialects include it.
- **Docs:** a "Keeping clients current" guide (modes, CORS, grace, recovery in React, Angular, Vue and plain HTML, CI checks), an "Enforce current rules" section in each backend's getting-started page. The MCP server's client wiring and server snippets cover the header and the 412.
- **Playground:** "Simulate a rule change", with Report and Enforce, on every backend (the `ContactNext` contract in `examples/CONTRACT.md`).

### Changed
- **Invalid rule sets are defined and rejected the same way everywhere.** The spec's new "Invalid rule sets" section, and 43 shared cases in `conformance/invalid/` (schema: `invalid-case-v1.json`). The parsers in all five languages now reject unknown keys, ids outside `^[A-Za-z0-9_.:-]+$`, duplicate ids, empty names, and `compare` constants that don't fit their `type` (such a rule could never fail). No valid rule's result changes. `rules-v1.json` checks the constants too.
- MCP `check_rules` reports each invalid rule by id (`invalid_rule`) and keeps checking the rest.
- **Rule format v1 is marked stable,** with an errata policy and a change log. The spec now uses MUST / SHOULD / MAY, names three roles (exporter, evaluator, host), and pins more edges, each with a shared case (131 now): `-0` equals `0`, integers beyond 2^53 compare as doubles, the `-00:00` offset is UTC, a `:60` leap second fails the type check, and dates must be ASCII digits with nothing after them. Issue paths map to JSON Pointers.

### Fixed
- **Python:** a date or datetime with a trailing newline, or written in non-ASCII digits, passed the type check. The other evaluators rejected both.
- **Python and C#:** a rule id with a trailing newline was accepted.
- **Playground (React and Vue frames):** a submit with browser checks on threw before posting.

### In the repository, not in the packages
- **`validonce-mcp` 0.2.0** (the MCP server for migrating existing validation to validonce) and the `validonce` Claude Code plugin 0.2.0 cover the 0.4 and 0.5 stacks:
  - `generate_code` writes Go, Java (usable from Kotlin), TypeScript rules for Fastify and NestJS, Vue (VeeValidate) and plain HTML targets.
  - New tools: `translate_kubernetes` (CRD CEL to `x-validonce`, with a per-rule report) and `suggest_client_wiring` (React, Angular, Vue or plain HTML set-up, including the kubb, Hey API and orval plugin configs). `read_openapi_rules` also reports the names a client generator would export.
  - The `validonce-migrate` skill has migration guides and proof runners for go-playground, Jakarta, class-validator, Joi, VeeValidate and Kubernetes CRDs, and a step for wiring generated clients.
  - The skill no longer treats a malformed date as a wrongly typed input unless the code rejects it at runtime: an OpenAPI `format: date` is a description, not a check.
  - Install configs for VS Code with GitHub Copilot, Cursor and any stdio MCP client are in `docs/agentic-migration.md`, with the graded results for the new sources.
- The Claude Code plugin has a listing icon (`.claude-plugin/icon.png`) and passes `claude plugin validate --strict`, ready for Anthropic's plugin directory. The repo's agent guide moved to `.claude/CLAUDE.md`, so it isn't read as plugin content.
- **Docs site:** `/agent-setup` ("Onboard your agent to validonce") with set-up for Claude Code, Copilot in VS Code, Cursor, Codex and any MCP client, and a ready-made prompt served at `/agent-setup/prompt.md`. Linked from the docs landing page, the README and `llms.txt`.
- `PRIVACY.md`: what the plugin editions, the MCP server and the libraries read, run and send (nothing leaves your machine). The directory edition's manifest links to it and to GitHub issues for support, and its listing name is lowercase `validonce`.
- `plugin/`: the directory edition of the Claude Code plugin, for Anthropic's plugin directory. It holds the skill and its guides only (no MCP server, no scripts), finds and classifies checks and drafts rules, and points to the full plugin for the differential proof. `scripts/sync-directory-plugin.mjs` keeps its guides identical to `skills/`, checked in CI.
- `plugin-evals/`: six `claude plugin eval` cases, run with and without the plugin: classification of Pydantic, FluentValidation, Zod (React), Angular group validators and VeeValidate (Vue) checks, and one request the skill must stay out of.

## 0.5.0 (2026-11-25)

Kubernetes custom resources and OpenAPI client generators. The CEL rules of a CRD now reach the browser, and the Zod schemas that kubb, Hey API and orval generate carry the cross-field rules.

### Added
- **Kubernetes:** `validonce/kubernetes` translates the CEL rules of custom resources (`x-kubernetes-validations`) into `x-validonce`, so a console's forms enforce them before submit.
  - **Functions:** `translateCrd`, `translateKubernetesOpenApi` (for `/openapi/v3/apis/<group>/<version>`), `rulesAt` and a per-rule report.
  - **What translates:** only the CEL shapes that match the five rule kinds. Each is guarded by schema conditions proven against the API server's own CRD validation; see the table in `docs/kubernetes.md`.
  - **The rest:** everything else stays `server_only`, and `dryRunIssues` places the API server's dry-run errors on the form's fields.
  - **CLI:** `validonce k8s <crd.json|openapi.json|->` does the same at build time.
- **Generator plugins:** the Zod schemas that kubb, Hey API and orval generate now carry the cross-field rules. Each plugin writes `validonce.gen.ts`, which re-exports every schema under its own name with `withRules` attached. See `docs/client-codegen.md`.
  - `validonce/kubb`: `pluginValidonce()`, after `pluginZod()`. It supports both the per-schema and single-file layouts.
  - `validonce/hey-api`: `validonce()`, beside `"zod"`.
  - `validonce/orval`: `withValidonce(config)`, which keeps existing hooks; `createValidonce()` returns the pieces separately.
  - `validonce wrap --style hey-api` matches Hey API's `z{Name}` exports.
  - Examples in `examples/codegen-clients/`. CI regenerates them and checks that the rules are enforced.
### Changed
- `scripts/prepare-release.mjs` also sets the version in `docs/getting-started-spring.md` and the kubb plugin's metadata.
- The `tools/k8s-cel-diff` test tool uses `go.opentelemetry.io/otel` 1.47.0 (CI only, not published).

### Added (examples and CI)
- Example `examples/k8s-form` (a sample CRD and a React form). There's also a new CI job, `k8s-cel-diff`, which compares every translated rule with Kubernetes' verdicts on the same inputs.

## 0.4.0 (2026-11-24)

New backends (Go, Java/Kotlin with Spring Boot, Fastify, NestJS) and new frontends (plain HTML and web components, Vue). Every backend returns the same 422 response, and every evaluator passes the 125 shared conformance cases.

### Added
- **Go**: module `github.com/metatoy/validonce/go` (release tags `go/vX.Y.Z`): an evaluator, struct rule builders keyed by JSON tag, go-playground/validator integration (`playground`) and Huma integration (`humaonce`: `x-validonce` in the OpenAPI document and the 422 response).
- **Java and Kotlin**: `com.metatoy:validonce-core` (evaluator, rule model and fluent builders keyed by Jackson names) and `com.metatoy:validonce-spring` (a class-level `@ValidonceRules` Bean Validation constraint, a springdoc `OpenApiCustomizer` and a 422 `ProblemDetail` handler). Published to Maven Central.
- **TypeScript servers**: `validonce/rules` (rule builders mirroring the Python ones), `validonce/fastify` (TypeBox schemas, a preHandler, `@fastify/swagger` output) and `validonce/nestjs` (a class decorator, a validation pipe, a `@nestjs/swagger` post-processor). Their framework packages are optional peer dependencies.
- **Plain HTML and web components**: `validonce/dom`, whose `attachRules(form, rules)` sets native validity (`setCustomValidity`, or `ElementInternals` for form-associated custom elements), writes accessible error text, re-checks dependent fields and applies server errors; and `validonce/dom-element`, an optional `<validonce-form>` element.
- **Vue**: `validonce/vue`, with `toVeeSchema` for VeeValidate 4 (VeeValidate 5 takes the `withRules` schema directly) and `watchDependents` to re-check dependent fields.
- `validonce/deps`: `dependentFields` in a framework-neutral module, still re-exported from `validonce/react-hook-form`.
- Examples for each new stack: `fastify-app`, `nestjs-app`, `go-app`, `spring-app`, `dom-form` and `vue-form`. The React form runs against every backend in CI.

### Docs
- The rule format now has a "Transport" section that fixes the shared error response: RFC 9457 problem details, status 422, with the issues in a top-level `validonce` member. FastAPI keeps its native 422 body.
- Getting-started pages for Go, Spring Boot, Fastify and NestJS, and client guides for plain HTML and web components and for Vue.
- `docs/releasing.md`: how each package is released, including the manual, signed Maven Central upload and the Go tag.

## 0.3.3 (2026-11-24)

Version 0.3.2 was skipped: its GitHub Release was published before the version bump, so the publish workflows stopped at their version check and published nothing. 0.3.3 is the release with these changes.

### Added
- The rule format has a permanent home: https://schemas.metatoy.com/validonce/. The schemas' `$id`s are now their canonical URLs: `rules-v1.json` (the value of `x-validonce`), `conformance-case-v1.json` and `regex-case-v1.json`. Evaluators never fetch them.
- `rules-file-v1.json`: the schema of a standalone rules file (`validonce extract --format json`), conventionally named `*.validonce.json`. The CLI help and the TypeScript README say how to get editor validation for it.
- `x-validonce` is declared as a JSON Schema 2020-12 vocabulary (`https://schemas.metatoy.com/validonce/vocab/rules-v1`), with a dialect, `dialect-v1.json`, for OpenAPI 3.1's `jsonSchemaDialect`. Using it is opt-in. See "Using the validonce dialect" in `docs/rule-format-v1.md`.

### In the repository, not in the packages
- `validonce-mcp` 0.1.1 is published on npm (the MCP server for migrating existing validation to validonce); 0.1.0 could not be installed and is deprecated. Agent evaluation results, including a hold-out set of three public apps, are in `docs/agentic-migration.md`.

### Release process
- Every GitHub Release now carries the packages it published: the four `.nupkg` files and the Python wheel and sdist, each with a GitHub build provenance attestation. Check a download with `gh attestation verify <file> -R metatoy/validonce`. nuget.org re-signs the packages it serves, so verify the copy attached to the Release, not one downloaded from nuget.org.
- `scripts/prepare-release.mjs <version>` sets the version everywhere it lives (C#, TypeScript, Python, the demo chart, the bug-report template), turns this "Unreleased" heading into the release heading and refreshes `uv.lock`.
- The name-holding placeholder packages and their publish path are gone.

## 0.3.1 (2026-11-24)

### Fixed
- TypeScript and Python: the rule parsers now check conditions and compare rules the way the C# parser and the format schema already did. A malformed condition (for example `{ "op": "eq", "field": "plan", "value": "pro" }` instead of `{ "eq": { "field": "plan", "value": "pro" } }`), an unknown `op` or `type`, or a `right` side with both or neither of `field` and `value` is now a format error when the rules are loaded. Before, it passed parsing and failed later, or the rule silently never fired.
- TypeScript and Python: a compare constant must be a string or a number. A boolean constant used to pass parsing and then make the rule skip every input.

### Docs
- Correction to 0.3.0: the NuGet build provenance attestation covers the `.nupkg` our release workflow built. nuget.org re-signs every package it serves, so a copy downloaded from nuget.org does not verify with `gh attestation verify`. Attaching the built packages to the GitHub Release, so there is a copy that does verify, is planned.

### In the repository, not yet published
- `validonce-mcp`: `generate_inputs` produces well-typed inputs by default (`properties` and the new `required` list; real calendar dates; formats inside `anyOf`), keeps each rule's boundary cases when other rules have required fields, and the `validonce-migrate` skill is tuned from agent evaluations (Claude and Copilot).

## 0.3.0 (2026-11-23)

### Added
- TypeScript: `validonce wrap` attaches a server's `x-validonce` rules to the Zod schemas that orval or kubb generate, writing a companion module. It matches exports by schema name (including FastAPI's `Signup-Input`), fails at generation time on unknown fields, ambiguous or unmatched schemas, and takes `--map` and `--style`. Recipes for orval's `afterAllFilesWrite` hook and for kubb are in the README; both run in CI against real generator output.
- TypeScript: `isoDate()` and `isoDateTime()` in `validonce/zod`: Zod date and datetime schemas that accept exactly what validonce's `date` and `datetime` types and the servers accept (`z.iso.date()` also allows year `0000`).
- C#: `.AtPath(...)` on `RequiredWhen` and `Compare` (as on the group rules), so every rule kind can report on another property. `RequiredWhen` and `Compare` now return `RuleBuilder<T>` (a subclass of `ValidonceRuleBuilder`).
- NuGet packages ship with a build provenance attestation; check one with `gh attestation verify <file>.nupkg -R metatoy/validonce`. (npm packages carry npm provenance and PyPI packages trusted-publishing attestations, as before.)
- A one-click GitHub Codespaces demo (ASP.NET backend and React form); the example forms now call their backend through a same-origin `/api` proxy.

### Docs
- README and `docs/how-it-works.md` use the diagram from metatoy.com (rendered by `scripts/render-diagram.mjs`); a security policy (`SECURITY.md`) with private vulnerability reporting.
- New: how validonce compares with the alternatives (`docs/comparison.md`), loading rules at runtime (`docs/live-rules.md`), and a README demo GIF recorded by `scripts/record-demo.mjs`.
- Rule format: year `0000` is not a valid `date` (Zod's `z.iso.date()` accepts it); use `isoDate()`.

### In the repository, not yet published
- `validonce-mcp` (an MCP server) and the `validonce-migrate` agent skill and Claude Code plugin, for migrating existing hand-written validation to validonce with a differential proof. They will be released separately after agent evaluation. See `docs/agentic-migration.md`.

## 0.2.0 (2026-11-22)

### Added
- Rule kinds `at_least_one_of`, `exactly_one_of` and `all_or_none` in all three evaluators (C#, TypeScript, Python), with 30 new shared conformance cases (125 in total).
- C#: `AtLeastOneOf`, `ExactlyOneOf` and `AllOrNone` builders on `ValidonceValidator<T>`, with `.AtPath(...)` to report on another property.
- Python: `at_least_one_of`, `exactly_one_of` and `all_or_none` builders for `ValidonceModel`.
- C#: XML documentation for every public type and member in the four packages, shipped with each package.
- C#: NuGet package READMEs for `Validonce.FluentValidation` and `Validonce.AspNetCore`; the `Validonce` README covers the evaluator and the group kinds.
- C#: MVC support in `Validonce.AspNetCore`. `AddValidonceMvc()` adds `ValidonceActionFilter`, which validates controller action arguments and returns the same 422 ProblemDetails with the top-level `validonce` member. `ValidonceProblem.CreateDetails` builds that body.

- TypeScript: `validonce/messages` (`formatMessage`, default text per rule kind), `validonce/react-hook-form` (`dependentFields`, `registerDeps`), `validonce/angular` (`validonceGroupValidator` for Reactive Forms; Signal Forms work through `validateStandardSchema` with `withRules`), and the `validonce extract` command that writes the rules from an OpenAPI document as a typed module.

### Breaking (Validonce library)
- `UnsupportedRule` is removed; group rules are now `GroupRule` with a `Fields` list, and they evaluate instead of throwing.

## 0.1.0 (2026-11-22)

First public release: the regex portability linter.

- **`Validonce.Cli`** (dotnet tool, command `validonce`): `validonce lint-regex <openapi.json>` checks every `pattern` in an OpenAPI or JSON Schema document; `--pattern` checks one pattern. Options `--engines`, `--fail-on`, `--format text|json`. `validonce findings` lists the table.
- **`Validonce`** (library): `Validonce.Patterns.PatternLinter.Lint(pattern)` with the same 25 findings, plus the rule-format v1 types and evaluator.
- Findings cover five engines: JavaScript with and without the `u` flag, Python `re`, Rust `regex` (Pydantic's default) and .NET. All are verified against the real engines in CI.

Not yet released (built and tested in this repository, planned for 0.2): FluentValidation and ASP.NET Core integration, the TypeScript runtime with Zod support, and the Pydantic and FastAPI integration.
