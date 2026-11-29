# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC

"""conformance/hash: rule-set identity, the same cases every language runs."""

import json
from pathlib import Path

import pytest

from validonce import ValidonceFormatError, canonical_json, rule_set_hash, rule_sets_hashes

ROOT = Path(__file__).resolve().parents[2]
HASH = ROOT / "conformance" / "hash"


def _cases(name: str) -> list[dict]:
    return json.loads((HASH / name).read_text(encoding="utf-8"))["cases"]


RULE_SETS = _cases("rule-sets.json")
GOLDEN = _cases("golden.json")
NUMBERS = _cases("numbers.json")


def test_case_counts() -> None:
    assert len(RULE_SETS) == 20
    assert len(GOLDEN) == 6
    assert len(NUMBERS) == 400


def test_numbers() -> None:
    wrong = [c["id"] for c in NUMBERS if canonical_json(c["value"]) != c["canonical"]]
    assert not wrong, wrong


@pytest.mark.parametrize("case", RULE_SETS, ids=[c["id"] for c in RULE_SETS])
def test_rule_set_hash(case: dict) -> None:
    assert canonical_json(case["ruleSet"]) == case["canonical"]
    assert rule_set_hash(case["ruleSet"]) == case["hash"]


@pytest.mark.parametrize("case", GOLDEN, ids=[c["id"] for c in GOLDEN])
def test_golden_document_hashes(case: dict) -> None:
    doc = json.loads(
        (ROOT / "conformance" / "golden" / case["document"]).read_text(encoding="utf-8")
    )
    assert rule_sets_hashes(doc) == case["hashes"]


def test_rejects_an_invalid_rule_set() -> None:
    with pytest.raises(ValidonceFormatError):
        rule_set_hash({"version": 1, "rules": [{"id": "x", "kind": "nope"}]})


def test_rejects_a_non_finite_number() -> None:
    with pytest.raises(ValidonceFormatError):
        canonical_json(float("nan"))
