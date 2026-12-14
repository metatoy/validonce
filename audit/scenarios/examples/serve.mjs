// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Serves a built example (a dist folder) on 127.0.0.1 for the audit: static files with an index.html
// fallback, and the same-origin `/api` the examples call, forwarded to the stub backend.
// `/api/openapi.json` goes to the stub's `/openapi/v1.json`, as the examples' dev proxies do.
// Run: node serve.mjs <dist folder> <port> [stub port=5080]
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, request } from "node:http";
import { extname, join, normalize, resolve } from "node:path";

const root = resolve(process.argv[2] ?? ".");
const port = Number(process.argv[3] ?? 5311);
const stubPort = Number(process.argv[4] ?? 5080);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".map": "application/json",
};

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://local");
  if (url.pathname.startsWith("/api/")) {
    const path = url.pathname === "/api/openapi.json" ? "/openapi/v1.json" : url.pathname.slice(4);
    const up = request(
      { host: "127.0.0.1", port: stubPort, method: req.method, path: path + url.search, headers: { ...req.headers, host: `127.0.0.1:${stubPort}` } },
      (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      },
    );
    up.on("error", () => res.writeHead(502).end());
    req.pipe(up);
    return;
  }
  let file = normalize(join(root, decodeURIComponent(url.pathname)));
  if (!file.startsWith(root)) return void res.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) file = join(root, "index.html");
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`serving ${root} on http://127.0.0.1:${port}`));
