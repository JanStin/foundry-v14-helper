import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const result = spawnSync(
  process.execPath,
  [join(dirname(require.resolve("playwright/package.json")), "cli.js"), "install", "chromium"],
  {
    stdio: "inherit",
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? "0" },
  },
);

if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
