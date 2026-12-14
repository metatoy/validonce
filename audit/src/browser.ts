// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Browser, chromium } from "playwright-core";

/**
 * The Chromium to drive: PW_CHROMIUM when set, else Playwright's own for this release, else the
 * newest cached headless shell on a Mac (a matching download may not be installed locally).
 */
export function chromiumPath(): string | undefined {
  if (process.env.PW_CHROMIUM) return process.env.PW_CHROMIUM;
  try {
    const own = chromium.executablePath();
    if (own && existsSync(own)) return undefined;
  } catch (e) {
    // fall through to the cache
  }
  const cache = join(homedir(), "Library", "Caches", "ms-playwright");
  if (!existsSync(cache)) return undefined;
  const shells = readdirSync(cache)
    .filter((d) => d.startsWith("chromium_headless_shell-"))
    .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
  for (const d of shells) {
    for (const arch of ["mac-arm64", "mac-x64"]) {
      const p = join(cache, d, `chrome-headless-shell-${arch}`, "chrome-headless-shell");
      if (existsSync(p)) return p;
    }
  }
  return undefined;
}

export async function launch(): Promise<Browser> {
  const executablePath = chromiumPath();
  return chromium.launch(executablePath ? { executablePath } : {});
}
