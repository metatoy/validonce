// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// The Kubb registry package for validonce's Kubb plugin. The plugin itself lives in the main
// package (`validonce/kubb`); this package exports it from its entry point, with the
// kubb-extension.json manifest and docs/ the registry reads.
export { pluginValidonce } from "validonce/kubb";
export type { PluginValidonceOptions } from "validonce/kubb";
