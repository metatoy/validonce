# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC
import base64

from fastapi.testclient import TestClient
from validonce import rule_set_hash

from app import app

client = TestClient(app)
VALID = {"email": "a@example.com", "country": "CA"}


def issues(r):
    return {d["ctx"]["ruleId"]: d for d in r.json()["detail"] if d["type"].startswith("validonce")}


def test_valid_contact_is_200() -> None:
    r = client.post("/contacts", json=VALID)
    assert r.status_code == 200
    assert r.json() == {"ok": True}


def test_each_rule_breaks_with_the_right_issue() -> None:
    cases = [
        ({"country": "CA"}, "Contact.at_least_one_of.email", "rules.contact_email_or_phone", "email"),
        (
            {**VALID, "street": "1 Main St"},
            "Contact.all_or_none.street",
            "rules.address_all_or_none",
            "street",
        ),
        (
            {**VALID, "country": "US"},
            "Contact.required_when.postalCode",
            "rules.postal_code_required_us",
            "postalCode",
        ),
        (
            {**VALID, "availableFrom": "2026-02-01", "availableTo": "2026-01-01"},
            "Contact.compare.availableTo",
            "rules.available_to_after_from",
            "availableTo",
        ),
    ]
    for body, rule_id, key, path in cases:
        r = client.post("/contacts", json=body)
        assert r.status_code == 422, rule_id
        d = issues(r)[rule_id]
        assert d["ctx"]["key"] == key
        assert d["loc"] == ["body", path]


def test_oversized_body_is_rejected() -> None:
    r = client.post("/contacts", json={**VALID, "street": "x" * 20_000})
    assert r.status_code == 413


def test_oversized_chunked_body_is_rejected() -> None:
    def gen():
        yield b'{"country":"CA","email":"a@b.co","street":"'
        yield b"x" * 20_000
        yield b'"}'

    r = client.post("/contacts", content=gen(), headers={"content-type": "application/json"})
    assert r.status_code == 413


def test_chunked_small_body_still_works() -> None:
    def gen():
        yield b'{"country":"CA",'
        yield b'"email":"a@b.co"}'

    r = client.post("/contacts", content=gen(), headers={"content-type": "application/json"})
    assert r.status_code == 200


# The playground's "Simulate a rule change" routes (examples/CONTRACT.md "ContactNext").
NEXT_HASH = "sha256-nVDyv5rCzLnk+vMfLZreejcBwosDQrNxbdAATXKt5nU="
CURRENT = ":" + base64.b64encode(base64.b64decode(NEXT_HASH[7:])).decode() + ":"
STALE = ":" + base64.b64encode(bytes([1]) * 32).decode() + ":"
# GB needs no postal code under either version of the rules.
VALID_NEXT = {"email": "a@example.com", "country": "GB"}


def test_contact_next_is_published_with_its_hash() -> None:
    schemas = app.openapi()["components"]["schemas"]
    assert rule_set_hash(schemas["ContactNext"]["x-validonce"]) == NEXT_HASH
    assert rule_set_hash(schemas["Contact"]["x-validonce"]) != NEXT_HASH


def test_next_report_handles_a_stale_request_and_flags_it() -> None:
    r = client.post("/contacts/next/report", json=VALID_NEXT, headers={"Validonce-Rules": STALE})
    assert r.status_code == 200
    assert r.json() == {"ok": True}
    assert r.headers["Validonce-Rules-Status"] == f"stale; current={CURRENT}"
    assert r.headers["Validonce-Rules-Current"] == CURRENT


def test_next_report_current_and_absent_headers_pass() -> None:
    for headers in ({"Validonce-Rules": CURRENT}, {}):
        r = client.post("/contacts/next/report", json=VALID_NEXT, headers=headers)
        assert r.status_code == 200
        assert "Validonce-Rules-Status" not in r.headers


def test_next_enforce_stale_is_412_problem_json_with_rules() -> None:
    r = client.post("/contacts/next/enforce", json=VALID_NEXT, headers={"Validonce-Rules": STALE})
    assert r.status_code == 412
    assert r.headers["content-type"].startswith("application/problem+json")
    body = r.json()
    assert body["validonce"]["current"] == NEXT_HASH
    assert rule_set_hash(body["rules"]) == NEXT_HASH


def test_next_enforce_current_and_absent_headers_pass() -> None:
    for headers in ({"Validonce-Rules": CURRENT}, {}):
        r = client.post("/contacts/next/enforce", json=VALID_NEXT, headers=headers)
        assert r.status_code == 200
        assert r.json() == {"ok": True}


def test_next_rules_need_a_postal_code_in_canada_but_contacts_does_not() -> None:
    r = client.post("/contacts/next/report", json=VALID)
    assert r.status_code == 422
    assert issues(r)["Contact.required_when.postalCode"]["ctx"]["key"] == "rules.postal_code_required_us_ca"
    assert client.post("/contacts", json=VALID).status_code == 200


def test_next_cors_allows_and_exposes_the_validonce_headers() -> None:
    origin = "http://localhost:5180"
    pre = client.options(
        "/contacts/next/enforce",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "validonce-rules,content-type",
        },
    )
    assert "validonce-rules" in pre.headers["access-control-allow-headers"].lower()
    r = client.post("/contacts/next/report", json=VALID_NEXT, headers={"Origin": origin})
    exposed = r.headers["access-control-expose-headers"]
    assert "Validonce-Rules-Status" in exposed and "Validonce-Rules-Current" in exposed


def test_next_body_over_16_kb_is_413() -> None:
    r = client.post("/contacts/next/enforce", json={**VALID_NEXT, "street": "x" * 20_000})
    assert r.status_code == 413


def test_contacts_next_report_flags_a_stale_request_that_also_breaks_the_new_rule():
    # The playground's report case: Canada without a postal code, sent with the old rules' hash.
    # FastAPI answers its own 422; the stale flag must survive on it.
    r = client.post(
        "/contacts/next/report",
        json={"email": "a@example.test", "country": "CA"},
        headers={"Validonce-Rules": STALE},
    )
    assert r.status_code == 422
    assert r.headers["validonce-rules-status"].startswith("stale; current=:")
