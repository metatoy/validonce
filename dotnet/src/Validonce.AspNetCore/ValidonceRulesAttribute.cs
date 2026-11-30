// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

namespace Validonce.AspNetCore;

/// <summary>
/// Sets the <c>Validonce-Rules</c> check for one route, over the global <see cref="ValidonceOptions"/>.
/// Put it on an MVC controller or action, or add it to a minimal API endpoint with
/// <see cref="ValidonceEndpointExtensions.WithValidonceRules{TBuilder}"/>. An action's attribute wins over its controller's.
/// <see cref="ValidonceOptions.AcceptHashes"/> and <see cref="ValidonceOptions.OnStaleRules"/> still come from the global options.
/// </summary>
[AttributeUsage(AttributeTargets.Class | AttributeTargets.Method, AllowMultiple = false, Inherited = true)]
public sealed class ValidonceRulesAttribute : Attribute
{
    /// <summary>Sets the mode for this route.</summary>
    /// <param name="mode">What to do with the <c>Validonce-Rules</c> request header on this route.</param>
    public ValidonceRulesAttribute(RulesMode mode) => Mode = mode;

    /// <summary>What to do with the <c>Validonce-Rules</c> request header on this route.</summary>
    public RulesMode Mode { get; }

    /// <summary>Add <c>Validonce-Rules-Current</c> to every response of this route (report and enforce modes).</summary>
    public bool ExposeCurrentHash { get; set; }

    /// <summary>Put the current rule set in this route's 412 body (<c>rules</c>).</summary>
    public bool IncludeRulesWhenStale { get; set; }

    /// <summary>A URL of the current OpenAPI document for this route's 412 body. Null uses the global option.</summary>
    public string? OpenApiUrl { get; set; }
}
