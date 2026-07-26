import { test, expect } from "@playwright/test";

async function loginAs(page: import("@playwright/test").Page, name: string, heading: string) {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Select a persona")).toBeVisible();
  await page.getByText(name, { exact: true }).click();
  await page.getByPlaceholder("Workspace password").fill("Btabykmv61!");
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible({ timeout: 15000 });
}

test.describe("ask portal grounded", () => {
  test("as Jamie: type question → streamed text appears → provenance card renders", async ({ page }) => {
    // Login as Jamie (receiver)
    await loginAs(page, "Jamie Torres", "Ask Baton");

    // Type a question
    const input = page.getByPlaceholder("Ask a question...");
    await expect(input).toBeVisible();
    await input.fill("What is Relay?");
    await page.getByText("Send").click();

    // Wait for streamed text to appear (the assistant message)
    // The response may take a while with the fake LLM
    await expect(page.getByText(/Relay/i).first()).toBeVisible({ timeout: 30000 });

    // Check that the provenance section or confidence band appears
    // (may take time for the final frame to land)
    await expect(page.getByText(/Grounded|Not grounded|Provenance/i).first()).toBeVisible({ timeout: 30000 });
  });

  test("ask page redirects non-receivers", async ({ page }) => {
    // Login as Admin
    await loginAs(page, "Admin", "Admin Dashboard");

    // Navigate to /ask — should redirect to admin portal
    await page.goto("/ask");
    await page.waitForLoadState("networkidle");
    // Admin should be redirected away from /ask
    await expect(page).not.toHaveURL(/\/ask$/);
  });
});
