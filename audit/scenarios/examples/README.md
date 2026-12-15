# Example forms in CI

Scenarios for the ten example forms (five examples, five playground frames) audited by the
`a11y-audit` job in `.github/workflows/ci.yml`.

- `<id>.json`: the audit scenario for each form. The URLs are the ports `scripts/run-examples.sh`
  serves them on (examples 5311 to 5315, frames 5201 to 5205, stub 5080).
- `expected.json`: the status of V1 to V6 and V9 for each form, measured on the main branch with
  `scripts/run-examples.sh`. `scripts/ratchet.mjs` fails the job when a check recorded as `pass`
  stops passing, or when axe reports a form-related violation. A check recorded as `fail` may keep
  failing. When one starts to pass the job prints a note; lock it in by changing it to `pass` here.
- `stub.mjs` and `openapi.json`: a small stub backend (port 5080) that enforces the Signup and
  Contact rules and answers 422 in the shared shape. Not the real backends.
- `serve.mjs`: serves a built form (production build) and forwards its same-origin `/api` to the stub.

Changes from the copies the scenarios started as: the `_note`, `source`, `needs` and `set` keys were
removed. `dom-form.json` uses the corrected selector for Company (the form-associated custom element
host `[data-testid=company]`, not its inner input, because the audit reads state without piercing
shadow roots) and does not fill Company with its own valid value. No URLs or ports changed.

Run locally: build `js`, `audit` and the ten forms, then
`audit/scripts/run-examples.sh <out dir>` and
`node audit/scripts/ratchet.mjs audit/scenarios/examples/expected.json <out dir>`.
Set `PW_CHROMIUM` to a browser binary if Playwright's own is not installed.
