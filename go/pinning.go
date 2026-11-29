// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package validonce

import (
	"encoding/base64"
	"fmt"
	"regexp"
	"strings"
	"time"
)

// Keeping clients current (rule-format-v1 "Keeping clients current"): the client sends the hashes of the
// rule sets it validated with in Validonce-Rules; the server compares them with the hash of the rule set
// it enforces. Every backend uses CheckRules, and conformance/pinning pins the decision.

// Header names and the problem type of the 412 response.
const (
	RulesHeader        = "Validonce-Rules"
	RulesStatusHeader  = "Validonce-Rules-Status"
	RulesCurrentHeader = "Validonce-Rules-Current"
	StaleRulesType     = "https://schemas.metatoy.com/validonce/problems/stale-rules"
)

// RulesMode says how a server treats the Validonce-Rules header.
type RulesMode string

// The modes: no check (default), flag stale requests, or reject them with 412.
const (
	RulesOff     RulesMode = "off"
	RulesReport  RulesMode = "report"
	RulesEnforce RulesMode = "enforce"
)

// RulesOutcome is the decision for one request.
type RulesOutcome string

// Absent: no usable header. Current: a submitted hash is current or accepted. Stale: none is.
const (
	RulesAbsent  RulesOutcome = "absent"
	RulesCurrent RulesOutcome = "current"
	RulesStale   RulesOutcome = "stale"
)

// AcceptHash is an extra hash treated as current (grace after a deploy), until Until when it is set.
type AcceptHash struct {
	Hash  string
	Until time.Time
}

// RulesCheck is the result of CheckRules.
type RulesCheck struct {
	Outcome   RulesOutcome
	Current   string
	Submitted []string
}

var (
	rulesMember = regexp.MustCompile(`^:([A-Za-z0-9+/]*={0,2}):((?:;[a-z*][a-z0-9_.*-]*(?:=[^;,]*)?)*)$`)
	rulesUntil  = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$`)
)

// ParseRulesHeader parses a Validonce-Rules value (an RFC 9651 List of byte sequences) into
// sha256-<base64> hashes. It returns nil when the value is empty or does not parse.
func ParseRulesHeader(value string) []string {
	trimmed := strings.Trim(value, " \t")
	if trimmed == "" {
		return nil
	}
	var out []string
	for _, raw := range strings.Split(trimmed, ",") {
		m := rulesMember.FindStringSubmatch(strings.Trim(raw, " \t"))
		if m == nil {
			return nil
		}
		alg := ""
		hasAlg := false
		for _, p := range strings.Split(m[2], ";")[1:] {
			if p == "alg" || strings.HasPrefix(p, "alg=") {
				alg, hasAlg = p, true
				break
			}
		}
		if hasAlg && alg != "alg=sha-256" {
			continue
		}
		body := strings.TrimRight(m[1], "=")
		if len(body)%4 == 1 {
			return nil
		}
		digest, err := base64.RawStdEncoding.DecodeString(body) // not Strict: padding bits are ignored, as elsewhere
		if err != nil {
			return nil
		}
		if len(digest) != 32 {
			continue
		}
		out = append(out, "sha256-"+base64.StdEncoding.EncodeToString(digest))
	}
	return out
}

// CheckRules decides whether a request's rules are current. header is the Validonce-Rules value ("" when
// missing) and current the server's hash.
func CheckRules(header, current string, accept []AcceptHash, now time.Time) RulesCheck {
	submitted := ParseRulesHeader(header)
	if len(submitted) == 0 {
		return RulesCheck{Outcome: RulesAbsent, Current: current, Submitted: []string{}}
	}
	ok := map[string]bool{current: true}
	for _, a := range accept {
		if a.Until.IsZero() || now.Before(a.Until) {
			ok[a.Hash] = true
		}
	}
	for _, h := range submitted {
		if ok[h] {
			return RulesCheck{Outcome: RulesCurrent, Current: current, Submitted: submitted}
		}
	}
	return RulesCheck{Outcome: RulesStale, Current: current, Submitted: submitted}
}

// ParseUntil parses an accepted hash's expiry: an RFC 3339 datetime with an offset.
func ParseUntil(until string) (time.Time, error) {
	if !rulesUntil.MatchString(until) {
		return time.Time{}, fmt.Errorf("validonce: acceptHashes: %q is not a datetime with an offset", until)
	}
	t, err := time.Parse(time.RFC3339Nano, until)
	if err != nil {
		return time.Time{}, fmt.Errorf("validonce: acceptHashes: %q is not a datetime with an offset", until)
	}
	return t, nil
}

// HashToByteSequence writes sha256-<base64> as a Structured Field byte sequence, :<base64>:.
func HashToByteSequence(hash string) (string, error) {
	b, ok := strings.CutPrefix(hash, "sha256-")
	if !ok {
		return "", fmt.Errorf("validonce: not a sha256 hash: %s", hash)
	}
	return ":" + b + ":", nil
}

// RulesHeaderValue is the Validonce-Rules value a client sends.
func RulesHeaderValue(hashes ...string) (string, error) {
	parts := make([]string, len(hashes))
	for i, h := range hashes {
		s, err := HashToByteSequence(h)
		if err != nil {
			return "", err
		}
		parts[i] = s
	}
	return strings.Join(parts, ", "), nil
}

// RulesStatusValue is the Validonce-Rules-Status value for a stale request.
func RulesStatusValue(current string) (string, error) {
	s, err := HashToByteSequence(current)
	if err != nil {
		return "", err
	}
	return "stale; current=" + s, nil
}

// StaleRulesProblem is the 412 body (application/problem+json) for a stale request in enforce mode.
type StaleRulesProblem struct {
	Type      string            `json:"type"`
	Title     string            `json:"title"`
	Status    int               `json:"status"`
	Validonce StaleRulesDetails `json:"validonce"`
	Rules     *RuleSet          `json:"rules,omitempty"`
	OpenAPI   string            `json:"openapi,omitempty"`
}

// StaleRulesDetails is the validonce member of the 412 body.
type StaleRulesDetails struct {
	Current   string   `json:"current"`
	Submitted []string `json:"submitted"`
}

// NewStaleRulesProblem builds the 412 body for a check.
func NewStaleRulesProblem(check RulesCheck) StaleRulesProblem {
	submitted := check.Submitted
	if submitted == nil {
		submitted = []string{}
	}
	return StaleRulesProblem{
		Type:      StaleRulesType,
		Title:     "The rules this request was checked with are out of date.",
		Status:    412,
		Validonce: StaleRulesDetails{Current: check.Current, Submitted: submitted},
	}
}
