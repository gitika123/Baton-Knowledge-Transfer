import { test, expect } from "@playwright/test";

test.describe("screenshots for DoD", () => {
  test("graph explorer screenshot", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.getByText("Admin", { exact: true }).click();
    await page.getByPlaceholder("Workspace password").fill("Btabykmv61!");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page.getByRole("heading", { name: "Admin Dashboard", level: 1 })).toBeVisible({ timeout: 15000 });

    await page.goto("/graph");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("Graph Explorer")).toBeVisible({ timeout: 15000 });
    // Wait for graph to render
    await page.waitForTimeout(3000);
    await page.screenshot({ path: "artifacts/screens/graph-explorer.png", fullPage: true });
  });

  test("ingestion view screenshot", async ({ page }) => {
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await page.getByText("Admin", { exact: true }).click();
    await page.getByPlaceholder("Workspace password").fill("Btabykmv61!");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page.getByRole("heading", { name: "Admin Dashboard", level: 1 })).toBeVisible({ timeout: 15000 });

    await page.goto("/admin/ingest");
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "Ingest Documents", level: 1 })).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(2000);
    await page.screenshot({ path: "artifacts/screens/ingestion-view.png", fullPage: true });
  });
});
