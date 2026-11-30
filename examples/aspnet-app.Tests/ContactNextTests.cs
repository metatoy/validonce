// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

using System.Net;
using System.Text;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc.Testing;
using Validonce;
using Xunit;

namespace AspNetApp.Tests;

/// <summary>The playground's "Simulate a rule change" routes (examples/CONTRACT.md "ContactNext").</summary>
public sealed class ContactNextTests(WebApplicationFactory<Program> factory) : IClassFixture<WebApplicationFactory<Program>>
{
    private const string NextHash = "sha256-nVDyv5rCzLnk+vMfLZreejcBwosDQrNxbdAATXKt5nU=";
    private const string Body = """{"email":"a@example.test","country":"GB"}""";
    private readonly HttpClient _http = factory.CreateClient();

    private async Task<string> ContactHash()
    {
        var doc = JsonNode.Parse(await _http.GetStringAsync("/openapi/v1.json"))!;
        return RuleSetHash.Compute(doc["components"]!["schemas"]!["Contact"]!["x-validonce"]);
    }

    private Task<HttpResponseMessage> Post(string path, string? hash, string body = Body)
    {
        var req = new HttpRequestMessage(HttpMethod.Post, path) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        if (hash is not null) req.Headers.Add(RulesPinning.Header, RulesPinning.HeaderValue(hash));
        return _http.SendAsync(req);
    }

    [Fact]
    public async Task ContactNext_is_published_with_the_contract_hash()
    {
        var doc = JsonNode.Parse(await _http.GetStringAsync("/openapi/v1.json"))!;
        var rules = doc["components"]!["schemas"]!["ContactNext"]!["x-validonce"];
        Assert.Equal(NextHash, RuleSetHash.Compute(rules));
        Assert.Equal("rules.postal_code_required_us_ca", (string?)rules!["rules"]![2]!["message"]!["key"]);
    }

    [Fact]
    public async Task Report_answers_a_stale_request_and_flags_it()
    {
        var r = await Post("/contacts/next/report", await ContactHash());
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.Equal(RulesPinning.StatusValue(NextHash), r.Headers.GetValues(RulesPinning.StatusHeader).Single());
        Assert.Equal(RulesPinning.HeaderValue(NextHash), r.Headers.GetValues(RulesPinning.CurrentHeader).Single());
    }

    [Fact]
    public async Task Report_validates_with_the_next_rules()
    {
        var r = await Post("/contacts/next/report", NextHash, """{"email":"a@example.test","country":"CA","street":"1 Main St","city":"Ottawa"}""");
        Assert.Equal(HttpStatusCode.UnprocessableEntity, r.StatusCode);
        var issues = JsonNode.Parse(await r.Content.ReadAsStringAsync())!["validonce"]!.AsArray();
        Assert.Contains(issues, i => (string?)i!["ruleId"] == "Contact.required_when.postalCode"
            && (string?)i["key"] == "rules.postal_code_required_us_ca");
    }

    [Fact]
    public async Task Enforce_answers_a_stale_request_with_412_and_the_rules()
    {
        var old = await ContactHash();
        var r = await Post("/contacts/next/enforce", old);
        Assert.Equal(HttpStatusCode.PreconditionFailed, r.StatusCode);
        Assert.Equal("application/problem+json", r.Content.Headers.ContentType!.MediaType);
        var p = JsonNode.Parse(await r.Content.ReadAsStringAsync())!;
        Assert.Equal(RulesPinning.StaleRulesType, (string?)p["type"]);
        Assert.Equal(412, (int)p["status"]!);
        Assert.Equal(NextHash, (string?)p["validonce"]!["current"]);
        Assert.Equal(old, (string?)p["validonce"]!["submitted"]![0]);
        Assert.Equal(NextHash, RuleSetHash.Compute(p["rules"]));
    }

    [Theory]
    [InlineData("/contacts/next/report")]
    [InlineData("/contacts/next/enforce")]
    public async Task Current_and_absent_headers_pass(string path)
    {
        var current = await Post(path, NextHash);
        Assert.Equal(HttpStatusCode.OK, current.StatusCode);
        Assert.False(current.Headers.Contains(RulesPinning.StatusHeader));
        Assert.Equal(HttpStatusCode.OK, (await Post(path, null)).StatusCode);
    }

    [Fact]
    public async Task Contacts_is_unchanged()
    {
        var r = await Post("/contacts", NextHash);
        Assert.Equal(HttpStatusCode.OK, r.StatusCode);
        Assert.False(r.Headers.Contains(RulesPinning.StatusHeader));
        Assert.False(r.Headers.Contains(RulesPinning.CurrentHeader));
    }

    [Fact]
    public async Task Oversized_body_is_rejected()
    {
        var r = await Post("/contacts/next/enforce", null, $$"""{"email":"a@example.test","country":"CA","street":"{{new string('x', 20_000)}}"}""");
        Assert.Equal(HttpStatusCode.RequestEntityTooLarge, r.StatusCode);
    }

    [Fact]
    public async Task Cors_allows_the_request_header_and_exposes_the_response_headers()
    {
        var preflight = new HttpRequestMessage(HttpMethod.Options, "/contacts/next/enforce");
        preflight.Headers.Add("Origin", "https://playground.metatoy.com");
        preflight.Headers.Add("Access-Control-Request-Method", "POST");
        preflight.Headers.Add("Access-Control-Request-Headers", "content-type,validonce-rules");
        var pre = await _http.SendAsync(preflight);
        Assert.Contains("validonce-rules", string.Join(",", pre.Headers.GetValues("Access-Control-Allow-Headers")).ToLowerInvariant());

        var req = new HttpRequestMessage(HttpMethod.Post, "/contacts/next/report") { Content = new StringContent(Body, Encoding.UTF8, "application/json") };
        req.Headers.Add("Origin", "https://playground.metatoy.com");
        var r = await _http.SendAsync(req);
        var exposed = string.Join(",", r.Headers.GetValues("Access-Control-Expose-Headers"));
        Assert.Contains("Validonce-Rules-Status", exposed);
        Assert.Contains("Validonce-Rules-Current", exposed);
    }
}
