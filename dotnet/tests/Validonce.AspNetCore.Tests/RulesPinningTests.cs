// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using Validonce;
using Xunit;

namespace Validonce.AspNetCore.Tests;

/// <summary>An action that overrides the global mode, and a controller whose actions inherit its override.</summary>
[ApiController]
[Route("mvc/pinned")]
public sealed class PinnedBookingsController : ControllerBase
{
    /// <summary>Enforce, with the rules in the 412 body.</summary>
    [HttpPost("enforce")]
    [ValidonceRules(RulesMode.Enforce, ExposeCurrentHash = true, IncludeRulesWhenStale = true)]
    public IActionResult Enforce([FromBody] Booking booking) => Ok(booking);

    /// <summary>Report.</summary>
    [HttpPost("report")]
    [ValidonceRules(RulesMode.Report)]
    public IActionResult Report([FromBody] Booking booking) => Ok(booking);
}

/// <summary>A controller-level override.</summary>
[ApiController]
[Route("mvc/enforced")]
[ValidonceRules(RulesMode.Enforce)]
public sealed class EnforcedBookingsController : ControllerBase
{
    /// <summary>Inherits the controller's enforce mode.</summary>
    [HttpPost]
    public IActionResult Create([FromBody] Booking booking) => Ok(booking);

    /// <summary>The action's attribute wins over the controller's.</summary>
    [HttpPost("off")]
    [ValidonceRules(RulesMode.Off)]
    public IActionResult Off([FromBody] Booking booking) => Ok(booking);
}

/// <summary>Keeping clients current: the Validonce-Rules check in minimal APIs and MVC.</summary>
public class RulesPinningTests
{
    private const string Valid = """{"plan":"pro","company":"Acme","start":"2026-05-01","end":"2026-05-02","quantity":1,"email":"a@example.test"}""";
    private const string Invalid = """{"plan":"pro","start":"2026-05-02","end":"2026-05-01","quantity":0}""";
    private static readonly string Old = RuleSetHash.Compute(JsonNode.Parse("""{"version":1,"rules":[]}"""));
    private static readonly string Current = new BookingValidator().ExportRules().Hash();

    private static async Task<(WebApplication App, HttpClient Client)> StartAsync(Action<ValidonceOptions> configure)
    {
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseTestServer();
        builder.Services.AddValidonce(configure, typeof(BookingValidator).Assembly);
        builder.Services.AddOpenApi(o => o.AddValidonceSchemaTransformer());
        builder.Services.AddControllers().AddApplicationPart(typeof(BookingsController).Assembly);
        builder.Services.AddValidonceMvc();
        var app = builder.Build();
        app.MapOpenApi();
        app.MapControllers();
        app.MapPost("/bookings", (Booking b) => Results.Ok(b)).WithValidonce();
        app.MapPost("/bookings/enforce", (Booking b) => Results.Ok(b)).WithValidonce()
            .WithValidonceRules(RulesMode.Enforce, exposeCurrent: true, includeRules: true);
        app.MapPost("/bookings/report", (Booking b) => Results.Ok(b)).WithValidonce()
            .WithValidonceRules(RulesMode.Report);
        await app.StartAsync();
        return (app, app.GetTestClient());
    }

    private static Task<HttpResponseMessage> Post(HttpClient client, string path, string body, string? hash)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, path) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        if (hash is not null) req.Headers.Add(RulesPinning.Header, RulesPinning.HeaderValue(hash));
        return client.SendAsync(req);
    }

    [Fact]
    public async Task TheCurrentHashIsTheHashOfThePublishedRules()
    {
        var (app, client) = await StartAsync(o => o.Rules = RulesMode.Enforce);
        await using var _ = app;
        var doc = JsonNode.Parse(await client.GetStringAsync("/openapi/v1.json"))!;
        Assert.Equal(Current, RuleSetHash.Compute(doc["components"]!["schemas"]!["Booking"]!["x-validonce"]));
    }

    [Theory]
    [InlineData("/bookings")]
    [InlineData("/mvc/bookings")]
    public async Task Enforce_StaleRequest_Gets412BeforeValidation(string path)
    {
        var (app, client) = await StartAsync(o => o.Rules = RulesMode.Enforce);
        await using var _ = app;
        var response = await Post(client, path, Invalid, Old);
        Assert.Equal(HttpStatusCode.PreconditionFailed, response.StatusCode);
        Assert.Equal("application/problem+json", response.Content.Headers.ContentType!.MediaType);
        var p = JsonNode.Parse(await response.Content.ReadAsStringAsync())!;
        Assert.Equal(RulesPinning.StaleRulesType, p["type"]!.GetValue<string>());
        Assert.Equal(Current, p["validonce"]!["current"]!.GetValue<string>());
        Assert.Equal(Old, p["validonce"]!["submitted"]![0]!.GetValue<string>());
        Assert.Null(p["rules"]);
    }

    [Theory]
    [InlineData("/bookings")]
    [InlineData("/mvc/bookings")]
    public async Task Enforce_CurrentOrAbsentHeader_IsHandled(string path)
    {
        var (app, client) = await StartAsync(o => o.Rules = RulesMode.Enforce);
        await using var _ = app;
        Assert.Equal(HttpStatusCode.OK, (await Post(client, path, Valid, Current)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Post(client, path, Valid, null)).StatusCode);
        Assert.Equal((HttpStatusCode)422, (await Post(client, path, Invalid, Current)).StatusCode);
    }

    [Fact]
    public async Task Report_StaleRequest_IsHandledAndFlagged()
    {
        RulesCheck? seen = null;
        var (app, client) = await StartAsync(o => { o.Rules = RulesMode.Report; o.OnStaleRules = (_, c) => seen = c; });
        await using var _ = app;
        var response = await Post(client, "/bookings", Valid, Old);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(RulesPinning.StatusValue(Current), response.Headers.GetValues(RulesPinning.StatusHeader).Single());
        Assert.Equal(RulesOutcome.Stale, seen!.Outcome);
    }

    [Fact]
    public async Task Off_IgnoresTheHeader()
    {
        var (app, client) = await StartAsync(_ => { });
        await using var _ = app;
        var response = await Post(client, "/bookings", Valid, Old);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.False(response.Headers.Contains(RulesPinning.StatusHeader));
    }

    [Fact]
    public async Task Enforce_AcceptedHash_IsHandled_AndTheBodyCanCarryTheRules()
    {
        var (app, client) = await StartAsync(o =>
        {
            o.Rules = RulesMode.Enforce;
            o.AcceptHashes.Add(new AcceptHash(Old, DateTimeOffset.UtcNow.AddHours(1)));
            o.IncludeRulesWhenStale = true;
            o.OpenApiUrl = "/openapi/v1.json";
            o.ExposeCurrentHash = true;
        });
        await using var _ = app;
        var ok = await Post(client, "/bookings", Valid, Old);
        Assert.Equal(HttpStatusCode.OK, ok.StatusCode);
        Assert.Equal(RulesPinning.HeaderValue(Current), ok.Headers.GetValues(RulesPinning.CurrentHeader).Single());

        var other = RuleSetHash.Compute(JsonNode.Parse("""{"version":1,"rules":[{"id":"x","kind":"at_least_one_of","fields":["a","b"],"message":{"key":"k"}}]}"""));
        var stale = await Post(client, "/bookings", Valid, other);
        Assert.Equal(HttpStatusCode.PreconditionFailed, stale.StatusCode);
        var p = JsonNode.Parse(await stale.Content.ReadAsStringAsync())!;
        Assert.Equal(Current, RuleSetHash.Compute(p["rules"]));
        Assert.Equal("/openapi/v1.json", p["openapi"]!.GetValue<string>());
    }

    [Theory]
    [InlineData("/bookings/enforce")]
    [InlineData("/mvc/pinned/enforce")]
    public async Task RouteEnforce_BeatsGlobalOff(string path)
    {
        var (app, client) = await StartAsync(_ => { });
        await using var _ = app;
        var stale = await Post(client, path, Invalid, Old);
        Assert.Equal(HttpStatusCode.PreconditionFailed, stale.StatusCode);
        Assert.Equal("application/problem+json", stale.Content.Headers.ContentType!.MediaType);
        Assert.Equal(RulesPinning.HeaderValue(Current), stale.Headers.GetValues(RulesPinning.CurrentHeader).Single());
        var p = JsonNode.Parse(await stale.Content.ReadAsStringAsync())!;
        Assert.Equal(Current, RuleSetHash.Compute(p["rules"]));
        Assert.Equal(HttpStatusCode.OK, (await Post(client, path, Valid, Current)).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Post(client, path, Valid, null)).StatusCode);
        // The route without an override keeps the global mode.
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/bookings", Valid, Old)).StatusCode);
    }

    [Theory]
    [InlineData("/bookings/report")]
    [InlineData("/mvc/pinned/report")]
    public async Task RouteReport_BeatsGlobalEnforce(string path)
    {
        var (app, client) = await StartAsync(o => { o.Rules = RulesMode.Enforce; o.ExposeCurrentHash = true; });
        await using var _ = app;
        var response = await Post(client, path, Valid, Old);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(RulesPinning.StatusValue(Current), response.Headers.GetValues(RulesPinning.StatusHeader).Single());
        Assert.False(response.Headers.Contains(RulesPinning.CurrentHeader));
        Assert.Equal(HttpStatusCode.PreconditionFailed, (await Post(client, "/bookings", Valid, Old)).StatusCode);
    }

    [Fact]
    public async Task ControllerAttribute_AppliesToItsActions_AndAnActionAttributeWins()
    {
        var (app, client) = await StartAsync(_ => { });
        await using var _ = app;
        var stale = await Post(client, "/mvc/enforced", Valid, Old);
        Assert.Equal(HttpStatusCode.PreconditionFailed, stale.StatusCode);
        Assert.Null(JsonNode.Parse(await stale.Content.ReadAsStringAsync())!["rules"]);
        Assert.Equal(HttpStatusCode.OK, (await Post(client, "/mvc/enforced/off", Valid, Old)).StatusCode);
    }
}
