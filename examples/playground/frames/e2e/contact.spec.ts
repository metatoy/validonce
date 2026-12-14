// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { ALLOW, CONTACT_HASH, EXPOSE, NEXT_HASH, nextRoute, OPENAPI } from "../../shell/e2e/next-rules";

// One spec for all five frames. Each frame's built bundle (frames/<fw>/dist) and a stub backend
// (OpenAPI document with the Contact and ContactNext x-validonce, a POST /contacts that always
// answers 422, and the two demo routes of examples/CONTRACT.md "ContactNext") are served by one
// small node server, so no real backend is needed.

const FRAMEWORKS = ["react", "tanstack", "angular", "vue", "dom"] as const;
const ROOT = resolve(import.meta.dirname, "..");

// The shared 422 shape (ProblemDetails with a top-level `validonce` list).
const UNPROCESSABLE = {
  type: "about:blank",
  title: "Validation failed",
  status: 422,
  validonce: [
    {
      path: ["postalCode"],
      ruleId: "Contact.required_when.postalCode",
      key: "rules.postal_code_required_us",
      params: {},
    },
    {
      path: ["postalCode"],
      ruleId: "Contact.all_or_none.street",
      key: "rules.address_all_or_none",
      params: {},
    },
  ],
};

const TYPES: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
};

let server: Server;
let origin = "";
/** The demo-route posts the stub saw, with their Validonce-Rules header. */
const posts: { path: string; rules?: string }[] = [];

test.beforeAll(async () => {
  server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://stub");
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Headers", ALLOW);
      res.setHeader("Access-Control-Expose-Headers", EXPOSE);
      if (req.method === "POST" && url.pathname.startsWith("/contacts/next/")) {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const header = req.headers["validonce-rules"];
        const answer = nextRoute(
          url.pathname,
          Array.isArray(header) ? header.join(", ") : header,
          JSON.parse(Buffer.concat(chunks).toString("utf8") || "null"),
        );
        posts.push({ path: url.pathname, rules: typeof header === "string" ? header : undefined });
        if (answer) {
          res.writeHead(answer.status, answer.headers).end(JSON.stringify(answer.body));
          return;
        }
      }
      if (req.method === "OPTIONS") {
        res.writeHead(204).end();
      } else if (url.pathname === "/openapi.json") {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(OPENAPI));
      } else if (url.pathname === "/contacts" && req.method === "POST") {
        res
          .writeHead(422, { "content-type": "application/problem+json" })
          .end(JSON.stringify(UNPROCESSABLE));
      } else {
        const [, fw = "", ...rest] = url.pathname.split("/");
        if (!(FRAMEWORKS as readonly string[]).includes(fw)) {
          res.writeHead(404).end();
          return;
        }
        const dist = join(ROOT, fw, "dist");
        const rel = normalize(rest.join("/") || "index.html").replace(/^(\.\.[/\\])+/, "");
        try {
          const file = await readFile(join(dist, rel));
          res
            .writeHead(200, { "content-type": TYPES[extname(rel)] ?? "application/octet-stream" })
            .end(file);
        } catch {
          res.writeHead(404).end();
        }
      }
    })();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

test.afterAll(() => {
  server.close();
});

declare global {
  interface Window {
    __messages: Record<string, unknown>[];
  }
}

async function open(page: Page, fw: string, extra = ""): Promise<void> {
  // The frame is the top page here, so its postMessage to window.parent lands on itself.
  await page.addInitScript(() => {
    window.__messages = [];
    window.addEventListener("message", (e) => {
      if (typeof e.data === "object" && e.data?.type?.startsWith("validonce:"))
        window.__messages.push(e.data);
    });
  });
  await page.goto(
    `${origin}/${fw}/index.html?api=${origin}&openapi=/openapi.json&schema=Contact${extra}`,
  );
  await expect(page.getByTestId("field-email")).toBeVisible();
}

for (const fw of FRAMEWORKS) {
  test.describe(fw, () => {
    test("a US address without a postal code shows its error", async ({ page }) => {
      await open(page, fw);
      await page.getByTestId("field-street").fill("1 Main St");
      await page.getByTestId("field-city").fill("Springfield");
      await expect(page.getByTestId("error-postalCode")).toHaveText(
        "Postal code is required in the US",
      );
      // The all-or-none rule lands on the street, and is not shown twice on the postal code.
      await expect(page.getByTestId("error-street")).toHaveText(
        "Fill in street, city and postal code together",
      );
    });

    test("neither email nor phone shows the email error", async ({ page }) => {
      await open(page, fw);
      await page.getByTestId("field-email").fill("a@b.co");
      await expect(page.getByTestId("error-email")).toBeHidden();
      await page.getByTestId("field-email").fill("");
      // Frames that reveal errors after the user leaves the field need the blur.
      await page.getByTestId("field-email").blur();
      await expect(page.getByTestId("error-email")).toHaveText("Enter an email or a phone number");
    });

    test("available to before available from shows its error", async ({ page }) => {
      await open(page, fw);
      await page.getByTestId("field-availableFrom").fill("2026-12-10");
      await page.getByTestId("field-availableTo").fill("2026-12-01");
      await expect(page.getByTestId("error-availableTo")).toHaveText(
        "Available to must be on or after available from",
      );
      await page.getByTestId("field-availableTo").fill("2026-12-20");
      await expect(page.getByTestId("error-availableTo")).toBeHidden();
    });

    test("one error per field, with +1 more", async ({ page }) => {
      await open(page, fw);
      await page.getByTestId("toggle-skip").check();
      await page.getByTestId("submit").click();
      // The stub sends two issues for the postal code: one shows, the other sits behind "+1 more".
      await expect(page.getByTestId("error-postalCode")).toHaveText(
        "Postal code is required in the US",
      );
      await expect(page.getByTestId("more-postalCode")).toHaveText("+1 more");
      await page.getByTestId("more-postalCode").click();
      await expect(page.getByTestId("error-more-postalCode")).toContainText(
        "Fill in street, city and postal code together",
      );
    });

    test("with browser checks skipped, the server's 422 lands with a badge", async ({ page }) => {
      await open(page, fw);
      await page.getByTestId("toggle-skip").check();
      await page.getByTestId("field-email").fill("a@b.co");
      await page.getByTestId("submit").click();
      await expect(page.getByTestId("error-postalCode")).toHaveText(
        "Postal code is required in the US",
      );
      await expect(page.getByTestId("badge-server-postalCode")).toBeVisible();
      await expect(page.getByTestId("badge-server-email")).toBeHidden();
    });

    test("it posts ready, issues and request messages to the parent", async ({ page }) => {
      await open(page, fw);
      await page.getByTestId("toggle-skip").check();
      await page.getByTestId("field-email").fill("a@b.co");
      await page.getByTestId("submit").click();
      await expect(page.getByTestId("badge-server-postalCode")).toBeVisible();
      const messages = await page.evaluate(() => window.__messages);
      expect(messages).toContainEqual({ type: "validonce:ready", framework: fw });
      const request = messages.find((m) => m.type === "validonce:request");
      expect(request).toMatchObject({ method: "POST", status: 422 });
      expect(String(request?.url)).toBe(`${origin}/contacts`);
      const serverIssues = messages.find(
        (m) =>
          m.type === "validonce:issues" &&
          m.source === "server" &&
          (m.issues as unknown[]).length > 0,
      );
      expect(((serverIssues?.issues ?? []) as unknown[])[0]).toMatchObject({
        ruleId: "Contact.required_when.postalCode",
        key: "rules.postal_code_required_us",
      });
      expect(messages.some((m) => m.type === "validonce:issues" && m.source === "client")).toBe(
        true,
      );
    });

    test("it listens for validonce:set from the parent", async ({ page }) => {
      await open(page, fw);
      await page.evaluate(() =>
        window.postMessage({ type: "validonce:set", skipClient: true }, "*"),
      );
      await expect(page.getByTestId("toggle-skip")).toBeChecked();
    });

    test("embedded mode hides the frame's own toggle", async ({ page }) => {
      await open(page, fw);
      await expect(page.getByTestId("toggle-skip")).toBeVisible();
      await open(page, fw, "&embedded=1");
      await expect(page.getByTestId("toggle-skip")).toBeHidden();
      // The shell can still set it.
      await page.evaluate(() =>
        window.postMessage({ type: "validonce:set", skipClient: true }, "*"),
      );
      await expect(page.getByTestId("toggle-skip")).toBeChecked();
    });

    test("validonce:markers numbers server errors, and the next edit clears them", async ({
      page,
    }) => {
      await open(page, fw);
      await page.getByTestId("toggle-skip").check();
      await page.getByTestId("field-email").fill("a@b.co");
      await page.getByTestId("submit").click();
      await expect(page.getByTestId("badge-server-postalCode")).toBeVisible();
      await expect(page.getByTestId("error-postalCode")).not.toHaveAttribute("data-marker", /.*/);
      await page.evaluate(() =>
        window.postMessage({ type: "validonce:markers", byField: { postalCode: 2 } }, "*"),
      );
      await expect(page.getByTestId("error-postalCode")).toHaveAttribute("data-marker", "2");
      await page.getByTestId("field-phone").fill("+1 555 010 0199");
      await expect(page.getByTestId("error-postalCode")).not.toHaveAttribute("data-marker", /.*/);
    });

    test("validonce:set theme switches the theme live and keeps the form", async ({ page }) => {
      await open(page, fw);
      await page.getByTestId("field-email").fill("keep@me.test");
      await page.evaluate(() => window.postMessage({ type: "validonce:set", theme: "dark" }, "*"));
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await expect(page.getByTestId("field-email")).toHaveValue("keep@me.test");
      await page.evaluate(() => window.postMessage({ type: "validonce:set", theme: "light" }, "*"));
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    });

    test("city and postal code inputs are the same height with errors below", async ({ page }) => {
      await open(page, fw);
      await page.getByTestId("field-street").fill("1 Main St");
      await page.getByTestId("field-city").fill("Springfield");
      await expect(page.getByTestId("error-postalCode")).toBeVisible();
      const city = await page.getByTestId("field-city").boundingBox();
      const postal = await page.getByTestId("field-postalCode").boundingBox();
      expect(city?.height).toBe(postal?.height);
      expect(postal?.y).toBe(city?.y);
    });

    test("it sends Validonce-Rules with the hash of the rules it holds", async ({ page }) => {
      await open(page, fw);
      await page.getByTestId("toggle-skip").check();
      await page.getByTestId("submit").click();
      await expect(page.getByTestId("badge-server-postalCode")).toBeVisible();
      const messages = await page.evaluate(() => window.__messages);
      expect(messages.find((m) => m.type === "validonce:request")).toMatchObject({
        requestHeaders: { "Validonce-Rules": `:${CONTACT_HASH.slice(7)}:` },
      });
      expect(messages).toContainEqual(
        expect.objectContaining({ type: "validonce:rules", hash: CONTACT_HASH, reason: "load" }),
      );
    });

    test("enforce: a stale-rules 412 swaps the rules in place, keeps the values, shows the new error", async ({
      page,
    }) => {
      posts.length = 0;
      await open(page, fw);
      await page.evaluate(() =>
        window.postMessage({ type: "validonce:set", route: "/contacts/next/enforce" }, "*"),
      );
      await page.getByTestId("field-email").fill("a@example.test");
      await page.getByTestId("field-country").selectOption("CA");
      // The old rules don't ask for a postal code in Canada.
      await expect(page.getByTestId("error-postalCode")).toBeHidden();
      await page.getByTestId("submit").click();
      await expect(page.getByTestId("error-postalCode")).toHaveText(
        "Postal code is required in the US and Canada",
      );
      // Checked in the browser now, not a server error; the values are kept; no retry.
      await expect(page.getByTestId("badge-server-postalCode")).toBeHidden();
      await expect(page.getByTestId("field-email")).toHaveValue("a@example.test");
      await expect(page.getByTestId("field-country")).toHaveValue("CA");
      await expect(page.getByTestId("result")).toBeHidden();
      expect(posts).toEqual([
        { path: "/contacts/next/enforce", rules: `:${CONTACT_HASH.slice(7)}:` },
      ]);
      const messages = await page.evaluate(() => window.__messages);
      expect(messages.find((m) => m.type === "validonce:request")).toMatchObject({ status: 412 });
      expect(messages).toContainEqual(
        expect.objectContaining({ type: "validonce:rules", hash: NEXT_HASH, reason: "recovered" }),
      );
      // Fix it and submit again: the new hash goes along, and the server takes it.
      await page.getByTestId("field-street").fill("1 Main St");
      await page.getByTestId("field-city").fill("Ottawa");
      await page.getByTestId("field-postalCode").fill("K1A 0B1");
      await expect(page.getByTestId("error-postalCode")).toBeHidden();
      await page.getByTestId("submit").click();
      await expect(page.getByTestId("result")).toBeVisible();
      expect(posts[1]).toEqual({ path: "/contacts/next/enforce", rules: `:${NEXT_HASH.slice(7)}:` });
    });

    test("report: the server's 422 and the stale flag; then update and reset the tab's rules", async ({
      page,
    }) => {
      await open(page, fw);
      await page.evaluate(() =>
        window.postMessage({ type: "validonce:set", route: "/contacts/next/report" }, "*"),
      );
      await page.getByTestId("field-email").fill("a@example.test");
      await page.getByTestId("field-country").selectOption("CA");
      await page.getByTestId("submit").click();
      await expect(page.getByTestId("error-postalCode")).toHaveText(
        "Postal code is required in the US and Canada",
      );
      await expect(page.getByTestId("badge-server-postalCode")).toBeVisible();
      let messages = await page.evaluate(() => window.__messages);
      const request = messages.find((m) => m.type === "validonce:request");
      expect(request).toMatchObject({ status: 422 });
      expect(
        String((request?.responseHeaders as Record<string, string>)["Validonce-Rules-Status"]),
      ).toBe(`stale; current=:${NEXT_HASH.slice(7)}:`);
      // "Update this tab's rules": now the browser checks it too, after the server error clears.
      await page.evaluate(() => window.postMessage({ type: "validonce:update-rules" }, "*"));
      await expect
        .poll(async () =>
          (await page.evaluate(() => window.__messages)).some(
            (m) => m.type === "validonce:rules" && m.reason === "updated",
          ),
        )
        .toBe(true);
      await page.getByTestId("field-phone").fill("+1 555 010 0199");
      await expect(page.getByTestId("error-postalCode")).toHaveText(
        "Postal code is required in the US and Canada",
      );
      await expect(page.getByTestId("badge-server-postalCode")).toBeHidden();
      // Undo: the first rules come back, and Canada needs no postal code again.
      await page.evaluate(() => window.postMessage({ type: "validonce:reset-rules" }, "*"));
      await expect(page.getByTestId("error-postalCode")).toBeHidden();
      await expect(page.getByTestId("field-email")).toHaveValue("a@example.test");
      messages = await page.evaluate(() => window.__messages);
      expect(messages).toContainEqual(
        expect.objectContaining({ type: "validonce:rules", hash: CONTACT_HASH, reason: "reset" }),
      );
    });

    test("?theme=dark switches the theme", async ({ page }) => {
      await open(page, fw, "&theme=dark");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    });
  });
}
