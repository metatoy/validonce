// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

using System.Text.Json.Nodes;
using FluentValidation;
using FluentValidation.Results;

namespace Validonce.AspNetCore;

/// <summary>Minimal API support.</summary>
public static class ValidonceEndpointExtensions
{
    /// <summary>
    /// Validates every handler argument that has a registered <c>IValidator&lt;T&gt;</c> and answers failures with
    /// RFC 7807 ProblemDetails carrying <c>errors</c> and <c>validonce</c> (the issue list).
    /// </summary>
    public static TBuilder WithValidonce<TBuilder>(this TBuilder builder) where TBuilder : IEndpointConventionBuilder
        => builder.AddEndpointFilterFactory((factory, next) =>
        {
            var isService = factory.ApplicationServices.GetRequiredService<IServiceProviderIsService>();
            var targets = factory.MethodInfo.GetParameters()
                .Select((p, i) => (p, i))
                .Where(x => isService.IsService(typeof(IValidator<>).MakeGenericType(x.p.ParameterType)))
                .Select(x => (Index: x.i, Validator: typeof(IValidator<>).MakeGenericType(x.p.ParameterType)))
                .ToArray();
            if (targets.Length == 0) return next;
            return async ctx =>
            {
                var validators = targets
                    .Select(t => (t.Index, Validator: (IValidator)ctx.HttpContext.RequestServices.GetRequiredService(t.Validator)))
                    .ToList();
                if (ValidonceRulesCheck.Reject(ctx.HttpContext, validators.Select(v => v.Validator)) is { } stale)
                    return Results.Json(ValidonceRulesCheck.ProblemBody(ctx.HttpContext, stale.Check, stale.Rules),
                        contentType: "application/problem+json", statusCode: StatusCodes.Status412PreconditionFailed);
                var failures = new List<ValidationFailure>();
                foreach (var (index, validator) in validators)
                {
                    var arg = ctx.Arguments[index];
                    if (arg is null) continue;
                    var result = await validator.ValidateAsync(
                        new ValidationContext<object>(arg), ctx.HttpContext.RequestAborted);
                    failures.AddRange(result.Errors);
                }
                return failures.Count == 0 ? await next(ctx) : ValidonceProblem.Create(failures, ctx.HttpContext);
            };
        });

    /// <summary>
    /// Sets the <c>Validonce-Rules</c> check for this endpoint, over the global <see cref="ValidonceOptions"/>.
    /// Use it with <see cref="WithValidonce{TBuilder}"/>.
    /// </summary>
    /// <param name="builder">The endpoint builder.</param>
    /// <param name="mode">What to do with the <c>Validonce-Rules</c> request header on this endpoint.</param>
    /// <param name="exposeCurrent">Add <c>Validonce-Rules-Current</c> to every response.</param>
    /// <param name="includeRules">Put the current rule set in the 412 body.</param>
    /// <param name="openApiUrl">A URL of the current OpenAPI document for the 412 body. Null uses the global option.</param>
    public static TBuilder WithValidonceRules<TBuilder>(this TBuilder builder, RulesMode mode,
        bool exposeCurrent = false, bool includeRules = false, string? openApiUrl = null)
        where TBuilder : IEndpointConventionBuilder
        => builder.WithMetadata(new ValidonceRulesAttribute(mode)
        {
            ExposeCurrentHash = exposeCurrent,
            IncludeRulesWhenStale = includeRules,
            OpenApiUrl = openApiUrl,
        });
}

/// <summary>Builds the validation-failure response shared by minimal APIs and MVC.</summary>
public static class ValidonceProblem
{
    /// <summary>The issues Validonce rules produced, in evaluation order.</summary>
    internal static IReadOnlyList<Issue> Issues(IEnumerable<ValidationFailure> failures) =>
        failures.Select(f => f.CustomState).OfType<Issue>().ToList();

    /// <summary>The 422 (or configured status) ProblemDetails response for the failures.</summary>
    public static IResult Create(IEnumerable<ValidationFailure> failures, HttpContext http)
        => TypedResults.Problem(CreateDetails(failures, http));

    /// <summary>The ProblemDetails body: <c>errors</c> by property, plus the top-level <c>validonce</c> issue list.</summary>
    public static HttpValidationProblemDetails CreateDetails(IEnumerable<ValidationFailure> failures, HttpContext http)
    {
        var list = failures.ToList();
        var errors = list.GroupBy(f => f.PropertyName)
            .ToDictionary(g => g.Key, g => g.Select(f => f.ErrorMessage).ToArray());
        var status = (http.RequestServices.GetService<ValidonceOptions>() ?? new ValidonceOptions()).ValidationStatusCode;
        var problem = new HttpValidationProblemDetails(errors)
        {
            Status = status,
            Title = "One or more validation errors occurred.",
        };
        var issues = new JsonArray();
        foreach (var i in Issues(list)) issues.Add(i.ToJson());
        problem.Extensions["validonce"] = issues;
        return problem;
    }
}
