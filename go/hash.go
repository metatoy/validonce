// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package validonce

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"unicode/utf16"
)

// Rule-set identity (rule-format-v1 "Rule-set identity"): SHA-256 over the RFC 8785 (JCS) form of an
// x-validonce value, written as "sha256-<base64>" (standard base64 with padding, as in Subresource
// Integrity).

// RuleSetHash returns the identity of the rule set in data (the x-validonce JSON). The rule set must be
// valid (it is parsed first); it is hashed exactly as given, so hash the value as it is published.
func RuleSetHash(data []byte) (string, error) {
	if _, err := ParseRuleSet(data); err != nil {
		return "", err
	}
	canon, err := CanonicalJSON(data)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256([]byte(canon))
	return "sha256-" + base64.StdEncoding.EncodeToString(sum[:]), nil
}

// Hash returns the identity of the rule set as it marshals to JSON, which is the form exporters publish.
func (rs RuleSet) Hash() (string, error) {
	data, err := json.Marshal(rs)
	if err != nil {
		return "", fmt.Errorf("validonce: %w", err)
	}
	return RuleSetHash(data)
}

// RuleSetsHashes returns the hash of every rule set in an OpenAPI 3.x document, keyed by the name of
// the component schema that carries it.
func RuleSetsHashes(document []byte) (map[string]string, error) {
	var doc struct {
		Components struct {
			Schemas map[string]map[string]json.RawMessage `json:"schemas"`
		} `json:"components"`
	}
	if err := json.Unmarshal(document, &doc); err != nil {
		return nil, fmt.Errorf("validonce: %w", err)
	}
	out := map[string]string{}
	for name, schema := range doc.Components.Schemas {
		raw, ok := schema["x-validonce"]
		if !ok {
			continue
		}
		h, err := RuleSetHash(raw)
		if err != nil {
			return nil, fmt.Errorf("schema %q: %w", name, err)
		}
		out[name] = h
	}
	return out, nil
}

// CanonicalJSON returns the RFC 8785 form of a JSON text: keys sorted by UTF-16 code units, no
// whitespace, ECMAScript string and number forms. Every number is an IEEE 754 double, so 1.0 is 1 and
// -0 is 0.
func CanonicalJSON(data []byte) (string, error) {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return "", fmt.Errorf("validonce: %w", err)
	}
	var sb strings.Builder
	if err := writeCanonical(&sb, v); err != nil {
		return "", err
	}
	return sb.String(), nil
}

func writeCanonical(sb *strings.Builder, v any) error {
	switch x := v.(type) {
	case nil:
		sb.WriteString("null")
	case bool:
		sb.WriteString(strconv.FormatBool(x))
	case string:
		writeJCSString(sb, x)
	case json.Number:
		f, err := strconv.ParseFloat(string(x), 64)
		if err != nil {
			return fmt.Errorf("validonce: a number in a rule set must be a finite double: %s", x)
		}
		s, err := ecmaNumber(f)
		if err != nil {
			return err
		}
		sb.WriteString(s)
	case []any:
		sb.WriteByte('[')
		for i, e := range x {
			if i > 0 {
				sb.WriteByte(',')
			}
			if err := writeCanonical(sb, e); err != nil {
				return err
			}
		}
		sb.WriteByte(']')
	case map[string]any:
		keys := make([]string, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		sort.Slice(keys, func(i, j int) bool { return lessUTF16(keys[i], keys[j]) })
		sb.WriteByte('{')
		for i, k := range keys {
			if i > 0 {
				sb.WriteByte(',')
			}
			writeJCSString(sb, k)
			sb.WriteByte(':')
			if err := writeCanonical(sb, x[k]); err != nil {
				return err
			}
		}
		sb.WriteByte('}')
	default:
		return fmt.Errorf("validonce: cannot canonicalize a %T", v)
	}
	return nil
}

func lessUTF16(a, b string) bool {
	ua, ub := utf16.Encode([]rune(a)), utf16.Encode([]rune(b))
	for i := 0; i < len(ua) && i < len(ub); i++ {
		if ua[i] != ub[i] {
			return ua[i] < ub[i]
		}
	}
	return len(ua) < len(ub)
}

// writeJCSString escapes as ECMAScript's JSON.stringify does: quote, backslash and control characters
// only. (encoding/json also escapes <, >, & and U+2028, so it can't be used here.)
func writeJCSString(sb *strings.Builder, s string) {
	sb.WriteByte('"')
	for _, r := range s {
		switch r {
		case '"':
			sb.WriteString(`\"`)
		case '\\':
			sb.WriteString(`\\`)
		case '\b':
			sb.WriteString(`\b`)
		case '\f':
			sb.WriteString(`\f`)
		case '\n':
			sb.WriteString(`\n`)
		case '\r':
			sb.WriteString(`\r`)
		case '\t':
			sb.WriteString(`\t`)
		default:
			if r < 0x20 {
				fmt.Fprintf(sb, `\u%04x`, r)
			} else {
				sb.WriteRune(r)
			}
		}
	}
	sb.WriteByte('"')
}

// ecmaNumber is ECMAScript's Number::toString for a finite double; strconv gives the shortest digits.
func ecmaNumber(x float64) (string, error) {
	if math.IsNaN(x) || math.IsInf(x, 0) {
		return "", fmt.Errorf("validonce: a number in a rule set must be finite")
	}
	if x == 0 {
		return "0", nil
	}
	if x < 0 {
		s, err := ecmaNumber(-x)
		return "-" + s, err
	}
	e := strconv.FormatFloat(x, 'e', -1, 64) // d[.ddd]e±XX
	mant, exp, _ := strings.Cut(e, "e")
	n, _ := strconv.Atoi(exp)
	digits := strings.TrimRight(strings.Replace(mant, ".", "", 1), "0")
	return ecmaLayout(digits, n+1), nil
}

func ecmaLayout(s string, n int) string {
	k := len(s)
	switch {
	case k <= n && n <= 21:
		return s + strings.Repeat("0", n-k)
	case 0 < n && n <= 21:
		return s[:n] + "." + s[n:]
	case -6 < n && n <= 0:
		return "0." + strings.Repeat("0", -n) + s
	}
	m := s
	if k > 1 {
		m = s[:1] + "." + s[1:]
	}
	if n-1 >= 0 {
		return m + "e+" + strconv.Itoa(n-1)
	}
	return m + "e-" + strconv.Itoa(1-n)
}
