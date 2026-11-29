import { readFile, mkdir, writeFile } from "node:fs/promises";
import { zipSync, strToU8 } from "fflate";

const sourceManifest = JSON.parse(await readFile("module.json", "utf8"));
const version = process.env.RELEASE_VERSION;
const repository = process.env.GITHUB_REPOSITORY;
let manifest = sourceManifest;
if (version) {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) || version === "0.0.0") throw new Error("Invalid release version");
  if (!repository || !/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error("GITHUB_REPOSITORY must be owner/repository");
  const changelog = await readFile("CHANGELOG.md", "utf8");
  const heading = `## [${version}]`;
  const start = changelog.indexOf(heading);
  if (start < 0) throw new Error("No approved version section in CHANGELOG.md");
  const section = changelog.slice(start + heading.length).split(/\n## /)[0];
  if (!/^\s*-\s+\S/m.test(section)) throw new Error("Release notes must contain approved changes");
  if (sourceManifest.version !== version) throw new Error("module.json version must match the approved release version");
  await writeFile("release-notes.tmp", section.replace(/^\s*—[^\n]*\n/, "").trim() + "\n");
  manifest = {
    ...sourceManifest,
    url: `https://github.com/${repository}`,
    manifest: `https://github.com/${repository}/releases/latest/download/module.json`,
    download: `https://github.com/${repository}/releases/download/v${version}/module.zip`,
  };
}
const files = {};
for (const name of ["module.json", "styles/helper.css", "lang/ru.json", "lang/en.json", "README.md", "CHANGELOG.md"]) {
  files[name] = name === "module.json" ? strToU8(JSON.stringify(manifest, null, 2) + "\n") : new Uint8Array(await readFile(name));
}
for (const entry of manifest.esmodules) {
  files[entry] = new Uint8Array(await readFile(entry));
}
await mkdir("release", { recursive: true });
await writeFile("release/module.zip", zipSync(files, { level: 9 }));
await writeFile("release/module.json", JSON.stringify(manifest, null, 2) + "\n");
console.log(`Prepared release/module.zip (${Object.keys(files).length} files), release/module.json`);
