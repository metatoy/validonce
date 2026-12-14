// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { describe, expect, it } from "vitest";
import {
  createRequiredTracker,
  errorId,
  errorProps,
  fieldA11y,
  requiredAnnouncement,
  requiredChanges,
  requiredNow,
  revealed,
  ruleControlledFields,
  statusProps,
} from "../src/a11y";
import type { Rule } from "../src/index";

const rules: Rule[] = [
  {
    id: "company_on_pro",
    kind: "required_when",
    field: "company",
    when: { eq: { field: "plan", value: "pro" } },
    message: { key: "rules.company_on_pro" },
  },
  {
    id: "address",
    kind: "all_or_none",
    fields: ["street", "city"],
    message: { key: "rules.address" },
  },
  {
    id: "tax",
    kind: "required_when",
    field: "tax_id",
    when: { eq: { field: "plan", value: "pro" } },
    message: { key: "rules.tax" },
    server_only: true,
  },
];

describe("fieldA11y", () => {
  it("returns nothing for a valid, optional field", () => {
    expect(
      fieldA11y({ invalid: false, required: false, errorId: "e-x" }),
    ).toEqual({});
  });

  it("marks a required field, with a styling hook", () => {
    expect(
      fieldA11y({ invalid: false, required: true, errorId: "e-x" }),
    ).toEqual({ "aria-required": "true", "data-validonce-required": "" });
  });

  it("ties an invalid field to its error element", () => {
    expect(
      fieldA11y({ invalid: true, required: true, errorId: "e-x" }),
    ).toEqual({
      "aria-invalid": "true",
      "aria-required": "true",
      "aria-describedby": "e-x",
      "data-validonce-required": "",
    });
  });

  it("names the error element only while invalid, unless asked to always", () => {
    const valid = { invalid: false, required: false, errorId: "e-x" };
    expect(fieldA11y(valid)["aria-describedby"]).toBeUndefined();
    expect(fieldA11y(valid, { describe: "always" })).toEqual({
      "aria-describedby": "e-x",
    });
  });
});

describe("ids and element attributes", () => {
  it("makes an id-safe error id", () => {
    expect(errorId("company")).toBe("validonce-error-company");
    expect(errorId("billing.postal code", "err")).toBe(
      "err-billing-postal-code",
    );
  });

  it("makes the error element a polite live region", () => {
    expect(errorProps("validonce-error-company")).toEqual({
      id: "validonce-error-company",
      "aria-live": "polite",
    });
  });

  it("describes the status region", () => {
    expect(statusProps()).toEqual({
      role: "status",
      "aria-live": "polite",
      "aria-atomic": "true",
    });
  });
});

describe("revealed", () => {
  it("waits for blur or submit by default", () => {
    expect(revealed(undefined, {})).toBe(false);
    expect(revealed("blur", { touched: true })).toBe(true);
    expect(revealed("blur", { submitted: true })).toBe(true);
  });

  it("shows at once with reveal: input", () => {
    expect(revealed("input", {})).toBe(true);
  });
});

describe("required state on the client", () => {
  it("skips server-only rules and accepts a rule set", () => {
    expect(requiredNow(rules, { plan: "pro" }).required).toEqual(["company"]);
    expect(
      requiredNow({ rules }, { plan: "pro", city: "Leeds" }).required,
    ).toEqual(["city", "company", "street"]);
  });

  it("works out what changed", () => {
    expect(requiredChanges(["a", "b"], ["b", "c"])).toEqual({
      added: ["c"],
      removed: ["a"],
    });
  });

  it("writes the announcement with labels and a catalog", () => {
    expect(
      requiredAnnouncement(
        { added: ["company"], removed: ["vat"] },
        { labels: { company: "Company" } },
      ),
    ).toBe("Company is now required. vat is no longer required.");
    expect(
      requiredAnnouncement(
        { added: ["company"], removed: [] },
        {
          labels: (name) => (name === "company" ? "Firma" : undefined),
          messages: {
            "validonce.required_now": "{label} ist jetzt erforderlich.",
          },
        },
      ),
    ).toBe("Firma ist jetzt erforderlich.");
    expect(requiredAnnouncement({ added: [], removed: [] })).toBe("");
  });
});

describe("createRequiredTracker", () => {
  const labels = { company: "Company", street: "Street", city: "City" };

  it("announces nothing on the first update", () => {
    const tracker = createRequiredTracker(rules, { labels });
    expect(tracker.current()).toEqual({ required: [], groups: [] });
    const first = tracker.update({ plan: "pro" });
    expect(first.state.required).toEqual(["company"]);
    expect(first.announcement).toBe("");
  });

  it("announces a field another field made required, then released", () => {
    const tracker = createRequiredTracker(rules, { labels });
    tracker.update({ plan: "free" });
    expect(tracker.update({ plan: "pro" }, "plan").announcement).toBe(
      "Company is now required.",
    );
    expect(tracker.update({ plan: "pro" }, "plan").announcement).toBe("");
    expect(tracker.update({ plan: "free" }, "plan").announcement).toBe(
      "Company is no longer required.",
    );
  });

  it("leaves out the field the user is editing", () => {
    const tracker = createRequiredTracker(rules, { labels });
    tracker.update({});
    expect(tracker.update({ city: "Leeds" }, "city").announcement).toBe(
      "Street is now required.",
    );
  });

  it("stays quiet when announcements are off, and after new rules", () => {
    const quiet = createRequiredTracker(rules, { announceRequired: false });
    quiet.update({});
    expect(quiet.update({ plan: "pro" }).announcement).toBe("");
    expect(quiet.current().required).toEqual(["company"]);

    const tracker = createRequiredTracker(rules, { labels });
    tracker.update({ plan: "pro" });
    tracker.replaceRules([]);
    const after = tracker.update({ plan: "pro" });
    expect(after.state.required).toEqual([]);
    expect(after.announcement).toBe("");
  });
});

describe("always-required fields", () => {
  const labels = { company: "Company", email: "Email" };

  it("are in required from the start, sorted, with no duplicates", () => {
    const tracker = createRequiredTracker(rules, {
      required: ["plan", "email", "company"],
      labels,
    });
    expect(tracker.current().required).toEqual(["company", "email", "plan"]);
    const first = tracker.update({ plan: "pro" });
    expect(first.state.required).toEqual(["company", "email", "plan"]);
    expect(first.announcement).toBe("");
  });

  it("are never announced; a rule decides a field it controls even when listed", () => {
    const tracker = createRequiredTracker(rules, {
      required: ["company", "email"],
      labels,
    });
    expect(tracker.update({ plan: "free" }).state.required).toEqual(["email"]);
    // company is listed, but the company_on_pro rule decides it, so it is announced as a rule change.
    expect(tracker.update({ plan: "pro" }, "plan").announcement).toBe(
      "Company is now required.",
    );
    expect(tracker.update({ plan: "free" }, "plan").announcement).toBe(
      "Company is no longer required.",
    );
    expect(tracker.current().required).toEqual(["email"]);
  });

  it("still announce a rule-required field that is not always required", () => {
    const tracker = createRequiredTracker(rules, {
      required: ["email"],
      labels,
    });
    tracker.update({ plan: "free" });
    expect(tracker.update({ plan: "pro" }, "plan").announcement).toBe(
      "Company is now required.",
    );
  });
});

describe("always-required fields and rules", () => {
  it("never marks a rule-controlled field as always required", () => {
    const tracker = createRequiredTracker(rules, {
      required: ["email", "company"],
    });
    expect(tracker.update({ plan: "free" }).state.required).toEqual(["email"]);
    expect(tracker.update({ plan: "pro" }, "plan").state.required).toEqual([
      "company",
      "email",
    ]);
  });

  it("names the fields rules decide", () => {
    expect([...ruleControlledFields(rules)].sort()).toEqual([
      "city",
      "company",
      "street",
      "tax_id",
    ]);
  });
});
