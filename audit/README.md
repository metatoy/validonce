# validonce-audit

Drives a form in Chromium with Playwright, then checks how the form tells assistive technology
about required fields and errors. Private to this repo for now. Apache-2.0, Copyright 2026 Metatoy LLC.

```
validonce-audit <url> --scenario <file.json> --out <report.json>
                [--rules <openapi.json>#<Schema>] [--allow-remote <host>]
```

Build with `pnpm build`, then run `node dist/cli.js`. It needs a Chromium that Playwright can launch
(`npx playwright install chromium`, or set `PW_CHROMIUM` to a browser binary).

## What it checks

Each check is `pass`, `fail` or `n/a`, with the selector and attributes it saw.

| ID | Check |
|---|---|
| V1 | After the invalid steps and a submit, each expected-invalid control has `aria-invalid="true"` |
| V2 | `aria-errormessage` or `aria-describedby` points at a visible element with text |
| V3 | That element is in a live region (`aria-live` polite or assertive, `role` alert or status), or focus is on the control |
| V4 | After a failed submit, focus is on the first invalid control, or on an error summary that links to it |
| V5 | Each field the scenario lists as `required` has `required` or `aria-required="true"` |
| V6 | After a conditional trigger, before any submit, the target has the required state; after undo it does not (a field already required before the trigger fails: it is not conditional) |
| V9 | Only with `serverError`: after the server rejects, the field passes V1 and V2 |
| V7 | Warning, not scored: error text that is generic ("invalid", "error") or shorter than three words |
| V8 | Reported, not scored: an error visible before the user has done anything |

The score is passes out of the checks that apply, over V1 to V6 and V9. axe-core also runs on the
form region; its violations are listed separately, split into form-related rules (`label`, `aria-*`,
`form-field-*`, `select-name`, `input-*`) and everything else.

## What it does not do

It is not a WCAG conformance test and a high score is not a statement about conformance. It does not
judge colour contrast, keyboard operation beyond the focus checks, screen-reader output, or
anything outside the one form. V3 sees whether an error sits in a live region; it cannot hear
whether a screen reader says it. A hint linked by `aria-describedby` that has text counts as an
error target for V2 (the check cannot tell a hint from an error without the page's help).

## Safety

- Only `localhost`, `127.0.0.1`, `[::1]`, `*.localhost` and `*.test` URLs run. Any other host needs
  `--allow-remote <host>` naming that exact host. Only `http` and `https`.
- It sets only the values the scenario gives and clicks only the controls the scenario names.
- It never types a password: a scenario field whose control is `type="password"` (or has a
  password `autocomplete`) stops the run.
- One browser, one page at a time.

## Writing a scenario

```json
{
  "form": "#signup",
  "fields": {
    "name":    { "selector": "#name",    "validValue": "Ada" },
    "email":   { "selector": "#email",   "validValue": "ada@example.test" },
    "plan":    { "selector": "#plan",    "validValue": "free" },
    "company": { "selector": "#company", "validValue": "Acme" }
  },
  "required": ["name", "email"],
  "conditional": [
    { "trigger": [{ "select": "plan", "value": "business" }],
      "target": "company",
      "undo": [{ "select": "plan", "value": "free" }] }
  ],
  "invalid": {
    "steps": [{ "fill": "name", "value": "" }, { "fill": "email", "value": "nope" }],
    "fields": ["name", "email"]
  },
  "submit": "#save",
  "serverError": {
    "steps": [{ "fill": "email", "value": "taken@example.test" }],
    "fields": ["email"]
  }
}
```

- `fields`: name to `{ selector, validValue, label? }`. Every field is first set to its `validValue`
  (a string, or a boolean for a checkbox) before the invalid and server cases, so only the invalid
  steps make fields invalid.
- Steps: `{fill: field, value}`, `{select: field, value}`, `{check: field}`, `{uncheck: field}`,
  `{blur: field}`, `{click: selector}`. `fill` and `select` adapt to the control (text, select,
  checkbox, radio).
- `invalid` and `serverError` list the fields that must end up invalid. `serverError` is only used
  for V9, and the page must make the server reject (a test page can fake it in-page; against a
  real app it needs a value the server refuses).
- Checks with nothing to work on report `n/a`.

### Deriving cases from rules

With `--rules openapi.json#Schema`, `conditional` and `invalid` are filled in from the schema's
`x-validonce` rules when the scenario leaves them out (a case the scenario gives is never replaced).
Each derived step is confirmed with `requiredFields` and `evaluate` from the `validonce` package.

Derived: `required_when` with an `eq` or `in` condition on a field in the scenario (conditional
case, and an invalid case that sets the trigger and blanks the target); `at_least_one_of` and
`exactly_one_of` (invalid case that blanks every member).

Not derived: `compare`, `all_or_none`, `server_only` rules, other condition shapes (`all`, `any`,
`not`, `ne`, `present`, `absent`), fields the scenario does not list, `required`, and `serverError`.
The report's `notes` say what was skipped.

## Tests

`pnpm test` runs the audit against the pages in `test/fixtures/`: for each of V1 to V6 and V9 one
page that must pass and one that must fail, plus pages for V7, V8, axe, and the safety refusals.
`pnpm typecheck` checks the types.

## The sets format

A scenario may also use the format of the accessibility-audit sets: steps name a field (a key of
`fields`) or a selector (any other string is used as a Playwright selector); steps also include
`press` and `waitFor`. Extra keys: `cookies` (set before navigation), `before` (steps after each
navigation, to reach the form), `groups` (one-of groups: V5 does not require each member),
`invalid` as a list of `{name, steps, expectInvalid}` (each runs on a fresh load), `submit` as a
selector or `"key:Enter"`, `submitDisabledWhenInvalid` (a disabled submit after the invalid steps
counts as the form refusing it; V1 to V4 are read without clicking, and the evidence says so) and
`serverError.enable` (steps run before `steps`). `id`, `set`, `name`, `source`, `url`, `needs` and
`stepsFormat` are ignored; `_note` is copied into the report notes.
