// Builds Fettle Pulse, the portable edition for testers, into src-tauri/target/pulse: npm run pulse:build
import { execFileSync, execSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
// Reports say which code they came from.
const changed = git("status", "--porcelain") !== "";
const commit = git("rev-parse", "--short", "HEAD") + (changed ? "+changes" : "");

execSync("npx tauri build --no-bundle --config src-tauri/tauri.pulse.conf.json", { stdio: "inherit", env: { ...process.env, FETTLE_COMMIT: commit } });

const out = join("src-tauri", "target", "pulse");
const folder = join(out, "FettlePulse");
rmSync(folder, { recursive: true, force: true });
mkdirSync(folder, { recursive: true });
copyFileSync(join("src-tauri", "target", "release", "FettlePulse.exe"), join(folder, "FettlePulse.exe"));
copyFileSync("LICENSE", join(folder, "LICENSE.txt"));
copyFileSync("THIRD-PARTY.txt", join(folder, "THIRD-PARTY.txt"));
copyFileSync(join("public", "models", "CREDITS.md"), join(folder, "3D-MODELS.txt"));
const read = `Fettle Pulse ${version} (${commit}), the test edition of Fettle, by Rubber Duck Studio
Source code: https://github.com/ItsBryFrost/Fettle (GPL-3.0)

EN  1. Extract the whole zip into a folder.
    2. Open FettlePulse.exe. If Windows warns you, click More info, then Run anyway.
    3. Everything it records stays in "FettlePulse Data", next to it. To remove Pulse, delete this folder.

PT  1. Extraia o zip inteiro em uma pasta.
    2. Abra o FettlePulse.exe. Se o Windows avisar, clique em Mais informações e em Executar assim mesmo.
    3. Tudo que ele grava fica em "FettlePulse Data", ao lado dele. Para remover o Pulse, apague esta pasta.

ES  1. Extrae todo el zip en una carpeta.
    2. Abre FettlePulse.exe. Si Windows te avisa, haz clic en Más información y en Ejecutar de todas formas.
    3. Todo lo que graba se queda en "FettlePulse Data", junto a él. Para quitar Pulse, borra esta carpeta.
`;
writeFileSync(join(folder, "READ ME.txt"), "\ufeff" + read.replaceAll("\n", "\r\n"));

const zip = `FettlePulse-${version}.zip`;
rmSync(join(out, zip), { force: true });
// Windows' own, which can write zips. Another tar may come first in the path.
execFileSync(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe"), ["-a", "-c", "-f", zip, "FettlePulse"], { cwd: out });
console.log(`\n${join(out, zip)}, ${(statSync(join(out, zip)).size / 1e6).toFixed(1)} MB, from ${commit}`);
if (changed) console.log("It has changes that aren't committed. Commit and push before handing it out: the GPL asks for the source of what you share.");
