// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Visit counting for the hosted playground (playground.metatoy.com), with Google Analytics.
//
// Off unless the build sets VITE_GA_ID, so local runs, tests, Codespaces and forks send nothing.
// Events carry only fixed labels chosen here (which backend, which frontend, which button, a status code).
// Nothing the visitor types into the form, and no rule or response body, is ever sent.

type Params = Record<string, string | number | boolean>;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

const ID: string = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_GA_ID ?? "";

let started = false;

/** Load Google Analytics once, if this build has an ID. Safe to call more than once. */
export function startAnalytics(): void {
  if (started || !ID || typeof document === "undefined") return;
  started = true;
  window.dataLayer = window.dataLayer ?? [];
  window.gtag = function gtag() {
    // biome-ignore lint/complexity/noArguments: gtag reads the arguments object
    window.dataLayer?.push(arguments);
  };
  window.gtag("js", new Date());
  window.gtag("config", ID, { anonymize_ip: true });
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ID)}`;
  document.head.appendChild(s);
}

/** Count one playground action. Does nothing when analytics is off or blocked. */
export function track(event: PlaygroundEvent, params: Params = {}): void {
  if (!started) return;
  try {
    window.gtag?.("event", event, params);
  } catch {
    // An analytics failure must never affect the playground.
  }
}

/** The only events the playground sends. */
export type PlaygroundEvent =
  | "pg_pick" // backend or frontend chosen: { backend, frontend }
  | "pg_interact" // first validation message in the form this page view: { backend, frontend }
  | "pg_submit" // a request reached the server: { backend, frontend, status }
  | "pg_skip_checks" // the "Skip browser checks" switch: { on }
  | "pg_simulate" // "Simulate a rule change" pressed: { backend, frontend }
  | "pg_outbound"; // a footer link: { target: "github" | "docs" | "codespaces" }
