import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { INPUTS, OTHERS, PADDLES, USUAL, forget, lastChange, remember } from "../src/lib/elite.ts";
import { L2, R2 } from "../src/lib/checkup.ts";
import { B } from "../src/lib/pad.ts";

test("the Elite's buttons are the same as in Rust", () => {
  const rust = readFileSync("src-tauri/src/elite.rs", "utf8");
  assert.deepEqual(USUAL, rust.match(/const USUAL: Buttons = \[([^\]]*)\]/)![1].split(",").map(Number));
  const from = Number(readFileSync("src-tauri/src/report.rs", "utf8").match(/PADDLES_FROM: u32 = (\d+)/)![1]);
  assert.deepEqual(INPUTS.slice(0, 4).map((i) => i.bit), [0, 1, 2, 3].map((n) => 1 << (from + n)));
  assert.deepEqual([...PADDLES, ...OTHERS].sort((a, b) => a - b), INPUTS.map((_, i) => i));
});

test("no two buttons share a bit", () => {
  const bits = [...Object.values(B), L2, R2];
  assert.equal(new Set(bits).size, bits.length);
});

test("the Elite's model has its paddles", () => {
  const { nodes } = JSON.parse(readFileSync("public/models/elite/model.gltf", "utf8")) as { nodes: { name: string }[] };
  for (const part of Object.keys(B).filter((k) => k.startsWith("paddle"))) assert.ok(nodes.some((n) => n.name === part), part);
});

test("only the last change is undone, and only if it's still there", () => {
  const all = (buttons: number[]) => ({ inUse: 0, profiles: [{ buttons, color: null, locked: false }] });
  const [one, two] = [[0, ...USUAL.slice(1)], [12, ...USUAL.slice(1)]];
  const [first, second] = [{ profile: 0, before: USUAL, after: one }, { profile: 0, before: one, after: two }];
  assert.equal(lastChange("a", all(USUAL)), null);
  remember("a", first);
  remember("a", second);
  assert.equal(lastChange("a", all(two)), second);
  assert.equal(lastChange("a", all(USUAL)), null, "another program changed it");
  assert.equal(lastChange("b", all(two)), null, "another controller");
  forget("a", second);
  assert.equal(lastChange("a", all(one)), first);
});
