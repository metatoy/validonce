// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// withRules + Zod 4 under Hermes, with and without Zod's `new Function` fast path. Also covers the other subpaths a React Native form imports.

import { z } from "zod";
import { liveRules, rulesHeader } from "../../src/index";
import { formatMessage } from "../../src/messages";
import { rulesFromOpenApi } from "../../src/openapi";
import { registerDeps } from "../../src/react-hook-form";
import {
  fieldErrorsFromIssues,
  issuesFromResponse,
} from "../../src/server-errors";
import { isoDate, withRules } from "../../src/zod";
import { Tally } from "./shared";

declare const __JITLESS__: boolean;

// The jitless build checks Zod's path for engines where `new Function` is unavailable (Hermes
// bytecode builds may have no eval); the default build lets Zod probe for it.
if (__JITLESS__) z.config({ jitless: true });

const t = new Tally();

const doc = {
  components: {
    schemas: {
      "Contact-Input": {
        "x-validonce": {
          version: 1,
          rules: [
            {
              id: "Contact.at_least_one_of.email",
              kind: "at_least_one_of",
              fields: ["email", "phone"],
              message: { key: "rules.contact_email_or_phone" },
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
        },
      },
    },
  },
};
const messages = {
  "rules.contact_email_or_phone": "Enter an email or a phone number",
  "rules.postal_code_required_us": "Postal code is required in the US",
};

const rules = rulesFromOpenApi(doc, "Contact");
if (!rules) throw new Error("rulesFromOpenApi did not find Contact-Input");
const live = liveRules(rules, { schema: "Contact" });
t.check(
  "rulesHeader",
  /^:[A-Za-z0-9+/]+=*:$/.test(rulesHeader(live)["Validonce-Rules"] ?? ""),
);

const schema = withRules(
  z.object({
    email: z.email().nullable(),
    phone: z.string().nullable(),
    postalCode: z.string().nullable(),
    country: z.enum(["US", "CA", "GB", "other"]),
    availableFrom: isoDate().nullable(),
    availableTo: isoDate().nullable(),
  }),
  live,
  { messages },
);
const blank = {
  email: null,
  phone: null,
  postalCode: null,
  country: "US",
  availableFrom: null,
  availableTo: null,
};

const r1 = schema.safeParse(blank);
t.equal(
  "rules fire",
  r1.success ? [] : r1.error.issues.map((i) => [i.path.join("."), i.message]),
  [
    ["email", "Enter an email or a phone number"],
    ["postalCode", "Postal code is required in the US"],
  ],
);

// A field that fails its own check still gets the cross-field rules (when: () => true).
const r2 = schema.safeParse({
  ...blank,
  email: "nope",
  availableFrom: "2026-05-02",
  availableTo: "2026-05-01",
});
t.equal(
  "field and rule issues together",
  r2.success ? [] : r2.error.issues.map((i) => i.path.join(".")).sort(),
  ["availableTo", "email", "postalCode"],
);

const ok = schema.safeParse({ ...blank, phone: "+1 555 0100", country: "GB" });
t.check("valid input passes", ok.success);

// Swapping the rules takes effect on the next parse.
live.replace({ version: 1, rules: [] });
t.check("replace() takes effect", schema.safeParse(blank).success);

const deps = registerDeps(rules);
t.equal("registerDeps", deps("country"), { deps: ["postalCode"] });

const issues = issuesFromResponse({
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
});
t.equal(
  "fieldErrorsFromIssues",
  fieldErrorsFromIssues(issues, messages, rules),
  {
    postalCode: "Postal code is required in the US",
  },
);
t.equal(
  "formatMessage placeholders",
  formatMessage(
    { ruleId: "x", key: "k", params: { min: 3 } },
    { k: "At least {min}" },
  ),
  "At least 3",
);

t.finish(__JITLESS__ ? "hermes zod smoke (jitless)" : "hermes zod smoke");
