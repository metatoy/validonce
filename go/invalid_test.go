// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package validonce_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	validonce "github.com/metatoy/validonce/go"
)

// TestInvalidRuleSets runs conformance/invalid: every rule set there must be rejected by ParseRuleSet.
func TestInvalidRuleSets(t *testing.T) {
	files, err := filepath.Glob("../conformance/invalid/*.json")
	if err != nil || len(files) == 0 {
		t.Fatalf("no invalid-case files found: %v", err)
	}
	n := 0
	for _, f := range files {
		raw, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		var doc struct {
			Cases []struct {
				ID          string          `json:"id"`
				Description string          `json:"description"`
				RuleSet     json.RawMessage `json:"ruleSet"`
			} `json:"cases"`
		}
		if err := json.Unmarshal(raw, &doc); err != nil {
			t.Fatalf("%s: %v", f, err)
		}
		for _, c := range doc.Cases {
			n++
			if _, err := validonce.ParseRuleSet(c.RuleSet); err == nil {
				t.Errorf("%s (%s): parsed, want an error", c.ID, c.Description)
			}
		}
	}
	if n != 43 {
		t.Errorf("ran %d invalid cases, want 43", n)
	}
}
