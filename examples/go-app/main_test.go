// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package main

import (
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	validonce "github.com/metatoy/validonce/go"
)

func post(t *testing.T, body string) *httptest.ResponseRecorder {
	t.Helper()
	mux := http.NewServeMux()
	newAPI(mux)
	req := httptest.NewRequest(http.MethodPost, "/contacts", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

type problem struct {
	Validonce []struct {
		RuleID string   `json:"ruleId"`
		Key    string   `json:"key"`
		Path   []string `json:"path"`
	} `json:"validonce"`
}

func issue(t *testing.T, body, ruleID, key, path string) {
	t.Helper()
	rec := post(t, body)
	if rec.Code != 422 {
		t.Fatalf("want 422, got %d: %s", rec.Code, rec.Body)
	}
	var p problem
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatal(err)
	}
	for _, i := range p.Validonce {
		if i.RuleID == ruleID && i.Key == key && len(i.Path) == 1 && i.Path[0] == path {
			return
		}
	}
	t.Fatalf("no issue %s/%s/%s in %s", ruleID, key, path, rec.Body)
}

func TestContactValid(t *testing.T) {
	rec := post(t, `{"email":"a@example.test","country":"US","street":"1 Main","city":"X","postalCode":"55555","availableFrom":"2026-12-01","availableTo":"2026-12-02"}`)
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"ok":true`) {
		t.Fatalf("got %d %s", rec.Code, rec.Body)
	}
}

func TestContactEmailOrPhone(t *testing.T) {
	issue(t, `{"country":"CA"}`, "Contact.at_least_one_of.email", "rules.contact_email_or_phone", "email")
}

func TestContactAddressAllOrNone(t *testing.T) {
	issue(t, `{"email":"a@example.test","country":"CA","street":"1 Main"}`,
		"Contact.all_or_none.street", "rules.address_all_or_none", "street")
}

func TestContactPostalRequiredUS(t *testing.T) {
	issue(t, `{"email":"a@example.test","country":"US"}`,
		"Contact.required_when.postalCode", "rules.postal_code_required_us", "postalCode")
}

func TestContactDates(t *testing.T) {
	issue(t, `{"email":"a@example.test","country":"CA","availableFrom":"2026-12-05","availableTo":"2026-12-01"}`,
		"Contact.compare.availableTo", "rules.available_to_after_from", "availableTo")
}

func TestContactBodyCap(t *testing.T) {
	rec := post(t, `{"email":"a@example.test","country":"CA","city":"`+strings.Repeat("x", 20000)+`"}`)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("want 413, got %d", rec.Code)
	}
}

func TestCORSPlaygroundOrigin(t *testing.T) {
	mux := http.NewServeMux()
	newAPI(mux)
	req := httptest.NewRequest(http.MethodOptions, "/contacts", nil)
	req.Header.Set("Origin", "https://playground.metatoy.com")
	rec := httptest.NewRecorder()
	cors(mux).ServeHTTP(rec, req)
	if rec.Header().Get("Access-Control-Allow-Origin") != "https://playground.metatoy.com" {
		t.Fatal("origin not allowed")
	}
}

const nextHash = "sha256-nVDyv5rCzLnk+vMfLZreejcBwosDQrNxbdAATXKt5nU="

// GB needs no postal code under either version of the rules.
const validNext = `{"email":"a@example.test","country":"GB"}`

var (
	staleHeader   = ":" + strings.Repeat("AQEB", 10) + "AQE=:"
	currentHeader = ":" + base64.StdEncoding.EncodeToString(mustDecode(nextHash[7:])) + ":"
)

func mustDecode(s string) []byte {
	b, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		panic(err)
	}
	return b
}

func postNext(t *testing.T, mode, body, rulesHeader string) *httptest.ResponseRecorder {
	t.Helper()
	mux := http.NewServeMux()
	newAPI(mux)
	req := httptest.NewRequest(http.MethodPost, "/contacts/next/"+mode, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if rulesHeader != "" {
		req.Header.Set("Validonce-Rules", rulesHeader)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func TestContactNextHashInOpenAPI(t *testing.T) {
	api := newAPI(http.NewServeMux())
	b, err := json.Marshal(api.OpenAPI())
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Components struct {
			Schemas map[string]struct {
				Rules json.RawMessage `json:"x-validonce"`
			} `json:"schemas"`
		} `json:"components"`
	}
	if err := json.Unmarshal(b, &doc); err != nil {
		t.Fatal(err)
	}
	got, err := validonce.RuleSetHash(doc.Components.Schemas["ContactNext"].Rules)
	if err != nil || got != nextHash {
		t.Fatalf("ContactNext hash = %q (%v), want %s", got, err, nextHash)
	}
	other, _ := validonce.RuleSetHash(doc.Components.Schemas["Contact"].Rules)
	if other == nextHash {
		t.Fatal("Contact must keep its own rules")
	}
}

func TestContactNextReportStale(t *testing.T) {
	rec := postNext(t, "report", validNext, staleHeader)
	if rec.Code != 200 {
		t.Fatalf("want 200, got %d: %s", rec.Code, rec.Body)
	}
	if got := rec.Header().Get("Validonce-Rules-Status"); got != "stale; current="+currentHeader {
		t.Fatalf("status header = %q", got)
	}
	if got := rec.Header().Get("Validonce-Rules-Current"); got != currentHeader {
		t.Fatalf("current header = %q", got)
	}
}

func TestContactNextReportCurrentAndAbsent(t *testing.T) {
	for _, h := range []string{currentHeader, ""} {
		rec := postNext(t, "report", validNext, h)
		if rec.Code != 200 || rec.Header().Get("Validonce-Rules-Status") != "" {
			t.Fatalf("header %q: got %d status %q", h, rec.Code, rec.Header().Get("Validonce-Rules-Status"))
		}
	}
}

func TestContactNextEnforceStale(t *testing.T) {
	rec := postNext(t, "enforce", validNext, staleHeader)
	if rec.Code != 412 {
		t.Fatalf("want 412, got %d: %s", rec.Code, rec.Body)
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/problem+json") {
		t.Fatalf("content type %q", ct)
	}
	var p struct {
		Validonce struct {
			Current string `json:"current"`
		} `json:"validonce"`
		Rules json.RawMessage `json:"rules"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil {
		t.Fatal(err)
	}
	got, err := validonce.RuleSetHash(p.Rules)
	if p.Validonce.Current != nextHash || err != nil || got != nextHash {
		t.Fatalf("current %q, rules hash %q (%v)", p.Validonce.Current, got, err)
	}
}

func TestContactNextEnforceCurrentAndAbsent(t *testing.T) {
	for _, h := range []string{currentHeader, ""} {
		rec := postNext(t, "enforce", validNext, h)
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"ok":true`) {
			t.Fatalf("header %q: got %d %s", h, rec.Code, rec.Body)
		}
	}
}

func TestContactNextCanadaNeedsPostalCode(t *testing.T) {
	rec := postNext(t, "report", `{"email":"a@example.test","country":"CA"}`, "")
	if rec.Code != 422 || !strings.Contains(rec.Body.String(), "rules.postal_code_required_us_ca") {
		t.Fatalf("got %d %s", rec.Code, rec.Body)
	}
	// /contacts is unchanged: Canada still passes there.
	if ok := post(t, `{"email":"a@example.test","country":"CA"}`); ok.Code != 200 {
		t.Fatalf("/contacts got %d", ok.Code)
	}
}

func TestContactNextBodyCap(t *testing.T) {
	rec := postNext(t, "enforce", `{"email":"a@example.test","country":"GB","city":"`+strings.Repeat("x", 20000)+`"}`, "")
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("want 413, got %d", rec.Code)
	}
}

func TestCORSValidonceHeaders(t *testing.T) {
	mux := http.NewServeMux()
	newAPI(mux)
	req := httptest.NewRequest(http.MethodOptions, "/contacts/next/enforce", nil)
	req.Header.Set("Origin", "http://localhost:5180")
	req.Header.Set("Access-Control-Request-Headers", "validonce-rules,content-type")
	rec := httptest.NewRecorder()
	cors(mux).ServeHTTP(rec, req)
	if !strings.Contains(rec.Header().Get("Access-Control-Allow-Headers"), "Validonce-Rules") {
		t.Fatalf("allow headers = %q", rec.Header().Get("Access-Control-Allow-Headers"))
	}
	if exp := rec.Header().Get("Access-Control-Expose-Headers"); !strings.Contains(exp, "Validonce-Rules-Status") ||
		!strings.Contains(exp, "Validonce-Rules-Current") {
		t.Fatalf("expose headers = %q", exp)
	}
}
