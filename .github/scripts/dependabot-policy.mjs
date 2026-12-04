// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC
//
// Which Dependabot pull requests may merge on their own. GitHub's auto-merge still waits for every
// required check, so "automerge" here means "merge once CI is green", never "merge now".

/**
 * Dependencies that always need a person, whatever the size of the bump.
 * Each entry says why, so the list stays short and deliberate.
 */
export const DENY = [
  // Angular pins TypeScript to a narrow range; a TypeScript minor can break the Angular build.
  { pattern: "typescript", why: "Angular pins a narrow TypeScript range" },
  // Angular minors move the supported TypeScript and Node ranges; take them with the Angular example.
  { pattern: "@angular/*", why: "moves TypeScript and Node ranges" },
  // validonce's client is built on Zod; a Zod minor can change the emitted schemas.
  { pattern: "zod", why: "the client is built on it" },
];

/** True when `name` matches a deny pattern ("@scope/*" matches every package in the scope). */
export function denied(name) {
  return DENY.find(({ pattern }) =>
    pattern.endsWith("/*") ? name.startsWith(pattern.slice(0, -1)) : name === pattern,
  );
}

/**
 * Decide what to do with one Dependabot pull request.
 * @param {{ updateType: string, ecosystem: string, dependencyNames: string[] }} meta
 *   from dependabot/fetch-metadata (update-type, package-ecosystem, dependency-names).
 * @returns {{ action: "automerge" | "hold", reason: string }}
 */
export function decide({ updateType, ecosystem, dependencyNames }) {
  const names = dependencyNames.map((n) => n.trim()).filter(Boolean);
  if (names.length === 0) return { action: "hold", reason: "no dependency metadata" };

  const hit = names.map(denied).find(Boolean);
  if (hit) {
    const name = names.find((n) => denied(n) === hit);
    return { action: "hold", reason: `${name} is on the deny list (${hit.why})` };
  }

  // Actions are exercised by every CI run, so even a major is checked before it merges.
  if (ecosystem === "github_actions" || ecosystem === "github-actions") {
    return { action: "automerge", reason: "GitHub Actions update, covered by CI" };
  }

  if (updateType === "version-update:semver-patch" || updateType === "version-update:semver-minor") {
    return { action: "automerge", reason: `${updateType.replace("version-update:semver-", "")} update` };
  }
  if (updateType === "version-update:semver-major") {
    return { action: "hold", reason: "major update" };
  }
  return { action: "hold", reason: `unknown update type "${updateType || "(empty)"}"` };
}

// CLI for the workflow: reads fetch-metadata outputs from the environment, prints the decision as
// GITHUB_OUTPUT lines (action=..., reason=...).
if (import.meta.url === `file://${process.argv[1]}`) {
  const result = decide({
    updateType: process.env.UPDATE_TYPE ?? "",
    ecosystem: process.env.ECOSYSTEM ?? "",
    dependencyNames: (process.env.DEPENDENCY_NAMES ?? "").split(","),
  });
  console.log(`action=${result.action}`);
  console.log(`reason=${result.reason}`);
}
