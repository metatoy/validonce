// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC
//
// Nightly Dependabot report: classifies every open Dependabot pull request and lists the ones merged
// in the last 24 hours, then rewrites one issue ("Dependabot nightly") with the result. Read-only on
// pull requests; it never merges, pushes or comments. No dependencies: Node 20+ fetch only.

const DAY_MS = 24 * 60 * 60 * 1000;
export const STALE_DAYS = 7;
export const ISSUE_TITLE = "Dependabot nightly";
export const ISSUE_LABEL = "dependabot-nightly";
export const HOLD_LABEL = "deps: needs a person";

/** The log line Dependabot's lockfile break leaves in every `pnpm install --frozen-lockfile` job. */
export const LOCKFILE_MISMATCH = "ERR_PNPM_LOCKFILE_CONFIG_MISMATCH";

const FAILED = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure"]);

/**
 * Classify one open pull request.
 * @param {object} pr        a pulls API object (number, title, html_url, created_at, labels, auto_merge)
 * @param {object[]} checks  check runs on the head commit ({ name, status, conclusion, html_url })
 * @param {string} [failLog] the log of the first failing check, when one was fetched
 * @param {number} [now]
 */
export function classify(pr, checks, failLog = "", now = Date.now()) {
  const ageDays = Math.floor((now - Date.parse(pr.created_at)) / DAY_MS);
  const stale = ageDays > STALE_DAYS;
  const base = { number: pr.number, title: pr.title, url: pr.html_url, ageDays, stale };
  const failing = checks.find((c) => c.status === "completed" && FAILED.has(c.conclusion));

  if (pr.labels?.some((l) => l.name === HOLD_LABEL)) return { ...base, state: "needs-person" };
  if (failing && failLog.includes(LOCKFILE_MISMATCH)) {
    return { ...base, state: "lockfile", check: failing.name, checkUrl: failing.html_url };
  }
  if (failing) return { ...base, state: "failing", check: failing.name, checkUrl: failing.html_url };
  if (pr.auto_merge) return { ...base, state: "queued" };
  return { ...base, state: "no-automerge" };
}

const SECTIONS = [
  ["needs-person", "Needs a person (major or deny-listed)"],
  ["lockfile", "Blocked: lockfile overrides dropped (known fix: regenerate pnpm-lock.yaml with pnpm 9.15.0)"],
  ["failing", "Failing checks"],
  ["no-automerge", "Open without auto-merge (opened before the policy ran, or the policy step failed)"],
  ["queued", "Queued: auto-merge on, waiting for checks"],
];

/** Markdown body for the issue and the step summary. */
export function render({ open, merged, now = Date.now(), runUrl = "" }) {
  const date = new Date(now).toISOString().slice(0, 16).replace("T", " ") + " UTC";
  const lines = [`Updated ${date}${runUrl ? ` by [this run](${runUrl})` : ""}.`, ""];
  const attention = open.filter((p) => p.state !== "queued");
  lines.push(
    attention.length === 0
      ? "**Nothing needs you.**"
      : `**${attention.length} pull request${attention.length === 1 ? "" : "s"} need${attention.length === 1 ? "s" : ""} a look.**`,
    "",
  );
  for (const [state, heading] of SECTIONS) {
    const rows = open.filter((p) => p.state === state);
    if (rows.length === 0) continue;
    lines.push(`### ${heading}`, "");
    for (const p of rows) {
      const check = p.check ? ` · [${p.check}](${p.checkUrl})` : "";
      const stale = p.stale ? ` · **stale, open ${p.ageDays} days**` : "";
      lines.push(`- [#${p.number}](${p.url}) ${p.title}${check}${stale}`);
    }
    lines.push("");
  }
  lines.push("### Merged in the last 24 hours", "");
  if (merged.length === 0) lines.push("- none");
  for (const m of merged) lines.push(`- [#${m.number}](${m.html_url}) ${m.title}`);
  lines.push("", "<sub>Written by `.github/workflows/dependabot-nightly.yml`; the body is replaced each night.</sub>");
  return lines.join("\n");
}

/** Dependabot pull requests merged within the last 24 hours. */
export function recentlyMerged(closed, now = Date.now()) {
  return closed.filter(
    (p) => p.user?.login === "dependabot[bot]" && p.merged_at && now - Date.parse(p.merged_at) <= DAY_MS,
  );
}

// ---- I/O (only when run as a script) ----

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;
  if (!repo) throw new Error("GITHUB_REPOSITORY is required");
  if (!token && process.env.DRY_RUN !== "1") throw new Error("GITHUB_TOKEN is required unless DRY_RUN=1");
  const api = `${process.env.GITHUB_API_URL ?? "https://api.github.com"}/repos/${repo}`;
  const headers = { accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const get = async (path, { text = false } = {}) => {
    const res = await fetch(`${api}${path}`, { headers });
    if (!res.ok) throw new Error(`GET ${path}: ${res.status}`);
    return text ? res.text() : res.json();
  };
  const send = async (method, path, body) => {
    const res = await fetch(`${api}${path}`, { method, headers, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
    return res.json();
  };

  const pulls = (await get("/pulls?state=open&per_page=100")).filter((p) => p.user?.login === "dependabot[bot]");
  const open = [];
  for (const pr of pulls) {
    const { check_runs: checks } = await get(`/commits/${pr.head.sha}/check-runs?per_page=100`);
    const failing = checks.find((c) => c.status === "completed" && FAILED.has(c.conclusion));
    let log = "";
    if (failing) {
      // A check run made by Actions shares its id with the job, so the job log is one call away.
      log = await get(`/actions/jobs/${failing.id}/logs`, { text: true }).catch(() => "");
    }
    open.push(classify(pr, checks, log));
  }
  open.sort((a, b) => a.number - b.number);
  const merged = recentlyMerged(await get("/pulls?state=closed&sort=updated&direction=desc&per_page=50"));

  const runUrl = process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : "";
  const body = render({ open, merged, runUrl });

  if (process.env.GITHUB_STEP_SUMMARY) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## ${ISSUE_TITLE}\n\n${body}\n`);
  }
  if (process.env.DRY_RUN === "1") {
    console.log(body);
    return;
  }

  const existing = (await get(`/issues?state=open&labels=${encodeURIComponent(ISSUE_LABEL)}&per_page=10`)).find(
    (i) => i.title === ISSUE_TITLE && !i.pull_request,
  );
  if (existing) {
    await send("PATCH", `/issues/${existing.number}`, { body });
    console.log(`Updated issue #${existing.number}`);
  } else {
    const created = await send("POST", "/issues", { title: ISSUE_TITLE, body, labels: [ISSUE_LABEL] });
    console.log(`Created issue #${created.number}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
