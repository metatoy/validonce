# SPDX-License-Identifier: Apache-2.0
# Copyright 2026 Metatoy LLC

"""FastAPI: keeping clients current (rule-format-v1 "Keeping clients current").

``rules_check(Model, mode=...)`` is a dependency that compares the request's ``Validonce-Rules``
header with the hash of the model's rules, as they are published in the OpenAPI document. FastAPI
solves dependencies before it validates the body, so a stale request is answered first::

    app = FastAPI()
    add_rules_exception_handler(app)

    @app.post("/signup", dependencies=[Depends(rules_check(Signup, mode="enforce"))])
    def signup(body: Signup) -> dict: ...

Requires ``fastapi`` (not a dependency of the ``validonce`` package).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse

from .hash import rule_set_hash
from .pinning import (
    RULES_CURRENT_HEADER,
    RULES_HEADER,
    RULES_STATUS_HEADER,
    AcceptHash,
    RulesCheck,
    RulesMode,
    check_rules,
    rules_header_value,
    rules_status_value,
    stale_rules_problem,
)
from .pydantic import ValidonceModel

__all__ = ["StaleRulesError", "add_rules_exception_handler", "rules_check"]


class StaleRulesError(HTTPException):
    """Raised by :func:`rules_check` in enforce mode: a 412 carrying the stale-rules problem."""

    def __init__(self, problem: dict[str, Any]) -> None:
        super().__init__(status_code=412, detail=problem)
        self.problem = problem


def add_rules_exception_handler(app: FastAPI) -> None:
    """Send :class:`StaleRulesError` as ``application/problem+json`` (without it, FastAPI wraps the
    problem in ``{"detail": ...}``)."""

    async def handler(_request: Request, exc: Exception) -> JSONResponse:
        assert isinstance(exc, StaleRulesError)
        return JSONResponse(exc.problem, status_code=412, media_type="application/problem+json")

    app.add_exception_handler(StaleRulesError, handler)


def rules_check(
    model: type[ValidonceModel],
    *,
    mode: RulesMode = "enforce",
    accept_hashes: list[AcceptHash] | None = None,
    expose_current: bool = False,
    include_rules: bool = False,
    openapi: str | None = None,
    on_stale: Callable[[RulesCheck, Request], None] | None = None,
) -> Callable[[Request, Response], None]:
    """A dependency that checks ``Validonce-Rules`` against ``model``'s rules.

    ``report`` adds ``Validonce-Rules-Status`` to a stale request's response; ``enforce`` raises
    :class:`StaleRulesError` (412). A request without the header always passes.
    """
    rules = model.export_rules()
    current = rule_set_hash(rules)

    def check(request: Request, response: Response) -> None:
        if mode == "off":
            return
        if expose_current:
            response.headers[RULES_CURRENT_HEADER] = rules_header_value(current)
        values = request.headers.getlist(RULES_HEADER)
        result = check_rules(", ".join(values) if values else None, current, accept_hashes)
        if result.outcome != "stale":
            return
        if on_stale is not None:
            on_stale(result, request)
        if mode == "report":
            response.headers[RULES_STATUS_HEADER] = rules_status_value(current)
            return
        raise StaleRulesError(
            stale_rules_problem(result, rules if include_rules else None, openapi)
        )

    return check
