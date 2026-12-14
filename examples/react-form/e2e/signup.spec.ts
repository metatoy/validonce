// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Metatoy LLC

import { expect, type Page, test } from "@playwright/test";
import { backendAt } from "../src/backends";

const api = process.env.VALIDONCE_API ?? "http://localhost:5080";
const { id: backend, openapi } = backendAt(api);
// VALIDONCE_PROXY=1 loads the form with no ?api=, so it uses its default same-origin /api proxy
// (the dev server forwards to VALIDONCE_API), the way it runs in a codespace.
const url =
  process.env.VALIDONCE_PROXY === "1"
    ? "/"
    : `/?api=${encodeURIComponent(api)}&openapi=${encodeURIComponent(openapi)}`;

const MSG = {
  company: "Company is required on the Pro plan",
  end: "End date must be on or after the start date",
  quantity: "Quantity must be at least 1",
};

async function load(page: Page) {
  await page.goto(url);
  await expect(page.getByTestId("submit")).toBeVisible();
}

async function fill(page: Page, v: Record<string, string>) {
  await page.getByTestId("plan").selectOption(v.plan ?? "pro");
  await page.getByTestId("company").fill(v.company ?? "");
  await page.getByTestId("email").fill(v.email ?? "ada@example.test");
  await page.getByTestId("start").fill(v.start ?? "2026-03-10");
  await page.getByTestId("end").fill(v.end ?? "");
  await page.getByTestId("quantity").fill(v.quantity ?? "1");
  // Leave the last field so its error is shown (and the layout has settled) before the next click.
  await page.getByTestId("quantity").blur();
}

test("client: pro plan needs company, no POST made", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/signups")) posts.push(r.url());
  });
  await load(page);
  await fill(page, { plan: "pro", company: "" });
  await page.getByTestId("submit").click();
  await expect(page.getByTestId("error-company")).toHaveText(MSG.company);
  await expectUnderField(page, "company");
  // After a failed submit, focus is on the first invalid control.
  await expect(page.getByTestId("company")).toBeFocused();
  expect(posts).toEqual([]);
  await page.screenshot({ path: `e2e/screenshots/${backend}-client.png` });
});

test("client: end before start and quantity 0", async ({ page }) => {
  await load(page);
  await fill(page, {
    plan: "free",
    start: "2026-03-10",
    end: "2026-03-01",
    quantity: "0",
  });
  await page.getByTestId("submit").click();
  await expect(page.getByTestId("error-end")).toHaveText(MSG.end);
  await expect(page.getByTestId("error-quantity")).toHaveText(MSG.quantity);
});

// Quantity is filled but never blurred before Submit, so its error is still hidden when the
// mouse goes down on the button. Showing the error on that blur must not move the button, or the
// mouseup lands on the form, no submit happens, and focus stays on Submit.
async function fillQuantityZero(page: Page) {
  await page.getByTestId("email").fill("ada@example.test");
  await page.getByTestId("start").fill("2026-03-10");
  await page.getByTestId("quantity").fill("0");
}

test("client: Submit does not move when an error is revealed", async ({ page }) => {
  await load(page);
  await fillQuantityZero(page);
  const submit = page.getByTestId("submit");
  const before = await submit.boundingBox();
  await page.getByTestId("quantity").blur();
  await expect(page.getByTestId("error-quantity")).toHaveText(MSG.quantity);
  expect(await submit.boundingBox()).toEqual(before);
});

test("client: quantity 0 alone moves focus to Quantity, not Submit", async ({ page }) => {
  await load(page);
  await fillQuantityZero(page);
  await page.getByTestId("submit").click();
  await expect(page.getByTestId("error-quantity")).toHaveText(MSG.quantity);
  await page.waitForTimeout(400);
  await expect(page.getByTestId("quantity")).toBeFocused();
});

test("server: skipping browser checks shows the server's 422 errors", async ({
  page,
}) => {
  await load(page);
  await page.getByTestId("skip-client").check();
  await fill(page, {
    plan: "pro",
    company: "",
    start: "2026-03-10",
    end: "2026-03-01",
    quantity: "0",
  });
  const response = page.waitForResponse(
    (r) => r.url().includes("/signups") && r.request().method() === "POST",
  );
  await page.getByTestId("submit").click();
  const res = await response;
  expect(res.status()).toBeGreaterThanOrEqual(400);
  await expect(page.getByTestId("error-company")).toHaveText(MSG.company);
  await expect(page.getByTestId("error-end")).toHaveText(MSG.end);
  await expect(page.getByTestId("error-quantity")).toHaveText(MSG.quantity);
  for (const f of ["company", "end", "quantity"]) await expectUnderField(page, f);
  await page.screenshot({ path: `e2e/screenshots/${backend}-server.png` });
});

test("an always-required field is exposed as required on load", async ({ page }) => {
  await load(page);
  await expect(page.getByTestId("email")).toHaveAttribute("aria-required", "true");
  await expect(page.getByTestId("email")).toHaveAttribute("data-validonce-required", "");
  // company is required only by a rule, so not until Plan is pro.
  await expect(page.getByTestId("company")).not.toHaveAttribute("aria-required", "true");
});

test("valid data is saved", async ({ page }) => {
  await load(page);
  await fill(page, {
    plan: "pro",
    company: "Example Co",
    start: "2026-03-10",
    end: "2026-03-12",
    quantity: "2",
  });
  await page.getByTestId("submit").click();
  await expect(page.getByTestId("result")).toHaveText("Saved");
});

test("live update: switching plan makes company required, then not", async ({ page }) => {
  await load(page);
  const company = page.getByTestId("company");
  await expect(company).not.toHaveAttribute("aria-required", "true");
  await page.getByTestId("plan").selectOption("pro");
  // Required at once, announced, but no error until the user leaves the field.
  await expect(company).toHaveAttribute("aria-required", "true");
  await expect(company).toHaveAttribute("data-validonce-required", "");
  await expect(company).not.toHaveAttribute("required", /.*/);
  await expect(page.getByTestId("announcer")).toHaveText("Company is now required.");
  await expect(page.getByTestId("error-company")).toBeHidden();
  await expect(company).not.toHaveAttribute("aria-invalid", "true");
  // Leaving the empty field shows the error.
  await company.focus();
  await company.blur();
  await expect(page.getByTestId("error-company")).toHaveText(MSG.company);
  await page.getByTestId("plan").selectOption("free");
  await expect(page.getByTestId("error-company")).toBeHidden();
  await expect(company).not.toHaveAttribute("aria-required", "true");
  await expect(company).not.toHaveAttribute("data-validonce-required", "");
  await expect(page.getByTestId("announcer")).toHaveText("Company is no longer required.");
});

test("reveal: an error waits for blur, then follows typing", async ({ page }) => {
  await load(page);
  await page.getByTestId("start").fill("2026-03-10");
  await page.getByTestId("end").fill("2026-03-01");
  await expect(page.getByTestId("error-end")).toBeHidden();
  await page.getByTestId("end").blur();
  await expect(page.getByTestId("error-end")).toHaveText(MSG.end);
  await expect(page.getByTestId("end")).toHaveAttribute("aria-invalid", "true");
  await page.getByTestId("end").fill("2026-03-20");
  await expect(page.getByTestId("error-end")).toBeHidden();
});

test("live update: moving start earlier clears the end error", async ({ page }) => {
  await load(page);
  await page.getByTestId("start").fill("2026-03-10");
  await page.getByTestId("end").fill("2026-03-01");
  await page.getByTestId("end").blur();
  await expect(page.getByTestId("error-end")).toHaveText(MSG.end);
  await page.getByTestId("start").fill("2026-02-01");
  await expect(page.getByTestId("error-end")).toBeHidden();
});

/** The error must be the element right after the field's label, and the field must point to it. */
async function expectUnderField(page: import("@playwright/test").Page, field: string) {
  await expect(
    page.locator(`label:has([data-testid="${field}"]) + [data-testid="error-${field}"]`),
  ).toBeVisible();
  await expect(page.getByTestId(field)).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByTestId(field)).toHaveAttribute("aria-describedby", `error-${field}`);
}
