import assert from "node:assert/strict";
import { test } from "node:test";
import { Pushes, compare, healthy, letGo } from "../src/lib/calibration.ts";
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
