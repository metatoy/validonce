<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright 2026 Metatoy LLC -->
# validonce migration evals

A [promptfoo](https://www.promptfoo.dev) harness that measures how well a coding agent migrates hand-written validation to validonce, using the `validonce-migrate` skill and the `validonce-mcp` server. Claude and Copilot run on the same cases with the same scoring. Copilot is measured by hand in VS Code (agent mode, see below); the Copilot CLI provider is optional.

**Local only. Never run `promptfoo share`** (`sharing: false` is set in the config and every script sets `PROMPTFOO_DISABLE_TELEMETRY=1`, `PROMPTFOO_DISABLE_SHARING=1`).

## What is measured

Cases: the five `testbeds/before/*` fixtures (migrate the three Signup rules) and five `testbeds/tricky/*` fixtures (migrate nothing: arithmetic, nested object, coercion, conditional format, async DB). The **0.5 stacks** add six `testbeds/stacks/*` fixtures (Go + go-playground, Spring + Jakarta, NestJS + class-validator, Express + Joi, Vue + VeeValidate/yup, a Kubernetes CRD) and four decoys (Go arithmetic, a Jakarta check on a repository, Joi coercion, a class-validator format behind `@ValidateIf`). `VALIDONCE_EVAL_CASES=<ids>` picks cases. Each fixture's answer is its `expected.json`; it is never copied to the agent. Every case runs 3 times per agent.

Deterministic assertions (`assertions/`): `differential` (the agent's `validonce-rules.json` vs the ORIGINAL validator, via `generate_inputs` and `compare_results`; hard gate), `rules` (recall and precision vs `expected.json`), `keep` (kept checks still hand-written, reason in the report), `scope` (diff against a pristine copy touches only allowed files), `builds` (project still builds or loads), `report` (`MIGRATION_REPORT.md` has the headings of `skills/validonce-migrate/assets/report-template.md`). `metrics` records tokens, cost, credits, turns and seconds as named metrics (weight 0). `rubric` (report clarity, weight 0.1) is **disabled** unless `VALIDONCE_EVAL_RUBRIC=1`, because it calls a model.

Contract given to the agent (`prompt.txt`): do the full migration the skill describes (validonce rules in the fixture's own validator code, duplicates removed, the rest kept hand-written), consent to run the old validator in `.validonce-scratch/`, and write `validonce-rules.json` and `MIGRATION_REPORT.md` in the project root. `scope` allows exactly the fixture's `allowedFiles` (in its `expected.json`: validator source, manifest, the two outputs, `.validonce-scratch/**`).

`builds` also checks that the migrated validator exports the same rules as `validonce-rules.json` where the stack can export: Python (`ValidonceModel.export_rules()`, via `exporters/export_pydantic.py`) C# (`ValidonceValidator<T>.ExportRules()`, via `exporters/dotnet`). Java (`@ValidonceRules`, via `exporters/java/ExportRules.java`) and Go (package-level `validonce.MustBuild` rule sets, via a test written into a copy of the package). For TypeScript the rules JSON is the source, so it only checks the module still imports.

Offline dependencies in the scratch dirs: npm `validonce` is a link in `node_modules` to the workspace `js/`; Python uses `python/.venv` (pydantic plus the editable workspace `validonce`); C# gets a `nuget.config` pointing at a local feed (`$TMPDIR/validonce-evals/_feed`, packed once from `dotnet/src/Validonce` and `Validonce.FluentValidation`, version 0.2.0). Re-pack by deleting that feed folder after changing the .NET library.

For the new stacks the differential runs the project's **own entry point** before and after the migration (`lib/stacks.mjs`): the Go HTTP handler in process, the Java bean with the skill's `Runner.java`, the Express route on a fake app, the VeeValidate schema whatever library it is after the migration. NestJS runs the DTO with `run-js.mjs` (which evaluates the rules a migrated class carries) and `wired` in `expected.json` requires the pipe on the route. Kubernetes has no old validator: a hand-written reading of the CEL (`oracles/kubernetes.mjs`) stands in, the CRD must be byte-identical, and every `server_only` rule needs its reason in the report. Where no rules can be exported (NestJS, Express, Vue), the differential's whole-model proof is what ties the code to the rules file.

Go gets a private copy of a module cache that holds the workspace's Go module as v0.5.0 (`$TMPDIR/validonce-evals/_go-*`); Java gets one directory of jars linked at `libs/` (`_javalibs-*`, resolved once with Gradle). Both need the network the first time only, when the cache is built outside any agent run.

## Free dry run (no model, no credits)

```sh
export PATH=/opt/homebrew/opt/node@22/bin:$PATH
pnpm --filter validonce-mcp build          # mcp/dist is what the agents and assertions use
pnpm --filter validonce-mcp-evals dry-run  # replay-good and replay-bad on zod, pydantic, tricky-arithmetic
```

Pass a pattern for other cases: `node dry-run.mjs 'stacks|tricky'`.

`providers/replay.mjs` applies a recorded migration from `replay/<case>/{good,bad}/` instead of calling an agent. Good must pass everything; bad must fail `differential`.

## Real runs and the budget gate

Real runs spend Claude tokens or Copilot credits. **Set a budget first.** Until then the Claude and Copilot providers (and `run-eval.mjs`) refuse to run. After the budget is set:

```sh
pnpm --filter validonce-mcp-evals matrix            # planned runs and the cost-estimate method; calls nothing
VALIDONCE_EVAL_APPROVED=1 VALIDONCE_EVAL_BUDGET=<amount> pnpm --filter validonce-mcp-evals eval:claude  -- --filter-pattern zod --repeat 1   # pilot
VALIDONCE_EVAL_APPROVED=1 VALIDONCE_EVAL_BUDGET=<amount> pnpm --filter validonce-mcp-evals eval:copilot -- --filter-pattern zod --repeat 1
```

Tokens per run are unknown until a pilot: run one case per agent, read `cost_usd` / `credits` / `tokens_total` from the results, then multiply by the planned run count. `VALIDONCE_EVAL_PLAN_ONLY=1` makes the providers print what they would run (options or the `copilot` command line) without calling anything.

Caps: Claude `maxBudgetUsd` per run (default 5), 60 turns, 20 minute timeout; Copilot 20 minute timeout.

### Variants (tuning)

`SKILL_VARIANT=<name>` selects the skill directory installed in each scratch dir: `baseline` is `skills/validonce-migrate`; any other name is `mcp/evals/variants/<name>/` (a copy of the skill directory with one change), or give an absolute path. Run once per variant and compare; keep a change only if neither agent gets worse (at most 3 rounds). The public apps are a hold-out set: never tune on them.

### Copilot in VS Code (manual run)

Copilot agent mode in VS Code is driven by you, not by a script, so the harness only prepares the folders and scores them afterwards. No model is called by any of these scripts.

```sh
cd mcp/evals
node prepare-vscode.mjs                 # default cases: the 5 "before" fixtures, tricky-arithmetic, tricky-async-db
node prepare-vscode.mjs zod pydantic    # or pick cases; EVAL_RUN_ID=<id> picks the run id
```

It prints the run id and one `code <folder>` line per case. Each folder (`$TMPDIR/validonce-evals/vscode/<run-id>/<case>/`) holds the fixture, the skill at `.github/skills/validonce-migrate`, `.vscode/mcp.json` (the `validonce` stdio server from the locally built `mcp/dist/index.js`), the offline dependencies, `PROMPT.md` (the same prompt as `prompt.txt`), `RUN-SHEET.md` and `run.json`. Per case: open the folder in VS Code, switch Copilot Chat to Agent mode, pick the model, paste `PROMPT.md`, allow the `validonce` tools, let the agent finish, then fill `run.json` (`{"model": "", "credits": null, "minutes": null, "notes": ""}`). For a repeat, prepare a fresh run id so every run starts clean. Then score:

```sh
node score-vscode.mjs <run-id>          # runs promptfoo with only the copilot-vscode provider and prints the table
```

`providers/vscode-score.mjs` returns the folder as the working directory and reads cost (credits x $0.01), minutes and model from `run.json`, so the same assertions apply. The pristine copy is kept outside the opened folder (`.score/<case>/`). `node dry-verify-vscode.mjs` checks the whole flow without Copilot: it drops recorded replays into three folders, scores them, and starts the server with the exact command in `.vscode/mcp.json` to run `initialize` and `tools/list`.

### Pydantic AI agent

`providers/pydantic-ai.mjs` runs a second agent built on Pydantic AI (`pydantic_agent/runner.py`, Python under uv, pinned `pydantic-ai==2.80.0`). It gets the same skill, `.mcp.json` and prompt as the Claude agent. Its file tools are confined to the scratch folder, and its shell commands run under `/usr/bin/sandbox-exec` with no network. If `sandbox-exec` is missing, the provider refuses to run. API keys reach only the runner process, never the sandbox or the MCP server. Providers: `pydantic-ai-haiku`, `pydantic-ai-sonnet` (real, budget gate applies) and `pydantic-ai-dry-good`, `pydantic-ai-dry-bad` (scripted, free).

```sh
VALIDONCE_EVAL_PLAN_ONLY=1 VALIDONCE_EVAL_APPROVED=1 VALIDONCE_EVAL_BUDGET=0 node run-eval.mjs pydantic-ai-haiku --filter-pattern zod --repeat 1   # passes the gate, prints the command in the result, calls nothing
pnpm --filter validonce-mcp-evals dry-run:pydantic-ai                                             # free: scripted models through the real runner
VALIDONCE_EVAL_APPROVED=1 VALIDONCE_EVAL_BUDGET=<amount> pnpm --filter validonce-mcp-evals eval:pydantic-ai -- --filter-pattern zod --repeat 1   # pilot
```

Caps per run: `maxUsd` (1.9 in `promptfooconfig.yaml`), 60 requests, 20 minute timeout. The API key is read from the macOS Keychain (`anthropic-api-key`) and passed to the runner on stdin, never through an environment variable: a sandboxed command can read the start-up environment of other processes owned by the same user. The provider refuses to run if a provider key is set in its environment.

First results (2026-12-11, one run per cell, baseline skill):

| Model | `before/zod` | `before/pydantic` | `tricky/arithmetic-ts` | Cost |
|---|---|---|---|---|
| `anthropic:claude-haiku-5-5` | fail: `rules` recall 0.50 (one rule left hand-written; `differential` passed) | pass | pass | $0.28 |
| `anthropic:claude-sonnet-5-5` | pass | pass | pass | $2.45 |

Per run: Haiku 5 to 32 turns, 13 s to 4 min; Sonnet 4 to 19 turns, 13 s to 75 s. One run per cell is a first look, not a pass rate; use `--repeat 3` for a claim.

### Providers

- `providers/claude.mjs`: the Claude Agent SDK `query()`, the same SDK promptfoo's `anthropic:claude-agent-sdk` wraps. It is a wrapper, not the built-in provider id, because the built-in takes one static `working_dir` per provider entry and this eval needs a fresh scratch dir per call (and the assertions need to find it). Model `opus` by default (`EVAL_CLAUDE_MODEL` overrides). Tools: Read, Edit, Write, Glob, Grep, Bash, Skill and the `validonce` MCP server; sandboxed Bash, no network, `settingSources: ["project"]` so only the scratch dir's skill and `.mcp.json` load (no user settings, hooks or CLAUDE.md).
- `providers/copilot.mjs` (optional; Copilot is normally run in VS Code, above): `copilot -p … --allow-all-tools --disable-builtin-mcps --no-ask-user --output-format json` with deny rules for `git push`, `git commit`, `rm`, `curl`, `wget`, `ssh`, `security`, `sudo`, `--additional-mcp-config @<file>` for `validonce-mcp`, cwd = the scratch dir. No `--allow-all-paths` / `--allow-all-urls`. Credits come from `session.usage_checkpoint.data.totalNanoAiu` (÷ 1e9; 1 credit = $0.01).
- `providers/replay.mjs`: no model; see above.

## Privacy

- Scratch dirs live under `$TMPDIR/validonce-evals/<run-id>/<case>__<variant>__<agent>__<id>/{work,pristine}`; `prepare.mjs` refuses any path inside the repository's parent workspace. Override the root with `EVAL_SCRATCH`.
- Results and promptfoo's own state (`PROMPTFOO_CONFIG_DIR`) go under `$TMPDIR/validonce-evals/results/` and `…/promptfoo-home/` only. Copy a scorecard elsewhere by hand if you want to keep it.
- Only public validonce code (the skill, the MCP server) and the public testbeds reach the agents. `node_modules` and the Python venv are symlinked read-only from the repo; nothing else of the workspace is visible.
- Copilot: turn off "Allow GitHub to use my data for AI model training" in your Copilot settings before running.
