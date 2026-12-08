// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { isAbsolute, relative, resolve } from "node:path";

/**
 * Resolves a generator plugin's output file name against its output directory and refuses one
 * that would land outside it (`../x.ts`, an absolute path elsewhere, or the directory itself).
 * Code generators run in build pipelines, so a config value must not be able to write anywhere
 * else on disk.
 */
export function outputInside(
  dir: string,
  file: string,
  option = "output",
): string {
  const base = resolve(dir);
  const target = resolve(base, file);
  const rel = relative(base, target);
  if (
    rel === "" ||
    rel === ".." ||
    rel.startsWith(`..${"/"}`) ||
    rel.startsWith("..\\") ||
    isAbsolute(rel)
  )
    throw new Error(
      `validonce: \`${option}\` "${file}" must name a file inside the output directory ${base}`,
    );
  return target;
}
