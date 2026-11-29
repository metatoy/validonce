# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC

"""Rule-set identity (rule-format-v1 "Rule-set identity").

SHA-256 over the RFC 8785 (JCS) form of an ``x-validonce`` value, written as ``sha256-<base64>``
(standard base64 with padding, as in Subresource Integrity). No dependencies.
"""

from __future__ import annotations

import base64
import hashlib
import json
import math
from decimal import Decimal
from typing import Any

from .rules import ValidonceFormatError, parse_rule_set

__all__ = ["canonical_json", "rule_set_hash", "rule_sets_hashes"]


def rule_set_hash(rule_set: Any) -> str:
    """The identity of a rule set: ``sha256-`` and the base64 of SHA-256 over its JCS form.

    The value must be a valid rule set (it is parsed first). It is hashed exactly as given, so hash
    the ``x-validonce`` value as it is published.
    """
    parse_rule_set(rule_set)
    digest = hashlib.sha256(canonical_json(rule_set).encode("utf-8")).digest()
    return "sha256-" + base64.b64encode(digest).decode("ascii")


def rule_sets_hashes(document: Any) -> dict[str, str]:
    """The hash of every rule set in an OpenAPI 3.x document, keyed by component schema name."""
    components = document.get("components") if isinstance(document, dict) else None
    schemas = components.get("schemas") if isinstance(components, dict) else None
    if not isinstance(schemas, dict):
        return {}
    return {
        name: rule_set_hash(s["x-validonce"])
        for name, s in sorted(schemas.items())
        if isinstance(s, dict) and "x-validonce" in s
    }


def canonical_json(value: Any) -> str:
    """RFC 8785: keys sorted by UTF-16 code units, no whitespace, ECMAScript string and number
    forms. Every number is an IEEE 754 double, so ``1.0`` is ``1`` and ``-0`` is ``0``."""
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, (int, float)):
        return _number(float(value))
    if isinstance(value, str):
        # Python's escaping with ensure_ascii=False is ECMAScript's: ", \\ and controls only.
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(canonical_json(v) for v in value) + "]"
    if isinstance(value, dict):
        keys = sorted(value, key=lambda k: k.encode("utf-16-be", "surrogatepass"))
        return (
            "{"
            + ",".join(
                json.dumps(k, ensure_ascii=False) + ":" + canonical_json(value[k]) for k in keys
            )
            + "}"
        )
    raise ValidonceFormatError(f"cannot canonicalize a {type(value).__name__}")


def _number(x: float) -> str:
    """ECMAScript Number::toString for a finite double (repr gives the shortest digits)."""
    if not math.isfinite(x):
        raise ValidonceFormatError("a number in a rule set must be finite")
    if x == 0:
        return "0"
    if x < 0:
        return "-" + _number(-x)
    sign, digits, exp = Decimal(repr(x)).normalize().as_tuple()
    s = "".join(map(str, digits))
    k = len(s)
    n = k + int(exp)
    if k <= n <= 21:
        return s + "0" * (n - k)
    if 0 < n <= 21:
        return s[:n] + "." + s[n:]
    if -6 < n <= 0:
        return "0." + "0" * (-n) + s
    e = n - 1
    mantissa = s if k == 1 else s[0] + "." + s[1:]
    return f"{mantissa}e{'+' if e >= 0 else '-'}{abs(e)}"
