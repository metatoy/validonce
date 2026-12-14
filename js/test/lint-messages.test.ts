// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { describe, expect, test } from "vitest";
import { lintMessages } from "../src/lint-messages";
import { lintMessages as viaMessages } from "../src/messages";
import type { Rule } from "../src/types";

const rule = (id: string, key: string, serverOnly = false): Rule =>
  ({
    id,
    kind: "at_least_one_of",
    fields: ["a", "b"],
    message: { key },
    ...(serverOnly ? { server_only: true } : {}),
  }) as unknown as Rule;

const GOOD = "Enter a phone number or an email address so we can reach you.";

describe("lintMessages", () => {
  test("is reachable from validonce/messages", () => {
    expect(viaMessages).toBe(lintMessages);
  });

  test("no catalog: nothing reported", () => {
    expect(lintMessages([rule("r", "k")])).toEqual([]);
  });

  test("a good message produces nothing", () => {
    expect(lintMessages([rule("r", "k")], { k: GOOD })).toEqual([]);
  });

  test("missing key", () => {
    const p = lintMessages([rule("r", "k")], {});
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({
      severity: "warning",
      code: "message_missing",
      ruleId: "r",
      key: "k",
    });
    expect(p[0]?.message).toContain("k");
  });

  test("own-property check: constructor and toString are missing", () => {
    const p = lintMessages(
      [rule("a", "constructor"), rule("b", "toString"), rule("c", "__proto__")],
      { other: GOOD },
    );
    expect(p.map((x) => x.code)).toEqual([
      "message_missing",
      "message_missing",
      "message_missing",
    ]);
  });

  test("non-string catalog value counts as missing", () => {
    const p = lintMessages([rule("r", "k")], { k: 5 } as never);
    expect(p[0]?.code).toBe("message_missing");
  });

  test("generic: equals a default message, ignoring case, spaces, punctuation", () => {
    for (const text of [
      "This field is required.",
      "  THIS FIELD IS REQUIRED!! ",
      "Fill in at least one of these fields",
      "Fill in all of these fields, or none.",
    ]) {
      const p = lintMessages([rule("r", "k")], { k: text });
      expect(
        p.map((x) => x.code),
        text,
      ).toEqual(["message_generic"]);
    }
  });

  test("generic: the documented list", () => {
    for (const text of [
      "invalid",
      "Invalid value.",
      "invalid input",
      "Error",
      "required",
      "not allowed",
      "This value is not allowed here",
    ]) {
      const p = lintMessages([rule("r", "k")], { k: text });
      expect(
        p.map((x) => x.code),
        text,
      ).toEqual(["message_generic"]);
    }
  });

  test("generic: fewer than three words", () => {
    expect(lintMessages([rule("r", "k")], { k: "Bad date" })).toHaveLength(1);
    expect(lintMessages([rule("r", "k")], { k: "" })).toHaveLength(1);
    expect(lintMessages([rule("r", "k")], { k: "Pick a date" })).toEqual([]);
  });

  test("one problem per rule and code; order follows the rules; server-only included", () => {
    const rules = [
      rule("r1", "k1", true),
      rule("r2", "k2"),
      rule("r3", "k3"),
      rule("r4", "k1"),
    ];
    const p = lintMessages(rules, { k1: "Invalid", k3: GOOD });
    expect(p.map((x) => [x.ruleId, x.code])).toEqual([
      ["r1", "message_generic"],
      ["r2", "message_missing"],
      ["r4", "message_generic"],
    ]);
  });

  test("short unspaced-script messages are not flagged; English short ones are", () => {
    const rules = [rule("r1", "k1"), rule("r2", "k2"), rule("r3", "k3")];
    const p = lintMessages(rules, {
      k1: "会社名を入力してください",
      k2: "请输入公司名称",
      k3: "Invalid",
    });
    expect(p.map((x) => x.ruleId)).toEqual(["r3"]);
  });
});
