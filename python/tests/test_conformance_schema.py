# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC

import json
from pathlib import Path

import pytest
from jsonschema import Draft202012Validator
from referencing import Registry, Resource
from referencing.jsonschema import DRAFT202012

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_DIR = ROOT / "conformance" / "schema"
RULES_DIR = ROOT / "conformance" / "rules"


def _load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def test_schemas_are_valid_and_cases_conform() -> None:
    schemas = sorted(SCHEMA_DIR.glob("*.schema.json"))
    if not schemas:
        pytest.skip("no conformance schemas yet")
    for schema_path in schemas:
        Draft202012Validator.check_schema(_load(schema_path))

    case_schema_path = SCHEMA_DIR / "case.schema.json"
    cases = sorted(RULES_DIR.glob("*.json"))
    if not case_schema_path.exists() or not cases:
        pytest.skip("no case schema or case files yet")

    registry = Registry().with_resources(
        (doc["$id"], Resource.from_contents(doc, default_specification=DRAFT202012))
        for doc in (_load(p) for p in schemas)
        if "$id" in doc
    )
    validator = Draft202012Validator(_load(case_schema_path), registry=registry)
    failures = []
    for case in cases:
        for err in validator.iter_errors(_load(case)):
            failures.append(f"{case.name}: {err.json_path}: {err.message}")
    assert not failures, "\n".join(failures)


def test_regex_fixtures_conform_and_findings_resolve() -> None:
    schema = _load(SCHEMA_DIR / "regex-case.schema.json")
    Draft202012Validator.check_schema(schema)
    validator = Draft202012Validator(schema)
    fixtures = sorted((ROOT / "conformance" / "regex").glob("*.json"))
    assert fixtures, "no regex fixtures"
    failures, case_ids = [], set()
    for path in fixtures:
        doc = _load(path)
        failures += [f"{path.name}: {e.json_path}: {e.message}" for e in validator.iter_errors(doc)]
        for case in doc["cases"]:
            assert case["id"] not in case_ids, f"duplicate case id {case['id']}"
            case_ids.add(case["id"])
    assert not failures, "\n".join(failures)
    findings = _load(ROOT / "docs" / "regex-findings.json")["findings"]
    referenced = {cid for f in findings for cid in f["cases"]}
    assert referenced <= case_ids, f"findings cite missing cases: {sorted(referenced - case_ids)}"
    assert case_ids <= referenced, f"cases in no finding: {sorted(case_ids - referenced)}"


def _dialect_validator(name: str = "dialect-v1.json") -> Draft202012Validator:
    """A published dialect with every schema it uses resolvable offline: ours, the 2020-12
    meta-schemas, and the OpenAPI 3.1 base dialect (tests/fixtures/oas31, a verbatim copy)."""
    from jsonschema_specifications import REGISTRY as SPECS

    pub = ROOT / "schemas" / "validonce"
    docs = [
        *(_load(p) for p in sorted(SCHEMA_DIR.glob("*.schema.json"))),
        *(_load(p) for p in sorted(pub.glob("dialect-*.json"))),
        _load(pub / "meta" / "rules-v1.json"),
        *(_load(p) for p in sorted((Path(__file__).parent / "fixtures" / "oas31").glob("*.json"))),
    ]
    registry = SPECS.with_resources(
        (d["$id"], Resource.from_contents(d, default_specification=DRAFT202012)) for d in docs
    )
    return Draft202012Validator(_load(pub / name), registry=registry)


@pytest.mark.parametrize("dialect", ["dialect-v1.json", "dialect-oas31-v1.json"])
def test_golden_openapi_schemas_conform_to_the_dialect(dialect: str) -> None:
    """Every schema object in the golden OpenAPI documents is valid under both validonce dialects,
    including its x-validonce rules, and a broken rule anywhere in a schema is caught."""
    validator = _dialect_validator(dialect)
    golden = sorted((ROOT / "conformance" / "golden").glob("*.openapi.json"))
    assert golden, "no golden OpenAPI documents"
    checked = 0
    for path in golden:
        for name, schema in _load(path)["components"]["schemas"].items():
            errors = [
                f"{path.name} {name}: {e.json_path}: {e.message}"
                for e in validator.iter_errors(schema)
            ]
            assert not errors, "\n".join(errors)
            checked += "x-validonce" in schema
    assert checked >= 2, "expected the golden documents to carry x-validonce rules"

    bad_rule = {"id": "x", "kind": "nope", "message": {"key": "k"}}
    broken = {"type": "object", "x-validonce": {"version": 1, "rules": [bad_rule]}}
    assert list(validator.iter_errors(broken)), "an unknown rule kind must fail"
    nested = {"type": "object", "properties": {"inner": broken}}
    assert list(validator.iter_errors(nested)), "x-validonce is checked in nested schemas too"


def test_oas31_dialect_keeps_openapi_keywords() -> None:
    """dialect-oas31-v1 still checks OpenAPI's own keywords (discriminator, externalDocs), which
    dialect-v1 does not know, so switching jsonSchemaDialect to it loses nothing."""
    oas = _dialect_validator("dialect-oas31-v1.json")
    plain = _dialect_validator("dialect-v1.json")
    bad = {"type": "object", "discriminator": {"mapping": {}}, "externalDocs": {}}
    assert list(oas.iter_errors(bad)), "discriminator needs propertyName, externalDocs needs url"
    assert not list(plain.iter_errors(bad)), "plain 2020-12 treats them as unknown keywords"
    good = {
        "type": "object",
        "discriminator": {"propertyName": "kind"},
        "externalDocs": {"url": "https://example.test/docs"},
        "example": {"kind": "a"},
        "x-validonce": {"version": 1, "rules": []},
    }
    assert not list(oas.iter_errors(good))


def test_vocabulary_meta_schema_checks_only_x_validonce() -> None:
    """meta/rules-v1.json is the vocabulary on its own: it checks x-validonce and nothing else."""
    from jsonschema_specifications import REGISTRY as SPECS

    pub = ROOT / "schemas" / "validonce"
    meta = _load(pub / "meta" / "rules-v1.json")
    docs = [*(_load(p) for p in sorted(SCHEMA_DIR.glob("*.schema.json"))), meta]
    registry = SPECS.with_resources(
        (d["$id"], Resource.from_contents(d, default_specification=DRAFT202012)) for d in docs
    )
    v = Draft202012Validator(meta, registry=registry)
    assert not list(v.iter_errors({"type": 5, "x-validonce": {"version": 1, "rules": []}}))
    assert list(v.iter_errors({"x-validonce": {"version": 2, "rules": []}}))


def test_rules_file_schema_accepts_extract_output() -> None:
    """The rules-file schema (validonce extract --format json, *.validonce.json) accepts the
    golden rules keyed by schema name, with an optional $schema, and rejects a broken rule."""
    docs = [_load(p) for p in sorted(SCHEMA_DIR.glob("*.schema.json"))]
    registry = Registry().with_resources(
        (d["$id"], Resource.from_contents(d, default_specification=DRAFT202012)) for d in docs
    )
    validator = Draft202012Validator(
        _load(SCHEMA_DIR / "rules-file-v1.schema.json"), registry=registry
    )
    schemas = _load(ROOT / "conformance" / "golden" / "aspnet.openapi.json")["components"][
        "schemas"
    ]
    extracted = {name: s["x-validonce"] for name, s in schemas.items() if "x-validonce" in s}
    assert extracted
    extracted["$schema"] = "https://schemas.metatoy.com/validonce/rules-file-v1.json"
    assert not list(validator.iter_errors(extracted))
    assert list(validator.iter_errors({"Signup": {"version": 1, "rules": [{"kind": "nope"}]}}))


def test_invalid_rule_sets_are_rejected_by_the_schema() -> None:
    """Every conformance/invalid case fails rules-v1.json, except those marked schemaRejects: false,
    which must pass it, so the marker stays honest. Each language's runner checks that its parser
    rejects all of them."""
    schemas = [_load(p) for p in sorted(SCHEMA_DIR.glob("*.schema.json"))]
    registry = Registry().with_resources(
        (doc["$id"], Resource.from_contents(doc, default_specification=DRAFT202012))
        for doc in schemas
        if "$id" in doc
    )
    file_validator = Draft202012Validator(
        _load(SCHEMA_DIR / "invalid-case.schema.json"), registry=registry
    )
    rules_validator = Draft202012Validator(
        _load(SCHEMA_DIR / "rule-format-v1.schema.json"), registry=registry
    )
    files = sorted((ROOT / "conformance" / "invalid").glob("*.json"))
    assert files, "no invalid-case files"
    problems, ids = [], set()
    for path in files:
        doc = _load(path)
        problems += [
            f"{path.name}: {e.json_path}: {e.message}" for e in file_validator.iter_errors(doc)
        ]
        for case in doc["cases"]:
            assert case["id"] not in ids, f"duplicate case id {case['id']}"
            ids.add(case["id"])
            rejected = any(True for _ in rules_validator.iter_errors(case["ruleSet"]))
            if case.get("schemaRejects", True) and not rejected:
                problems.append(
                    f"{case['id']}: the schema accepts it, but it is marked as schema-rejected"
                )
            if not case.get("schemaRejects", True) and rejected:
                problems.append(
                    f"{case['id']}: the schema rejects it, so drop schemaRejects: false"
                )
    assert not problems, "\n".join(problems)


def test_hash_cases_follow_their_schema() -> None:
    """conformance/hash files validate against hash-case-v1.json (whose rule sets must pass
    rules-v1.json), ids are unique, and every golden case names a real golden document."""
    docs = [_load(p) for p in sorted(SCHEMA_DIR.glob("*.schema.json"))]
    registry = Registry().with_resources(
        (d["$id"], Resource.from_contents(d, default_specification=DRAFT202012)) for d in docs
    )
    validator = Draft202012Validator(_load(SCHEMA_DIR / "hash-case.schema.json"), registry=registry)
    ids: list[str] = []
    for path in sorted((ROOT / "conformance" / "hash").glob("*.json")):
        doc = _load(path)
        errors = [f"{path.name}: {e.json_path}: {e.message}" for e in validator.iter_errors(doc)]
        assert not errors, "\n".join(errors)
        for c in doc["cases"]:
            ids.append(c["id"])
            if "document" in c:
                assert (ROOT / "conformance" / "golden" / c["document"]).is_file(), c["document"]
    assert ids and len(ids) == len(set(ids)), "hash case ids must be unique"


def test_pinning_cases_follow_their_schema() -> None:
    """conformance/pinning files validate against pinning-case-v1.json, with unique ids."""
    validator = Draft202012Validator(_load(SCHEMA_DIR / "pinning-case.schema.json"))
    ids: list[str] = []
    for path in sorted((ROOT / "conformance" / "pinning").glob("*.json")):
        doc = _load(path)
        errors = [f"{path.name}: {e.json_path}: {e.message}" for e in validator.iter_errors(doc)]
        assert not errors, "\n".join(errors)
        ids += [c["id"] for c in doc["cases"]]
    assert ids and len(ids) == len(set(ids)), "pinning case ids must be unique"
