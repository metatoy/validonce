// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import type { Server } from "node:http";
import { expect, test } from "@playwright/test";
import { CONTACT_HASH, NEXT_HASH } from "./next-rules";
import { serveDist, stubApi } from "./stub";

// The shell's built site (shell/dist, frames included) is served here, and the production API host
// (play-<backend>.metatoy.com) is stubbed with a backend that always answers 422, so no backend is needed.

let server: Server;
let origin = "";

test.beforeAll(async () => {
  ({ server, origin } = await serveDist());
});
test.afterAll(() => {
  server.close();
});
test.beforeEach(async ({ context }) => {
  await stubApi(context);
});

test("the pickers write the URL and load the chosen frame", async ({ page }) => {
  await page.goto(`${origin}/`);
  await expect(page).toHaveURL(`${origin}/`);
  await page.getByTestId("backend-go").click();
  await page.getByTestId("frontend-vue").click();
  await expect(page).toHaveURL(`${origin}/?backend=go&frontend=vue`);
  await expect(page.getByTestId("share-url")).toContainText("?backend=go&frontend=vue");
  const src = await page.getByTestId("frame").getAttribute("src");
  expect(src).toContain("/frames/vue/index.html");
  expect(src).toContain("api=https%3A%2F%2Fplay-go.metatoy.com");
  await expect(page.frameLocator("[data-testid=frame]").getByTestId("field-email")).toBeVisible();
  // The footer follows the pair.
  await expect(page.getByRole("link", { name: /Codespaces/ })).toHaveAttribute(
    "href",
    "https://codespaces.new/metatoy/validonce",
  );
  await expect(page.getByRole("link", { name: /Getting started: Go/ })).toHaveAttribute(
    "href",
    /\/docs\/getting-started-go$/,
  );
});

test("a shared link opens the same pair", async ({ page }) => {
  await page.goto(`${origin}/?backend=nestjs&frontend=angular`);
  await expect(page.getByTestId("backend-nestjs")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("frontend-angular")).toHaveAttribute("aria-checked", "true");
  await expect(page.frameLocator("[data-testid=frame]").getByTestId("field-email")).toBeVisible();
});

test("the panels fill: rule source, x-validonce and (after a submit) the response", async ({
  page,
}) => {
  await page.goto(`${origin}/?backend=go&frontend=react`);
  const rule = page.getByTestId("panel-rule");
  await expect(rule).toContainText("Rule in Go");
  await expect(rule).toContainText("AtLeastOneOf");
  await expect(page.getByTestId("panel-x")).toContainText("Contact.required_when.postalCode");
  await expect(page.getByTestId("panel-response")).toContainText("Submit the form");
});

test("a browser-side error shows in the frame", async ({ page }) => {
  await page.goto(`${origin}/?backend=fastapi&frontend=react`);
  const frame = page.frameLocator("[data-testid=frame]");
  await frame.getByTestId("field-email").fill("a@b.co");
  await frame.getByTestId("field-email").fill("");
  await expect(frame.getByTestId("error-email")).toHaveText("Enter an email or a phone number");
});

test("the toggle skips browser checks; the 422 comes back with numbered markers", async ({
  page,
}) => {
  await page.goto(`${origin}/?backend=go&frontend=react`);
  const frame = page.frameLocator("[data-testid=frame]");
  await expect(frame.getByTestId("field-email")).toBeVisible();
  await page.getByTestId("skip-toggle").check({ force: true });
  await expect(frame.getByTestId("toggle-skip")).toBeChecked(); // synced to the frame
  await expect(page.getByTestId("skip-note")).toBeVisible();
  await frame.getByTestId("field-email").fill("a@b.co");
  await frame.getByTestId("submit").click();
  await expect(frame.getByTestId("badge-server-postalCode")).toBeVisible();

  // The response panel and the 422 body.
  await expect(page.getByTestId("status")).toHaveText("422");
  await expect(page.getByTestId("request-line")).toContainText("play-go.metatoy.com/contacts");
  const response = page.getByTestId("panel-response");
  await expect(response).toContainText('"ruleId": "Contact.required_when.postalCode"');
  // Two server issues, numbered 1 and 2 in the order sent, in all three panels.
  for (const panel of ["rule", "x", "response"]) {
    const p = page.getByTestId(`panel-${panel}`);
    await expect(p.getByTestId("marker-1").first()).toBeVisible();
    await expect(p.getByTestId("marker-2").first()).toBeVisible();
    await expect(p.getByTestId("marker-3")).toHaveCount(0);
  }
  // The numbers sit on the matching rule lines: 1 = required_when, 2 = all_or_none.
  await expect(
    page.getByTestId("panel-rule").locator(".ln.hit", { hasText: "Require(" }),
  ).toBeVisible();
  const first = page.getByTestId("panel-x").locator(".ln.hit", { hasText: "Contact.required_when.postalCode" });
  await expect(first.locator("[data-testid=marker-1]")).toBeVisible();
});

test("the theme toggle switches light and dark live, without reloading the frame", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${origin}/`);
  const html = page.locator("html");
  const frame = page.frameLocator("[data-testid=frame]");
  await frame.getByTestId("field-email").fill("keep@me.test");
  const src = await page.getByTestId("frame").getAttribute("src");
  await page.getByTestId("theme-toggle").click();
  await expect(html).toHaveAttribute("data-theme", "dark");
  await expect(frame.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(frame.getByTestId("field-email")).toHaveValue("keep@me.test");
  expect(await page.getByTestId("frame").getAttribute("src")).toBe(src);
  await page.getByTestId("theme-toggle").click();
  await expect(html).toHaveAttribute("data-theme", "light");
  await expect(frame.locator("html")).toHaveAttribute("data-theme", "light");
});

test("the shell's toggle is the only one: the frame's own is hidden", async ({ page }) => {
  await page.goto(`${origin}/?backend=go&frontend=react`);
  const frame = page.frameLocator("[data-testid=frame]");
  await expect(frame.getByTestId("field-email")).toBeVisible();
  await expect(frame.getByTestId("toggle-skip")).toBeHidden();
  await expect(page.getByTestId("skip-toggle")).toBeAttached();
});

test("the server's numbers appear on the fields in the frame, and clear on the next edit", async ({
  page,
}) => {
  await page.goto(`${origin}/?backend=go&frontend=vue`);
  const frame = page.frameLocator("[data-testid=frame]");
  await page.getByTestId("skip-toggle").check({ force: true });
  await frame.getByTestId("field-email").fill("a@b.co");
  await frame.getByTestId("field-street").fill("1 Main St");
  await frame.getByTestId("submit").click();
  // 1 = required_when (postal code), 2 = all_or_none (street).
  await expect(frame.getByTestId("error-postalCode")).toHaveAttribute("data-marker", "1");
  await expect(frame.getByTestId("error-street")).toHaveAttribute("data-marker", "2");
  await frame.getByTestId("field-phone").fill("+1 555 010 0199");
  await expect(frame.getByTestId("error-postalCode")).not.toHaveAttribute("data-marker", /.*/);
});

test("the x-validonce panel is compact: a rule takes one to three lines", async ({ page }) => {
  await page.goto(`${origin}/?backend=go&frontend=react`);
  const panel = page.getByTestId("panel-x");
  await expect(panel).toContainText("Contact.compare.availableTo");
  const lines = await panel.locator(".ln").count();
  expect(lines).toBeLessThanOrEqual(14);
  // One rule's id and kind share a line.
  await expect(
    panel.locator(".ln", { hasText: '"id": "Contact.all_or_none.street", "kind": "all_or_none"' }),
  ).toHaveCount(1);
});

test("the system's dark preference is followed", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(`${origin}/`);
  await expect(page.getByTestId("frame")).toHaveAttribute("src", /theme=dark/);
});

test("the Kubernetes option shows the CEL, a simulated note and the translated rules", async ({
  page,
}) => {
  await page.goto(`${origin}/?backend=k8s&frontend=react`);
  await expect(page.getByTestId("simulated-note")).toBeVisible();
  await expect(page.getByTestId("backend-k8s")).toContainText("simulated server");
  await expect(page.getByTestId("panel-rule")).toContainText("has(self.email) || has(self.phone)");
  await expect(page.getByTestId("panel-x")).toContainText("at_least_one_of");
  const src = await page.getByTestId("frame").getAttribute("src");
  expect(src).toContain("crd=");
  expect(src).not.toContain("openapi=");
  // The frame reads the rules from the CRD.
  const frame = page.frameLocator("[data-testid=frame]");
  await frame.getByTestId("field-email").fill("a@b.co");
  await frame.getByTestId("field-email").fill("");
  await expect(frame.getByTestId("error-email")).toHaveText("Enter an email or a phone number");
});

// ---------------------------------------------------------------------------
// "Simulate a rule change" (Server rules, under the form)
// ---------------------------------------------------------------------------

test("default: Report is chosen, the button is there, the tab and the server have the same rules", async ({
  page,
}) => {
  await page.goto(`${origin}/?backend=go&frontend=react`);
  const box = page.getByTestId("server-rules");
  await expect(box).toBeVisible();
  await expect(box.getByRole("radio", { name: "Report" })).toBeChecked();
  await expect(box.getByRole("radio", { name: "Enforce" })).not.toBeChecked();
  await expect(page.getByRole("button", { name: "Simulate a rule change" })).toBeVisible();
  await expect(page.getByTestId("rule-banner")).toHaveCount(0);
  await expect(page.getByTestId("tab-hash")).toHaveAttribute("title", CONTACT_HASH);
  await expect(page.getByTestId("server-hash")).toHaveAttribute("title", CONTACT_HASH);
  await expect(page.getByTestId("hash-badge")).toHaveCount(0);
  await expect(page.getByTestId("rules-diff")).toHaveCount(0);
});

test("the mode is part of the shareable link", async ({ page }) => {
  await page.goto(`${origin}/?backend=go&frontend=react`);
  await page.getByTestId("server-rules").getByText("Enforce").click();
  await expect(page).toHaveURL(`${origin}/?backend=go&frontend=react&mode=enforce`);
  await expect(page.getByTestId("share-url")).toContainText("&mode=enforce");
  await page.goto(`${origin}/?backend=go&frontend=vue&mode=enforce`);
  await expect(page.getByTestId("server-rules").getByRole("radio", { name: "Enforce" })).toBeChecked();
  await page.getByTestId("server-rules").getByText("Report").click();
  await expect(page).toHaveURL(`${origin}/?backend=go&frontend=vue`);
});

test("report: simulate, submit, the server's error and the stale flag, then update the tab", async ({
  page,
}) => {
  await page.goto(`${origin}/?backend=go&frontend=react`);
  const frame = page.frameLocator("[data-testid=frame]");
  await expect(frame.getByTestId("field-email")).toBeVisible();
  await page.getByRole("button", { name: "Simulate a rule change" }).click();
  const banner = page.getByTestId("rule-banner");
  await expect(banner).toContainText("Canada now needs a postal code");
  await expect(page.getByTestId("simulated")).toContainText("Rule change simulated");
  // The x-validonce panel: the server moved on, the tab did not; the diff shows the one rule.
  await expect(page.getByTestId("server-hash")).toHaveAttribute("title", NEXT_HASH);
  await expect(page.getByTestId("tab-hash")).toHaveAttribute("title", CONTACT_HASH);
  await expect(page.getByTestId("hash-badge")).toHaveText("stale");
  const diff = page.getByTestId("rules-diff");
  await expect(diff).toContainText("Contact.required_when.postalCode");
  await expect(diff.locator("[data-change=old]").first()).toContainText('"eq"');
  await expect(diff.locator("[data-change=new]").first()).toContainText('"values": ["US", "CA"]');
  await expect(diff).not.toContainText("Contact.all_or_none.street");

  await frame.getByTestId("field-email").fill("a@example.test");
  await frame.getByTestId("field-country").selectOption("CA");
  await expect(frame.getByTestId("error-postalCode")).toBeHidden();
  await frame.getByTestId("submit").click();
  await expect(frame.getByTestId("error-postalCode")).toHaveText(
    "Postal code is required in the US and Canada",
  );
  await expect(frame.getByTestId("badge-server-postalCode")).toBeVisible();
  await expect(banner).toHaveAttribute("data-outcome", "stale-problem");
  await expect(banner).toContainText("found a problem the tab didn't know about");
  // The response panel: the header the tab sent, the status header, the 422.
  await expect(page.getByTestId("status")).toHaveText("422");
  await expect(page.getByTestId("request-line")).toContainText("play-go.metatoy.com/contacts/next/report");
  await expect(page.getByTestId("sent-header")).toContainText(`Validonce-Rules: :${CONTACT_HASH.slice(7)}:`);
  await expect(page.getByTestId("got-header-validonce-rules-status")).toContainText(
    `stale; current=:${NEXT_HASH.slice(7)}:`,
  );

  await page.getByRole("button", { name: "Update this tab's rules" }).click();
  await expect(banner).toHaveAttribute("data-outcome", "updated");
  await expect(page.getByTestId("hash-badge")).toHaveText("same");
  await expect(page.getByTestId("rules-diff")).toHaveCount(0);
  // Now the browser checks it too: the error stays after the server's is cleared by an edit.
  await frame.getByTestId("field-phone").fill("+1 555 010 0199");
  await expect(frame.getByTestId("error-postalCode")).toHaveText(
    "Postal code is required in the US and Canada",
  );
  await expect(frame.getByTestId("badge-server-postalCode")).toBeHidden();
});

for (const frontend of ["react", "tanstack", "angular", "vue", "dom"] as const) {
  test(`enforce (${frontend}): the 412 updates the form in place, then a fix is saved`, async ({ page }) => {
    await page.goto(`${origin}/?backend=fastapi&frontend=${frontend}&mode=enforce`);
    const frame = page.frameLocator("[data-testid=frame]");
    await expect(frame.getByTestId("field-email")).toBeVisible();
    await page.getByRole("button", { name: "Simulate a rule change" }).click();
    await frame.getByTestId("field-email").fill("a@example.test");
    await frame.getByTestId("field-country").selectOption("CA");
    await frame.getByTestId("submit").click();
    await expect(page.getByTestId("status")).toHaveText("412");
    await expect(page.getByTestId("panel-response")).toContainText("problems/stale-rules");
    const banner = page.getByTestId("rule-banner");
    await expect(banner).toHaveAttribute("data-outcome", "recovered");
    await expect(banner).toContainText("Your answers are kept");
    // The new rule, checked in the browser; the values kept; not resubmitted.
    await expect(frame.getByTestId("error-postalCode")).toHaveText(
      "Postal code is required in the US and Canada",
    );
    await expect(frame.getByTestId("badge-server-postalCode")).toBeHidden();
    await expect(frame.getByTestId("field-email")).toHaveValue("a@example.test");
    await expect(frame.getByTestId("field-country")).toHaveValue("CA");
    await expect(page.getByTestId("hash-badge")).toHaveText("same");

    await frame.getByTestId("field-street").fill("1 Main St");
    await frame.getByTestId("field-city").fill("Ottawa");
    await frame.getByTestId("field-postalCode").fill("K1A 0B1");
    await frame.getByTestId("submit").click();
    await expect(page.getByTestId("status")).toHaveText("200");
    await expect(frame.getByTestId("result")).toBeVisible();
    await expect(banner).toHaveAttribute("data-outcome", "saved");
    await expect(page.getByTestId("sent-header")).toContainText(`:${NEXT_HASH.slice(7)}:`);
  });
}

test("undo puts the old rules back on both sides", async ({ page }) => {
  await page.goto(`${origin}/?backend=go&frontend=vue&mode=enforce`);
  const frame = page.frameLocator("[data-testid=frame]");
  await expect(frame.getByTestId("field-email")).toBeVisible();
  await page.getByRole("button", { name: "Simulate a rule change" }).click();
  await frame.getByTestId("field-email").fill("a@example.test");
  await frame.getByTestId("field-country").selectOption("CA");
  await frame.getByTestId("submit").click();
  await expect(page.getByTestId("rule-banner")).toHaveAttribute("data-outcome", "recovered");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("rule-banner")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Simulate a rule change" })).toBeVisible();
  await expect(page.getByTestId("tab-hash")).toHaveAttribute("title", CONTACT_HASH);
  await expect(page.getByTestId("server-hash")).toHaveAttribute("title", CONTACT_HASH);
  await expect(page.getByTestId("rules-diff")).toHaveCount(0);
  // Canada needs no postal code again in the tab, and the submit goes to the real route.
  await expect(frame.getByTestId("error-postalCode")).toBeHidden();
  await expect(frame.getByTestId("field-email")).toHaveValue("a@example.test");
  await frame.getByTestId("submit").click();
  await expect(page.getByTestId("request-line")).toContainText("play-go.metatoy.com/contacts ·");
});

test("the Kubernetes option has no rule-change demo", async ({ page }) => {
  await page.goto(`${origin}/?backend=k8s&frontend=react`);
  await expect(page.getByTestId("panel-x")).toContainText("at_least_one_of");
  await expect(page.getByTestId("server-rules")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Simulate a rule change" })).toHaveCount(0);
});

test.describe("mobile", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("panels become tabs and the pickers become selects", async ({ page }) => {
    await page.goto(`${origin}/`);
    await expect(page.getByTestId("tabs")).toBeVisible();
    await expect(page.getByTestId("backend-select")).toBeVisible();
    await expect(page.getByTestId("backend-go")).toBeHidden();
    await expect(page.getByTestId("panel-rule")).toBeVisible();
    await expect(page.getByTestId("panel-x")).toBeHidden();
    await page.getByTestId("tab-x").click();
    await expect(page.getByTestId("panel-x")).toBeVisible();
    await expect(page.getByTestId("panel-rule")).toBeHidden();
    await page.getByTestId("backend-select").selectOption("go");
    await expect(page).toHaveURL(/backend=go/);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
  });

  test("the Server rules box stacks under the form, with no sideways scroll", async ({ page }) => {
    await page.goto(`${origin}/?backend=go&frontend=react`);
    await expect(page.getByTestId("server-rules")).toBeVisible();
    await page.getByRole("button", { name: "Simulate a rule change" }).click();
    await expect(page.getByTestId("rule-banner")).toBeVisible();
    await page.getByTestId("tab-x").click();
    await expect(page.getByTestId("rules-diff")).toBeVisible();
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width).toBeLessThanOrEqual(390);
  });
});
