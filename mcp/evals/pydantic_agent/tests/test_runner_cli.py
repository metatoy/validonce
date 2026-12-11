# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC
import json

import runner
from pydantic_ai.models.test import TestModel


def _setup(tmp_path):
    work = tmp_path / "work"
    skill = work / ".claude" / "skills" / "validonce-migrate"
    skill.mkdir(parents=True)
    (skill / "SKILL.md").write_text("skill text")
    prompt = tmp_path / "prompt.txt"
    prompt.write_text("do it")
    return work, skill, prompt


def test_parse_args_defaults(tmp_path):
    a = runner.parse_args(
        [
            "--work",
            "w",
            "--model",
            "dry:good",
            "--prompt-file",
            "p",
            "--skill-dir",
            "s",
            "--extra-write",
            "a",
            "--extra-write",
            "b",
        ]
    )
    assert a.max_requests == 60 and a.timeout_s == 1200 and a.mcp_config is None
    assert a.extra_write == ["a", "b"]


def test_result_line_shape(tmp_path, capsys, monkeypatch):
    work, skill, prompt = _setup(tmp_path)
    # stub model instead of a real provider; dry:* hook is resolved through a fake dry_model module
    import sys
    import types

    fake = types.ModuleType("dry_model")
    fake.build = lambda case, variant, w: TestModel(
        call_tools=[],
        custom_output_args={
            "rules_migrated": ["r1"],
            "checks_kept": [],
            "files_written": [],
            "notes": "done",
        },
    )
    monkeypatch.setitem(sys.modules, "dry_model", fake)
    tpath = tmp_path / "t.jsonl"
    code = runner.main(
        [
            "--work",
            str(work),
            "--model",
            "dry:good",
            "--prompt-file",
            str(prompt),
            "--skill-dir",
            str(skill),
            "--transcript",
            str(tpath),
            "--case",
            "c1",
        ]
    )
    assert code == 0
    last = capsys.readouterr().out.strip().splitlines()[-1]
    d = json.loads(last)
    assert set(d) == {
        "output",
        "summary",
        "usage",
        "cost_usd",
        "turns",
        "seconds",
        "stopped",
        "error",
    }
    assert d["stopped"] is None and d["summary"]["rules_migrated"] == ["r1"]
    assert set(d["usage"]) == {"requests", "input_tokens", "output_tokens", "tool_calls"}
    assert tpath.read_text().strip()


def test_error_exit_code(tmp_path, capsys):
    work, skill, prompt = _setup(tmp_path)
    code = runner.main(
        [
            "--work",
            str(work),
            "--model",
            "dry:good",
            "--prompt-file",
            str(prompt),
            "--skill-dir",
            str(skill),
        ]
    )
    # dry:good with no --case has no replay to load -> the error path, reported as one JSON line
    res = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
    assert code == 1
    assert res["stopped"] == "error" and "no replay recorded" in res["error"]


def test_sandbox_env_is_allow_list_plus_prep_env(tmp_path, monkeypatch):
    """Commands get PATH/HOME/... from the runner plus prep.env, never other runner variables."""
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-real")
    monkeypatch.setenv("SOME_RUNNER_ONLY_VAR", "x")
    env = runner.sandbox_env({"CASE_VAR": "1"})
    assert "PATH" in env and env["CASE_VAR"] == "1"
    assert "ANTHROPIC_API_KEY" not in env and "SOME_RUNNER_ONLY_VAR" not in env


def test_real_model_without_price_data_is_refused():
    import pytest

    with pytest.raises(RuntimeError, match="no price data"):
        runner.require_price_data("anthropic:no-such-model-xyz")
    runner.require_price_data("anthropic:claude-haiku-5-5")


def test_real_model_refuses_a_key_in_the_environment(monkeypatch):
    import pytest

    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test-not-real")
    with pytest.raises(RuntimeError, match="environment"):
        runner.real_model("anthropic:claude-haiku-5-5", "sk-test-not-real")


def test_real_model_needs_key_stdin(monkeypatch):
    import pytest

    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    with pytest.raises(RuntimeError, match="key-stdin"):
        runner.real_model("anthropic:claude-haiku-5-5", None)
    with pytest.raises(RuntimeError, match="only anthropic"):
        runner.real_model("openai:gpt-x", "k")
    assert (
        type(runner.real_model("anthropic:claude-haiku-5-5", "sk-test-not-real")).__name__
        == "AnthropicModel"
    )


def test_command_timeout_is_clamped_to_run_deadline(tmp_path):
    import time

    import tools

    c = tools.Confinement(tmp_path, [], {}, deadline=time.monotonic() + 3)
    assert tools._clamp_timeout(c, 500) <= 3
    assert tools._clamp_timeout(tools.Confinement(tmp_path), 9999) == 600.0


def test_real_run_stops_when_a_response_has_no_cost():
    from types import SimpleNamespace as U

    import pytest

    with pytest.raises(RuntimeError, match="no cost"):
        runner.check_cost_known(True, U(requests=1, cost=None))
    runner.check_cost_known(True, U(requests=0, cost=None))  # nothing requested yet
    runner.check_cost_known(True, U(requests=3, cost=0.01))  # priced
    runner.check_cost_known(False, U(requests=3, cost=None))  # dry/test models are exempt
