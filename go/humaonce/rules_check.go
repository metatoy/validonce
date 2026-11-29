// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package humaonce

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/danielgtaylor/huma/v2"

	validonce "github.com/metatoy/validonce/go"
)

// RulesOptions configures RulesCheck (rule-format-v1 "Keeping clients current").
type RulesOptions struct {
	// Mode: validonce.RulesOff (default), RulesReport (answer, and flag a stale request with
	// Validonce-Rules-Status) or RulesEnforce (answer a stale request with 412).
	Mode validonce.RulesMode
	// AcceptHashes are extra hashes treated as current, such as the previous release's.
	AcceptHashes []validonce.AcceptHash
	// ExposeCurrent adds Validonce-Rules-Current to every response of the operation.
	ExposeCurrent bool
	// IncludeRules puts the current rule set in the 412 body.
	IncludeRules bool
	// OpenAPI is a URL of the current OpenAPI document, put in the 412 body.
	OpenAPI string
	// OnStale is called for every stale request in report and enforce modes, for logs or metrics.
	OnStale func(huma.Context, validonce.RulesCheck)
}

// RulesCheck returns an operation middleware that compares the request's Validonce-Rules header with
// the hash of rules (as Transform publishes them). It runs before Huma parses and validates the input,
// so a stale request is answered first. A request without the header always passes:
//
//	huma.Register(api, huma.Operation{
//		Method: http.MethodPost, Path: "/signups",
//		Middlewares: huma.Middlewares{humaonce.RulesCheck(signupRules, humaonce.RulesOptions{Mode: validonce.RulesEnforce})},
//	}, humaonce.Wrap(signupRules, handler))
func RulesCheck(rules *validonce.Rules, opts RulesOptions) func(huma.Context, func(huma.Context)) {
	set := rules.Set()
	current, err := set.Hash()
	if err != nil {
		panic("humaonce: " + err.Error())
	}
	currentValue, _ := validonce.RulesHeaderValue(current)
	statusValue, _ := validonce.RulesStatusValue(current)
	return func(ctx huma.Context, next func(huma.Context)) {
		if opts.Mode == "" || opts.Mode == validonce.RulesOff {
			next(ctx)
			return
		}
		if opts.ExposeCurrent {
			ctx.SetHeader(validonce.RulesCurrentHeader, currentValue)
		}
		var values []string
		ctx.EachHeader(func(name, value string) {
			if strings.EqualFold(name, validonce.RulesHeader) {
				values = append(values, value)
			}
		})
		check := validonce.CheckRules(strings.Join(values, ", "), current, opts.AcceptHashes, time.Now())
		if check.Outcome != validonce.RulesStale {
			next(ctx)
			return
		}
		if opts.OnStale != nil {
			opts.OnStale(ctx, check)
		}
		if opts.Mode == validonce.RulesReport {
			ctx.SetHeader(validonce.RulesStatusHeader, statusValue)
			next(ctx)
			return
		}
		problem := validonce.NewStaleRulesProblem(check)
		if opts.IncludeRules {
			problem.Rules = &set
		}
		problem.OpenAPI = opts.OpenAPI
		ctx.SetHeader("Content-Type", "application/problem+json")
		ctx.SetStatus(412)
		_ = json.NewEncoder(ctx.BodyWriter()).Encode(problem)
	}
}
