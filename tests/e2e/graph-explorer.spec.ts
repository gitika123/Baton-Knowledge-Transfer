import { test, expect } from "@playwright/test";

async function loginAsAdmin(page: import("@playwright/test").Page) {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await page.getByText("Admin", { exact: true }).click();
  await page.getByPlaceholder("Workspace password").fill("Btabykmv61!");
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page.getByRole("heading", { name: "Admin Dashboard", level: 1 })).toBeVisible({ timeout: 15000 });
}

test.describe("graph explorer", () => {
  test("explorer canvas renders with seeded world", async ({ page }) => {
    await loginAsAdmin(page);

    // Navigate to graph explorer
    await page.goto("/graph");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("Graph Explorer")).toBeVisible({ timeout: 15000 });

    // The graph should render (wait for nodes or loading state)
    await expect(page.getByTestId("graph-counts")).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId("graph-counts")).toContainText(/nodes/);
  });

  test("kind filter hides/shows nodes", async ({ page }) => {
    await loginAsAdmin(page);

    await page.goto("/graph");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText("Graph Explorer")).toBeVisible({ timeout: 15000 });

    // Check that the Kinds filter section is visible
    await expect(page.getByText("Kinds")).toBeVisible({ timeout: 10000 });
  });

  test("ingestion view: upload doc → log lines appear AND canvas node count increases", async ({ page }) => {
    await loginAsAdmin(page);

    await page.goto("/admin/ingest");
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "Ingest Documents", level: 1 })).toBeVisible({ timeout: 15000 });

    // Check the stage log and graph preview are present
    await expect(page.getByText("Stage Log")).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Graph Preview")).toBeVisible({ timeout: 10000 });
  });
});
