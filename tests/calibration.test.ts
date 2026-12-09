import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Pulls, Pushes, ULTIMATE_C, compare, comparePulls, fullPull, healthy, jumpy, letGo } from "../src/lib/calibration.ts";
import type { Frame, Point } from "../src/lib/pad.ts";

const frame = (left: Point, right: Point): Frame => ({
  id: "x", left, right, l2: 0, r2: 0, buttons: 0, pressed: 0, battery: null, touches: [], leftTrail: [], rightTrail: [], rate: 250,
});

function player(pushes: Pushes) {
  let now = 0;
  return (ms: number, left: Point, right: Point) => {
    for (let t = 0; t < ms; t += 16) pushes.tick(frame(left, right), (now += 16));
  };
}

test("measures where a drifting stick stops, even far out", () => {
  const pushes = new Pushes();
  const go = player(pushes);
  for (let i = 0; i < 4; i++) {
    go(100, [-0.7, -0.7], [0.7, 0.7]);
    go(400, [0.45, 0], [0.01, 0]);
  }
  assert.ok(pushes.done);
  const s = pushes.measured();
  assert.ok(Math.abs(s.left - 0.45) < 1e-9 && Math.abs(s.right - 0.01) < 1e-9);
  assert.deepEqual([s.worn, healthy(s)], [false, false]);
});

test("a stick that stops somewhere else each time is called worn", () => {
  const pushes = new Pushes();
  const go = player(pushes);
  for (const x of [0.1, -0.1, 0, 0.05]) {
    go(100, [1, 0], [1, 0]);
    go(400, [x, 0], [0, 0]);
  }
  assert.ok(pushes.measured().worn);
});

test("a corner only counts with both sticks let go at the same time", () => {
  const corner = new Pushes(1);
  const go = player(corner);
  go(1000, [0, 0], [0, 0]);
  assert.ok(!corner.done, "nobody pushed yet");
  go(100, [1, 0], [0, 0]);
  go(400, [0, 0], [0, 0]);
  assert.ok(!corner.done, "only the left one");
  // The left one is pushed again while the right one settles.
  go(100, [0, 0], [1, 0]);
  go(400, [1, 0], [0, 0]);
  assert.ok(!corner.done, "the left one is held");
  go(400, [0, 0], [0, 0]);
  assert.ok(corner.done);
});

test("a stick that never counted is taken as it lies", () => {
  const pushes = new Pushes();
  pushes.takeAsIs(frame([0.3, 0], [0, 0]));
  assert.equal(pushes.measured().left, 0.3);
  assert.ok(letGo(frame([0.3, 0], [0, 0])) && !letGo(frame([0.9, 0], [0, 0])));
});

test("says honestly whether it helped", () => {
  const s = (left: number, right: number) => ({ left, right, worn: false });
  assert.equal(compare(s(0.14, 0.02), s(0.01, 0.02)), "better");
  assert.equal(compare(s(0.02, 0.02), s(0.01, 0.03)), "same");
  assert.equal(compare(s(0.14, 0.02), s(0.2, 0.02)), "worse");
  assert.equal(compare(s(0.14, 0.02), s(0.01, 0.1)), "worse", "one fixed, the other broken");
});

test("measures a trigger that doesn't reach the end, and one that doesn't come back", () => {
  // One frame every 16 ms.
  const pull = (...values: [number, number][]) => {
    const pulls = new Pulls();
    values.forEach(([l2, r2], i) => pulls.watch({ l2, r2 }, i * 16));
    return pulls;
  };
  const slowly = Array.from({ length: 21 }, (_, i): [number, number] => [i / 20, i / 20]);
  assert.ok(!pull([0, 0]).ready, "nobody pulled yet");
  assert.ok(!pull([0, 0], [1, 0]).ready, "still held");
  const bad = pull([0, 0], [0.8, 1], [0, 0.1]);
  assert.ok(bad.ready);
  assert.deepEqual(bad.measured(), { left: { rest: 0, peak: 0.8, travel: undefined }, right: { rest: 0.1, peak: 1, travel: 0 } });
  const good = pull(...slowly, [0, 0]).measured();
  assert.deepEqual([fullPull(bad.measured()), fullPull(good)], [false, true]);
  assert.equal(comparePulls(bad.measured(), good), "better");
  assert.equal(comparePulls(good, bad.measured()), "worse");
  assert.equal(comparePulls(good, good), "same");
});

test("a trigger that jumps from let go to full isn't called good", () => {
  const pulls = new Pulls();
  // A friend's Ultimate C for Xbox: still for a second, then full in one frame, then let go.
  [[0, 0, 0], [0, 0, 900], [0, 0.094, 916], [0, 1, 932], [0, 0, 1100]].forEach(([l2, r2, at]) => pulls.watch({ l2, r2 }, at));
  [[0.2, 0, 1200], [1, 0, 1216], [0, 0, 1400]].forEach(([l2, r2, at]) => pulls.watch({ l2, r2 }, at));
  const jumped = pulls.measured();
  assert.deepEqual([jumped.left.peak, jumped.right.peak, jumped.left.travel, jumped.right.travel], [1, 1, 16, 0]);
  assert.ok(jumpy(jumped) && !fullPull(jumped));
});

test("the controller that calibrates itself has the same name on both sides", () => {
  assert.ok(readFileSync("src-tauri/src/identify.rs", "utf8").includes(`Some("${ULTIMATE_C}")`));
});
