// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// What the five playground frames (React, TanStack Form, Angular, Vue, plain DOM) share: the Contact message
// catalog, the URL parameters, the postMessage bridge to the shell, the request helper and the
// "one error per field, +1 more" view model. Each frame keeps its own form code.

import {
  evaluate,
  type Issue,
  type LiveRules,
  liveRules,
  RULES_CURRENT_HEADER,
  RULES_HEADER,
  RULES_STATUS_HEADER,
  type Rule,
  type RuleSet,
  recoverStaleRules,
  rulesFromDocument,
  rulesHeader,
} from "validonce";
import { dependentFields } from "validonce/deps";
import { type Catalog, formatMessage } from "validonce/messages";
import { issuesFromResponse, isStaleRules } from "validonce/server-errors";
import { z } from "zod";

export type Framework = "react" | "tanstack" | "angular" | "vue" | "dom";

/** The Contact fields, in form order. */
export const FIELDS = [
  "email",
  "phone",
  "street",
  "city",
  "postalCode",
  "country",
  "availableFrom",
  "availableTo",
] as const;
export type Field = (typeof FIELDS)[number];

export const LABELS: Record<Field, string> = {
  email: "Email",
  phone: "Phone",
  street: "Street",
  city: "City",
  postalCode: "Postal code",
  country: "Country",
  availableFrom: "Available from",
  availableTo: "Available to",
};

export const COUNTRIES = [
  { value: "US", label: "United States" },
  { value: "CA", label: "Canada" },
  { value: "GB", label: "United Kingdom" },
  { value: "other", label: "Other" },
] as const;

/** The frontends' message catalog (examples/CONTRACT.md). */
export const messages: Catalog = {
  "rules.contact_email_or_phone": "Enter an email or a phone number",
  "rules.address_all_or_none": "Fill in street, city and postal code together",
  "rules.postal_code_required_us": "Postal code is required in the US",
  "rules.postal_code_required_us_ca": "Postal code is required in the US and Canada",
  "rules.available_to_after_from": "Available to must be on or after available from",
};

/** The form's values as strings (inputs give "" for empty). */
export type FormValues = Record<Field, string>;

export const defaultValues: FormValues = {
  email: "",
  phone: "",
  street: "",
  city: "",
  postalCode: "",
  country: "US",
  availableFrom: "",
  availableTo: "",
};

/** The Contact body on the wire: empty text becomes null. */
export function toBody(values: FormValues): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const f of FIELDS) {
    // A schema's parsed output already has null for empty fields; take those as they are.
    const raw: unknown = values[f];
    const v = typeof raw === "string" ? raw.trim() : "";
    out[f] = f === "country" ? String(raw) : v === "" ? null : v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Field rules (standard JSON Schema in the contract): email format, phone pattern.
// ---------------------------------------------------------------------------

export const PHONE_PATTERN = /^\+?[0-9 ()-]{7,20}$/;
export const EMAIL_MESSAGE = "Enter a valid email";
export const PHONE_MESSAGE = "Enter a valid phone number";

/** The Zod object for the field rules; `withRules` adds the cross-field rules on top. */
export const baseSchema = z.object({
  email: z.string().email(EMAIL_MESSAGE).nullable(),
  phone: z.string().regex(PHONE_PATTERN, PHONE_MESSAGE).nullable(),
  street: z.string().nullable(),
  city: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.enum(["US", "CA", "GB", "other"]),
  availableFrom: z.string().nullable(),
  availableTo: z.string().nullable(),
});

/** Field-rule messages, for frames whose library has no schema (the plain DOM frame). */
export function fieldRuleMessages(values: FormValues): Partial<Record<Field, string[]>> {
  const out: Partial<Record<Field, string[]>> = {};
  const body = toBody(values);
  const email = body.email;
  if (email !== null && email !== undefined && !baseSchema.shape.email.safeParse(email).success) {
    out.email = [EMAIL_MESSAGE];
  }
  const phone = body.phone;
  if (phone !== null && phone !== undefined && !PHONE_PATTERN.test(phone)) {
    out.phone = [PHONE_MESSAGE];
  }
  return out;
}

// ---------------------------------------------------------------------------
// URL parameters
// ---------------------------------------------------------------------------

export interface FrameParams {
  /** Backend base URL, no trailing slash. */
  api: string;
  /** Path of the backend's OpenAPI document. */
  openapi: string;
  /** The component schema holding `x-validonce`. */
  schema: string;
  /** URL of a Kubernetes CRD manifest, read instead of the OpenAPI document (`?crd=`). */
  crd?: string;
  theme: "light" | "dark";
}

export function readParams(search: string = window.location.search): FrameParams {
  const p = new URLSearchParams(search);
  const api = (p.get("api") ?? "http://localhost:5080").replace(/\/$/, "");
  return {
    api,
    openapi: p.get("openapi") ?? "/openapi.json",
    schema: p.get("schema") ?? "Contact",
    crd: p.get("crd") ?? undefined,
    theme: p.get("theme") === "dark" ? "dark" : "light",
  };
}

export function applyTheme(theme: "light" | "dark"): void {
  document.documentElement.dataset.theme = theme;
}

// ---------------------------------------------------------------------------
// postMessage bridge to the shell (window.parent). Target origin "*": the shell checks origin.
// ---------------------------------------------------------------------------

export interface RequestRecord {
  method: string;
  url: string;
  status: number;
  body: unknown;
  ms: number;
  /** The validonce request header sent (`Validonce-Rules`). */
  requestHeaders: Record<string, string>;
  /** The validonce response headers received (`Validonce-Rules-Status`, `Validonce-Rules-Current`). */
  responseHeaders: Record<string, string>;
}

function send(message: Record<string, unknown>): void {
  try {
    window.parent.postMessage(message, "*");
  } catch (e) {
    console.warn("postMessage failed", e);
  }
}

export function announceReady(framework: Framework): void {
  installShellBridge();
  send({ type: "validonce:ready", framework });
  announceRules();
}

// ---------------------------------------------------------------------------
// What the shell controls without touching the form code: embedded mode (`?embedded=1` hides the
// frame's own "Skip browser checks", the shell's toggle is the only one), the theme (live, so the form
// keeps its state) and the numbered markers on server errors.
// ---------------------------------------------------------------------------

let markers: Record<string, number> = {};
let bridgeInstalled = false;

/** Put the shell's number on each field whose first error is a server error (a data attribute the CSS draws). */
function paintMarkers(): void {
  for (const el of document.querySelectorAll<HTMLElement>('[data-testid^="error-"]')) {
    const m = /^error-([A-Za-z]+)$/.exec(el.dataset.testid ?? "");
    const field = m?.[1];
    const badge = field ? document.querySelector<HTMLElement>(`[data-testid="badge-server-${field}"]`) : null;
    const n = field ? markers[field] : undefined;
    if (n && badge && !badge.hidden && el.textContent) el.dataset.marker = String(n);
    else delete el.dataset.marker;
  }
}

function installShellBridge(): void {
  if (bridgeInstalled) return;
  bridgeInstalled = true;
  if (new URLSearchParams(window.location.search).get("embedded") === "1") {
    document.documentElement.classList.add("embedded");
  }
  window.addEventListener("message", (e: MessageEvent) => {
    if (e.source !== window.parent) return;
    const d: unknown = e.data;
    if (typeof d !== "object" || d === null) return;
    const m = d as { type?: unknown; theme?: unknown; byField?: unknown; route?: unknown };
    if (m.type === "validonce:set" && (m.theme === "light" || m.theme === "dark")) {
      applyTheme(m.theme);
    } else if (m.type === "validonce:set" && typeof m.route === "string") {
      if ((ROUTES as readonly string[]).includes(m.route)) route = m.route as Route;
    } else if (m.type === "validonce:update-rules") {
      void updateRules();
    } else if (m.type === "validonce:reset-rules" && held) {
      reason = "reset";
      try {
        held.live.replace(held.initial);
      } finally {
        reason = "load";
      }
    } else if (m.type === "validonce:markers" && typeof m.byField === "object" && m.byField !== null) {
      markers = {};
      for (const [field, n] of Object.entries(m.byField)) {
        if (typeof n === "number") markers[field] = n;
      }
      paintMarkers();
    }
  });
  // Frameworks re-render error lines; repaint whenever the DOM changes.
  new MutationObserver(paintMarkers).observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["hidden"],
  });
  // The next edit clears the numbers.
  const clear = () => {
    if (Object.keys(markers).length === 0) return;
    markers = {};
    paintMarkers();
  };
  document.addEventListener("input", clear);
  document.addEventListener("change", clear);
}

const lastIssues: Record<string, string> = {};

/** Tell the shell the current issues; repeats of the same list are not re-sent. */
export function reportIssues(source: "client" | "server", issues: readonly Issue[]): void {
  const key = JSON.stringify(issues);
  if (lastIssues[source] === key) return;
  lastIssues[source] = key;
  send({ type: "validonce:issues", source, issues });
}

export function reportRequest(record: RequestRecord): void {
  send({ type: "validonce:request", ...record });
}

/** Listen for `{type:"validonce:set", skipClient}` from the shell. */
export function onSet(handler: (skipClient: boolean) => void): void {
  window.addEventListener("message", (e: MessageEvent) => {
    const d: unknown = e.data;
    if (typeof d !== "object" || d === null) return;
    const m = d as { type?: unknown; skipClient?: unknown };
    if (m.type === "validonce:set" && typeof m.skipClient === "boolean") {
      handler(m.skipClient);
    }
  });
}

// ---------------------------------------------------------------------------
// Loading rules and submitting
// ---------------------------------------------------------------------------

export async function fetchOpenApi(params: FrameParams): Promise<unknown> {
  if (params.crd) return fetchCrd(params.crd, params.schema);
  const res = await fetch(`${params.api}${params.openapi}`);
  if (!res.ok) throw new Error(`OpenAPI document: HTTP ${res.status}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// Live rules and "Simulate a rule change" (examples/CONTRACT.md "ContactNext")
// ---------------------------------------------------------------------------

/** Where a submit goes: the real route, or a demo route whose server has the next rules. */
export const ROUTES = ["/contacts", "/contacts/next/report", "/contacts/next/enforce"] as const;
export type Route = (typeof ROUTES)[number];
let route: Route = "/contacts";

/** The component schema with the next version of the Contact rules. */
export const NEXT_SCHEMA = "ContactNext";

/** Why the frame's rules changed, as told to the shell. */
export type RulesReason = "load" | "recovered" | "updated" | "reset";

interface Held {
  live: LiveRules;
  initial: RuleSet;
  params: FrameParams;
}
let held: Held | undefined;
let reason: RulesReason = "load";

function announceRules(): void {
  if (!held) return;
  send({ type: "validonce:rules", hash: held.live.hash, rules: held.live.ruleSet, reason });
}

/**
 * The frame's rules, held so they can be swapped while the form is open (after a stale-rules 412,
 * or when the shell asks). Each frame passes this to its form library and re-validates on
 * `subscribe`. The shell hears the new hash after every swap.
 */
export function holdRules(ruleSet: RuleSet, params: FrameParams): LiveRules {
  const live = liveRules(ruleSet, { schema: params.schema });
  held = { live, initial: ruleSet, params };
  live.subscribe(() => announceRules());
  return live;
}

/** Swap in the next rules from the backend's OpenAPI document (the shell's "Update this tab's rules"). */
async function replaceFromNext(why: RulesReason): Promise<boolean> {
  if (!held) return false;
  const res = await fetch(`${held.params.api}${held.params.openapi}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`OpenAPI document: HTTP ${res.status}`);
  const next = rulesFromDocument(await res.json(), NEXT_SCHEMA);
  if (!next) throw new Error(`no x-validonce rules for ${NEXT_SCHEMA}`);
  reason = why;
  try {
    return held.live.replace(next);
  } finally {
    reason = "load";
  }
}

async function updateRules(): Promise<void> {
  try {
    await replaceFromNext("updated");
  } catch (e) {
    console.warn("could not update the rules", e);
    send({ type: "validonce:rules-error", message: String(e) });
  }
}

export interface SubmitResult {
  ok: boolean;
  status: number;
  /** Server issues from a 422, in the order the server sent them. */
  issues: Issue[];
  /** The server said the rules this request was checked with are out of date (report mode). */
  stale: boolean;
  /** A stale-rules 412 came back and the frame now holds the server's rules. */
  recovered: boolean;
}

/**
 * POST the contact (to /contacts, or the demo route the shell picked) with the `Validonce-Rules`
 * header for the rules the frame holds. Reports the request to the shell and reads the server's
 * issues. On a stale-rules 412 the frame takes the server's rules (from the 412 body, else from the
 * OpenAPI document); the form's values are not touched, and the submit is not retried.
 */
export async function submitContact(
  api: string,
  values: FormValues,
  live: LiveRules,
): Promise<SubmitResult> {
  const url = `${api}${route}`;
  const requestHeaders = rulesHeader(live);
  const responseHeaders: Record<string, string> = {};
  const started = performance.now();
  let status = 0;
  let body: unknown = null;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...requestHeaders },
      body: JSON.stringify(toBody(values)),
    });
    status = res.status;
    for (const name of [RULES_STATUS_HEADER, RULES_CURRENT_HEADER]) {
      const v = res.headers.get(name);
      if (v !== null) responseHeaders[name] = v;
    }
    body = await res.json().catch(() => null);
  } catch (e) {
    body = { error: String(e) };
  }
  reportRequest({
    method: "POST",
    url,
    status,
    body,
    ms: Math.round(performance.now() - started),
    requestHeaders,
    responseHeaders,
  });
  const issues = status === 422 ? issuesFromResponse(body) : [];
  reportIssues("server", issues);
  const stale = /^\s*stale\b/.test(responseHeaders[RULES_STATUS_HEADER] ?? "");
  let recovered = false;
  if (isStaleRules(status, body)) {
    try {
      reason = "recovered";
      recovered = await recoverStaleRules(live, body);
    } catch (_e) {
      // The 412 carried no rules: read the next rules from the OpenAPI document instead.
      recovered = await replaceFromNext("recovered").catch((e: unknown) => {
        console.warn("could not recover the rules", e);
        return false;
      });
    } finally {
      reason = "load";
    }
  }
  return { ok: status >= 200 && status < 300, status, issues, stale, recovered };
}

// ---------------------------------------------------------------------------
// The error view model: one error per field, "+1 more" for the rest
// ---------------------------------------------------------------------------

export interface Entry {
  text: string;
  /** True when the server sent this error. */
  server: boolean;
}

type RulesLike = readonly Rule[] | { readonly rules: readonly Rule[] };

function ruleList(rules: RulesLike): readonly Rule[] {
  return Array.isArray(rules)
    ? (rules as readonly Rule[])
    : (rules as { rules: readonly Rule[] }).rules;
}

/** Every client-side rule issue for the values (the cross-field rules only). */
export function clientIssues(rules: RulesLike, values: FormValues): Issue[] {
  return evaluate(ruleList(rules), toBody(values), { side: "client" });
}

/** Mark a field and the fields whose rules read it as touched (so their errors show). */
export function touch(touched: Set<string>, field: string, rules: RulesLike): Set<string> {
  const next = new Set(touched);
  next.add(field);
  for (const dep of dependentFields(rules)[field] ?? []) next.add(dep);
  // An all-or-none group is one address: editing one part shows the errors of all of it.
  for (const rule of ruleList(rules)) {
    const group = (rule as { kind: string; fields?: string[] }).fields;
    if (rule.kind === "all_or_none" && group?.includes(field)) {
      for (const f of group) next.add(f);
    }
  }
  return next;
}

export interface ViewState {
  rules: RulesLike;
  values: FormValues;
  /** The form library's own message per field (first error), when it has one. */
  primary: Partial<Record<Field, string | undefined>>;
  touched: ReadonlySet<string>;
  submitted: boolean;
  server: readonly Issue[];
  /** Field-rule messages computed here, for frames without a schema library. */
  extra?: Partial<Record<Field, string[]>>;
}

/**
 * The errors to show per field. The library's own message comes first; further messages for
 * the same field (other rules, field rules, server issues) follow, without repeats. Server
 * issues show whether or not the field was touched.
 */
export function entriesByField(s: ViewState): Record<Field, Entry[]> {
  const issues = clientIssues(s.rules, s.values);
  const out = {} as Record<Field, Entry[]>;
  for (const f of FIELDS) {
    const list: Entry[] = [];
    const add = (text: string | undefined, server: boolean) => {
      if (!text) return;
      const have = list.find((e) => e.text === text);
      if (have) {
        have.server = have.server || server;
      } else {
        list.push({ text, server });
      }
    };
    for (const issue of s.server) {
      if (issue.path.join(".") === f) add(formatMessage(issue, messages, ruleList(s.rules)), true);
    }
    if (s.submitted || s.touched.has(f) || s.primary[f]) {
      add(s.primary[f], false);
      for (const t of s.extra?.[f] ?? []) add(t, false);
      for (const issue of issues) {
        if (issue.path.join(".") === f)
          add(formatMessage(issue, messages, ruleList(s.rules)), false);
      }
    }
    out[f] = list;
  }
  return out;
}

/**
 * `?crd=`: fetch a Kubernetes CRD, translate its CEL with `translateCrd`, and return an OpenAPI-shaped
 * document, so the frames read the rules the same way as from a backend. The CRD's messages join the
 * catalog (the translated rules use `k8s.<Kind>.<n>` keys).
 */
async function fetchCrd(url: string, schema: string): Promise<unknown> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`CRD: HTTP ${res.status}`);
  const { translateCrd } = await import("validonce/kubernetes");
  const version = Object.values(translateCrd(await res.json()).versions)[0];
  if (!version) throw new Error("the CRD has no versions");
  Object.assign(messages, version.catalog);
  return { openapi: "3.1.0", components: { schemas: { [schema]: version.schema } } };
}
