import { defineConfig, devices } from "@playwright/test";

// Храним загруженные браузеры в node_modules, если путь явно не переопределён.
process.env.PLAYWRIGHT_BROWSERS_PATH ??= "0";

const baseURL = process.env.FOUNDRY_URL;
if (!baseURL) {
  throw new Error("Set FOUNDRY_URL to your Foundry server URL before running tests.");
}

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{
    name: "chromium",
    use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
  }],
});
