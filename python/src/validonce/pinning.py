# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC

"""Keeping clients current (rule-format-v1 "Keeping clients current").

The client sends the hashes of the rule sets it validated with in ``Validonce-Rules``; the
server compares them with the hash of the rule set it enforces. Every backend uses
:func:`check_rules`, and the shared cases in ``conformance/pinning/`` pin the decision.
"""

from __future__ import annotations

import base64
import binascii
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal

from .rules import ValidonceFormatError

__all__ = [
    "RULES_CURRENT_HEADER",
    "RULES_HEADER",
    "RULES_STATUS_HEADER",
    "STALE_RULES_TYPE",
    "AcceptHash",
    "RulesCheck",
    "RulesMode",
    "check_rules",
    "hash_to_byte_sequence",
    "parse_rules_header",
    "rules_header_value",
    "rules_status_value",
    "stale_rules_problem",
]

RULES_HEADER = "Validonce-Rules"
RULES_STATUS_HEADER = "Validonce-Rules-Status"
RULES_CURRENT_HEADER = "Validonce-Rules-Current"
STALE_RULES_TYPE = "https://schemas.metatoy.com/validonce/problems/stale-rules"

RulesMode = Literal["off", "report", "enforce"]
#: An extra hash treated as current: ``"sha256-..."`` or ``{"hash": ..., "until": <RFC 3339>}``.
AcceptHash = str | dict

_MEMBER = re.compile(
    r"^:([A-Za-z0-9+/]*={0,2}):((?:;[a-z*][a-z0-9_.*-]*(?:=[^;,]*)?)*)\Z", re.ASCII
)
_UNTIL = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})\Z", re.ASCII
)
_OWS = " \t"


@dataclass(frozen=True)
class RulesCheck:
    """``absent``: no usable header. ``current``: a submitted hash is current or accepted.
    ``stale``: none is."""

    outcome: Literal["absent", "current", "stale"]
    current: str
    submitted: list[str] = field(default_factory=list)


def parse_rules_header(value: str | None) -> list[str] | None:
    """Parse a ``Validonce-Rules`` value (an RFC 9651 List of byte sequences) into
    ``sha256-<base64>`` hashes, or None when it is missing, empty or does not parse."""
    if value is None:
        return None
    trimmed = value.strip(_OWS)
    if not trimmed:
        return None
    out: list[str] = []
    for raw in trimmed.split(","):
        m = _MEMBER.match(raw.strip(_OWS))
        if not m:
            return None
        params = m[2].split(";")[1:]
        alg = next((p for p in params if p == "alg" or p.startswith("alg=")), None)
        if alg is not None and alg != "alg=sha-256":
            continue
        body = m[1].rstrip("=")
        if len(body) % 4 == 1:
            return None
        try:
            digest = base64.b64decode(body + "=" * (-len(body) % 4))
        except (binascii.Error, ValueError):
            return None
        if len(digest) != 32:
            continue
        out.append("sha256-" + base64.b64encode(digest).decode("ascii"))
    return out or None


def check_rules(
    header: str | None,
    current: str,
    accept_hashes: list[AcceptHash] | None = None,
    now: datetime | None = None,
) -> RulesCheck:
    """Decide whether a request's rules are current. ``current`` is the server's hash."""
    submitted = parse_rules_header(header)
    if not submitted:
        return RulesCheck("absent", current)
    instant = now or datetime.now(timezone.utc)
    ok = {current}
    for a in accept_hashes or []:
        if isinstance(a, str):
            ok.add(a)
            continue
        until = a.get("until")
        if not isinstance(until, str) or not _UNTIL.match(until):
            raise ValidonceFormatError(f"accept_hashes: {until!r} is not a datetime with an offset")
        if instant < datetime.fromisoformat(until.replace("Z", "+00:00")):
            ok.add(a["hash"])
    outcome = "current" if any(h in ok for h in submitted) else "stale"
    return RulesCheck(outcome, current, submitted)


def hash_to_byte_sequence(h: str) -> str:
    """``sha256-<base64>`` as a Structured Field byte sequence, ``:<base64>:``."""
    if not h.startswith("sha256-"):
        raise ValidonceFormatError(f"not a sha256 hash: {h}")
    return f":{h[len('sha256-') :]}:"


def rules_header_value(*hashes: str) -> str:
    """The ``Validonce-Rules`` value a client sends."""
    return ", ".join(hash_to_byte_sequence(h) for h in hashes)


def rules_status_value(current: str) -> str:
    """The ``Validonce-Rules-Status`` value for a stale request."""
    return f"stale; current={hash_to_byte_sequence(current)}"


def stale_rules_problem(
    check: RulesCheck, rules: Any = None, openapi: str | None = None
) -> dict[str, Any]:
    """The 412 body (application/problem+json) for a stale request in enforce mode."""
    body: dict[str, Any] = {
        "type": STALE_RULES_TYPE,
        "title": "The rules this request was checked with are out of date.",
        "status": 412,
        "validonce": {"current": check.current, "submitted": list(check.submitted)},
    }
    if rules is not None:
        body["rules"] = rules
    if openapi is not None:
        body["openapi"] = openapi
    return body
