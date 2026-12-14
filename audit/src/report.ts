// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import type { Report } from "./audit";

/** A short plain-text summary for stdout. */
export function summarize(r: Report): string {
  const lines = [`validonce-audit ${r.version}  ${r.url}`, ""];
  for (const c of r.checks) {
    const tag = c.status === "n/a" ? "n/a " : c.status === "pass" ? "pass" : c.status === "fail" && !c.scored ? "warn" : "FAIL";
    lines.push(`  ${c.id}  ${tag}  ${c.title}`);
  }
  lines.push("", `Score: ${r.score.passed} of ${r.score.applicable} applicable checks passed (V1 to V6, V9).`);
  lines.push(`axe-core on the form: ${r.axe.formRelated.length} form-related rule(s) violated, ${r.axe.other.length} other.`);
  for (const n of r.notes) lines.push(`Note: ${n}`);
  lines.push("This is a behaviour check of the rendered form, not a WCAG conformance test.");
  return lines.join("\n");
}
