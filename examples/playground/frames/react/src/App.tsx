// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useMemo, useRef, useState } from "react";
import { type Resolver, useForm } from "react-hook-form";
import type { Issue, LiveRules } from "validonce";
import type { A11yApi } from "validonce/a11y";
import { requiredFromOpenApi, rulesFromOpenApi } from "validonce/openapi";
import { visuallyHiddenStyle } from "validonce/a11y";
import { registerDeps, useValidonceA11y } from "validonce/react-hook-form";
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

function Errors({
  name,
  entries,
  a11y,
}: {
  name: Field;
  entries: Entry[];
  a11y: A11yApi;
}) {
  const [open, setOpen] = useState(false);
  const [first, ...rest] = entries;
  return (
    <div className="errors" {...a11y.error(name)} hidden={!first}>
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

function Form({ rules, required }: { rules: LiveRules; required: string[] }) {
  const [skipClient, setSkipClient] = useState(false);
  const [saved, setSaved] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [server, setServer] = useState<Issue[]>([]);
  // Bumped when the live rules are swapped, so what reads them renders again.
  const [version, setVersion] = useState(0);
  // The schema reads the live rules on every parse, so it is built once.
  const schema = useMemo(() => withRules(baseSchema, rules, { messages }), [rules]);
  // Changing one field re-checks the fields whose rules read it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the live rules change in place
  const deps = useMemo(() => registerDeps<Field>(rules), [rules, version]);
  const resolver = useMemo<Resolver<FormValues>>(() => {
    const inner = zodResolver(schema);
    // The inputs hold text; the schema wants null for an empty optional field.
    return ((values, ctx, opts) =>
      inner(toBody(values) as never, ctx, opts as never)) as Resolver<FormValues>;
  }, [schema]);
  const form = useForm<FormValues>({ resolver, mode: "onChange", defaultValues });
  const { register, handleSubmit, getValues, trigger, watch } = form;
  const { errors } = form.formState;
  // The frame decides what to show (its own entries, with server issues), so the hook supplies the
  // required state and the status region. The rules are read from a snapshot that follows `version`.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the live rules change in place
  const snapshot = useMemo(() => [...rules.rules], [rules, version]);
  const a11y = useValidonceA11y(snapshot, form, { labels: LABELS, required });
  const values = watch();

  // biome-ignore lint/correctness/useExhaustiveDependencies: the live rules change in place
  useEffect(() => {
    reportIssues("client", clientIssues(rules, values));
  }, [rules, values, version]);

  // New rules: re-check what is in the form now (the values stay), as far as it was checked before.
  const seen = useRef({ submitted, touched });
  seen.current = { submitted, touched };
  useEffect(
    () =>
      rules.subscribe(() => {
        setVersion((v) => v + 1);
        const { submitted: all, touched: some } = seen.current;
        if (all) void trigger();
        else if (some.size > 0) void trigger([...some] as Field[]);
      }),
    [rules, trigger],
  );

  useEffect(() => {
    onSet(setSkipClient);
  }, []);

  async function post(v: FormValues) {
    setSaved(false);
    setSubmitted(true);
    const res = await submitContact(params.api, v, rules);
    setServer(res.issues);
    setSaved(res.ok);
  }

  const entries = entriesByField({
    rules,
    values,
    primary: Object.fromEntries(FIELDS.map((f) => [f, errors[f]?.message])) as Partial<
      Record<Field, string>
    >,
    touched,
    submitted,
    server,
  });

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    if (skipClient) {
      e.preventDefault();
      void post(getValues());
      return;
    }
    setSubmitted(true);
    // Post what the inputs hold (the resolver's output has null for empty fields).
    void handleSubmit(() => post(getValues()))(e);
  }

  const reg = (name: Field) =>
    register(name, {
      ...deps(name),
      onChange: () => {
        setTouched((t) => touch(t, name, rules));
        setServer([]);
        setSaved(false);
      },
    });
  const attrs = (name: Field) => {
    const shown = entries[name].length > 0;
    return {
      ...a11y.field(name),
      "aria-invalid": shown ? ("true" as const) : undefined,
      "aria-describedby": shown ? a11y.state(name).errorId : undefined,
      "data-testid": `field-${name}`,
    };
  };

  const field = (name: Field, type = "text") => (
    <div className="field">
      <label>
        {LABELS[name]}
        <input type={type} {...attrs(name)} {...reg(name)} />
      </label>
      <Errors name={name} entries={entries[name]} a11y={a11y} />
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
        <label>
          {LABELS.country}
          <select {...attrs("country")} {...reg("country")}>
            {COUNTRIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <Errors name="country" entries={entries.country} a11y={a11y} />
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
      <div {...a11y.status.props} style={visuallyHiddenStyle} data-testid="announcer">
        {a11y.status.text}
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
        announceReady("react");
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
