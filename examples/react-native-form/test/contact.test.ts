// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { zodResolver } from "@hookform/resolvers/zod";
import { ruleSetHash } from "validonce";
import { registerDeps } from "validonce/react-hook-form";
import {
  bundledRules,
  type ContactValues,
  contactSchema,
  emptyContact,
  type Field,
  loadRules,
  submitContact,
} from "../src/contact";

const API = "https://api.example.test";

// ContactNext from examples/CONTRACT.md: rule 3 also covers Canada.
const nextRules = {
  version: 1,
  rules: bundledRules.rules.map((r) =>
    r.id === "Contact.required_when.postalCode"
      ? {
          ...r,
          when: { in: { field: "country", values: ["US", "CA"] } },
          message: { key: "rules.postal_code_required_us_ca" },
        }
      : r,
  ),
};

function json(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => body,
  } as unknown as Response;
}

function docWith(rules: unknown) {
  return { components: { schemas: { Contact: { "x-validonce": rules } } } };
}

async function errorsFor(
  values: Partial<ContactValues>,
  rules = bundledRules,
): Promise<Record<string, string>> {
  const { live } = await loadRules(API, async () => json(200, docWith(rules)));
  const resolve = zodResolver(contactSchema(live));
  const result = await resolve({ ...emptyContact, ...values }, undefined, {
    fields: {},
    shouldUseNativeValidation: false,
  });
  return Object.fromEntries(
    Object.entries(result.errors).map(([k, v]) => [k, String(v?.message)]),
  );
}

describe("bundled rules", () => {
  it("match the Contact contract", () => {
    expect(bundledRules.rules.map((r) => r.id)).toEqual([
      "Contact.at_least_one_of.email",
      "Contact.all_or_none.street",
      "Contact.required_when.postalCode",
      "Contact.compare.availableTo",
    ]);
  });
});

describe("the form blocks the same cases as the web playground", () => {
  it("needs an email or a phone", async () => {
    expect(await errorsFor({})).toEqual({
      email: "Enter an email or a phone number",
      postalCode: "Postal code is required in the US",
    });
  });

  it("accepts a phone alone outside the US", async () => {
    expect(await errorsFor({ phone: "+1 555 0100", country: "GB" })).toEqual(
      {},
    );
  });

  it("wants street, city and postal code together", async () => {
    expect(
      await errorsFor({ email: "a@example.test", street: "1 Main St", country: "GB" }),
    ).toEqual({ street: "Fill in street, city and postal code together" });
  });

  it("compares the dates", async () => {
    expect(
      await errorsFor({
        email: "a@example.test",
        country: "other",
        availableFrom: "2026-05-02",
        availableTo: "2026-05-01",
      }),
    ).toEqual({ availableTo: "Available to must be on or after available from" });
  });

  it("keeps the field rules", async () => {
    expect(
      await errorsFor({ email: "not-an-email", country: "GB", availableFrom: "0000-01-01" }),
    ).toEqual({ email: "Enter a valid email", availableFrom: "Use YYYY-MM-DD" });
  });
});

describe("loadRules", () => {
  it("reads the rules from the OpenAPI document", async () => {
    const loaded = await loadRules(API, async () => json(200, docWith(nextRules)));
    expect(loaded.source).toBe("server");
    expect(loaded.live.hash).toBe(ruleSetHash(nextRules));
  });

  it("falls back to the bundled rules when offline", async () => {
    const loaded = await loadRules(API, async () => {
      throw new TypeError("Network request failed");
    });
    expect(loaded.source).toBe("bundled");
    expect(loaded.live.hash).toBe(ruleSetHash(bundledRules));
  });
});

describe("registerDeps", () => {
  it("re-checks postal code when the country changes", async () => {
    const { live } = await loadRules(API, async () => json(200, docWith(bundledRules)));
    const deps = registerDeps<Field>(live);
    expect(deps("country")).toEqual({ deps: ["postalCode"] });
    expect(deps("availableFrom")).toEqual({ deps: ["availableTo"] });
  });
});

describe("submitContact", () => {
  const values: ContactValues = { ...emptyContact, email: "a@example.test", country: "CA" };

  it("sends the Validonce-Rules header", async () => {
    const { live } = await loadRules(API, async () => json(200, docWith(bundledRules)));
    const fetchMock = jest.fn(async () => json(200, { ok: true }));
    const result = await submitContact(values, live, { api: API, fetch: fetchMock });
    expect(result).toEqual({ kind: "saved" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${API}/contacts`);
    const b64 = live.hash.slice("sha256-".length);
    expect((init.headers as Record<string, string>)["Validonce-Rules"]).toBe(`:${b64}:`);
  });

  it("maps a FastAPI 422 to field errors", async () => {
    const { live } = await loadRules(API, async () => json(200, docWith(bundledRules)));
    const body = {
      detail: [
        {
          type: "validonce.required_when",
          loc: ["body", "postalCode"],
          msg: "rules.postal_code_required_us",
          ctx: {
            ruleId: "Contact.required_when.postalCode",
            key: "rules.postal_code_required_us",
            params: {},
          },
        },
      ],
    };
    const result = await submitContact(values, live, {
      api: API,
      fetch: async () => json(422, body),
    });
    expect(result).toEqual({
      kind: "errors",
      errors: { postalCode: "Postal code is required in the US" },
    });
  });

  it("recovers from a stale-rules 412 and keeps the values", async () => {
    const { live } = await loadRules(API, async () => json(200, docWith(bundledRules)));
    const problem = {
      type: "https://schemas.metatoy.com/validonce/problems/stale-rules",
      title: "The rules this request was checked with are out of date.",
      status: 412,
      validonce: { current: ruleSetHash(nextRules), submitted: [live.hash] },
      rules: nextRules,
    };
    let rechecked = 0;
    live.subscribe(() => rechecked++);
    const result = await submitContact(values, live, {
      api: API,
      route: "/contacts/next/enforce",
      fetch: async () => json(412, problem),
    });
    expect(result).toEqual({ kind: "stale", changed: true });
    expect(rechecked).toBe(1);
    expect(live.hash).toBe(ruleSetHash(nextRules));
    // The same values now fail the new rule; the form shows it without losing input.
    const resolve = zodResolver(contactSchema(live));
    const after = await resolve(values, undefined, { fields: {}, shouldUseNativeValidation: false });
    expect(after.errors.postalCode?.message).toBe("Postal code is required in the US and Canada");
  });
});
