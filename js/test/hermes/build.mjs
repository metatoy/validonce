// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Bundles test/hermes/*.ts into plain scripts the Hermes CLI can run (`hermes dist/conformance.js`).
//
// 1. esbuild bundles each entry as an IIFE (the Hermes CLI has no modules), inlines the conformance
//    JSON files as __CONFORMANCE__, and lowers async functions, class fields and private members (target es2016).
// 2. Babel turns classes into functions, as Metro's Babel preset does for React Native apps: the
//    Hermes CLI release (v0.13) has no `class` support of its own.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { transformSync } from "@babel/core";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const conformance = join(here, "..", "..", "..", "conformance");
const out = join(here, "dist");

const casesIn = (dir) =>
  readdirSync(join(conformance, dir))
    .filter((f) => f.endsWith(".json"))
    .sort()
    .flatMap(
      (f) => JSON.parse(readFileSync(join(conformance, dir, f), "utf8")).cases,
    );
const casesOf = (file) =>
  JSON.parse(readFileSync(join(conformance, file), "utf8")).cases;

const data = {
  rules: casesIn("rules"),
  invalid: casesIn("invalid"),
  hashRuleSets: casesOf("hash/rule-sets.json"),
  hashNumbers: casesOf("hash/numbers.json"),
};

const bundles = [
  { name: "conformance", entry: "conformance" },
  { name: "zod-smoke", entry: "zod-smoke", jitless: false },
  { name: "zod-smoke-jitless", entry: "zod-smoke", jitless: true },
];

for (const { name, entry, jitless } of bundles) {
  const file = join(out, `${name}.js`);
  await build({
    entryPoints: [join(here, `${entry}.ts`)],
    bundle: true,
    format: "iife",
    platform: "neutral",
    mainFields: ["module", "main"],
    target: "es2016",
    define:
      entry === "conformance"
        ? { __CONFORMANCE__: JSON.stringify(data) }
        : {
            __JITLESS__: String(jitless),
            // As Metro does for a React Native app: React (pulled in by the
            // react-hook-form entry) reads process.env.NODE_ENV.
            "process.env.NODE_ENV": JSON.stringify("production"),
          },
    outfile: file,
    logLevel: "warning",
  });
  const lowered = transformSync(readFileSync(file, "utf8"), {
    babelrc: false,
    configFile: false,
    compact: false,
    plugins: ["@babel/plugin-transform-classes"],
  });
  writeFileSync(file, lowered.code);
  console.log(`wrote ${file}`);
}
