// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package validonce_test

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
	"time"

	validonce "github.com/metatoy/validonce/go"
)

// TestRulesPinning runs conformance/pinning, the cases every language runs.
func TestRulesPinning(t *testing.T) {
	raw, err := os.ReadFile("../conformance/pinning/check.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Cases []struct {
			ID           string            `json:"id"`
			Current      string            `json:"current"`
			Header       *string           `json:"header"`
			AcceptHashes []json.RawMessage `json:"acceptHashes"`
			Now          string            `json:"now"`
			Expect       struct {
				Outcome   string   `json:"outcome"`
				Submitted []string `json:"submitted"`
			} `json:"expect"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Cases) != 22 {
		t.Fatalf("loaded %d pinning cases, want 22", len(doc.Cases))
	}
	for _, c := range doc.Cases {
		var accept []validonce.AcceptHash
		for _, a := range c.AcceptHashes {
			var s string
			if json.Unmarshal(a, &s) == nil {
				accept = append(accept, validonce.AcceptHash{Hash: s})
				continue
			}
			var o struct{ Hash, Until string }
			if err := json.Unmarshal(a, &o); err != nil {
				t.Fatal(err)
			}
			until, err := validonce.ParseUntil(o.Until)
			if err != nil {
				t.Fatal(err)
			}
			accept = append(accept, validonce.AcceptHash{Hash: o.Hash, Until: until})
		}
		now, err := time.Parse(time.RFC3339, c.Now)
		if err != nil {
			t.Fatal(err)
		}
		header := ""
		if c.Header != nil {
			header = *c.Header
		}
		got := validonce.CheckRules(header, c.Current, accept, now)
		if string(got.Outcome) != c.Expect.Outcome || !reflect.DeepEqual(got.Submitted, c.Expect.Submitted) {
			t.Errorf("%s: got %s %v, want %s %v", c.ID, got.Outcome, got.Submitted, c.Expect.Outcome, c.Expect.Submitted)
		}
	}
}

func TestRulesPinningHelpers(t *testing.T) {
	const h = "sha256-HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M="
	if v, _ := validonce.RulesHeaderValue(h); v != ":HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=:" {
		t.Errorf("header value %q", v)
	}
	if v, _ := validonce.RulesStatusValue(h); v != "stale; current=:HjTovGwQlRZCDktEM4LybM4euaCKeY8UmnTFDyfnc+M=:" {
		t.Errorf("status value %q", v)
	}
	p := validonce.NewStaleRulesProblem(validonce.RulesCheck{Outcome: validonce.RulesStale, Current: h})
	b, _ := json.Marshal(p)
	if string(b) != `{"type":"https://schemas.metatoy.com/validonce/problems/stale-rules","title":"The rules this request was checked with are out of date.","status":412,"validonce":{"current":"`+h+`","submitted":[]}}` {
		t.Errorf("problem %s", b)
	}
	if _, err := validonce.ParseUntil("2026-12-01T00:00:00"); err == nil {
		t.Error("until without an offset must fail")
	}
}
