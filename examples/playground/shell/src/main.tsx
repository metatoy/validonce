// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { startAnalytics } from "./analytics";
import { App } from "./App";
import "./styles.css";

// A share link (/s/<backend>-<frontend>/) is a static page that forwards to the playground. Where a server
// answers it with the app instead (the dev server does), forward the same way, so the form frames load from
// the site root and not from under /s/.
const shared = /^\/s\/([a-z0-9]+)-([a-z0-9]+)\/?$/.exec(window.location.pathname);
if (shared) {
  const out = new URLSearchParams({ backend: shared[1] ?? "", frontend: shared[2] ?? "" });
  new URLSearchParams(window.location.search).forEach((v, k) => {
    if (k !== "backend" && k !== "frontend") out.append(k, v);
  });
  window.location.replace(`/?${out.toString()}`);
}

const root = shared ? null : document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

startAnalytics();
