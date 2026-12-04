// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// The conformance suite, bundled for the Hermes engine (React Native). Same cases and exact counts as
// test/conformance.test.ts and test/hash.test.ts. build.mjs inlines the JSON files as __CONFORMANCE__,
// because Hermes has no file system.

import {
  canonicalJson,
  evaluate,
  type Issue,
  parseRuleSet,
  type Rule,
  ruleSetHash,
  ValidonceFormatError,
} from "../../src/index";
import { log, Tally } from "./shared";

interface Case {
  id: string;
  rules: Rule[];
  data: Record<string, unknown>;
  expect: Issue[];
}

declare const __CONFORMANCE__: {
  rules: Case[];
  invalid: { id: string; ruleSet: unknown }[];
  hashRuleSets: {
    id: string;
    ruleSet: unknown;
    canonical: string;
    hash: string;
  }[];
  hashNumbers: { id: string; value: number; canonical: string }[];
};

const { rules: cases, invalid, hashRuleSets, hashNumbers } = __CONFORMANCE__;
const t = new Tally();

// Exact counts: a case that silently goes missing must fail the job.
t.equal("rule cases", cases.length, 131);
t.equal("invalid cases", invalid.length, 43);
t.equal("hash rule-set cases", hashRuleSets.length, 20);
t.equal("hash numbers", hashNumbers.length, 400);

let ran = 0;
for (const c of cases) {
  t.equal(
    `${c.id} server`,
    evaluate(c.rules, c.data, { side: "server" }),
    c.expect,
  );
  const serverOnly = new Set(
    c.rules.filter((r) => r.server_only === true).map((r) => r.id),
  );
  t.equal(
    `${c.id} client`,
    evaluate(c.rules, c.data, { side: "client" }),
    c.expect.filter((i) => !serverOnly.has(i.ruleId)),
  );
  let parsed = true;
  try {
    parseRuleSet({ version: 1, rules: c.rules });
  } catch {
    parsed = false;
  }
  t.check(`${c.id} parses`, parsed);
  ran++;
}

for (const c of invalid) {
  let rejected = false;
  try {
    parseRuleSet(c.ruleSet);
  } catch (e) {
    rejected =
      e instanceof ValidonceFormatError &&
      e instanceof Error &&
      e.message.length > 0;
  }
  t.check(`invalid ${c.id} rejected with ValidonceFormatError`, rejected);
}

for (const c of hashRuleSets) {
  t.equal(`hash ${c.id} canonical`, canonicalJson(c.ruleSet), c.canonical);
  t.equal(`hash ${c.id}`, ruleSetHash(c.ruleSet), c.hash);
}

const badNumbers = hashNumbers.filter(
  (c) => canonicalJson(c.value) !== c.canonical,
);
t.check("numbers serialize as ECMAScript does", badNumbers.length === 0, () =>
  badNumbers
    .slice(0, 5)
    .map((c) => `${c.id}: ${canonicalJson(c.value)} != ${c.canonical}`)
    .join("; "),
);

log(
  `ran ${ran} rule cases on both sides, ${invalid.length} invalid, ${hashRuleSets.length} hashes, ${hashNumbers.length} numbers`,
);
t.finish("hermes conformance");
