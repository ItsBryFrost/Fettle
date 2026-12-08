// Writes THIRD-PARTY.txt: the licenses of every library inside Fettle. The installer puts it next to the program.
// `npm version` runs this. Run it after `npm ci`.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const textsIn = (folder) =>
  readdirSync(folder, { withFileTypes: true })
    .filter((f) => f.isFile() && /^(licen[cs]e|copying|notice|unlicense)/i.test(f.name))
    .map((f) => readFileSync(join(folder, f.name), "utf8").replace(/\r\n?/g, "\n").trim());

function rust() {
  const target = "x86_64-pc-windows-msvc";
  const out = execFileSync("cargo", ["metadata", "--locked", "--format-version", "1", "--filter-platform", target, "--manifest-path", "src-tauri/Cargo.toml"], { maxBuffer: 1 << 28 });
  const { packages, resolve } = JSON.parse(out);
  const nodes = new Map(resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set();
  const visit = (id) => {
    if (seen.has(id)) return;
    seen.add(id);
    // Others only help to build or test it.
    for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) visit(d.pkg);
  };
  visit(resolve.root);
  return packages
    .filter((p) => seen.has(p.id) && p.id !== resolve.root)
    .map((p) => ({ name: `${p.name} ${p.version}`, license: p.license, home: p.repository, by: p.authors.map((a) => a.replace(/ *<.*>/, "")).join(", "), texts: textsIn(dirname(p.manifest_path)) }));
}

function web() {
  const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
  return Object.entries(packages)
    .filter(([path, p]) => path && !p.dev && !p.optional && existsSync(path))
    .map(([path, p]) => {
      const own = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
      return { name: `${path.replace(/^.*node_modules\//, "")} ${p.version}`, license: p.license, home: own.repository?.url ?? own.homepage, by: own.author?.name ?? own.author ?? "", texts: textsIn(path) };
    });
}

const all = [...web(), ...rust()].sort((a, b) => (a.name < b.name ? -1 : 1));
const numbers = new Map();
const numberOf = (text) => numbers.get(text) ?? numbers.set(text, numbers.size + 1).get(text);
const list = all.map((p) => {
  if (!p.license) throw new Error(`${p.name} doesn't say its license`);
  const where = p.texts.length ? `texts ${p.texts.map(numberOf).join(", ")}` : `by ${p.by || "its authors"}`;
  return `${p.name}: ${p.license}, ${where}${p.home ? `\n  ${p.home}` : ""}`;
});
const line = "=".repeat(80);
const texts = [...numbers].map(([text, n]) => `${line}\nText ${n}\n${line}\n\n${text}`);
writeFileSync("THIRD-PARTY.txt", `Fettle contains these libraries. Their license texts are below, by number.\n\n${list.join("\n")}\n\n${texts.join("\n\n")}\n`);
console.log(`${all.length} libraries, ${numbers.size} texts; without a text: ${all.filter((p) => !p.texts.length).map((p) => `${p.name} (${p.license})`).join(", ") || "none"}`);
const odd = new Set(all.map((p) => p.license));
console.log([...odd].join(" | "));
