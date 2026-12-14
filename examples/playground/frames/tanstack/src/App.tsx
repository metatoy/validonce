// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { useForm, useStore } from "@tanstack/react-form";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Issue, LiveRules } from "validonce";
import {
  createRequiredTracker,
  errorProps,
  fieldA11y,
  requiredNow,
  statusProps,
  visuallyHiddenStyle,
} from "validonce/a11y";
import { requiredFromOpenApi, rulesFromOpenApi } from "validonce/openapi";
import { withRules } from "validonce/zod";
import {
  announceReady,
  applyTheme,
  baseSchema,
  COUNTRIES,
  clientIssues,
  defaultValues,
  type Entry,
  entriesByField,
  FIELDS,
  type Field,
  type FormValues,
  fetchOpenApi,
  holdRules,
  LABELS,
  messages,
  onSet,
  readParams,
  reportIssues,
  submitContact,
  toBody,
  touch,
} from "validonce-playground-frame-shared";

const params = readParams();
applyTheme(params.theme);

function Errors({ name, entries }: { name: Field; entries: Entry[] }) {
  const errorAttrs = errorProps(errorIdOf(name));
  const [open, setOpen] = useState(false);
  const [first, ...rest] = entries;
  return (
    <div className="errors" {...errorAttrs} hidden={!first}>
      <div className="line">
        <span data-testid={`error-${name}`}>{first?.text}</span>
        {first?.server && (
          <span className="badge" data-testid={`badge-server-${name}`}>
            from the server
          </span>
        )}
        {rest.length > 0 && (
          <button
            type="button"
            className="more"
            data-testid={`more-${name}`}
            onClick={() => setOpen(!open)}
          >
            {open ? "less" : `+${rest.length} more`}
          </button>
        )}
      </div>
      {open && (
        <ul data-testid={`error-more-${name}`}>
          {rest.map((e) => (
            <li key={e.text}>
              {e.text}
              {e.server && <span className="badge">from the server</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const errorIdOf = (name: Field) => `error-wrap-${name}`;

/** A validator error is a string here (the form-level validator below returns text per field). */
function text(error: unknown): string | undefined {
  if (typeof error === "string") return error;
  const message = (error as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" ? message : undefined;
}

function Form({ rules, required: alwaysRequired }: { rules: LiveRules; required: string[] }) {
  const [skipClient, setSkipClient] = useState(false);
  const [saved, setSaved] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [server, setServer] = useState<Issue[]>([]);
  // Bumped when the live rules are swapped, so what reads them renders again.
  const [version, setVersion] = useState(0);
  // The schema reads the live rules on every parse, so it is built once.
  const schema = useMemo(() => withRules(baseSchema, rules, { messages }), [rules]);
  // One validator for the whole form: every change re-checks every rule, so a field that
  // depends on another one follows it. The inputs hold text; the schema wants null for an
  // empty optional field, so the values go through toBody first.
  const check = useMemo(
    () =>
      ({ value }: { value: FormValues }) => {
        const result = schema.safeParse(toBody(value));
        if (result.success) return undefined;
        const fields: Partial<Record<Field, string>> = {};
        for (const issue of result.error.issues) {
          const name = issue.path.join(".") as Field;
          fields[name] ??= issue.message;
        }
        return { fields };
      },
    [schema],
  );

  async function post(v: FormValues) {
    setSaved(false);
    setSubmitted(true);
    const res = await submitContact(params.api, v, rules);
    setServer(res.issues);
    setSaved(res.ok);
  }

  const form = useForm({
    defaultValues,
    validators: { onChange: check, onSubmit: check },
    // Runs only when the checks pass. Post what the inputs hold.
    onSubmit: ({ value }) => post(value),
  });
  const values = useStore(form.store, (state) => state.values);
  const fieldMeta = useStore(form.store, (state) => state.fieldMeta);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the live rules change in place
  useEffect(() => {
    reportIssues("client", clientIssues(rules, values));
  }, [rules, values, version]);

  // New rules: re-check what is in the form now (the values stay).
  useEffect(
    () =>
      rules.subscribe(() => {
        setVersion((v) => v + 1);
        void form.validate("change");
      }),
    [rules, form],
  );

  useEffect(() => {
    onSet(setSkipClient);
  }, []);

  // The form-level validator reports every field from the first change. Show a field's own
  // message once the user has reached it (or tried to send the form), as the other frames do.
  const entries = entriesByField({
    rules,
    values,
    primary: Object.fromEntries(
      FIELDS.map((f) => [
        f,
        submitted || touched.has(f) ? text(fieldMeta[f]?.errors[0]) : undefined,
      ]),
    ) as Partial<Record<Field, string>>,
    touched,
    submitted,
    server,
  });

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (skipClient) {
      void post(form.state.values);
      return;
    }
    setSubmitted(true);
    void form.handleSubmit();
  }

  // The frame decides what to show (its own entries), so only the required state and the
  // announcements come from validonce/a11y. Same as the hook in examples/tanstack-form.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the live rules change in place
  const snapshot = useMemo(() => [...rules.rules], [rules, version]);
  const data: Record<string, unknown> = values;
  const { required: ruleRequired } = useMemo(() => requiredNow(snapshot, data), [snapshot, data]);
  const required = useMemo(() => [...new Set([...ruleRequired, ...alwaysRequired])].sort(), [ruleRequired, alwaysRequired]);
  const tracker = useRef(createRequiredTracker(snapshot, { labels: LABELS, required: alwaysRequired }));
  const previous = useRef(data);
  const [announced, setAnnounced] = useState("");
  useEffect(() => {
    const changed = Object.keys(data).find((k) => !Object.is(previous.current[k], data[k]));
    previous.current = data;
    const { announcement } = tracker.current.update(data, changed);
    if (announcement === "") return;
    // Clear first so the same sentence is announced again.
    setAnnounced("");
    setTimeout(() => setAnnounced(announcement), 50);
  }, [data]);
  const a11y = (name: Field) => {
    const shown = entries[name].length > 0;
    return {
      ...fieldA11y(
        { invalid: shown, required: required.includes(name), errorId: errorIdOf(name) },
        { describe: "invalid" },
      ),
      "data-testid": `field-${name}`,
    };
  };
  const changed = (name: Field) => {
    setTouched((t) => touch(t, name, rules));
    setServer([]);
    setSaved(false);
  };

  const field = (name: Field, type = "text") => (
    <div className="field">
      <form.Field name={name}>
        {(f) => (
          <label>
            {LABELS[name]}
            <input
              type={type}
              name={name}
              {...a11y(name)}
              value={f.state.value}
              onChange={(e) => {
                f.handleChange(e.target.value);
                changed(name);
              }}
            />
          </label>
        )}
      </form.Field>
      <Errors name={name} entries={entries[name]} />
    </div>
  );

  return (
    <form noValidate onSubmit={onSubmit}>
      {field("email")}
      {field("phone")}
      {field("street")}
      <div className="row">
        {field("city")}
        {field("postalCode")}
      </div>
      <div className="field">
        <form.Field name="country">
          {(f) => (
            <label>
              {LABELS.country}
              <select
                name="country"
                {...a11y("country")}
                value={f.state.value}
                onChange={(e) => {
                  f.handleChange(e.target.value);
                  changed("country");
                }}
              >
                {COUNTRIES.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </form.Field>
        <Errors name="country" entries={entries.country} />
      </div>
      <div className="row">
        {field("availableFrom", "date")}
        {field("availableTo", "date")}
      </div>
      <label className="toggle">
        <input
          type="checkbox"
          data-testid="toggle-skip"
          checked={skipClient}
          onChange={(e) => setSkipClient(e.target.checked)}
        />
        Skip browser checks
      </label>
      <button type="submit" className="submit" data-testid="submit">
        Submit
      </button>
      <div {...statusProps()} style={visuallyHiddenStyle} data-testid="announcer">
        {announced}
      </div>
      <p className="status" data-testid="result" hidden={!saved}>
        Saved
      </p>
    </form>
  );
}

export function App() {
  const [rules, setRules] = useState<LiveRules | null>(null);
  const [required, setRequired] = useState<string[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    fetchOpenApi(params)
      .then((doc) => {
        const rs = rulesFromOpenApi(doc, params.schema);
        if (!rs) throw new Error(`no x-validonce rules for ${params.schema}`);
        setRequired(requiredFromOpenApi(doc, params.schema));
        setRules(holdRules(rs, params));
        announceReady("tanstack");
      })
      .catch((e: unknown) => setLoadError(String(e)));
  }, []);

  return (
    <main>
      {loadError && (
        <p className="load-error" data-testid="load-error">
          {loadError}
        </p>
      )}
      {rules ? <Form rules={rules} required={required} /> : !loadError && <p>Loading rules…</p>}
    </main>
  );
}
