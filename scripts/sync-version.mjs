// Copies the version from package.json into src-tauri/Cargo.toml (and Cargo.lock), so the
// .exe's file properties match the installer. Runs from `npm version` via the "version" script.
import { readFileSync, writeFileSync } from "node:fs";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));

const tomlPath = "src-tauri/Cargo.toml";
const toml = readFileSync(tomlPath, "utf8");
const nextToml = toml.replace(/^version = "[^"]*"/m, `version = "${version}"`);
writeFileSync(tomlPath, nextToml);

const lockPath = "src-tauri/Cargo.lock";
const lock = readFileSync(lockPath, "utf8");
const nextLock = lock.replace(/(name = "fettle"\r?\nversion = )"[^"]*"/, `$1"${version}"`);
writeFileSync(lockPath, nextLock);

console.log(`Version ${version} copied to Cargo.toml and Cargo.lock`);
