// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Visit counting for the hosted playground (playground.metatoy.com).
//
// Two counters are supported, each off unless the build sets its ID, so local runs, tests, Codespaces and forks
// send nothing:
//   - Umami (VITE_UMAMI_ID, optional VITE_UMAMI_SRC): self-hosted, no cookies, stores no IP addresses.
//   - Google Analytics (VITE_GA_ID): kept for the option; the hosted build leaves it unset.
// Events carry only fixed labels chosen here (which backend, which frontend, which button, a status code).
// Nothing the visitor types into the form, and no rule or response body, is ever sent.

type Params = Record<string, string | number | boolean>;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    umami?: { track: (event: string, data?: Params) => void };
  }
}

const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
const GA_ID: string = env.VITE_GA_ID ?? "";
const UMAMI_ID: string = env.VITE_UMAMI_ID ?? "";
const UMAMI_SRC: string = env.VITE_UMAMI_SRC || "https://stats.n8plusus.com/script.js";

let gaOn = false;
let umamiOn = false;
// Umami's script loads async; events before it arrives wait here (bounded) and are sent once it loads.
let umamiQueue: Array<[string, Params]> | null = null;

function startGa(): void {
  gaOn = true;
  window.dataLayer = window.dataLayer ?? [];
  window.gtag = function gtag() {
    // biome-ignore lint/complexity/noArguments: gtag reads the arguments object
    window.dataLayer?.push(arguments);
  };
  window.gtag("js", new Date());
  window.gtag("config", GA_ID, { anonymize_ip: true });
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_ID)}`;
  document.head.appendChild(s);
}

function startUmami(): void {
  umamiOn = true;
  umamiQueue = [];
  const s = document.createElement("script");
  s.defer = true;
  s.src = UMAMI_SRC;
  s.dataset.websiteId = UMAMI_ID;
  s.onload = () => {
    const q = umamiQueue ?? [];
    umamiQueue = null;
    for (const [event, params] of q) sendUmami(event, params);
  };
  s.onerror = () => {
    // Blocked or unreachable: stop queueing.
    umamiQueue = null;
  };
  document.head.appendChild(s);
}

function sendUmami(event: string, params: Params): void {
  if (umamiQueue) {
    if (umamiQueue.length < 50) umamiQueue.push([event, params]);
    return;
  }
  window.umami?.track(event, params);
}

/** Load the configured counters once, if this build has an ID. Safe to call more than once. */
export function startAnalytics(): void {
  if (typeof document === "undefined") return;
  if (UMAMI_ID && !umamiOn) startUmami();
  if (GA_ID && !gaOn) startGa();
}

/** Count one playground action. Does nothing when analytics is off or blocked. */
export function track(event: PlaygroundEvent, params: Params = {}): void {
  try {
    if (umamiOn) sendUmami(event, params);
    if (gaOn) window.gtag?.("event", event, params);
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
