import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { changesSince, isNewer } from "../src/lib/notes.ts";
import { reportText, reportUrl } from "../src/lib/problem.ts";
// @ts-expect-error: a plain script
import { latest } from "../scripts/latest.mjs";
// @ts-expect-error: a plain script
import { check, problem, release } from "../scripts/patch-notes.mjs";

const text = { en: "a", pt: "b", es: "c" };
const change = { title: text, text };

test("a release takes the waiting patch notes", () => {
  const done = release({ next: [change], releases: [] }, "1.0.0", "2026-12-07");
  assert.deepEqual(done, { next: [], releases: [{ version: "1.0.0", date: "2026-12-07", changes: [change] }] });
  check(done, "1.0.0");
  assert.throws(() => check(done, "1.0.1"));
  assert.throws(() => release(done, "1.0.1", "2026-12-08"), /no changes/);
  assert.throws(() => release({ ...done, next: [change] }, "1.0.0", "2026-12-08"), /already/);
  assert.match(problem([{ title: text, text: { ...text, es: " " } }]), /"es"/);
});

test("an update shows everything since the version you have", () => {
  assert.ok(isNewer("1.10.0", "1.9.9") && isNewer("2.0.0", "1.9.9") && isNewer("1.0.1", "1.0.0"));
  assert.ok(!isNewer("1.0.0", "1.0.0") && !isNewer("0.9.0", "1.0.0"));
  const note = (en: string) => ({ title: { ...text, en }, text });
  const releases = ["1.10.0", "1.9.0", "1.8.0"].map((version) => ({ version, date: "2026-12-07", changes: [note(version)] }));
  const file = latest("1.10.0", "signed", "https://x", { releases });
  assert.equal(file.platforms["windows-x86_64"].url, "https://x/Fettle_1.10.0_x64-setup.exe");
  assert.deepEqual(changesSince(file.releases, "1.8.0").map((c) => c.title.en), ["1.10.0", "1.9.0"]);
  assert.deepEqual(changesSince(undefined, "1.8.0"), []);
});

test("the real patch notes are complete", () => {
  const { next, releases } = JSON.parse(readFileSync("website/changelog.json", "utf8"));
  if (next.length) assert.equal(problem(next), null);
  for (const r of releases) assert.equal(problem(r.changes), null, r.version);
});

test("a report fits in the address, or is pasted", () => {
  const body = (url: string) => new URL(url).searchParams.get("body");
  const short = reportText(" It broke & é ", "Fettle 1");
  assert.equal(short, "It broke & é\n\n```\nFettle 1\n```");
  assert.deepEqual([body(reportUrl(short, "paste").url), reportUrl(short, "paste").whole], [short, true]);
  assert.equal(reportText("only this", " "), "only this");
  const long = reportUrl("é".repeat(1000), "paste");
  assert.deepEqual([body(long.url), long.whole], ["paste", false]);
  const rust = readFileSync("src-tauri/src/problem.rs", "utf8");
  assert.ok(rust.includes(`"${long.url.split("body=")[0]}"`), "Rust opens the same page");
});
