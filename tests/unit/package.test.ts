import { expect, it } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { unzipSync, strFromU8 } from "fflate";

const script = resolve("tools/package.mjs");

async function fixture(version = "0.0.0", notes = "## [Unreleased]\n") {
  await mkdir(".cache", { recursive: true });
  const cwd = await mkdtemp(resolve(".cache/package-test-"));
  const files: Record<string, string> = {
    "module.json": JSON.stringify({ id: "foundry-v14-helper", version, esmodules: ["scripts/module.js"] }),
    "styles/helper.css": "button {}",
    "lang/ru.json": "{}", "lang/en.json": "{}",
    "README.md": "test", "CHANGELOG.md": notes,
    "src/main.ts": "export {};", "scripts/module.js": "export {};",
    "scripts/main.js": "should not ship", ".env": "should not ship",
    "scripts/build.mjs": "should not ship", "playwright/.auth/user.json": "should not ship",
    "dist/module.json": "should not ship",
  };
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(resolve(cwd, path)), { recursive: true });
    await writeFile(resolve(cwd, path), text);
  }
  return cwd;
}

it("архив содержит только актуальные файлы модуля, без старых скриптов и сессий", async () => {
  const cwd = await fixture();
  const result = spawnSync(process.execPath, [script], { cwd, env: { ...process.env, RELEASE_VERSION: "" }, encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  const files = unzipSync(new Uint8Array(await readFile(resolve(cwd, "release/module.zip"))));
  expect(Object.keys(files).sort()).toEqual(["CHANGELOG.md", "README.md", "lang/en.json", "lang/ru.json", "module.json", "scripts/module.js", "styles/helper.css"]);
});

it("публикуемый манифест внутри архива совпадает с отдельным и ссылается на конкретную версию", async () => {
  const cwd = await fixture("0.1.0", "## [0.1.0] — 2026-11-29\n\n### Добавлено\n- Подтверждённая функция.\n");
  const result = spawnSync(process.execPath, [script], { cwd, env: { ...process.env, RELEASE_VERSION: "0.1.0", GITHUB_REPOSITORY: "example/helper" }, encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  const files = unzipSync(new Uint8Array(await readFile(resolve(cwd, "release/module.zip"))));
  const separate = JSON.parse(await readFile(resolve(cwd, "release/module.json"), "utf8"));
  expect(JSON.parse(strFromU8(files["module.json"]!))).toEqual(separate);
  expect(separate.manifest).toBe("https://github.com/example/helper/releases/latest/download/module.json");
  expect(separate.download).toBe("https://github.com/example/helper/releases/download/v0.1.0/module.zip");
});

it("отказывается выпускать версию без подтверждённой записи в журнале", async () => {
  const cwd = await fixture("0.1.0");
  const result = spawnSync(process.execPath, [script], { cwd, env: { ...process.env, RELEASE_VERSION: "0.1.0", GITHUB_REPOSITORY: "example/helper" }, encoding: "utf8" });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("No approved version section");
});
