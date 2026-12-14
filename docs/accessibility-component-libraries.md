# Accessible forms with MUI, shadcn/ui and Mantine

These are recipes, not run in CI. They show how to pass validonce's field state to the props each library documents. They assume React with react-hook-form and the `a11y` object from `useValidonceA11y`, as in [Accessible forms](accessibility.md) and [Client: React](client-react.md#accessibility).

`a11y.state(name)` returns plain values you can hand to any component:

| Field | Meaning |
|---|---|
| `invalid` | The field has an error and it should be shown now (after the user leaves the field or submits). |
| `required` | A rule requires the field for the current values. |
| `message` | The error text while `invalid`, else `undefined`. |
| `errorId` | The id of the element that holds the error text. |

Render `a11y.status` once per form, so changes in what is required are announced (see [the React guide](client-react.md#accessibility)). Labels, contrast and focus styles stay with your app and the library's theme.

## MUI TextField

`error`, `helperText` and `required` are documented `TextField` props. Give the field an `id`: MUI links the helper text to the input through it.

```tsx
const company = a11y.state("company");

<TextField
  id="company"
  label="Company"
  error={company.invalid}
  helperText={company.message}
  required={company.required}
  {...register("company")}
/>
```

`required` also adds the native `required` attribute, so keep `noValidate` on the form to stop the browser's own message appearing beside yours.

## shadcn/ui

shadcn/ui's `FormControl` sets `aria-invalid` and `aria-describedby` from react-hook-form's own error state, which would show an error before validonce's timing says to. Pass `aria-invalid` yourself, and render `FormMessage` only when validonce says the message is due. The components live in your repository, so check these against your copy.

```tsx
const company = a11y.state("company");

<FormField
  control={form.control}
  name="company"
  render={({ field }) => (
    <FormItem>
      <FormLabel>Company</FormLabel>
      <FormControl>
        <Input {...field} aria-invalid={company.invalid} aria-required={company.required} />
      </FormControl>
      {company.message && <FormMessage>{company.message}</FormMessage>}
    </FormItem>
  )}
/>
```

## Mantine

`error` takes the message (Mantine shows it under the input and links it), and `withAsterisk` shows the required asterisk without adding the native `required` attribute.

```tsx
const company = a11y.state("company");

<TextInput
  label="Company"
  error={company.message}
  withAsterisk={company.required}
  {...register("company")}
/>
```

Use `required` instead of `withAsterisk` if you also want the native `required` attribute.
