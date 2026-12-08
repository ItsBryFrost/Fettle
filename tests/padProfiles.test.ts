import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BUTTONS, ORDER } from "../src/lib/buttons.ts";
import { CAN_DO, NAME_LENGTH, asNew, changedButtons, freeName, moveEnd, pretendProfiles, samePlace } from "../src/lib/padProfiles.ts";

test("buttons do the same as in Rust", () => {
  const rust = readFileSync("src-tauri/src/ultimate_profiles.rs", "utf8");
  const usual = rust.match(/const USUAL: \[u32; 22\] = \[([^\]]*)\]/)![1].split(",").map((s) => s.trim()).filter(Boolean).map(Number);
  assert.deepEqual(BUTTONS.map((b) => b.does), usual);
  assert.deepEqual(ORDER.slice(0, 4).map((i) => BUTTONS[i].name), ["L4", "R4", { text: "pads.paddleLeft" }, { text: "pads.paddleRight" }]);
  assert.deepEqual([18, 19, 20, 21].map((i) => BUTTONS[i].name), [{ text: "pads.paddleRight" }, { text: "pads.paddleLeft" }, "L4", "R4"]);
  assert.equal(new Set(ORDER).size + BUTTONS.filter((b) => b.fixed).length, BUTTONS.length);
  assert.ok(CAN_DO.every((i) => BUTTONS[i].does));
  assert.equal(changedButtons(asNew("A")), 0);
});

test("the ends of a range never meet or leave", () => {
  for (const most of [128, 255]) {
    for (let v = 0; v <= most; v++) {
      for (const end of [0, 1] as const) {
        const [from, to] = moveEnd([20, 60], end, v, most);
        assert.ok(from >= 0 && from < to && to <= most, `${end} ${v}`);
      }
    }
  }
  assert.deepEqual(moveEnd([20, 60], 0, 30, 128), [30, 60]);
});

test("a new name is free and fits", () => {
  assert.equal(freeName("Racing", []), "Racing");
  assert.equal(freeName("Racing", ["Racing", "Racing 2"]), "Racing 3");
  const long = "1234567890123456";
  assert.equal(freeName(long, [long]).length, NAME_LENGTH);
});

test("places", () => {
  assert.ok(samePlace({ slot: 1 }, { slot: 1 }) && samePlace({ kept: "a" }, { kept: "a" }));
  assert.ok(!samePlace({ slot: 1 }, { slot: 2 }) && !samePlace({ slot: 1 }, { kept: "1" }));
  const p = pretendProfiles({ controller: { inUse: 0, slots: [asNew("A"), null, null] }, kept: [] });
  p.set("copy", null, p.get({ slot: 0 }));
  p.set("delete", { slot: 0 }, null);
  assert.deepEqual([p.get({ slot: 0 }), p.get({ kept: "new0" })?.name], [null, "A"]);
});
