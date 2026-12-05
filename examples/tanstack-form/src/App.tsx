// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { useForm } from "@tanstack/react-form";
import { useEffect, useMemo, useState } from "react";
import type { RuleSet } from "validonce";
import { dependentFields } from "validonce/deps";
import type { Catalog } from "validonce/messages";
import { rulesFromOpenApi } from "validonce/openapi";
import {
  fieldErrorsFromIssues,
  issuesFromResponse,
} from "validonce/server-errors";
import { withRules } from "validonce/zod";
import { z } from "zod";
import { backendAt } from "./backends";

const messages: Catalog = {
  "rules.company_required": "Company is required on the Pro plan",
  "rules.end_after_start": "End date must be on or after the start date",
  "rules.quantity_min": "Quantity must be at least {min}",
};

const baseSchema = z.object({
  plan: z.enum(["free", "pro"]),
  company: z.string().nullable(),
  email: z.string().min(1, "Email is required").email("Enter a valid email"),
  start: z.string().min(1, "Start date is required"),
  end: z.string().nullable(),
  quantity: z.number("Quantity is required"),
});

type FormValues = z.input<typeof baseSchema>;
type Field = keyof FormValues;

const defaultValues: FormValues = {
  plan: "free",
  company: null,
  email: "",
  start: "",
  end: null,
  quantity: 1,
};

const params = new URLSearchParams(window.location.search);
// Default: same-origin `/api`, which the dev server proxies to the chosen backend (see
// vite.config.ts). `?api=http://host:port` still points the form at a backend directly.
const api = (params.get("api") ?? "/api").replace(/\/$/, "");
const proxied = api.startsWith("/");
const backend = proxied ? "via /api proxy" : backendAt(api).label;
// Through the proxy, /api/openapi.json is rewritten to each backend's own document path.
const openapiPath =
  params.get("openapi") ??
  (proxied ? "/openapi.json" : backendAt(api).openapi);

/** A validator error is a Standard Schema issue; a server error is already a string. */
function text(error: unknown): string | undefined {
  if (typeof error === "string") return error;
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : undefined;
}

function Form({ rules }: { rules: RuleSet }) {
  const [skipClient, setSkipClient] = useState(false);
  const [saved, setSaved] = useState(false);
  // The server's rules on an ordinary Zod schema. TanStack Form takes it as it is.
  const schema = useMemo(
    () => withRules(baseSchema, rules, { messages }),
    [rules],
  );
  // For each field, the fields a rule links it to: company is checked when plan changes.
  const linkedFrom = useMemo(() => {
    const from: Partial<Record<Field, Field[]>> = {};
    for (const [changed, rechecked] of Object.entries(dependentFields(rules)))
      for (const name of rechecked)
        (from[name as Field] ??= []).push(changed as Field);
    return from;
  }, [rules]);

  const form = useForm({
    defaultValues,
    validators: {
      // One validator for the whole form. Every change re-checks every rule, so a field that
      // depends on another one follows it without any extra wiring.
      onChange: skipClient ? undefined : schema,
      onSubmit: skipClient ? undefined : schema,
      // The server is still the authority. Its 422 goes back onto the same fields.
      onSubmitAsync: async ({ value }) => {
        const res = await fetch(`${api}/signups`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(value),
        });
        if (res.ok) {
          setSaved(true);
          return undefined;
        }
        const body: unknown = await res.json().catch(() => null);
        return {
          fields: fieldErrorsFromIssues(issuesFromResponse(body), messages, rules),
        };
      },
    },
  });

  // Show a field's error once the user has changed that field, changed a field a rule links
  // it to, or tried to send the form. Until then an untouched field stays quiet.
  function errorOf(
    state: typeof form.state,
    name: Field,
  ): string | undefined {
    const meta = state.fieldMeta[name];
    const error = text(meta?.errors[0]);
    if (!error) return undefined;
    const reached =
      state.submissionAttempts > 0 ||
      meta?.isDirty ||
      (linkedFrom[name] ?? []).some((other) => state.fieldMeta[other]?.isDirty);
    return reached ? error : undefined;
  }

  /** A labelled input with its error directly under it, linked for screen readers. */
  function field<N extends Field>(
    name: N,
    label: string,
    control: (props: {
      value: FormValues[N];
      set: (value: FormValues[N]) => void;
      a11y: { "aria-invalid": true | undefined; "aria-describedby": string };
    }) => React.ReactNode,
  ) {
    return (
      <form.Subscribe selector={(state) => errorOf(state, name)}>
        {(error) => (
          <form.Field name={name}>
            {(f) => (
              <>
                <label>
                  {label}
                  {control({
                    value: f.state.value as FormValues[N],
                    set: (value) => f.handleChange(value as never),
                    a11y: {
                      "aria-invalid": error ? true : undefined,
                      "aria-describedby": `error-${name}`,
                    },
                  })}
                </label>
                <p
                  id={`error-${name}`}
                  className="error"
                  data-testid={`error-${name}`}
                  hidden={!error}
                >
                  {error}
                </p>
              </>
            )}
          </form.Field>
        )}
      </form.Subscribe>
    );
  }

  const blankIsNull = (value: string) => (value === "" ? null : value);

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setSaved(false);
        void form.handleSubmit();
      }}
    >
      {field("plan", "Plan", ({ value, set, a11y }) => (
        <select
          data-testid="plan"
          {...a11y}
          value={value}
          onChange={(e) => set(e.target.value as FormValues["plan"])}
        >
          <option value="free">free</option>
          <option value="pro">pro</option>
        </select>
      ))}
      {field("company", "Company", ({ value, set, a11y }) => (
        <input
          data-testid="company"
          {...a11y}
          value={value ?? ""}
          onChange={(e) => set(blankIsNull(e.target.value))}
        />
      ))}
      {field("email", "Email", ({ value, set, a11y }) => (
        <input
          data-testid="email"
          {...a11y}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      ))}
      {field("start", "Start date", ({ value, set, a11y }) => (
        <input
          type="date"
          data-testid="start"
          {...a11y}
          value={value}
          onChange={(e) => set(e.target.value)}
        />
      ))}
      {field("end", "End date", ({ value, set, a11y }) => (
        <input
          type="date"
          data-testid="end"
          {...a11y}
          value={value ?? ""}
          onChange={(e) => set(blankIsNull(e.target.value))}
        />
      ))}
      {field("quantity", "Quantity", ({ value, set, a11y }) => (
        <input
          type="number"
          data-testid="quantity"
          {...a11y}
          value={Number.isNaN(value) ? "" : value}
          onChange={(e) =>
            set(e.target.value === "" ? Number.NaN : Number(e.target.value))
          }
        />
      ))}
      <label className="check">
        <input
          type="checkbox"
          data-testid="skip-client"
          checked={skipClient}
          onChange={(e) => setSkipClient(e.target.checked)}
        />
        Skip browser checks
      </label>
      <button type="submit" data-testid="submit">
        Sign up
      </button>
      {saved && <p data-testid="result">Saved</p>}
    </form>
  );
}

export function App() {
  const [rules, setRules] = useState<RuleSet | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    fetch(`${api}${openapiPath}`)
      .then((r) => r.json())
      .then((doc: unknown) => {
        const rs = rulesFromOpenApi(doc, "Signup");
        if (!rs) throw new Error("no x-validonce rules for Signup");
        setRules(rs);
      })
      .catch((e: unknown) => setLoadError(String(e)));
  }, []);

  return (
    <main>
      <h1>Sign up</h1>
      <p data-testid="backend">
        Backend: {backend} ({api})
      </p>
      {loadError && <p className="error">{loadError}</p>}
      {rules ? <Form rules={rules} /> : !loadError && <p>Loading rules…</p>}
      <style>{`
        body { background: #e8e2d2; color: #231f20; font-family: system-ui, sans-serif; margin: 0; }
        main { max-width: 420px; margin: 2rem auto; padding: 0 1rem; }
        form { display: grid; gap: .75rem; }
        label { display: grid; gap: .25rem; font-weight: 600; }
        label.check { display: flex; gap: .5rem; align-items: center; font-weight: 400; }
        input, select { padding: .4rem; font: inherit; }
        button { background: #4f7a17; color: #fff; border: 0; padding: .6rem; font: inherit; cursor: pointer; }
        .error { color: #9b2c1d; margin: 0; }
        [hidden] { display: none; }
      `}</style>
    </main>
  );
}
