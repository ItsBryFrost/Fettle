import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { STRINGS } from "../src/lib/strings.ts";
import { TERMS } from "../src/lib/terms.ts";
// @ts-expect-error: a plain script
import { read, summary } from "../scripts/trace.mjs";

test("the terms are complete in three languages", () => {
  for (const s of TERMS) {
    for (const text of [s.title, ...(s.text ?? []), ...(s.list ?? [])]) {
      assert.equal(text.length, 3, text[0]);
      assert.ok(text.every((t) => t.trim()), text[0]);
    }
  }
});

test("the terms name the button that leaves the test", () => {
  const all = TERMS.flatMap((s) => s.text ?? []);
  STRINGS["lab.leave"].forEach((name, lang) => assert.ok(all.some((t) => t[lang].includes(`“${name}”`)), name));
});

test("everything that's asked when teaching has a phrase", () => {
  const source = readFileSync("src/lib/pulse.ts", "utf8");
  for (const list of ["PARTS", "EXTRAS"]) {
    const names = source.match(new RegExp(`${list} = \\[([^\\]]+)\\]`))![1].match(/\w+/g)!;
    for (const name of names) assert.ok(`teach.${name}` in STRINGS, name);
  }
});

test("a report can be read, also one that was cut off", () => {
  const events = [
    { t: 0, k: "start", d: { app: "0.1.0", commit: "abc", windows: ["25H2", "26200"], at: 0 } },
    { t: 10, k: "page", d: { page: "lights" } },
    { t: 20, k: "in", d: [0, 0, 0, 0, 0, 0, 0] },
    { t: 5000, k: "command", l: "error", d: { command: "rumble", error: "\u001b[31mno answer" } },
    { t: 6000, k: "study", d: { found: "plugged", name: "Acme X1", nodes: [], hid: [], xbox: [] } },
    { t: 7000, k: "study", d: { step: "south", outcome: "done", moved: [{ from: "hid 0", message: 1, byte: 3, start: 8, to: 24 }] } },
  ];
  const text = `${events.map((e) => JSON.stringify(e)).join("\n")}\n{"t":8,"k":"pa`;
  const all = read(gzipSync(text));
  assert.deepEqual(all, read(Buffer.from(text)));
  assert.equal(all.length, 6);
  const said = summary(all);
  assert.match(said, /5 events, 1 movements, STOPPED WITHOUT ENDING/);
  assert.match(said, /lights[^]*>> 00:00:05 {2}error/);
  assert.match(said, /Acme X1[^]*south +hid 0 message 01 byte 3: 08 → 18/);
  assert.ok(!said.includes("\u001b"));
});
