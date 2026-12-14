// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

export class AuditError extends Error {}

const LOCAL_SUFFIXES = [".localhost", ".test"];

/**
 * Local addresses only by default: localhost, 127.0.0.1, [::1], *.localhost and *.test.
 * Any other host needs `--allow-remote <host>` naming that exact host. Only http and https.
 * Returns the parsed URL; throws AuditError when the audit must not run.
 */
export function checkTarget(url: string, allowRemote: string[] = []): URL {
  let u: URL;
  try {
    u = new URL(url);
  } catch (e) {
    throw new AuditError(`Not a valid URL: ${url}`);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new AuditError(`Only http and https URLs are audited, not ${u.protocol}`);
  }
  const host = u.hostname.toLowerCase();
  const local =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    LOCAL_SUFFIXES.some((s) => host.endsWith(s));
  if (local) return u;
  if (allowRemote.some((h) => h.toLowerCase() === host)) return u;
  throw new AuditError(
    `Refusing to audit ${host}: only localhost, 127.0.0.1, [::1], *.localhost and *.test are allowed by default. ` +
      `To audit this host, pass --allow-remote ${host}.`,
  );
}

/** Whether a URL is one of the local defaults (no --allow-remote needed). */
export function isLocalTarget(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "[::1]" ||
      LOCAL_SUFFIXES.some((s) => host.endsWith(s))
    );
  } catch {
    return false;
  }
}
