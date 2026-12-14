# Client: Angular

> **Try it first:** [the playground with Angular](https://playground.metatoy.com/?backend=aspnet&frontend=angular) runs this frontend live against ASP.NET Core, FastAPI, Fastify, NestJS, Go, Spring Boot or a Kubernetes CRD.

Use the server's rules in an Angular form. Signal Forms need no adapter. Reactive Forms use one group validator. Both read the rules from the OpenAPI document.

```sh
pnpm add validonce zod
```

## Load the rules

```ts
import { rulesFromOpenApi } from "validonce/openapi";

const doc: unknown = await (await fetch("http://localhost:5080/openapi/v1.json")).json();
const rules = rulesFromOpenApi(doc, "Signup")!; // or generate them: npx validonce extract openapi.json -o src/rules.gen.ts
```

## Signal Forms

The Zod schema implements Standard Schema, so Angular's `validateStandardSchema` accepts it. Errors recompute when any field changes, so an error on `company` clears when only `plan` changes. No extra wiring.

```ts
import { signal } from "@angular/core";
import { form, validateStandardSchema } from "@angular/forms/signals";
import { withRules } from "validonce/zod";
import { z } from "zod";

const Signup = z.object({
  plan: z.enum(["free", "pro"]),
  company: z.string().nullable(),
  start: z.string(),
  end: z.string().nullable(),
});

const messages = {
  "rules.company_required": "Company is required on the Pro plan",
  "rules.end_after_start": "End date must be on or after the start date",
};

const model = signal({ plan: "free", company: null, start: "", end: null });
const f = form(model, (path) =>
  validateStandardSchema(path, withRules(Signup, rules, { messages })),
);
// f.company().errors() -> [{ kind: "standardSchema", message: "Company is required on the Pro plan", ... }]
```

## Reactive Forms

```ts
import { FormControl, FormGroup } from "@angular/forms";
import { validonceGroupValidator } from "validonce/angular";

const group = new FormGroup(
  {
    plan: new FormControl("free"),
    company: new FormControl(""),
    start: new FormControl(""),
    end: new FormControl(""),
  },
  { validators: validonceGroupValidator(rules, { messages }) },
);
// group.controls.company.errors -> { validonce: { ruleId, key, params, message } }
// group.errors                  -> { validonce: Issue[] }
```

- The validator reads `group.getRawValue()` and sets a `validonce` error on the control at each issue's path. Other errors on that control stay.
- When an issue no longer applies, only the `validonce` error is removed.
- A nested `FormGroup` needs its own validator with that object's rules.
- Use one validator instance per group. `server_only` rules are skipped.

## Show server errors

```ts
import { fieldErrorsFromIssues, issuesFromResponse } from "validonce/server-errors";

// in the HTTP error handler, with the 422 response body:
const errors = fieldErrorsFromIssues(issuesFromResponse(body), messages, rules); // { company: "..." }
```

`issuesFromResponse` accepts the ASP.NET Core body (`validonce` member) and the FastAPI body (`detail` list). Passing `rules` as the third argument gives the same default text as the client check.

## Gotchas

- **Dates must be ISO strings** (`YYYY-MM-DD`). `<input type="date">` gives that. An empty input is `""`, which counts as blank.
- With Signal Forms and Zod 4, `withRules` is needed instead of `.refine()`: Zod 4 skips object refinements when any field fails, and `withRules` uses an always-run check.
- `withRules` throws if a rule names a field the schema lacks.
- A path with no control in a Reactive Form is ignored on the controls; the issue still appears in `group.errors`.

## Accessibility

The directives are in `validonce/angular-a11y`. `validonce/angular` is unchanged, so importing it still needs no Angular runtime. The example uses Reactive Forms.

<!-- from examples/angular-form/src/signup-form.ts -->
```ts
import {
  SERVER_ERROR_KEY,
  VALIDONCE_DIRECTIVES,
  ValidonceFormDirective,
  type ValidonceA11yOptions,
} from "validonce/angular-a11y";

// imports: [ReactiveFormsModule, VALIDONCE_DIRECTIVES]

/** Ids `error-company` and so on; labels for "Company is now required." */
protected readonly a11y: ValidonceA11yOptions = {
  idPrefix: "error",
  labels: { plan: "Plan", company: "Company", email: "Email", start: "Start date", end: "End date", quantity: "Quantity" },
};
```

<!-- from examples/angular-form/src/signup-form.html -->
```html
<form novalidate [formGroup]="form" [validonceForm]="rules() ?? []" [validonceOptions]="a11y" (ngSubmit)="submit()">
  <input data-testid="company" formControlName="company" validonceField />
  <p class="error" validonceError="company" #e1="validonceError">{{ e1.message }}</p>
```

The form directive adds the status region and focuses the first invalid control after a failed submit. After a 422, set the error under `SERVER_ERROR_KEY` with `control.setErrors(...)` and call `focusFirstInvalid()` on the directive (it is `exportAs: "validonceForm"`). Errors now appear after the user leaves a field (or submits), then update as they type. To keep the earlier as-you-type timing, pass `reveal: "input"`.

Details, options and the WCAG criteria it helps you meet: [Accessible forms](accessibility.md). Working form: [examples/angular-form](../examples/angular-form/src/signup-form.html).

## Migrate with an agent

If the form's cross-field checks are Angular group validators, an agent can replace them with the rules from the server. The [Angular guide](../skills/validonce-migrate/references/angular.md) maps each check, `generate_code` with target `angular-reactive` writes `validonceGroupValidator`, and `suggest_client_wiring` with `frontend: "angular"` returns copy-ready snippets (needs `validonce-mcp` 0.2.0 or later). See [Migrating with an agent](agentic-migration.md).

Package reference: [js/README.md](../js/README.md).
