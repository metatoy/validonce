// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

export const CHECKS: string[];
export function compare(
  expected: Record<string, Record<string, string>>,
  load: (id: string) => unknown,
): { rows: string[][]; regressions: string[]; improvements: string[] };
export function table(rows: string[][]): string;
