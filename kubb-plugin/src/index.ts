// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// The Kubb registry package for validonce's Kubb plugin. The plugin itself lives in the main
// package (`validonce/kubb`); this package exports it from its entry point, with the
// kubb-extension.json manifest and docs/ the registry reads.
import { isAbsolute, normalize, sep } from "node:path";
import { pluginValidonce as basePlugin, type PluginValidonceOptions } from "validonce/kubb";

export type { PluginValidonceOptions } from "validonce/kubb";

/**
 * Refuses an `output` that could land outside Kubb's output directory: an absolute path or one
 * that climbs out with `..`. The next validonce release checks this against the output directory
 * itself; this guard keeps the registry package safe with any validonce 0.7.x.
 */
export function assertOutputInside(output: string | undefined): void {
  if (output === undefined) return;
  const n = normalize(output);
  if (isAbsolute(output) || n === "." || n === ".." || n.startsWith(`..${sep}`) || n.startsWith("../"))
    throw new Error(
      `validonce: \`output\` "${output}" must name a file inside the Kubb output directory (relative, without ..)`,
    );
}

/** Kubb plugin: after `pluginZod()`, writes `validonce.gen.ts` with the server's cross-field rules. */
export function pluginValidonce(options: PluginValidonceOptions = {}): ReturnType<typeof basePlugin> {
  assertOutputInside(options.output);
  return basePlugin(options);
}
