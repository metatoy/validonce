// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { expect, test } from "vitest";
import { ValidonceFormatError } from "../src/index";
import {
  allRulesFromOpenApi,
  requiredFromOpenApi,
  rulesFromOpenApi,
} from "../src/openapi";

const rule = {
  id: "A.required_when.b",
  kind: "required_when",
  field: "b",
  when: { present: { field: "a" } },
  message: { key: "k" },
};
const doc = {
  components: {
    schemas: {
      A: { type: "object", "x-validonce": { version: 1, rules: [rule] } },
      Plain: { type: "object" },
    },
  },
};

test("reads one schema's rules", () => {
  expect(rulesFromOpenApi(doc, "A")?.rules).toHaveLength(1);
  expect(rulesFromOpenApi(doc, "Plain")).toBeUndefined();
  expect(rulesFromOpenApi(doc, "Missing")).toBeUndefined();
  expect(rulesFromOpenApi({}, "A")).toBeUndefined();
});

test("reads all rules by schema name", () => {
  expect(Object.keys(allRulesFromOpenApi(doc))).toEqual(["A"]);
});

test("malformed x-validonce throws ValidonceFormatError", () => {
  const bad = {
    components: { schemas: { A: { "x-validonce": { version: 2 } } } },
  };
  expect(() => rulesFromOpenApi(bad, "A")).toThrow(ValidonceFormatError);
  expect(() => allRulesFromOpenApi(bad)).toThrow(/A: unsupported version/);
});

test("falls back to FastAPI's Name-Input schema", () => {
  const split = {
    components: {
      schemas: {
        "Signup-Input": { "x-validonce": { version: 1, rules: [rule] } },
        "Signup-Output": {},
      },
    },
  };
  expect(rulesFromOpenApi(split, "Signup")?.rules).toEqual([rule]);
  expect(rulesFromOpenApi(split, "Missing")).toBeUndefined();
});

test("requiredFromOpenApi reads the schema's own required list", () => {
  const d = {
    components: {
      schemas: {
        A: { type: "object", required: ["email", "plan", 7] },
        "B-Input": { type: "object", required: ["name"] },
        Plain: { type: "object" },
        Bad: { type: "object", required: "email" },
      },
    },
  };
  expect(requiredFromOpenApi(d, "A")).toEqual(["email", "plan"]);
  expect(requiredFromOpenApi(d, "B")).toEqual(["name"]);
  expect(requiredFromOpenApi(d, "Plain")).toEqual([]);
  expect(requiredFromOpenApi(d, "Bad")).toEqual([]);
  expect(requiredFromOpenApi(d, "Missing")).toEqual([]);
  expect(requiredFromOpenApi({}, "A")).toEqual([]);
});

test("requiredFromOpenApi leaves out fields a rule decides (ASP.NET lists non-nullable strings)", () => {
  const d = {
    components: {
      schemas: {
        Signup: {
          type: "object",
          required: ["email", "plan", "company", "street", "city"],
          properties: {
            email: {},
            plan: {},
            company: {},
            street: {},
            city: {},
          },
          "x-validonce": {
            version: 1,
            rules: [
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
            ],
          },
        },
      },
    },
  };
  expect(requiredFromOpenApi(d, "Signup")).toEqual(["email", "plan"]);
});
