// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

package validonce

import (
	"bytes"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

// Objects in rule format v1 are closed: an unknown key is an error, not ignored. encoding/json
// drops unknown keys and cannot tell a missing key from an empty one, so ParseRuleSet runs this
// shape check on the raw JSON before decoding (rule-format-v1 "Invalid rule sets").

var commonKeys = []string{"id", "kind", "path", "message", "server_only"}

var kindKeys = map[string][]string{
	"required_when":   {"field", "when"},
	"compare":         {"left", "op", "right", "type"},
	"at_least_one_of": {"fields"},
	"exactly_one_of":  {"fields"},
	"all_or_none":     {"fields"},
}

var conditionKeys = map[string][]string{
	"eq": {"field", "value"}, "ne": {"field", "value"}, "in": {"field", "values"},
	"present": {"field"}, "absent": {"field"},
}

func closed(obj map[string]any, where string, allowed ...string) error {
	var extra []string
	for k := range obj {
		ok := false
		for _, a := range allowed {
			if k == a {
				ok = true
				break
			}
		}
		if !ok {
			extra = append(extra, fmt.Sprintf("%q", k))
		}
	}
	if len(extra) > 0 {
		sort.Strings(extra)
		return fmt.Errorf("validonce: %s has unknown key(s): %s", where, strings.Join(extra, ", "))
	}
	return nil
}

func checkShape(data []byte) error {
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	var root any
	if err := dec.Decode(&root); err != nil {
		return fmt.Errorf("validonce: %w", err)
	}
	obj, ok := root.(map[string]any)
	if !ok {
		return fmt.Errorf("validonce: x-validonce must be an object")
	}
	if err := closed(obj, "x-validonce", "version", "rules"); err != nil {
		return err
	}
	rules, ok := obj["rules"].([]any)
	if !ok {
		return fmt.Errorf("validonce: rules must be an array")
	}
	for i, raw := range rules {
		r, ok := raw.(map[string]any)
		if !ok {
			return fmt.Errorf("validonce: rules[%d] must be an object", i)
		}
		kind, _ := r["kind"].(string)
		keys, known := kindKeys[kind]
		if !known {
			return fmt.Errorf("validonce: rules[%d] has unknown kind %v", i, r["kind"])
		}
		where := fmt.Sprintf("rules[%d]", i)
		if err := closed(r, where, append(append([]string{}, commonKeys...), keys...)...); err != nil {
			return err
		}
		if p, has := r["path"]; has {
			if s, ok := p.(string); !ok || s == "" {
				return fmt.Errorf("validonce: %s.path must be a non-empty string", where)
			}
		}
		if m, ok := r["message"].(map[string]any); ok {
			if err := closed(m, where+".message", "key", "params"); err != nil {
				return err
			}
		}
		if l, ok := r["left"].(map[string]any); ok {
			if err := closed(l, where+".left", "field"); err != nil {
				return err
			}
		}
		if w, has := r["when"]; has {
			if err := conditionShape(w, where+".when"); err != nil {
				return err
			}
		}
	}
	return nil
}

func conditionShape(raw any, where string) error {
	c, ok := raw.(map[string]any)
	if !ok {
		return nil // the typed decode and checkCondition report it
	}
	for op, body := range c {
		if allowed, ok := conditionKeys[op]; ok {
			if b, ok := body.(map[string]any); ok {
				if err := closed(b, where+"."+op, allowed...); err != nil {
					return err
				}
			}
			continue
		}
		switch op {
		case "all", "any":
			if list, ok := body.([]any); ok {
				for j, x := range list {
					if err := conditionShape(x, fmt.Sprintf("%s.%s[%d]", where, op, j)); err != nil {
						return err
					}
				}
			}
		case "not":
			if err := conditionShape(body, where+".not"); err != nil {
				return err
			}
		}
	}
	return nil
}
