import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { B, SLICES, extendReach, noReach, reachPath, type Point } from "../src/lib/pad.ts";
import { STRINGS } from "../src/lib/strings.ts";

test("a resting stick draws nothing", () => {
  const start = noReach();
  assert.equal(extendReach(start, [[0.02, -0.05], [0, 0]]), start);
  assert.equal(reachPath(start, 100), "");
});

test("a full circle closes, and only the furthest point counts", () => {
  const circle = (r: number): Point[] =>
    Array.from({ length: SLICES * 2 }, (_, i) => [Math.cos((i / SLICES) * Math.PI) * r, Math.sin((i / SLICES) * Math.PI) * r]);
  const full = extendReach(noReach(), circle(1));
  assert.ok(full.every((r) => Math.abs(r - 1) < 1e-9));
  assert.equal(extendReach(full, circle(0.8)), full);
  assert.equal(reachPath(full, 100).split("M").length - 1, SLICES);
});

test("every phrase exists in three languages with the same blanks", () => {
  const blanks = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  for (const [key, texts] of Object.entries(STRINGS)) {
    assert.equal(texts.length, 3, key);
    for (const text of texts) {
      assert.ok(text.trim(), key);
      assert.equal(blanks(text), blanks(texts[0]), key);
    }
  }
});

test("buttons have the same numbers on both sides", () => {
  const rust = readFileSync("src-tauri/src/report.rs", "utf8");
  // The paddles are in elite.test.ts.
  for (const [name, bit] of Object.entries(B).filter(([name]) => !name.startsWith("paddle"))) {
    const shift = Math.log2(bit);
    const value = shift === 0 ? "1" : `1 << ${shift}`;
    assert.ok(rust.includes(`pub const ${name.toUpperCase()}: u32 = ${value};`), name);
  }
});

test("colors are only written in tokens.css", () => {
  const color = /#[0-9a-f]{3,8}\b|rgba?\(/i;
  const files = [
    "src/styles/app.css",
    "src/App.tsx",
    ...readdirSync("src/views").map((f) => `src/views/${f}`),
    // Flags keep their own colors.
    ...readdirSync("src/components").filter((f) => f !== "LanguagePicker.tsx").map((f) => `src/components/${f}`),
  ];
  for (const file of files) assert.ok(!color.test(readFileSync(file, "utf8")), file);
});
