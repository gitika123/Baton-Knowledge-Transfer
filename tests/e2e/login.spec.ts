import { test, expect } from "@playwright/test";

const CARDS = [
  { name: "Marcus Webb", heading: "Interview Room" },
  { name: "Jamie Torres", heading: "Ask Baton" },
  { name: "Alex Kim", heading: "Ask Baton" },
  { name: "Admin", heading: "Admin Dashboard" },
];

async function loginAs(page: import("@playwright/test").Page, name: string, heading: string) {
  await page.goto("/");
  // ensure the client bundle has hydrated before clicking a card
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Select a persona")).toBeVisible();
  await page.getByText(name, { exact: true }).click();
  await page.getByPlaceholder("Workspace password").fill("Btabykmv61!");
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible({ timeout: 15000 });
}

test.describe("login persona cards", () => {
  for (const card of CARDS) {
    test(`clicking ${card.name} lands on the correct portal`, async ({ page }) => {
      await loginAs(page, card.name, card.heading);
    });
  }

  test("session survives reload", async ({ page }) => {
    await loginAs(page, "Marcus Webb", "Interview Room");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Interview Room", level: 1 })).toBeVisible({ timeout: 15000 });
  });

  test("logout returns to login", async ({ page }) => {
    await loginAs(page, "Admin", "Admin Dashboard");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByText("Select a persona")).toBeVisible({ timeout: 15000 });
  });
});
