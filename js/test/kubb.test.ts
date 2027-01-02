// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { resolve } from "node:path";
import { adapterOas } from "@kubb/adapter-oas";
import { pluginZod } from "@kubb/plugin-zod";
import { createKubb } from "kubb";
import type { Plugin } from "kubb/kit";
import { describe, expect, test } from "vitest";
import { pluginValidonce } from "../src/kubb";
import { outputInside } from "../src/output-path";

const golden = resolve(__dirname, "./fixtures/openapi/aspnet.openapi.json");
const schemasFile = { output: { path: "./schemas.ts" } };

/** Runs kubb in memory. `text` reads a generated file, `errors` has the message of each problem. */
async function run(plugins: Plugin[]) {
  const { files, diagnostics } = await createKubb({
    root: ".",
    input: golden,
    adapter: adapterOas(),
    output: { path: "gen", write: false },
    plugins,
  }).generate({ throwOnError: false });
  const messages = (severity: string) =>
    diagnostics
      .filter((d) => d.severity === severity)
      .map((d) => d.message)
      .join("\n");
  return {
    text: (path: string) =>
      files.find((f) => f.path === resolve("gen", path))?.text,
    errors: messages("error"),
    warnings: messages("warning"),
  };
}

describe("pluginValidonce", () => {
  test("kubb run writes a companion wrapping signupSchema with the three rules", async () => {
    const { text, errors } = await run([
      pluginZod(schemasFile),
      pluginValidonce(),
    ]);
    expect(errors).toBe("");
    const companion = text("validonce.gen.ts");
    expect(companion).toContain(
      "export const signupSchema = _withRules(_gen.signupSchema",
    );
    expect(companion).toContain('from "./schemas"');
    for (const id of ["company_required", "end_after_start", "quantity_min"])
      expect(companion).toContain(id);
  });

  test("default per-schema layout: imports each wrapped schema from its own file", async () => {
    const { text } = await run([pluginZod(), pluginValidonce()]);
    const companion = text("validonce.gen.ts");
    expect(companion).toContain('import * as _src0 from "./zod/signupSchema";');
    expect(companion).toContain(
      "export const signupSchema = _withRules(_src0.signupSchema",
    );
    expect(companion).toContain('export * from "./zod/signupSchema";');
    expect(companion).toContain('export * from "./zod/postSignupsSchema";');
    expect(companion).not.toContain("_gen");
    expect(companion).toContain("company_required");
  });

  test("names the exports that alias a wrapped schema and stay unwrapped", async () => {
    const { warnings } = await run([pluginZod(schemasFile), pluginValidonce()]);
    expect(warnings).toMatch(/postSignupsBodySchema .*alias "signupSchema"/);
  });

  test("a missing zod file names the fix", async () => {
    const { text, errors } = await run([
      pluginZod(),
      pluginValidonce({ zod: "nope.ts" }),
    ]);
    expect(errors).toMatch(/after pluginZod/);
    expect(text("validonce.gen.ts")).toBeUndefined();
  });

  test("an unmatched schema fails with the schema name", async () => {
    const { errors } = await run([
      pluginZod(),
      pluginValidonce({ zod: "zod/postSignupsSchema.ts" }),
    ]);
    expect(errors).toMatch(/Signup/);
  });
});

describe("generator output paths stay inside the output directory", () => {
  test("pluginValidonce refuses an output outside kubb's output directory", async () => {
    for (const output of [
      "../escape.gen.ts",
      "/tmp/validonce-escape.gen.ts",
      ".",
    ]) {
      const { errors } = await run([
        pluginZod(schemasFile),
        pluginValidonce({ output }),
      ]);
      expect(errors).toMatch(/must name a file inside the output directory/);
    }
  });

  test("a nested output inside the directory is still written", async () => {
    const { text } = await run([
      pluginZod(schemasFile),
      pluginValidonce({ output: "forms/validonce.gen.ts" }),
    ]);
    const companion = text("forms/validonce.gen.ts");
    expect(companion).toContain("company_required");
    expect(companion).toContain('from "../schemas"');
  });

  test("outputInside", () => {
    expect(outputInside("/a/b", "c.ts")).toBe(resolve("/a/b/c.ts"));
    expect(outputInside("/a/b", "/a/b/d/c.ts")).toBe(resolve("/a/b/d/c.ts"));
    expect(() => outputInside("/a/b", "../c.ts")).toThrow();
    expect(() => outputInside("/a/b", "/a/c.ts")).toThrow();
    expect(() => outputInside("/a/b", "d/../../c.ts")).toThrow();
    expect(outputInside("/a/b", "..c.ts")).toBe(resolve("/a/b/..c.ts"));
  });
});
