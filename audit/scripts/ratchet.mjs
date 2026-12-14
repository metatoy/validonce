// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// The accessibility ratchet. Compares audit reports with the statuses recorded in expected.json:
// a check that is "pass" there must still pass, and axe must report no form-related violation.
// Checks recorded as failing are allowed to keep failing; when one now passes, a note says to lock
// it in by updating expected.json.
// Usage: node ratchet.mjs <expected.json> <reports folder>
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

export const CHECKS = ["V1", "V2", "V3", "V4", "V5", "V6", "V9"];

/**
 * @param {Record<string, Record<string, string>>} expected form id to check id to status
 * @param {(id: string) => any} load returns the parsed report for a form id, or undefined when missing
 * @returns {{ rows: string[][], regressions: string[], improvements: string[] }}
 */
export function compare(expected, load) {
  const rows = [["form", ...CHECKS, "axe"]];
  const regressions = [];
  const improvements = [];
  for (const [id, want] of Object.entries(expected)) {
    const report = load(id);
    if (!report) {
      regressions.push(`${id}: no report`);
      rows.push([id, ...CHECKS.map(() => "?"), "?"]);
      continue;
    }
    const got = Object.fromEntries((report.checks ?? []).map((c) => [c.id, c.status]));
    const cells = [];
    for (const c of CHECKS) {
      const w = want[c] ?? "n/a";
      const g = got[c] ?? "missing";
      if (w === "pass" && g !== "pass") {
        regressions.push(`${id} ${c}: expected pass, got ${g}`);
        cells.push(`${g.toUpperCase()}!`);
      } else if (w !== "pass" && g === "pass") {
        improvements.push(`${id} ${c}: was ${w}, now passes`);
        cells.push("pass+");
      } else {
        cells.push(g);
      }
    }
    const axe = report.axe?.formRelated ?? [];
    if (axe.length > 0) {
      regressions.push(`${id} axe: ${axe.length} form-related violation(s): ${axe.map((v) => v.id ?? String(v)).join(", ")}`);
    }
    cells.push(String(axe.length));
    rows.push([id, ...cells]);
  }
  return { rows, regressions, improvements };
}

export function table(rows) {
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return rows.map((r) => r.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd()).join("\n");
}

function main() {
  const [expectedFile, dir] = process.argv.slice(2);
  if (!expectedFile || !dir) {
    console.error("Usage: node ratchet.mjs <expected.json> <reports folder>");
    process.exit(2);
  }
  const expected = JSON.parse(readFileSync(expectedFile, "utf8"));
  const load = (id) => {
    try {
      return JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8"));
    } catch {
      return undefined;
    }
  };
  const { rows, regressions, improvements } = compare(expected, load);
  console.log(table(rows));
  console.log("\n'pass+' = passes now though expected.json records a failure; 'X!' = regression.");
  for (const i of improvements) console.log(`NOTE ${i}. Lock it in by updating expected.json.`);
  if (regressions.length > 0) {
    console.error(`\n${regressions.length} regression(s):`);
    for (const r of regressions) console.error(`  ${r}`);
    process.exit(1);
  }
  console.log("\nNo regressions.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
