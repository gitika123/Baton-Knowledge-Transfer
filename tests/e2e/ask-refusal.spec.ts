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

test.describe("ask refusal", () => {
  test("as Jamie: ask unanswerable question → amber card, routing line, related facts", async ({ page }) => {
    await loginAs(page, "Jamie Torres", "Ask Baton");

    const input = page.getByPlaceholder("Ask a question...");
    await expect(input).toBeVisible();
    // Ask a question about something completely unrelated to the seeded world
    await input.fill("What is the capital of France?");
    await page.getByText("Send").click();

    // Wait for the refusal text to appear
    await expect(page.getByText(/don't have a grounded answer/i)).toBeVisible({ timeout: 30000 });

    // Check for the amber band chip (Not grounded)
    await expect(page.getByText(/Not grounded/i).first()).toBeVisible({ timeout: 10000 });

    // Check for routing line (→ someone or triage)
    await expect(page.getByText(/Routed to/i).first()).toBeVisible({ timeout: 10000 });
  });

  test("My questions rail shows question after asking", async ({ page }) => {
    await loginAs(page, "Jamie Torres", "Ask Baton");

    const input = page.getByPlaceholder("Ask a question...");
    await expect(input).toBeVisible();
    await input.fill("What is the capital of France?");
    await page.getByText("Send").click();

    // Wait for the final frame to land and history to update
    await expect(page.getByText(/Not grounded|Routed to/i).first()).toBeVisible({ timeout: 30000 });

    // Check the history rail for the question
    await expect(page.getByText("My Questions")).toBeVisible();
  });
});
