// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

using System.Collections.Concurrent;
using System.Text.Json.Nodes;
using FluentValidation;
using Validonce.FluentValidation;

namespace Validonce.AspNetCore;

/// <summary>The <c>Validonce-Rules</c> check shared by minimal APIs and MVC.</summary>
internal static class ValidonceRulesCheck
{
    private static readonly ConcurrentDictionary<Type, (string Hash, JsonObject Rules)> Published = new();

    /// <summary>The hash and rule set a validator publishes in the OpenAPI document (cached per validator type).</summary>
    internal static (string Hash, JsonObject Rules) PublishedRules(IRuleExporter exporter) =>
        Published.GetOrAdd(exporter.GetType(), _ =>
        {
            var json = exporter.ExportRules().ToJson();
            return (RuleSetHash.Compute(json), json);
        });

    /// <summary>
    /// Runs the check for the validators of one request. Returns the stale check when the request must be
    /// rejected (enforce mode), otherwise null; sets the response headers for report mode and early notice.
    /// </summary>
    internal static (RulesCheck Check, JsonObject Rules)? Reject(HttpContext http, IEnumerable<IValidator> validators)
    {
        var options = http.RequestServices.GetService<ValidonceOptions>() ?? new ValidonceOptions();
        var route = http.GetEndpoint()?.Metadata.GetMetadata<ValidonceRulesAttribute>();
        var mode = route?.Mode ?? options.Rules;
        if (mode == RulesMode.Off) return null;
        var published = validators.OfType<IRuleExporter>().Select(PublishedRules).DistinctBy(p => p.Hash).ToList();
        if (published.Count == 0) return null;
        if (route?.ExposeCurrentHash ?? options.ExposeCurrentHash)
            http.Response.Headers[RulesPinning.CurrentHeader] = RulesPinning.HeaderValue(published.Select(p => p.Hash).ToArray());
        var header = http.Request.Headers[RulesPinning.Header].ToString(); // several field lines join with ","
        foreach (var (hash, rules) in published)
        {
            var check = RulesPinning.Check(header.Length == 0 ? null : header, hash, options.AcceptHashes);
            if (check.Outcome != RulesOutcome.Stale) continue;
            options.OnStaleRules?.Invoke(http, check);
            if (mode == RulesMode.Enforce) return (check, rules);
            http.Response.Headers[RulesPinning.StatusHeader] = RulesPinning.StatusValue(hash);
            return null;
        }
        return null;
    }

    /// <summary>The 412 body for a stale request.</summary>
    internal static JsonObject ProblemBody(HttpContext http, RulesCheck check, JsonObject rules)
    {
        var options = http.RequestServices.GetService<ValidonceOptions>() ?? new ValidonceOptions();
        var route = http.GetEndpoint()?.Metadata.GetMetadata<ValidonceRulesAttribute>();
        var include = route?.IncludeRulesWhenStale ?? options.IncludeRulesWhenStale;
        return RulesPinning.StaleProblem(check, include ? rules : null, route?.OpenApiUrl ?? options.OpenApiUrl);
    }
}
