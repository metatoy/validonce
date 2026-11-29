// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Rule-set identity (rule-format-v1 "Rule-set identity"): SHA-256 over the RFC 8785 (JCS) form of an
// x-validonce value, written as "sha256-<base64>" (standard base64 with padding, as in Subresource
// Integrity). Synchronous and dependency-free, so it runs in browsers, Node and Hermes (React Native has
// no crypto.subtle).

import { parseRuleSet } from "./parse";
import { ValidonceFormatError } from "./types";

/**
 * The identity of a rule set: `sha256-` and the standard base64 of SHA-256 over its JCS form.
 * The value must be a valid rule set (it is parsed first); it is hashed exactly as given, so hash
 * the `x-validonce` value as it is published.
 */
export function ruleSetHash(ruleSet: unknown): string {
  parseRuleSet(ruleSet);
  return `sha256-${base64(sha256(utf8(canonicalJson(ruleSet))))}`;
}

/**
 * The hash of every rule set in an OpenAPI 3.x document, keyed by the name of the component schema
 * that carries it (`components.schemas.<name>.x-validonce`). Schemas without rules are left out.
 */
export function ruleSetsHashes(document: unknown): Record<string, string> {
  const schemas = (document as { components?: { schemas?: unknown } } | null)
    ?.components?.schemas;
  const out: Record<string, string> = {};
  if (typeof schemas !== "object" || schemas === null) return out;
  for (const name of Object.keys(schemas).sort()) {
    const s = (schemas as Record<string, unknown>)[name];
    if (typeof s === "object" && s !== null && "x-validonce" in s) {
      out[name] = ruleSetHash((s as Record<string, unknown>)["x-validonce"]);
    }
  }
  return out;
}

/**
 * RFC 8785 JSON Canonicalization Scheme: object keys sorted by UTF-16 code units, no whitespace,
 * strings and numbers serialized as ECMAScript's JSON.stringify does. Every number is an IEEE 754
 * double (rule-format-v1 pinned behavior 5), so `1.0` is `1`, `-0` is `0` and `1e21` is `1e+21`.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean") return String(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw new ValidonceFormatError("a number in a rule set must be finite");
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
  }
  throw new ValidonceFormatError(`cannot canonicalize a ${typeof value}`);
}

function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (at(bytes, i) << 16) | (at(bytes, i + 1) << 8) | at(bytes, i + 2);
    out += B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63);
    out += i + 1 < bytes.length ? B64.charAt((n >> 6) & 63) : "=";
    out += i + 2 < bytes.length ? B64.charAt(n & 63) : "=";
  }
  return out;
}

/** Typed-array read that is 0 past the end (keeps noUncheckedIndexedAccess happy). */
const at = (a: Uint8Array | Uint32Array, i: number): number => a[i] ?? 0;

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** FIPS 180-4 SHA-256. */
export function sha256(data: Uint8Array): Uint8Array {
  const len = data.length;
  const padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(len / 0x20000000));
  view.setUint32(padded.length - 4, (len << 3) >>> 0);
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  const v = new Uint32Array(8);
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = at(w, i - 15);
      const y = at(w, i - 2);
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
      w[i] = at(w, i - 16) + s0 + at(w, i - 7) + s1;
    }
    v.set(h);
    for (let i = 0; i < 64; i++) {
      const a = at(v, 0);
      const e = at(v, 4);
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & at(v, 5)) ^ (~e & at(v, 6));
      const t1 = at(v, 7) + S1 + ch + at(K, i) + at(w, i);
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & at(v, 1)) ^ (a & at(v, 2)) ^ (at(v, 1) & at(v, 2));
      // Shift the working variables down one place; Uint32Array stores mod 2^32.
      v.copyWithin(1, 0, 7);
      v[4] = at(v, 4) + t1;
      v[0] = t1 + S0 + maj;
    }
    for (let i = 0; i < 8; i++) h[i] = at(h, i) + at(v, i);
  }
  const out = new Uint8Array(32);
  const ov = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) ov.setUint32(i * 4, at(h, i));
  return out;
}
