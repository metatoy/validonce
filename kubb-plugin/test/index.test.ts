// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as entry from "../src/index.js";

const manifest = JSON.parse(readFileSync(new URL("../kubb-extension.json", import.meta.url), "utf8"));
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

describe("kubb registry package", () => {
  it("exports the factory the manifest names", () => {
    expect(typeof (entry as Record<string, unknown>)[manifest.export]).toBe("function");
  });

  it("the plugin's meta.name equals the manifest name", () => {
    const plugin = entry.pluginValidonce() as unknown as Record<string, unknown>;
    const name = (plugin.name ?? (plugin.meta as { name?: string } | undefined)?.name) as string | undefined;
    expect(name).toBe(manifest.name);
  });

  it("keeps the kubb peer range in step with the manifest", () => {
    expect(pkg.peerDependencies.kubb).toBe(manifest.compatibility.kubb);
  });

  it("ships the manifest and docs", () => {
    expect(pkg.files).toEqual(expect.arrayContaining(["dist", "kubb-extension.json", "docs"]));
    expect(Object.keys(pkg.exports)).toEqual(expect.arrayContaining([".", "./kubb-extension.json", "./package.json"]));
  });

  it("the overview has no install commands", () => {
    const overview = readFileSync(new URL("../docs/overview.md", import.meta.url), "utf8");
    for (const banned of ["kubb add", "npm install", "npm i ", "pnpm add", "yarn add", "—"])
      expect(overview).not.toContain(banned);
  });
});

describe("output stays inside the Kubb output directory", () => {
  it("refuses absolute paths and paths that climb out", () => {
    for (const output of ["../x.gen.ts", "/tmp/x.gen.ts", "a/../../x.gen.ts", ".", ".."])
      expect(() => entry.pluginValidonce({ output })).toThrow(/inside the Kubb output directory/);
  });

  it("accepts the default and nested relative paths", () => {
    expect(() => entry.assertOutputInside(undefined)).not.toThrow();
    for (const output of ["validonce.gen.ts", "forms/validonce.gen.ts", "..x.gen.ts"])
      expect(() => entry.assertOutputInside(output)).not.toThrow();
  });
});
