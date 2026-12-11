#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Dry run: the free replay providers only (no model, no Copilot). good => assertions pass, bad => differential fails.
//   node dry-run.mjs [--pydantic-ai] [filter-pattern]   (default: zod|pydantic|tricky-arithmetic)
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
// --pydantic-ai (opt-in) runs the Pydantic AI runner with scripted dry:good / dry:bad models instead of the replay providers.
const args = process.argv.slice(2);
const pyai = args.includes("--pydantic-ai");
const pattern = args.find((a) => !a.startsWith("--")) ?? "zod|pydantic|tricky/arithmetic-ts";
const r = spawnSync(process.execPath, [fileURLToPath(new URL("./run-eval.mjs", import.meta.url)), pyai ? "pydantic-ai-dry-good,pydantic-ai-dry-bad" : "replay-good,replay-bad", "--repeat", "1", "--filter-pattern", pattern, "--no-table"], { stdio: "inherit" });
process.exit(r.status ?? 1);
