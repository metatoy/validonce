# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC
"""CLI: run one Pydantic AI agent against a prepared project folder (validonce evals).

Prints exactly one JSON line as the last stdout line; logs go to stderr.
Exit 0 finished, 2 stopped by a cap/timeout, 1 error.

Caps: request_limit and cost_limit are both native `UsageLimits` fields (usage.py). The
library checks them before each model request, and checks cost after each response, so a
run can overshoot the usd cap by at most one response. No iteration loop is needed; we
use agent.iter() only so usage and messages survive a limit exception.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import sys
import time
from decimal import Decimal
from pathlib import Path

from pydantic import BaseModel, Field


class MigrationSummary(BaseModel):
    rules_migrated: list[str] = Field(default_factory=list)
    checks_kept: list[str] = Field(default_factory=list)
    files_written: list[str] = Field(default_factory=list)
    notes: str = ""


SAFE_ENV = ("PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "LANG", "LC_ALL", "LC_CTYPE")


def sandbox_env(prep_env: dict) -> dict[str, str]:
    """The environment for sandboxed commands and the MCP server: SAFE_ENV from the runner, then prep.env."""
    env = {k: os.environ[k] for k in SAFE_ENV if k in os.environ}
    env.update({k: str(v) for k, v in prep_env.items()})
    return env


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    p = argparse.ArgumentParser(prog="runner.py")
    p.add_argument("--work", required=True)
    p.add_argument("--model", required=True)
    p.add_argument("--prompt-file", required=True)
    p.add_argument("--skill-dir", required=True)
    p.add_argument("--mcp-config")
    p.add_argument("--env-file")
    p.add_argument("--extra-write", action="append", default=[])
    p.add_argument("--max-requests", type=int, default=60)
    p.add_argument("--max-usd", type=float, default=float(os.environ.get("EVAL_MAX_USD", "2")))
    p.add_argument("--timeout-s", type=float, default=1200)
    p.add_argument("--transcript")
    p.add_argument("--case", default="")
    p.add_argument(
        "--key-stdin",
        action="store_true",
        help="read the provider API key from the first stdin line (never from the environment)",
    )
    return p.parse_args(argv)


def log(*a: object) -> None:
    print(*a, file=sys.stderr, flush=True)


def build_mcp_toolsets(config_path: str, env: dict[str, str], cwd: Path) -> list:
    """Start each stdio server in mcpServers; env = config env + prep env (no API key)."""
    from fastmcp.client.transports import StdioTransport
    from pydantic_ai.mcp import MCPToolset

    cfg = json.loads(Path(config_path).read_text())
    servers = cfg.get("mcpServers") or {}
    out = []
    for name, srv in servers.items():
        if "command" not in srv:
            raise ValueError(f"mcp server {name!r} needs a command (stdio only)")
        merged = {**(srv.get("env") or {}), **env}
        transport = StdioTransport(
            command=srv["command"],
            args=list(srv.get("args") or []),
            env=merged,
            cwd=srv.get("cwd") or str(cwd),
        )
        # The skill names the tools bare (check_rules, generate_inputs, ...), so keep the server's own names when
        # there is one server; prefix only when several servers could clash. The stdio child gets the MCP SDK's
        # safe default environment (PATH, HOME, USER, ...) plus `merged`, never the runner's API keys.
        ts = MCPToolset(transport, id=name)
        out.append(ts.prefixed(name) if len(servers) > 1 else ts)
    return out


PROVIDER_KEYS = (
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "GOOGLE_API_KEY",
    "GEMINI_API_KEY",
    "MISTRAL_API_KEY",
    "GROQ_API_KEY",
    "CO_API_KEY",
)


def real_model(model_id: str, api_key: str | None):
    """A real model built with an explicit key. A key in this process's environment is refused: sandboxed commands
    can read a same-user process's start-up environment (sysctl KERN_PROCARGS2), so the key arrives on stdin."""
    leaked = [k for k in PROVIDER_KEYS if os.environ.get(k)]
    if leaked:
        raise RuntimeError(
            f"{', '.join(leaked)} set in the runner's environment; pass the key with --key-stdin only"
        )
    provider, _, name = model_id.partition(":")
    if provider != "anthropic" or not name:
        raise RuntimeError(f"only anthropic:<model> is wired for real runs, not {model_id!r}")
    if not api_key:
        raise RuntimeError("a real model needs --key-stdin")
    from pydantic_ai.models.anthropic import AnthropicModel
    from pydantic_ai.providers.anthropic import AnthropicProvider

    return AnthropicModel(name, provider=AnthropicProvider(api_key=api_key))


def check_cost_known(real: bool, usage) -> None:
    """pydantic-ai checks cost_limit with warn_if_cost_unavailable=False: a real response with no cost would leave
    only the request cap. Stop the run instead."""
    if real and usage.requests > 0 and usage.cost is None:
        raise RuntimeError("the model response carried no cost, so --max-usd cannot be enforced")


def require_price_data(model_id: str) -> None:
    """Fail closed: without price data UsageLimits.cost_limit is silently not enforced (CostNotFoundWarning)."""
    from genai_prices import Usage, calc_price

    provider, _, ref = model_id.partition(":")
    if not ref:
        provider, ref = "", model_id
    try:
        calc_price(
            Usage(input_tokens=1, output_tokens=1), model_ref=ref, provider_id=provider or None
        )
    except Exception as e:  # noqa: BLE001
        raise RuntimeError(
            f"no price data for {model_id!r}, so the --max-usd cap cannot be enforced: {e}"
        ) from e


def _part_events(msg) -> list[dict]:
    ev = []
    for part in getattr(msg, "parts", []):
        kind = getattr(part, "part_kind", type(part).__name__)
        d: dict = {"kind": kind}
        for attr in ("tool_name", "tool_call_id", "args", "content"):
            if hasattr(part, attr):
                v = getattr(part, attr)
                d[attr] = (
                    v if isinstance(v, (str, int, float, bool, dict, list, type(None))) else str(v)
                )
        ev.append(d)
    return ev


class Transcript:
    def __init__(self, path: str | None) -> None:
        self.path, self.seen = path, 0

    def sync(self, messages) -> None:
        if not self.path:
            return
        with open(self.path, "a") as f:
            for m in messages[self.seen :]:
                f.write(
                    json.dumps({"message": type(m).__name__, "parts": _part_events(m)}, default=str)
                    + "\n"
                )
        self.seen = len(messages)


async def run_agent(args: argparse.Namespace, result: dict, api_key: str | None = None) -> None:
    from pydantic_ai import Agent
    from pydantic_ai.exceptions import UsageLimitExceeded
    from pydantic_ai.usage import RunUsage, UsageLimits

    work = Path(args.work).resolve()
    prep_env = json.loads(Path(args.env_file).read_text()) if args.env_file else {}
    # Commands need a toolchain PATH like the Claude agent's (which gets process.env + prep.env), but nothing else
    # from the runner's environment: a short allow-list, then prep.env on top. sandbox.py still strips any
    # KEY/TOKEN/SECRET/PASSWORD name, and writes outside the run's folders stay denied whatever HOME says.
    env = sandbox_env(prep_env)

    from tools import Confinement, make_toolset

    # every sandboxed command's timeout is clamped to the time left in the run (a long command can't outlive it)
    deadline = time.monotonic() + args.timeout_s
    toolsets = [
        make_toolset(Confinement(work, [Path(p) for p in args.extra_write], env, deadline=deadline))
    ]
    if args.mcp_config:
        toolsets += build_mcp_toolsets(args.mcp_config, env, work)

    skill = (Path(args.skill_dir) / "SKILL.md").read_text()
    prompt = Path(args.prompt_file).read_text()

    model: object = args.model
    real = not args.model.startswith(("dry:", "test"))
    if args.model.startswith("dry:"):
        from dry_model import build  # lead writes this

        model = build(args.case, args.model.split(":", 1)[1], work)
    elif not args.model.startswith("test"):
        require_price_data(args.model)
        model = real_model(args.model, api_key)

    agent = Agent(
        model,
        output_type=MigrationSummary,
        instructions=skill + "\n\n" + prompt,
        toolsets=toolsets,
        defer_model_check=True,
    )
    usage = RunUsage()
    limits = UsageLimits(request_limit=args.max_requests, cost_limit=Decimal(str(args.max_usd)))
    tr = Transcript(args.transcript)
    t0 = time.time()

    async def go() -> None:
        async with agent.iter(
            "Begin the task described in your instructions.", usage=usage, usage_limits=limits
        ) as run:
            try:
                async for _node in run:
                    tr.sync(run.all_messages())
                    # pydantic-ai checks cost_limit with warn_if_cost_unavailable=False: a response with no cost
                    # would leave only the request cap. Stop instead.
                    check_cost_known(real, usage)
            finally:
                tr.sync(run.all_messages())
                result["turns"] = sum(
                    1 for m in run.all_messages() if type(m).__name__ == "ModelResponse"
                )
            if run.result is not None:
                out = run.result.output
                result["summary"] = out.model_dump()
                result["output"] = out.notes

    try:
        await asyncio.wait_for(go(), timeout=args.timeout_s)
    except asyncio.TimeoutError:
        result["stopped"] = "timeout"
    except UsageLimitExceeded as e:
        result["stopped"] = "usd_cap" if "cost" in str(e) else "request_cap"
        result["error"] = str(e)
    finally:
        result["seconds"] = round(time.time() - t0, 2)
        result["usage"] = {
            "requests": usage.requests,
            "input_tokens": usage.input_tokens,
            "output_tokens": usage.output_tokens,
            "tool_calls": usage.tool_calls,
        }
        result["cost_usd"] = float(usage.cost) if usage.cost is not None else None


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    result: dict = {
        "output": "",
        "summary": None,
        "usage": {"requests": 0, "input_tokens": 0, "output_tokens": 0, "tool_calls": 0},
        "cost_usd": None,
        "turns": 0,
        "seconds": 0.0,
        "stopped": None,
        "error": None,
    }
    api_key = sys.stdin.readline().strip() if args.key_stdin else None
    try:
        asyncio.run(run_agent(args, result, api_key))
    except BaseException as e:  # noqa: BLE001 - report everything as one JSON line
        log(f"runner error: {type(e).__name__}: {e}")
        result["stopped"], result["error"] = "error", f"{type(e).__name__}: {e}"
    print(json.dumps(result, default=str), flush=True)
    return {None: 0, "error": 1}.get(result["stopped"], 2)


if __name__ == "__main__":
    sys.exit(main())
