// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Refreshes src/rules.fallback.json, the rules the app uses when it can't reach the server.
// Run it at build time: `pnpm rules` (or `pnpm rules http://localhost:8010` for a local backend).

import { writeFileSync } from "node:fs";
import { rulesFromOpenApi } from "validonce/openapi";

const api = (process.argv[2] ?? process.env.EXPO_PUBLIC_VALIDONCE_API ?? "https://play-fastapi.metatoy.com").replace(/\/$/, "");
const res = await fetch(`${api}/openapi.json`);
if (!res.ok) throw new Error(`GET ${api}/openapi.json answered ${res.status}`);
const rules = rulesFromOpenApi(await res.json(), "Contact");
if (!rules) throw new Error(`${api}/openapi.json has no x-validonce rules for Contact`);
const out = new URL("../src/rules.fallback.json", import.meta.url);
writeFileSync(out, `${JSON.stringify(rules, null, 2)}\n`);
console.log(`wrote ${rules.rules.length} rules from ${api} to src/rules.fallback.json`);
