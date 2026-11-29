// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package humaonce_test

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/humatest"

	validonce "github.com/metatoy/validonce/go"
	"github.com/metatoy/validonce/go/humaonce"
)

func register(api huma.API, path string, opts humaonce.RulesOptions) {
	huma.Register(api, huma.Operation{
		Method: http.MethodPost, Path: path,
		Middlewares: huma.Middlewares{humaonce.RulesCheck(rules, opts)},
	}, humaonce.Wrap(rules, func(context.Context, *in) (*out, error) {
		o := &out{}
		o.Body.OK = true
		return o, nil
	}))
}

func header(h string) string {
	v, _ := validonce.RulesHeaderValue(h)
	return "Validonce-Rules: " + v
}

func TestRulesCheck(t *testing.T) {
	_, api := humatest.New(t)
	old, _ := validonce.RuleSetHash([]byte(`{"version":1,"rules":[]}`))
	other, _ := validonce.RuleSetHash([]byte(`{"version":1,"rules":[{"id":"x","kind":"at_least_one_of","fields":["a","b"],"message":{"key":"k"}}]}`))
	current, _ := rules.Set().Hash()
	var seen []validonce.RulesOutcome
	register(api, "/enforce", humaonce.RulesOptions{Mode: validonce.RulesEnforce})
	register(api, "/report", humaonce.RulesOptions{Mode: validonce.RulesReport, ExposeCurrent: true,
		OnStale: func(_ huma.Context, c validonce.RulesCheck) { seen = append(seen, c.Outcome) }})
	register(api, "/grace", humaonce.RulesOptions{Mode: validonce.RulesEnforce, IncludeRules: true,
		AcceptHashes: []validonce.AcceptHash{{Hash: old, Until: time.Now().Add(time.Hour)}}})
	register(api, "/off", humaonce.RulesOptions{})

	// The hash is of the rules as published in the OpenAPI document.
	doc, _ := json.Marshal(api.OpenAPI())
	published, err := validonce.RuleSetsHashes(doc)
	if err != nil || published["Signup"] != current {
		t.Fatalf("published %v, current %s (%v)", published, current, err)
	}

	valid := map[string]any{"plan": "free", "start": "2026-01-01"}
	invalid := map[string]any{"plan": "pro", "start": "2026-02-01", "end": "2026-01-01"}

	resp := api.Post("/enforce", header(old), invalid)
	if resp.Code != 412 || !strings.HasPrefix(resp.Header().Get("Content-Type"), "application/problem+json") {
		t.Fatalf("enforce stale: %d %s", resp.Code, resp.Body.String())
	}
	var p validonce.StaleRulesProblem
	_ = json.Unmarshal(resp.Body.Bytes(), &p)
	if p.Status != 412 || p.Validonce.Current != current || len(p.Validonce.Submitted) != 1 || p.Validonce.Submitted[0] != old {
		t.Fatalf("problem %s", resp.Body.String())
	}
	if c := api.Post("/enforce", header(current), valid).Code; c != 200 {
		t.Fatalf("enforce current: %d", c)
	}
	if c := api.Post("/enforce", valid).Code; c != 200 {
		t.Fatalf("enforce absent: %d", c)
	}
	if c := api.Post("/enforce", header(current), invalid).Code; c != 422 {
		t.Fatalf("enforce current, invalid body: %d", c)
	}

	resp = api.Post("/report", header(old), valid)
	want, _ := validonce.RulesStatusValue(current)
	cur, _ := validonce.RulesHeaderValue(current)
	if resp.Code != 200 || resp.Header().Get("Validonce-Rules-Status") != want || resp.Header().Get("Validonce-Rules-Current") != cur {
		t.Fatalf("report: %d %v", resp.Code, resp.Header())
	}
	if len(seen) != 1 || seen[0] != validonce.RulesStale {
		t.Fatalf("on stale: %v", seen)
	}

	if c := api.Post("/grace", header(old), valid).Code; c != 200 {
		t.Fatalf("grace: %d", c)
	}
	resp = api.Post("/grace", header(other), valid)
	var withRules struct{ Rules json.RawMessage }
	_ = json.Unmarshal(resp.Body.Bytes(), &withRules)
	if h, _ := validonce.RuleSetHash(withRules.Rules); resp.Code != 412 || h != current {
		t.Fatalf("grace other: %d %s", resp.Code, resp.Body.String())
	}

	if resp := api.Post("/off", header(old), valid); resp.Code != 200 || resp.Header().Get("Validonce-Rules-Status") != "" {
		t.Fatalf("off: %d %v", resp.Code, resp.Header())
	}
}
