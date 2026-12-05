// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// The Contact form's logic, kept out of the components so Jest can test it without a device:
// the Zod schema, the message catalog, loading the rules, and sending the form.

import {
  isStaleRules,
  type LiveRules,
  liveRules,
  type RuleSet,
  recoverStaleRules,
  rulesHeader,
} from "validonce";
import type { Catalog } from "validonce/messages";
import { rulesFromOpenApi } from "validonce/openapi";
import {
  fieldErrorsFromIssues,
  issuesFromResponse,
} from "validonce/server-errors";
import { isoDate, withRules } from "validonce/zod";
import { z } from "zod";
import bundled from "./rules.fallback.json";

/** The playground's FastAPI backend. Set EXPO_PUBLIC_VALIDONCE_API to use another one. */
export const DEFAULT_API = "https://play-fastapi.metatoy.com";
export const OPENAPI_PATH = "/openapi.json";

/** Rule message keys from examples/CONTRACT.md. */
export const messages: Catalog = {
  "rules.contact_email_or_phone": "Enter an email or a phone number",
  "rules.address_all_or_none": "Fill in street, city and postal code together",
  "rules.postal_code_required_us": "Postal code is required in the US",
  "rules.postal_code_required_us_ca":
    "Postal code is required in the US and Canada",
  "rules.available_to_after_from":
    "Available to must be on or after available from",
};

export const countries = ["US", "CA", "GB", "other"] as const;

/** Field rules only. The cross-field rules come from the server. */
export const baseSchema = z.object({
  email: z.email("Enter a valid email").nullable(),
  phone: z
    .string()
    .regex(/^\+?[0-9 ()-]{7,20}$/, "Enter a valid phone number")
    .nullable(),
  street: z.string().nullable(),
  city: z.string().nullable(),
  postalCode: z.string().nullable(),
  country: z.enum(countries, "Choose a country"),
  availableFrom: isoDate({ message: "Use YYYY-MM-DD" }).nullable(),
  availableTo: isoDate({ message: "Use YYYY-MM-DD" }).nullable(),
});

export type ContactValues = z.input<typeof baseSchema>;
export type Field = keyof ContactValues;
export const fields = Object.keys(baseSchema.shape) as Field[];

export const emptyContact: ContactValues = {
  email: null,
  phone: null,
  street: null,
  city: null,
  postalCode: null,
  country: "US",
  availableFrom: null,
  availableTo: null,
};

/** A blank text input means "no value": the nullable fields need null, not "". */
export function blankToNull(text: string): string | null {
  return text.trim() === "" ? null : text;
}

/** The rules shipped with the app (scripts/fetch-rules.mjs writes them at build time). */
export const bundledRules = bundled as RuleSet;

export interface LoadedRules {
  live: LiveRules;
  /** "server" when the OpenAPI document answered, "bundled" when the app fell back. */
  source: "server" | "bundled";
}

/**
 * The Contact rules from the server's OpenAPI document, or the bundled copy when the device is
 * offline or the document has none. Either way the form works; the server checks again on submit.
 */
export async function loadRules(
  api: string,
  doFetch: typeof fetch = fetch,
): Promise<LoadedRules> {
  try {
    const res = await doFetch(`${api}${OPENAPI_PATH}`);
    if (!res.ok) throw new Error(`GET ${OPENAPI_PATH} answered ${res.status}`);
    const rules = rulesFromOpenApi(await res.json(), "Contact");
    if (!rules) throw new Error("no x-validonce rules for Contact");
    return { live: liveRules(rules, { schema: "Contact" }), source: "server" };
  } catch {
    return {
      live: liveRules(bundledRules, { schema: "Contact" }),
      source: "bundled",
    };
  }
}

/** The form's schema: field rules plus the live cross-field rules, read on every validation. */
export function contactSchema(live: LiveRules) {
  return withRules(baseSchema, live, { messages });
}

export type SubmitResult =
  | { kind: "saved" }
  | { kind: "errors"; errors: Record<string, string> }
  | { kind: "stale"; changed: boolean }
  | { kind: "failed"; message: string };

/**
 * POST the contact with the Validonce-Rules header. A 422 becomes field errors. A stale-rules 412
 * replaces the live rules (the form re-checks what the user typed; nothing is lost). Resubmitting is
 * left to the user.
 */
export async function submitContact(
  values: ContactValues,
  live: LiveRules,
  options: { api: string; route?: string; fetch?: typeof fetch },
): Promise<SubmitResult> {
  const doFetch = options.fetch ?? fetch;
  let res: Response;
  try {
    res = await doFetch(`${options.api}${options.route ?? "/contacts"}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...rulesHeader(live) },
      body: JSON.stringify(values),
    });
  } catch (e) {
    return { kind: "failed", message: `Network error: ${String(e)}` };
  }
  if (res.ok) return { kind: "saved" };
  const body: unknown = await res.json().catch(() => null);
  if (isStaleRules(res.status, body)) {
    const changed = await recoverStaleRules(live, body, {
      openapi: `${options.api}${OPENAPI_PATH}`,
      fetch: doFetch,
    });
    return { kind: "stale", changed };
  }
  const errors = fieldErrorsFromIssues(
    issuesFromResponse(body),
    messages,
    live.rules,
  );
  if (Object.keys(errors).length === 0)
    return { kind: "failed", message: `The server answered ${res.status}` };
  return { kind: "errors", errors };
}
