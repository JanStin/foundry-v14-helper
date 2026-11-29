import { test, expect } from "@playwright/test";

test("Foundry 14 join page renders and Chromium supports WebGL", async ({ page }) => {
  const response = await page.goto("/join", { waitUntil: "domcontentloaded" });
  expect(response?.ok()).toBeTruthy();
  await expect(page.locator("#software-version")).toContainText(/Version 14\b/);
  // Ждём появления формы, которую приложение создаёт после загрузки JavaScript.
  await expect(page.getByRole("combobox")).toBeVisible();
  const webglAvailable = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2"));
  });
  expect(webglAvailable).toBe(true);
  await page.screenshot({ path: test.info().outputPath("foundry-join.png"), fullPage: true });
});
