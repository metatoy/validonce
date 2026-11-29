// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

namespace Validonce.AspNetCore;

/// <summary>Options for Validonce in ASP.NET Core.</summary>
public sealed class ValidonceOptions
{
    /// <summary>
    /// Status of a validation-failure response. Default 422: the body parsed, but its content breaks the rules
    /// (FastAPI answers 422 too, so one client handles both backends). Set 400 to match ASP.NET's built-in validation.
    /// </summary>
    public int ValidationStatusCode { get; set; } = StatusCodes.Status422UnprocessableEntity;

    /// <summary>
    /// What to do with the <c>Validonce-Rules</c> request header (rule format v1, "Keeping clients current").
    /// <see cref="RulesMode.Off"/> (default): nothing. <see cref="RulesMode.Report"/>: answer normally and add
    /// <c>Validonce-Rules-Status</c> to a stale request's response. <see cref="RulesMode.Enforce"/>: answer a stale
    /// request with 412 before validation and the handler. A request without the header is always handled.
    /// </summary>
    public RulesMode Rules { get; set; } = RulesMode.Off;

    /// <summary>Extra hashes treated as current, such as the previous release's (grace after a deploy).</summary>
    public IList<AcceptHash> AcceptHashes { get; } = new List<AcceptHash>();

    /// <summary>In report and enforce modes, add <c>Validonce-Rules-Current</c> to every response of a route with rules.</summary>
    public bool ExposeCurrentHash { get; set; }

    /// <summary>Put the current rule set in the 412 body (<c>rules</c>), so a client can recover without a fetch.</summary>
    public bool IncludeRulesWhenStale { get; set; }

    /// <summary>A URL of the current OpenAPI document, put in the 412 body (<c>openapi</c>).</summary>
    public string? OpenApiUrl { get; set; }

    /// <summary>Called for every stale request in report and enforce modes, for logs or metrics.</summary>
    public Action<HttpContext, RulesCheck>? OnStaleRules { get; set; }
}
