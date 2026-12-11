// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// promptfoo provider: the Pydantic AI migration agent (pydantic_agent/runner.py, run with uv).
// Config: model (Pydantic AI model id such as anthropic:claude-haiku-5-5, or dry:good / dry:bad),
// maxUsd (per-run dollar cap), maxRequests (default 60), timeoutMs (default 20 minutes).
// Real models spend tokens: refuses unless VALIDONCE_EVAL_APPROVED=1. dry:* models call no model and need no approval.
// VALIDONCE_EVAL_PLAN_ONLY=1 returns the command line only. The runner confines its tools and runs commands
// under /usr/bin/sandbox-exec; without it this provider refuses to run (fails closed).
// API keys go only into the runner's own spawn env, never into prep.env (the env file for sandboxed commands and the MCP server).
import { execFileSync, spawn } from "node:child_process";
import { userInfo } from "node:os";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { prepare } from "../prepare.mjs";
import { evalsDir, requireApproval } from "../lib/util.mjs";

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";
const KEY_RE = /(API_KEY|_KEY|TOKEN|SECRET|PASSWORD)/i;
const PROVIDER_KEYS = ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY", "MISTRAL_API_KEY", "GROQ_API_KEY", "CO_API_KEY"];

export const isDry = (model) => String(model).startsWith("dry:");

export function buildCommand(prep, config = {}, { envFile, promptFile }) {
  const agentDir = join(evalsDir, "pydantic_agent");
  const model = config.model ?? process.env.EVAL_PYDANTIC_AI_MODEL ?? "anthropic:claude-haiku-5-5";
  const args = [
    "run", "--project", agentDir, "python", join(agentDir, "runner.py"),
    "--work", prep.work,
    "--model", model,
    "--prompt-file", promptFile,
    "--skill-dir", join(prep.work, ".claude/skills/validonce-migrate"),
    "--mcp-config", join(prep.work, ".mcp.json"),
    "--env-file", envFile,
    "--max-requests", String(config.maxRequests ?? 60),
    "--max-usd", String(config.maxUsd ?? process.env.EVAL_MAX_USD ?? 2),
    "--timeout-s", String(Math.floor((config.timeoutMs ?? 20 * 60_000) / 1000)),
    "--transcript", join(prep.runDir, "agent-messages.jsonl"),
    "--case", prep.caseId,
  ];
  for (const d of prep.extraWrite ?? []) args.push("--extra-write", d);
  return { command: "uv", args, model };
}

/** The runner's env: the parent env (PATH, HOME for uv), provider keys only for real models. */
export function runnerEnv(model, base = process.env) {
  const env = {};
  for (const [k, v] of Object.entries(base)) {
    if (v === undefined) continue;
    if (KEY_RE.test(k) && !PROVIDER_KEYS.includes(k)) continue;
    env[k] = v;
  }
  // Never in any process environment: a sandboxed command can read another same-user process's start-up
  // environment (sysctl KERN_PROCARGS2), so the key goes to the runner on stdin instead (readApiKey).
  for (const k of PROVIDER_KEYS) delete env[k];
  return env;
}

/** The Anthropic key, read from the macOS Keychain into memory only (see KEYCHAIN.md: service anthropic-api-key). */
export function readApiKey(model) {
  if (!model.startsWith("anthropic:")) throw new Error(`no key source for ${model}: only anthropic:* models are wired`);
  for (const k of PROVIDER_KEYS)
    if (process.env[k]) throw new Error(`${k} is set in this process's environment; unset it. The key is read from the Keychain and passed on stdin, so no process environment holds it.`);
  const key = execFileSync("security", ["find-generic-password", "-a", userInfo().username, "-s", "anthropic-api-key", "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  if (!key) throw new Error("Keychain item anthropic-api-key is empty");
  return key;
}

export function lastJsonLine(text) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const last = lines[lines.length - 1];
  if (!last) return null;
  try { return JSON.parse(last); } catch { return null; }
}

export default class PydanticAiProvider {
  constructor(options = {}) {
    this.config = options.config ?? {};
    this.providerId = options.id ?? "pydantic-ai";
  }
  id() {
    return this.providerId;
  }
  async callApi(prompt, context) {
    const vars = context?.vars ?? {};
    const prep = prepare({ caseId: vars.case, variant: vars.variant ?? "baseline", agent: "pydantic-ai" });
    const envFile = join(prep.runDir, "agent-env.json");
    writeFileSync(envFile, JSON.stringify(prep.env ?? {}));
    const promptFile = join(prep.runDir, "prompt.txt");
    writeFileSync(promptFile, prompt);
    const { command, args, model } = buildCommand(prep, this.config, { envFile, promptFile });
    if (process.env.VALIDONCE_EVAL_PLAN_ONLY === "1")
      return { output: `PLAN ONLY (no pydantic-ai call): cwd=${prep.work} ${command} ${args.map((a) => JSON.stringify(a)).join(" ")}`, metadata: { ...prep, plan: args } };
    if (!isDry(model)) requireApproval("The Pydantic AI provider");
    if (!existsSync(SANDBOX_EXEC))
      throw new Error(`${SANDBOX_EXEC} not found: the Pydantic AI agent runs commands only inside the macOS sandbox, so this provider refuses to run (no Linux backend yet).`);
    const apiKey = isDry(model) ? null : readApiKey(model);
    if (apiKey) args.push("--key-stdin");
    const t0 = Date.now();
    const timeoutMs = this.config.timeoutMs ?? 20 * 60_000;
    const { code, stdout, stderr, timedOut } = await new Promise((resolve) => {
      const child = spawn(command, args, { cwd: prep.work, env: runnerEnv(model), stdio: [apiKey ? "pipe" : "ignore", "pipe", "pipe"], detached: true });
      if (apiKey) { child.stdin.on("error", () => {}); child.stdin.end(apiKey + "\n"); }
      let out = "", err = "", timedOut = false;
      const killGroup = () => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* already gone */ } };
      const timer = setTimeout(() => { timedOut = true; killGroup(); }, timeoutMs + 30_000); // the runner has its own --timeout-s; this is the backstop
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      child.on("close", (code) => { clearTimeout(timer); killGroup(); resolve({ code, stdout: out, stderr: err, timedOut }); });
      child.on("error", (e) => { clearTimeout(timer); resolve({ code: -1, stdout: out, stderr: String(e), timedOut }); });
    });
    const r = lastJsonLine(stdout);
    const usage = r?.usage ?? {};
    const costUsd = r?.cost_usd ?? 0;
    const meta = { ...prep, turns: r?.turns ?? 0, seconds: r?.seconds ?? (Date.now() - t0) / 1000, costUsd, stopped: r?.stopped ?? (timedOut ? "timeout" : null), usage, exitCode: code, summary: r?.summary ?? null };
    if (timedOut) return { error: `pydantic-ai runner timed out after ${timeoutMs} ms`, cost: costUsd, metadata: meta };
    if (!r) return { error: `pydantic-ai runner exited ${code} with no result line: ${stderr.slice(-500)}`, cost: costUsd, metadata: meta };
    if (r.stopped === "error" || code === 1) return { error: `pydantic-ai runner error: ${r.error ?? stderr.slice(-500)}`, cost: costUsd, metadata: meta };
    return {
      output: r.output || "(no agent output)",
      cost: costUsd,
      tokenUsage: { prompt: usage.input_tokens ?? 0, completion: usage.output_tokens ?? 0, total: (usage.input_tokens ?? 0) + (usage.output_tokens ?? 0) },
      metadata: meta,
    };
  }
}
