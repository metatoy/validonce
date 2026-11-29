# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC

"""conformance/pinning: the server-side decision, the same cases every language runs."""

import json
from datetime import datetime
from pathlib import Path

import pytest

from validonce import (
    ValidonceFormatError,
    check_rules,
    rules_header_value,
    rules_status_value,
    stale_rules_problem,
)

ROOT = Path(__file__).resolve().parents[2]
CASES = json.loads((ROOT / "conformance" / "pinning" / "check.json").read_text(encoding="utf-8"))[
    "cases"
]
H = "sha256-HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M="


def test_case_count() -> None:
    assert len(CASES) == 22


@pytest.mark.parametrize("case", CASES, ids=[c["id"] for c in CASES])
def test_pinning_case(case: dict) -> None:
    now = datetime.fromisoformat(case["now"].replace("Z", "+00:00"))
    got = check_rules(case["header"], case["current"], case.get("acceptHashes"), now)
    assert {"outcome": got.outcome, "submitted": got.submitted} == case["expect"]


def test_header_status_and_problem() -> None:
    assert rules_header_value(H) == ":HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=:"
    assert rules_status_value(H) == "stale; current=:HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=:"
    p = stale_rules_problem(check_rules(":" + H[7:] + ":", "sha256-other"))
    assert p["status"] == 412 and p["validonce"] == {"current": "sha256-other", "submitted": [H]}


def test_until_needs_an_offset() -> None:
    with pytest.raises(ValidonceFormatError):
        check_rules(":" + H[7:] + ":", "sha256-x", [{"hash": H, "until": "2026-12-01T00:00:00"}])
