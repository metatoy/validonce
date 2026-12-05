// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Tiny test helpers for the Hermes bundles: the Hermes CLI has print() and no console, no Node and
// no test runner. A failed check throws, and an uncaught error makes `hermes` exit non-zero.

declare const print: (...args: unknown[]) => void;

export const log: (...args: unknown[]) => void =
  typeof print === "function" ? print : (...a) => console.log(...a);

/** JSON with sorted object keys, so equal values compare equal whatever their key order. */
export function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

export class Tally {
  passed = 0;
  readonly failures: string[] = [];

  check(name: string, ok: boolean, detail?: () => string): void {
    if (ok) this.passed++;
    else this.failures.push(detail ? `${name}: ${detail()}` : name);
  }

  equal(name: string, actual: unknown, expected: unknown): void {
    const a = stable(actual);
    const e = stable(expected);
    this.check(name, a === e, () => `expected ${e}, got ${a}`);
  }

  /** Throws (so the process exits non-zero) when anything failed. */
  finish(label: string): void {
    for (const f of this.failures.slice(0, 20)) log(`FAIL ${f}`);
    log(`${label}: ${this.passed} passed, ${this.failures.length} failed`);
    if (this.failures.length > 0)
      throw new Error(`${label}: ${this.failures.length} failed`);
  }
}
