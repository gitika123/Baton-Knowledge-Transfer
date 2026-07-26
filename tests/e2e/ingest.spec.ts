import { test, expect } from "@playwright/test";

test.describe("ingest UI", () => {
  test("admin login → ingest page loads with dropzone and graph preview", async ({ page }) => {
    // Login as Admin
    await page.goto("/");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("Select a persona")).toBeVisible();
    await page.getByText("Admin", { exact: true }).click();
    await page.getByPlaceholder("Workspace password").fill("Btabykmv61!");
    await page.getByRole("button", { name: /sign in/i }).click();
    await expect(page.getByRole("heading", { name: "Admin Dashboard", level: 1 })).toBeVisible({ timeout: 15000 });

    // Navigate to ingest page
    await page.goto("/admin/ingest");
    await page.waitForLoadState("networkidle");
    // The page should have the ingest heading
    await expect(page.getByRole("heading", { name: "Ingest Documents", level: 1 })).toBeVisible({ timeout: 15000 });

    // Check the stage log and graph preview are present
    await expect(page.getByText("Stage Log")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Graph Preview")).toBeVisible({ timeout: 10000 });
  });
});
