// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Runs the Hermes bundles (build them first with test/hermes/build.mjs). The engine is $HERMES, or
// the pinned release that fetch-hermes.sh downloads.

import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const hermes =
  process.env.HERMES ||
  execFileSync("bash", [join(here, "fetch-hermes.sh")], {
    encoding: "utf8",
  }).trim();

for (const name of ["conformance", "zod-smoke", "zod-smoke-jitless"]) {
  // -w: no compiler warnings (Hermes warns about globals such as TextEncoder it can't see declared).
  execFileSync(hermes, ["-w", join(here, "dist", `${name}.js`)], {
    stdio: "inherit",
  });
}
