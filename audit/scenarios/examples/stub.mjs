// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

// Local stub backend for the validonce examples and playground frames (no dependencies).
// Serves the golden OpenAPI (Signup, Contact, ContactNext with x-validonce) at both
// /openapi/v1.json (what the examples expect from the "ASP.NET" port 5080) and /openapi.json
// (what the playground frames ask for), and answers POST /signups and POST /contacts with the
// rules enforced in the shared 422 shape. CORS is open. Stateless, logs nothing.
// Run: node validonce-stub.mjs [port=5080]
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const openapi = readFileSync(join(here, "openapi.json"), "utf8");
const port = Number(process.argv[2] ?? 5080);

const issue = (path, ruleId, key, params = {}) => ({ path: [path], ruleId, key, params });
const blank = (v) => v == null || String(v).trim() === "";

function signupIssues(b) {
  const out = [];
  if (b.plan === "pro" && blank(b.company)) out.push(issue("company", "Signup.required_when.company", "rules.company_required"));
  if (!blank(b.end) && !blank(b.start) && String(b.end) < String(b.start)) out.push(issue("end", "Signup.compare.end", "rules.end_after_start"));
  if (!(Number(b.quantity) >= 1)) out.push(issue("quantity", "Signup.compare.quantity", "rules.quantity_min", { min: 1 }));
  return out;
}
function contactIssues(b) {
  const out = [];
  if (blank(b.email) && blank(b.phone)) out.push(issue("email", "Contact.at_least_one_of.email", "rules.contact_email_or_phone"));
  const g = [b.street, b.city, b.postalCode].map((v) => !blank(v));
  if (g.some(Boolean) && !g.every(Boolean)) out.push(issue("street", "Contact.all_or_none.street", "rules.address_all_or_none"));
  if (b.country === "US" && blank(b.postalCode)) out.push(issue("postalCode", "Contact.required_when.postalCode", "rules.postal_code_required_us"));
  if (!blank(b.availableTo) && !blank(b.availableFrom) && String(b.availableTo) < String(b.availableFrom)) out.push(issue("availableTo", "Contact.compare.availableTo", "rules.available_to_after_from"));
  return out;
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://stub");
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader("Access-Control-Expose-Headers", "*");
  if (req.method === "OPTIONS") return void res.writeHead(204).end();
  if (req.method === "GET" && (url.pathname === "/openapi/v1.json" || url.pathname === "/openapi.json"))
    return void res.writeHead(200, { "content-type": "application/json" }).end(openapi);
  if (req.method === "POST" && (url.pathname === "/signups" || url.pathname === "/contacts")) {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch {}
      const issues = url.pathname === "/signups" ? signupIssues(body) : contactIssues(body);
      if (issues.length === 0) return void res.writeHead(200, { "content-type": "application/json" }).end('{"ok":true}');
      res.writeHead(422, { "content-type": "application/problem+json" })
        .end(JSON.stringify({ type: "about:blank", title: "Validation failed", status: 422, validonce: issues }));
    });
    return;
  }
  res.writeHead(url.pathname === "/" ? 200 : 404).end(url.pathname === "/" ? "ok" : "");
}).listen(port, "127.0.0.1", () => console.log(`validonce stub on http://127.0.0.1:${port}`));
