// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { readFileSync, writeFileSync } from "node:fs";
import { rulesFromOpenApi } from "validonce/openapi";
import { runAudit } from "./audit";
import { deriveFromRules } from "./derive";
import { summarize } from "./report";
import { AuditError } from "./safety";
import { parseScenario } from "./scenario";

const USAGE = `Usage: validonce-audit <url> --scenario <file.json> --out <report.json>
       [--rules <openapi.json>#<Schema>] [--allow-remote <host>]... [--settle-ms <n>] [--test-passwords]

Only localhost, 127.0.0.1, [::1], *.localhost and *.test are audited by default.`;

interface Args { url?: string; scenario?: string; rules?: string; out?: string; allowRemote: string[]; settleMs?: number; testPasswords?: boolean }

function parseArgs(argv: string[]): Args {
  const a: Args = { allowRemote: [] };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i] as string;
    const val = (): string => {
      const v = argv[++i];
      if (v === undefined) throw new AuditError(`${t} needs a value`);
      return v;
    };
    if (t === "--scenario") a.scenario = val();
    else if (t === "--rules") a.rules = val();
    else if (t === "--out") a.out = val();
    else if (t === "--allow-remote") a.allowRemote.push(val());
    else if (t === "--test-passwords") a.testPasswords = true;
    else if (t === "--settle-ms") {
      const n = Number(val());
      if (!Number.isInteger(n) || n < 0 || n > 10000) throw new AuditError("--settle-ms needs a whole number from 0 to 10000");
      a.settleMs = n;
    }
    else if (t === "--help" || t === "-h") throw new AuditError(USAGE);
    else if (t.startsWith("--")) throw new AuditError(`Unknown option ${t}\n${USAGE}`);
    else if (a.url === undefined) a.url = t;
    else throw new AuditError(`Unexpected argument ${t}\n${USAGE}`);
  }
  return a;
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  if (!a.url || !a.scenario || !a.out) throw new AuditError(USAGE);
  let scenario = parseScenario(JSON.parse(readFileSync(a.scenario, "utf8")));
  const notes: string[] = [];
  if (a.rules) {
    const [file, schema] = a.rules.split("#");
    if (!file || !schema) throw new AuditError("--rules needs <openapi.json>#<Schema>");
    const rs = rulesFromOpenApi(JSON.parse(readFileSync(file, "utf8")), schema);
    if (rs === undefined) throw new AuditError(`No x-validonce rules found for schema "${schema}" in ${file}`);
    const d = deriveFromRules(scenario, rs.rules);
    scenario = d.scenario;
    notes.push(...d.notes);
  }
  const report = await runAudit({
    url: a.url,
    scenario,
    allowRemote: a.allowRemote,
    notes,
    ...(a.settleMs !== undefined ? { settleMs: a.settleMs } : {}),
    ...(a.testPasswords ? { testPasswords: true } : {}),
  });
  writeFileSync(a.out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(summarize(report));
  console.log(`Report written to ${a.out}`);
}

main().catch((e) => {
  console.error(e instanceof AuditError ? e.message : e);
  process.exit(2);
});
