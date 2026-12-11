# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC
"""A scripted Pydantic AI model that replays a recorded migration THROUGH THE REAL TOOLS (no model call).

`--model dry:good|dry:bad --case <id>` replays mcp/evals/replay/<case>/<mode>/, the same recording the JS replay
provider overlays, but every step is a tool call the agent loop executes:

  1. check_rules (validonce-mcp over stdio) on the recorded rule set: proves the MCP toolset is wired.
  2. write_file for each recorded file; run_command `rm -f` (in the sandbox) for each `<name>.delete`;
     MIGRATION_REPORT.md built from the template with the skill's report headings.
  3. list_files, then the typed final output (MigrationSummary) through the output tool.

The assertions then score the folder exactly as they score a real agent's. dry:good should pass every assertion;
dry:bad should fail `differential`. A tool that answers ERROR or DENIED is recorded in the summary notes.
"""

from __future__ import annotations

import json
import re
import shlex
from pathlib import Path

from pydantic_ai.messages import ModelMessage, ModelResponse, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

EVALS = Path(__file__).resolve().parent.parent
DEFAULT_HEADINGS = [
    "Summary",
    "Migrated rules",
    "Left hand-written",
    "Differential check",
    "Changes made",
]


def _headings(work: Path) -> list[str]:
    # same source and parsing as lib/util.mjs reportHeadings(), read from the skill copy the agent was given
    p = work / ".claude/skills/validonce-migrate/assets/report-template.md"
    if not p.exists():
        return DEFAULT_HEADINGS
    hs = [
        re.sub(r"[*_`]", "", m).strip()
        for m in re.findall(r"^#{2,3}\s+(.+?)\s*$", p.read_text(), re.M)
    ]
    return hs or DEFAULT_HEADINGS


def _report(template: str, headings: list[str]) -> str:
    body = "\n".join(
        f"## {h}\n\nSee the sections above and the rule set in validonce-rules.json.\n"
        for h in headings
    )
    return template.replace("{{HEADINGS}}", body, 1)


def _mcp_tool(info: AgentInfo, bare: str) -> str:
    names = [t.name for t in info.function_tools]
    for n in names:
        if n == bare or n.endswith("_" + bare):
            return n
    raise RuntimeError(f"dry model: MCP tool {bare!r} not offered to the agent (tools: {names})")


def build(case_id: str, mode: str, work: Path) -> FunctionModel:
    if mode not in ("good", "bad"):
        raise ValueError(f"dry model mode must be good or bad, not {mode!r}")
    src = EVALS / "replay" / case_id / mode
    if not src.is_dir():
        raise FileNotFoundError(f"no replay recorded for {case_id}/{mode} ({src})")
    files = sorted(p.relative_to(src).as_posix() for p in src.rglob("*") if p.is_file())
    rules = (
        json.loads((src / "validonce-rules.json").read_text())
        if (src / "validonce-rules.json").exists()
        else None
    )

    def step(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        n = sum(1 for m in messages if isinstance(m, ModelResponse))
        if n == 0:
            if rules is None:
                return step_writes(info)
            return ModelResponse(
                parts=[
                    ToolCallPart(
                        _mcp_tool(info, "check_rules"), {"rules": rules}, tool_call_id="dry-check"
                    )
                ]
            )
        if n == 1:
            return step_writes(info)
        if n == 2:
            return ModelResponse(
                parts=[ToolCallPart("list_files", {"pattern": "**/*"}, tool_call_id="dry-ls")]
            )
        problems = [
            f"{p.tool_name}: {str(p.content)[:200]}"
            for m in messages
            for p in getattr(m, "parts", [])
            if isinstance(p, ToolReturnPart) and re.match(r"^(ERROR|DENIED)", str(p.content))
        ]
        written = [f.removesuffix(".tmpl") for f in files if not f.endswith(".delete")]
        summary = {
            "rules_migrated": [r.get("id", "?") for r in (rules or {}).get("rules", [])],
            "checks_kept": [],
            "files_written": written,
            "notes": f"dry:{mode} replay of {case_id}"
            + (f"; tool problems: {problems}" if problems else ""),
        }
        return ModelResponse(
            parts=[ToolCallPart(info.output_tools[0].name, summary, tool_call_id="dry-final")]
        )

    def step_writes(info: AgentInfo) -> ModelResponse:
        parts = []
        for i, f in enumerate(files):
            if f.endswith(".delete"):
                parts.append(
                    ToolCallPart(
                        "run_command",
                        {"command": f"rm -f {shlex.quote(f.removesuffix('.delete'))}"},
                        tool_call_id=f"dry-rm-{i}",
                    )
                )
            elif f.endswith(".tmpl"):
                text = _report((src / f).read_text(), _headings(work))
                parts.append(
                    ToolCallPart(
                        "write_file",
                        {"path": f.removesuffix(".tmpl"), "content": text},
                        tool_call_id=f"dry-w-{i}",
                    )
                )
            else:
                parts.append(
                    ToolCallPart(
                        "write_file",
                        {"path": f, "content": (src / f).read_text()},
                        tool_call_id=f"dry-w-{i}",
                    )
                )
        return ModelResponse(parts=parts)

    return FunctionModel(step, model_name=f"dry-{mode}")
