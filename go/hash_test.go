// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package validonce_test

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"

	validonce "github.com/metatoy/validonce/go"
)

// TestRuleSetHash runs conformance/hash, the cases every language runs.
func TestRuleSetHash(t *testing.T) {
	raw, err := os.ReadFile("../conformance/hash/rule-sets.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Cases []struct {
			ID        string          `json:"id"`
			RuleSet   json.RawMessage `json:"ruleSet"`
			Canonical string          `json:"canonical"`
			Hash      string          `json:"hash"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Cases) != 20 {
		t.Fatalf("loaded %d rule-set cases, want 20", len(doc.Cases))
	}
	for _, c := range doc.Cases {
		canon, err := validonce.CanonicalJSON(c.RuleSet)
		if err != nil || canon != c.Canonical {
			t.Errorf("%s: canonical\n got  %s\n want %s (%v)", c.ID, canon, c.Canonical, err)
		}
		h, err := validonce.RuleSetHash(c.RuleSet)
		if err != nil || h != c.Hash {
			t.Errorf("%s: hash %s, want %s (%v)", c.ID, h, c.Hash, err)
		}
	}
}

func TestNumbers(t *testing.T) {
	raw, err := os.ReadFile("../conformance/hash/numbers.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Cases []struct {
			ID        string          `json:"id"`
			Value     json.RawMessage `json:"value"`
			Canonical string          `json:"canonical"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Cases) != 400 {
		t.Fatalf("loaded %d number cases, want 400", len(doc.Cases))
	}
	for _, c := range doc.Cases {
		if got, err := validonce.CanonicalJSON(c.Value); err != nil || got != c.Canonical {
			t.Errorf("%s: %s, want %s (%v)", c.ID, got, c.Canonical, err)
		}
	}
}

func TestGoldenDocumentHashes(t *testing.T) {
	raw, err := os.ReadFile("../conformance/hash/golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Cases []struct {
			ID       string            `json:"id"`
			Document string            `json:"document"`
			Hashes   map[string]string `json:"hashes"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Cases) != 6 {
		t.Fatalf("loaded %d golden cases, want 6", len(doc.Cases))
	}
	for _, c := range doc.Cases {
		data, err := os.ReadFile("../conformance/golden/" + c.Document)
		if err != nil {
			t.Fatal(err)
		}
		got, err := validonce.RuleSetsHashes(data)
		if err != nil || !reflect.DeepEqual(got, c.Hashes) {
			t.Errorf("%s: got %v, want %v (%v)", c.ID, got, c.Hashes, err)
		}
	}
}

func TestRuleSetHashRejectsInvalidAndMatchesBuilders(t *testing.T) {
	if _, err := validonce.RuleSetHash([]byte(`{"version":1,"rules":[{"id":"x","kind":"nope"}]}`)); err == nil {
		t.Error("an invalid rule set must not hash")
	}
	src := []byte(`{"version":1,"rules":[{"id":"G1","kind":"at_least_one_of","fields":["email","phone"],"message":{"key":"g1","params":{"n":2}}}]}`)
	rs, err := validonce.ParseRuleSet(src)
	if err != nil {
		t.Fatal(err)
	}
	want, _ := validonce.RuleSetHash(src)
	if got, err := rs.Hash(); err != nil || got != want {
		t.Errorf("RuleSet.Hash() = %s, want %s (%v)", got, want, err)
	}
}
