# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC

"""FastAPI: the Validonce-Rules check (keeping clients current)."""

from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from validonce import rule_set_hash, rules_header_value
from validonce.fastapi import add_rules_exception_handler, rules_check

from .test_pydantic import BAD, Signup

OLD = rule_set_hash({"version": 1, "rules": []})
CURRENT = rule_set_hash(Signup.export_rules())
OK = {"plan": "free", "start": "2026-01-01"}
seen: list[str] = []

app = FastAPI()
add_rules_exception_handler(app)


@app.post("/enforce", dependencies=[Depends(rules_check(Signup, mode="enforce"))])
def enforce(body: Signup) -> dict:
    return {"ok": True}


@app.post(
    "/report",
    dependencies=[
        Depends(
            rules_check(
                Signup,
                mode="report",
                expose_current=True,
                on_stale=lambda c, _r: seen.append(c.outcome),
            )
        )
    ],
)
def report(body: Signup) -> dict:
    return {"ok": True}


@app.post(
    "/grace",
    dependencies=[
        Depends(
            rules_check(
                Signup,
                accept_hashes=[{"hash": OLD, "until": "2999-01-01T00:00:00Z"}],
                include_rules=True,
                openapi="/openapi.json",
            )
        )
    ],
)
def grace(body: Signup) -> dict:
    return {"ok": True}


client = TestClient(app)


def _h(h: str) -> dict:
    return {"Validonce-Rules": rules_header_value(h)}


def test_current_hash_is_the_published_one() -> None:
    schema = app.openapi()["components"]["schemas"]["Signup"]
    assert rule_set_hash(schema["x-validonce"]) == CURRENT


def test_enforce_stale_gets_412_before_body_validation() -> None:
    r = client.post("/enforce", json=BAD, headers=_h(OLD))
    assert r.status_code == 412
    assert r.headers["content-type"].startswith("application/problem+json")
    body = r.json()
    assert body["status"] == 412
    assert body["validonce"] == {"current": CURRENT, "submitted": [OLD]}


def test_enforce_current_and_absent_are_handled() -> None:
    assert client.post("/enforce", json=OK, headers=_h(CURRENT)).status_code == 200
    assert client.post("/enforce", json=OK).status_code == 200
    assert client.post("/enforce", json=BAD, headers=_h(CURRENT)).status_code == 422


def test_report_flags_and_exposes() -> None:
    r = client.post("/report", json=OK, headers=_h(OLD))
    assert r.status_code == 200
    assert r.headers["validonce-rules-status"] == f"stale; current=:{CURRENT[7:]}:"
    assert r.headers["validonce-rules-current"] == rules_header_value(CURRENT)
    assert seen == ["stale"]


def test_grace_and_rules_in_the_412_body() -> None:
    assert client.post("/grace", json=OK, headers=_h(OLD)).status_code == 200
    other = rule_set_hash(
        {
            "version": 1,
            "rules": [
                {
                    "id": "x",
                    "kind": "at_least_one_of",
                    "fields": ["a", "b"],
                    "message": {"key": "k"},
                }
            ],
        }
    )
    r = client.post("/grace", json=OK, headers=_h(other))
    assert r.status_code == 412
    assert rule_set_hash(r.json()["rules"]) == CURRENT
    assert r.json()["openapi"] == "/openapi.json"


def test_report_keeps_the_status_header_on_a_422() -> None:
    """A stale request that also breaks a rule: FastAPI's 422 must still carry the stale flag."""
    r = client.post("/report", json=BAD, headers=_h(OLD))
    assert r.status_code == 422
    assert r.headers["validonce-rules-status"] == f"stale; current=:{CURRENT[7:]}:"
    assert r.headers["validonce-rules-current"] == rules_header_value(CURRENT)
