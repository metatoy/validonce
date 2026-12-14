# Accessible forms

validonce gives forms the signals assistive technology needs while the user fills them in, not only after a failed submit. It helps you meet the WCAG criteria listed below. It does not make a form accessible by itself: labels, contrast and the rest stay with your app (see [What stays yours](#what-stays-yours)).

The server's rules decide what is required and what is an error. Every client reads the same rules, so the browser says the same thing the server will.

## What validonce does

- **Says what is required, before any error.** `requiredFields` works out which fields the rules require for the current values. With the sign-up rule "company is required on the Pro plan", choosing Pro sets `aria-required="true"` on Company and adds `data-validonce-required` for a visible marker. Choosing Free removes both. The rule is a state, not an error, so the field is marked whether or not it is filled in.
- **Shows errors after the user leaves a field.** An error appears when the field loses focus or the form is submitted, then updates as the user types. A field is not called wrong while they are still on their first keystroke. `reveal: "input"` shows errors as they type instead.
- **Ties each error to its field and announces it.** The control gets `aria-invalid="true"` and `aria-describedby` pointing at the error element, and the error element is a polite live region.
- **Announces changes in what is required.** When another field's change makes a field required, a status region (`role="status"`) says "Company is now required." and "Company is no longer required." when it stops. The field the user just edited is left out, since they are already on it.
- **Moves focus after a failed submit.** Focus goes to the first invalid control, in document order.
- **Puts server errors in the same places.** A 422 response is shown on the same fields with the same attributes, and server errors appear at once, without waiting for the user to leave the field. The Vue and Angular examples then move focus to the first invalid field.

## Pick your client

| Client | Import | The call |
|---|---|---|
| Plain HTML, web components | `validonce/dom` | `attachRules(form, rules, { messages })` |
| React (react-hook-form) | `validonce/react-hook-form` | `useValidonceA11y(rules, form, options)` |
| TanStack Form | `validonce/a11y` | copy `examples/tanstack-form/src/useA11y.ts`, then `useA11y(rules, state, options)` |
| Vue (VeeValidate) | `validonce/vue` | `useValidonceA11y(rules, form, options)` |
| Angular (Reactive Forms) | `validonce/angular-a11y` | `VALIDONCE_DIRECTIVES`, then `[validonceForm]`, `validonceField` and `validonceError` in the template |

Each client guide has the full usage: [plain HTML](client-dom.md#accessibility), [React](client-react.md#accessibility), [TanStack Form](client-tanstack-form.md#accessibility), [Vue](client-vue.md#accessibility), [Angular](client-angular.md#accessibility).

## Options

| Option | Default | What it does |
|---|---|---|
| `reveal` | `"blur"` | When an error first shows: `"blur"` after the user leaves the field or submits, `"input"` as they type. |
| `announceRequired` | `true` | Say "<label> is now required." in the status region when another field makes a field required, and "no longer required" when it stops. |
| `labels` | the control's accessible name, else the field name | Field labels for announcements: an object, or a function from field name to label. |
| `messages` | built-in English | The message catalog, including the two status keys below. |
| `markRequired` | `true` | Plain HTML only. Set `aria-required` and `data-validonce-required` while a rule requires the control. A `required` or `aria-required` you wrote is never touched. |
| `nativeRequired` | `false` | Plain HTML only. Also toggle the native `required` attribute. Off by default, so the browser's own message does not appear beside yours. |
| `focusInvalid` | `true` | Plain HTML only. Focus the first invalid control after a failed submit. React, Vue and Angular focus it too (see the client guides). |

`messages` takes the status texts under two keys, `validonce.required_now` and `validonce.required_no_longer`. These are the defaults, with `{label}` replaced by the field's label:

<!-- from js/src/messages.ts -->
```ts
"validonce.required_now": "{label} is now required.",
"validonce.required_no_longer": "{label} is no longer required.",
```

## A visible required marker

validonce sets `data-validonce-required` on a control while the rules require it. Style from it, so the visible marker and the announced state never disagree:

<!-- from examples/dom-form/index.html -->
```css
/* Marker for a field the rules require right now (validonce sets the attribute). */
label:has([data-validonce-required])::after { content: " (required)"; font-weight: 400; color: #4f7a17; }
```

Do not rely on color alone for the marker: the text "(required)" carries the meaning here.

### Keep an error's line while it is empty

An error that appears on blur adds a line of text under its field, which pushes everything below it down. A click on Submit can then land on the moved page. Keep the error's line while it is empty:

<!-- from examples/dom-form/index.html -->
```css
/* Keep an error's line while it is empty, so showing it never moves the
   controls below (a click on Submit would otherwise land on the moved page). */
.error { color: #9b2c1d; margin: 0; min-height: 1.4em; }
.error[hidden] { display: block; visibility: hidden; }
```

## Check your messages

An error that says only "Invalid" tells the user something is wrong but not how to fix it. `lintMessages` warns about rules whose message is missing from your catalog (so the generic default shows) or is generic or very short. Warnings never fail a rule set.

- In code: `lintMessages(rules, catalog)` from `validonce/messages`.
- In CI: `validonce lint-messages --rules <openapi.json|rules file|-> --messages <catalog.json>`.
- From an agent: the MCP `check_rules` tool takes an optional `messages` catalog and adds the same warnings (`message_missing`, `message_generic`).

## WCAG criteria it helps you meet

| Criterion | What validonce does for it |
|---|---|
| 1.3.1 Info and Relationships (A) | Exposes required state (`aria-required`) and ties each error to its field (`aria-describedby`) in the markup, not only visually. |
| 3.3.1 Error Identification (A) | Names the field in error with `aria-invalid` and shows the error as text next to it. |
| 3.3.2 Labels or Instructions (A) | Says which fields are required right now, including fields a rule makes required, and gives you a hook to show it. |
| 3.3.3 Error Suggestion (AA) | Shows your catalog's message for the failing rule, and `lintMessages` flags messages that do not say how to fix it. |
| 4.1.2 Name, Role, Value (A) | Keeps `aria-invalid` and `aria-required` in step with the rules as values change. |
| 4.1.3 Status Messages (AA) | Announces "now required" and "no longer required" in a status region, and errors through live regions, without moving focus. |

## What stays yours

validonce sets states and wires errors. It does not check or supply:

- **Labels.** Every control needs a programmatic name (`<label>`, `aria-label`). validonce reads the name for announcements but never adds one.
- **Contrast and color.** Error text, required markers and focus rings need enough contrast, and meaning should not depend on color alone.
- **Focus styles.** Moving focus to an invalid control only helps if the focus is visible.
- **Message wording.** `lintMessages` catches generic text, not whether a message is clear and correct for your users.
- **Everything else on the page.** Keyboard order, headings, error summaries, translation and testing with real assistive technology.

For component libraries, see [Accessible forms with MUI, shadcn/ui and Mantine](accessibility-component-libraries.md).
