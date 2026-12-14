// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (p: string): string => fileURLToPath(new URL(`../js/src/${p}`, import.meta.url));

// The audit uses the library's own rule logic from source, so the tests need no build of `js/`.
export default defineConfig({
  resolve: {
    alias: [
      { find: /^validonce$/, replacement: src("index.ts") },
      { find: /^validonce\/(.*)$/, replacement: src("$1.ts") },
    ],
  },
  test: { testTimeout: 60_000, hookTimeout: 60_000, fileParallelism: false },
});
