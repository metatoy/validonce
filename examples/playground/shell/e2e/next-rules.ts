// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// The stub backends' "Simulate a rule change" routes (examples/CONTRACT.md "ContactNext"), shared by
// the shell spec and the frames spec. Built from validonce's own server helpers, so the 422, the
// status header and the 412 have the shapes the real backends send.

import { checkRules, evaluate, ruleSetHash, rulesStatusValue, staleRulesProblem } from "validonce";

export const CONTACT_RULES = {
  version: 1,
  rules: [
    {
      id: "Contact.at_least_one_of.email",
      kind: "at_least_one_of",
      fields: ["email", "phone"],
      message: { key: "rules.contact_email_or_phone" },
    },
    {
      id: "Contact.all_or_none.street",
      kind: "all_or_none",
      fields: ["street", "city", "postalCode"],
      message: { key: "rules.address_all_or_none" },
    },
    {
      id: "Contact.required_when.postalCode",
      kind: "required_when",
      field: "postalCode",
      when: { eq: { field: "country", value: "US" } },
      message: { key: "rules.postal_code_required_us" },
    },
    {
      id: "Contact.compare.availableTo",
      kind: "compare",
      left: { field: "availableTo" },
      op: "ge",
      right: { field: "availableFrom" },
      type: "date",
      message: { key: "rules.available_to_after_from" },
    },
  ],
};

/** ContactNext: rule 3 now covers Canada. */
export const NEXT_RULES = {
  version: 1,
  rules: CONTACT_RULES.rules.map((r) =>
    r.id === "Contact.required_when.postalCode"
      ? {
          ...r,
          when: { in: { field: "country", values: ["US", "CA"] } },
          message: { key: "rules.postal_code_required_us_ca" },
        }
      : r,
  ),
};

export const CONTACT_HASH = ruleSetHash(CONTACT_RULES);
export const NEXT_HASH = ruleSetHash(NEXT_RULES);

export const OPENAPI = {
  openapi: "3.1.0",
  info: { title: "stub", version: "1" },
  paths: {},
  components: {
    schemas: {
      Contact: { type: "object", "x-validonce": CONTACT_RULES },
      ContactNext: { type: "object", "x-validonce": NEXT_RULES },
    },
  },
};

export const EXPOSE = "Validonce-Rules-Status, Validonce-Rules-Current";
export const ALLOW = "content-type, validonce-rules";

export interface StubAnswer {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

/**
 * `POST /contacts/next/report` and `/contacts/next/enforce`, or undefined for any other path. Report:
 * check with the next rules (422 or 200) and flag an old hash. Enforce: an old hash gets a 412 with
 * the rules; a current one is checked like report.
 */
export function nextRoute(
  path: string,
  rulesHeader: string | undefined,
  body: unknown,
): StubAnswer | undefined {
  const mode = path.endsWith("/contacts/next/report")
    ? "report"
    : path.endsWith("/contacts/next/enforce")
      ? "enforce"
      : undefined;
  if (!mode) return undefined;
  const headers: Record<string, string> = { "Validonce-Rules-Current": `:${NEXT_HASH.slice(7)}:` };
  const check = checkRules(rulesHeader, NEXT_HASH);
  if (check.outcome === "stale") {
    if (mode === "enforce") {
      return {
        status: 412,
        headers: { ...headers, "content-type": "application/problem+json" },
        body: staleRulesProblem(check, { rules: NEXT_RULES }),
      };
    }
    headers["Validonce-Rules-Status"] = rulesStatusValue(NEXT_HASH);
  }
  const issues = evaluate(NEXT_RULES.rules as never, (body ?? {}) as Record<string, unknown>, {
    side: "server",
  });
  if (issues.length > 0) {
    return {
      status: 422,
      headers: { ...headers, "content-type": "application/problem+json" },
      body: { type: "about:blank", title: "Validation failed", status: 422, validonce: issues },
    };
  }
  return { status: 200, headers: { ...headers, "content-type": "application/json" }, body: { ok: true } };
}
