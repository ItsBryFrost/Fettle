// Writes latest.json next to the installer that `tauri build` just made. Installed copies read it to find a new version
// and what's new in it. `node scripts/latest.mjs [where the installer will be downloaded from]`
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { check } from "./patch-notes.mjs";

/** Enough for someone who skipped a few. */
const RELEASES = 10;

export function latest(version, signature, from, { releases }) {
  const file = `Fettle_${version}_x64-setup.exe`;
  return {
    version,
    pub_date: `${releases[0].date}T00:00:00Z`,
    platforms: { "windows-x86_64": { signature, url: `${from}/${file}` } },
    releases: releases.slice(0, RELEASES),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { version } = JSON.parse(readFileSync("package.json", "utf8"));
  const changelog = JSON.parse(readFileSync("website/changelog.json", "utf8"));
  check(changelog, version);
  const folder = `${process.env.CARGO_TARGET_DIR ?? "src-tauri/target"}/release/bundle/nsis`;
  const installer = `${folder}/Fettle_${version}_x64-setup.exe`;
  if (!existsSync(installer)) throw new Error(`${installer} isn't there`);
  const from = process.argv[2] ?? `https://github.com/ItsBryFrost/Fettle/releases/download/v${version}`;
  const signature = readFileSync(`${installer}.sig`, "utf8").trim();
  writeFileSync(`${folder}/latest.json`, JSON.stringify(latest(version, signature, from, changelog), null, 2) + "\n");
  console.log(`latest.json for ${version} is ready`);
}
