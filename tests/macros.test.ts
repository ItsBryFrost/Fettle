import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BUTTONS } from "../src/lib/buttons.ts";
import {
  FOREVER, HOLDS, MOST_MS, MOST_PAUSE, MOST_REPEATS, MOST_STEPS, Recorder, STARTERS, WAYS, finished, holds, isNothing, nothing, shown, toggle, usable, wayOf,
  type Step,
} from "../src/lib/macros.ts";
import { B, type Frame } from "../src/lib/pad.ts";

const A = 1;
const LT = 6;
const frame = (part: Partial<Frame>) => ({ buttons: 0, pressed: 0, l2: 0, r2: 0, left: [0, 0] as [number, number], right: [0, 0] as [number, number], ...part });

test("limits are the same as in Rust", () => {
  const rust = readFileSync("src-tauri/src/ultimate_profiles.rs", "utf8");
  const n = (name: string) => Number(rust.match(new RegExp(`const ${name}: \\w+ = ([\\d_]+);`))![1].replaceAll("_", ""));
  assert.deepEqual([MOST_STEPS + 1, MOST_REPEATS, MOST_PAUSE], [n("MOST_STEPS"), n("MOST_REPEATS"), n("MOST_PAUSE")]);
  assert.ok(MOST_MS <= 0xffff && FOREVER === 2 ** 32 - 1);
  assert.match(rust, /NO_START: std::ops::Range<usize> = 10\.\.14;/);
  assert.equal(STARTERS.length, BUTTONS.length - 4);
});

test("a step holds what is turned on", () => {
  for (const b of HOLDS) {
    const on = toggle(nothing(10), b);
    assert.ok(holds(on, b) && HOLDS.filter((o) => holds(on, o)).length === 1);
    assert.deepEqual(toggle(on, b), nothing(10));
  }
  const own: Step = [10, 0, 0xff00, 0x7f7f, 0x7f7f];
  assert.ok(holds(own, LT) && !holds(own, LT + 1), "triggers can be on their own");
  assert.deepEqual(toggle(own, LT), nothing(10));
});

test("sticks", () => {
  for (const { way, at } of WAYS) assert.equal(wayOf(at).way, way);
  assert.equal(wayOf(0x8080).way, "middle");
});

test("the last step lets go of everything", () => {
  const steps: Step[] = [toggle(nothing(50), A)];
  assert.deepEqual(finished(steps), [...steps, nothing(0)]);
  assert.deepEqual(finished(finished(steps)), finished(steps));
  assert.deepEqual(shown(finished(steps)), steps);
  const macro = { name: "A", button: 0, repeats: 1, pause: 0, steps };
  assert.ok(usable(macro));
  assert.ok(!usable({ ...macro, steps: [] }) && !usable({ ...macro, steps: [nothing(50)] }) && !usable({ ...macro, steps: [toggle(nothing(0), A)] }));
  assert.ok(!usable({ ...macro, name: " " }) && !usable({ ...macro, button: null }));
});

test("records from the first press to the last release", () => {
  const r = new Recorder();
  r.add(frame({}), 0);
  r.add(frame({ buttons: B.south, pressed: B.south }), 1000);
  r.add(frame({ buttons: B.south, pressed: B.south }), 1016);
  r.add(frame({ buttons: B.south, l2: 1, left: [0, -1] }), 1050);
  r.add(frame({}), 1100);
  r.add(frame({ pressed: B.east }), 1200);
  r.add(frame({ right: [0.2, 0.1] }), 1216);
  assert.deepEqual(r.stop(9000), [
    [50, 0x2000, 0, 0x7f7f, 0x7f7f],
    [50, 0x6000, 0, 0x007f, 0x7f7f],
    nothing(100),
    [16, 0x1000, 0, 0x7f7f, 0x7f7f],
  ]);
});

test("a button that's still held when it stops counts", () => {
  const r = new Recorder();
  r.add(frame({ buttons: B.south }), 0);
  assert.deepEqual(r.stop(30), [[30, 0x2000, 0, 0x7f7f, 0x7f7f]]);
  assert.deepEqual(new Recorder().stop(5), []);
});

test("recording ends when it's full", () => {
  const r = new Recorder();
  let n = 0;
  while (r.add(frame({ buttons: n % 2 ? 0 : B.south }), n * 20)) n++;
  const steps = r.stop(n * 20 + 10);
  assert.equal(steps.length, MOST_STEPS);
  assert.ok(!isNothing(steps[0]));
});
