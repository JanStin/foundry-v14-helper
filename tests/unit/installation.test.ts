import { expect, it } from "vitest";
import { mkdtemp, mkdir, copyFile, writeFile, readdir, readFile, access, symlink, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";
import { spawnSync } from "node:child_process";

it.skipIf(process.platform !== "win32")("установщик обнаруживает неверное имя каталога до любых изменений", async () => {
  await mkdir(".cache", { recursive: true });
  const root = await mkdtemp(resolve(".cache/install-test-"));
  const project = resolve(root, "foundary_v14_helper");
  const modules = resolve(root, "modules");
  await mkdir(resolve(project, "scripts"), { recursive: true });
  await mkdir(resolve(modules, "foundary_v14_helper"), { recursive: true });
  await mkdir(resolve(project, "tools"));
  await copyFile("tools/link-module.ps1", resolve(project, "tools/link-module.ps1"));
  await writeFile(resolve(project, "module.json"), JSON.stringify({ id: "foundry-v14-helper" }));
  await writeFile(resolve(project, "scripts/module.js"), "export {};");
  // Политика применяется только к дочернему процессу проверки локального скрипта.
  const result = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", resolve(project, "tools/link-module.ps1"), "-ModulesDirectory", modules], { encoding: "utf8" });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain("foundry-v14-helper");
  expect(result.stderr).toContain("foundary_v14_helper");
  expect((await readdir(modules)).sort()).toEqual(["foundary_v14_helper"]);
  const repair = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", resolve(project, "tools/link-module.ps1"), "-ModulesDirectory", modules, "-ReplaceWrongLink"], { encoding: "utf8" });
  expect(repair.status).not.toBe(0);
  expect((await readdir(modules)).sort()).toEqual(["foundary_v14_helper"]);
});

it("после сборки все ресурсы манифеста доступны относительно корня репозитория", async () => {
  const results = await build({ configFile: resolve("vite.config.ts") });
  for (const result of Array.isArray(results) ? results : [results]) {
    expect("output" in result && result.output.map(file => file.fileName)).toEqual(["module.js"]);
  }
  const manifest = JSON.parse(await readFile("module.json", "utf8")) as { esmodules: string[]; styles: string[]; languages: Array<{ path: string }> };
  for (const resource of [...manifest.esmodules, ...manifest.styles, ...manifest.languages.map(language => language.path)]) {
    await expect(access(resolve(resource))).resolves.toBeUndefined();
  }
});

it.skipIf(process.platform !== "win32")("установщик переименовывает ссылку на корень, сохраняя её цель и файлы", async () => {
  await mkdir(".cache", { recursive: true });
  const root = await mkdtemp(resolve(".cache/link-rename-test-"));
  const project = resolve(root, "foundary_v14_helper");
  const modules = resolve(root, "modules");
  await mkdir(resolve(project, "scripts"), { recursive: true });
  await mkdir(modules);
  await mkdir(resolve(project, "tools"));
  await copyFile("tools/link-module.ps1", resolve(project, "tools/link-module.ps1"));
  await writeFile(resolve(project, "module.json"), JSON.stringify({ id: "foundry-v14-helper" }));
  await writeFile(resolve(project, "scripts/module.js"), "export {};");
  const wrong = resolve(modules, "foundary-v14-helper");
  const correct = resolve(modules, "foundry-v14-helper");
  await symlink(project, wrong, "junction");
  const result = spawnSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", resolve(project, "tools/link-module.ps1"), "-ModulesDirectory", modules, "-ReplaceWrongLink"], { encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  expect(await realpath(correct)).toBe(await realpath(project));
  expect(await readFile(resolve(correct, "scripts/module.js"), "utf8")).toBe("export {};");
  expect(await readdir(modules)).toEqual(["foundry-v14-helper"]);
});
