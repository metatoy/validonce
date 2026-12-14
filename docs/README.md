# validonce docs

The project overview, install and quick starts are in the [repository README](../README.md).

## Common problems

- [Keep frontend and backend validation in sync](sync-frontend-backend-validation.md): one rule on the server, enforced by every form
- [Cross-field validation in Zod from an OpenAPI document](zod-cross-field-rules-from-openapi.md): `withRules` on a Zod schema, including generated ones
- [Cross-field validation in kubb, orval and Hey API generated Zod schemas](zod-cross-field-rules-kubb-orval-hey-api.md): a validonce plugin for each generator

## Server

- [Getting started: ASP.NET Core](getting-started-aspnet.md): a `ValidonceValidator<T>`
- [Getting started: FastAPI](getting-started-fastapi.md): a `ValidonceModel`
- [Getting started: Fastify](getting-started-fastify.md): `defineRules` and a TypeBox schema
- [Getting started: NestJS](getting-started-nestjs.md): `@ValidonceRules` on a DTO
- [Getting started: Go](getting-started-go.md): `validonce.MustBuild` with Huma or go-playground/validator
- [Getting started: Spring Boot](getting-started-spring.md): a `RuleDefinition<T>` for Java and Kotlin
- [Kubernetes custom resources](kubernetes.md): translate CEL `x-kubernetes-validations` to rules

## Client

- [React](client-react.md): react-hook-form and Zod
- [TanStack Form](client-tanstack-form.md): a Zod schema as the form-level validator
- [Valibot, ArkType and any Standard Schema validator](client-standard-schema.md): `validonce/standard-schema`
- [React Native](client-react-native.md): Expo and Hermes, with rules loaded at runtime
- [Angular](client-angular.md): Signal Forms and Reactive Forms
- [Vue](client-vue.md): VeeValidate and Zod
- [Plain HTML and web components](client-dom.md): `validonce/dom`
- [Accessible forms](accessibility.md): required state, error timing, announcements and focus in every client
- [Accessible forms with MUI, shadcn/ui and Mantine](accessibility-component-libraries.md): recipes
- [Generated clients](client-codegen.md): the kubb, Hey API and orval plugins
- [Keeping clients current](keeping-clients-current.md): the `Validonce-Rules` header, report and enforce modes, and client recovery
- [Loading rules at runtime](live-rules.md): fetch rules when the page loads instead of at build time

## AI tooling

- [Migrating an existing project with an agent](agentic-migration.md): the MCP server and the skill, what the agent does, safety, limits and test results
- [MCP server](../mcp/README.md): the tools, the differential check and the read-only promise
- [Skill: validonce-migrate](../skills/validonce-migrate/SKILL.md): the steps, with per-library guides in [`references/`](../skills/validonce-migrate/references/) and the old-validator runners in [`scripts/`](../skills/validonce-migrate/scripts/README.md)
- [AGENTS.md](../AGENTS.md): guidance for coding agents working with validonce

## Reference

- [How it works](how-it-works.md): the flow from server rules to browser feedback
- [Rule format v1](rule-format-v1.md): the rule kinds, conditions and exact semantics
- [How validonce compares](comparison.md): other approaches
- [Regex findings](regex-findings.md): portability of `pattern` rules across regex engines
- [Releasing](releasing.md): how a release is prepared and published
