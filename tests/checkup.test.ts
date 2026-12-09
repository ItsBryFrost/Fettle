import assert from "node:assert/strict";
import { test } from "node:test";
import { Checkup, buttonsOf, grade, type Result } from "../src/lib/checkup.ts";
import { B, type Family, type Frame, type Point } from "../src/lib/pad.ts";

type Pad = {
  /** Where each stick really stops. A list is gone through, one per release. */
  left?: Point[];
  reach?: (angle: number) => number;
  noise?: number;
  broken?: number;
  stuck?: number;
  triggerMax?: number;
  /** The left trigger goes from let go to full in one frame. */
  triggerJumps?: boolean;
  family?: Family;
};

/** Plays a whole checkup with a pretend controller. */
function play(pad: Pad = {}): { result: Result; run: Checkup; seconds: number; slower: boolean } {
  const family = pad.family ?? "ds4";
  const run = new Checkup(family, null);
  const stops = pad.left ?? [[0, 0]];
  let now = 1000;
  let n = 0;
  let stop = stops[0];
  let state = { left: stop, right: [0, 0] as Point, l2: 0, r2: 0, buttons: pad.stuck ?? 0 };
  const go = (ms: number, change: Partial<typeof state> | ((t: number) => Partial<typeof state>) = {}) => {
    for (let t = 0; t < ms; t += 16) {
      state = { ...state, ...(typeof change === "function" ? change(t) : change) };
      const shake = ((n++ % 2) - 0.5) * (pad.noise ?? 0);
      const left: Point = [state.left[0] + shake, state.left[1]];
      const frame: Frame = {
        ...state, id: "x", left, battery: null, touches: [], rate: 250,
        leftTrail: [left], rightTrail: [state.right], pressed: state.buttons,
      };
      run.feed(frame, now);
      now += 16;
      run.tick(now);
    }
  };

  go(3100);
  assert.equal(run.step, "release");
  for (let i = 0; i < 4; i++) {
    go(150, { left: [1, 0], right: [0, 1] });
    stop = stops[i % stops.length];
    go(400, { left: stop, right: [0, 0] });
  }
  assert.equal(run.step, "roll");
  go(6000, (t) => {
    if (run.step !== "roll") return {};
    const a = t / 400;
    const r = pad.reach?.(a) ?? 1;
    return { left: [Math.cos(a) * r, Math.sin(a) * r], right: [Math.cos(a), -Math.sin(a)] };
  });
  assert.equal(run.step, "triggers");
  // Pulled slowly, as asked.
  const slowly = (t: number) => Math.min(1, t / 300);
  go(400, (t) => ({ l2: (pad.triggerJumps ? 1 : slowly(t)) * (pad.triggerMax ?? 1), r2: slowly(t), left: stop, right: [0, 0] }));
  go(100, { l2: 0, r2: 0 });
  const slower = run.jumped;
  if (run.step === "triggers") run.next();
  assert.equal(run.step, "buttons");
  for (let bit = 1; bit < 1 << 17; bit <<= 1) {
    if (!((pad.broken ?? 0) & bit)) go(32, { buttons: (pad.stuck ?? 0) | bit });
  }
  if (run.step === "buttons") run.next();
  assert.equal(run.step, "done");
  return { result: run.result(), run, seconds: (now - 1000) / 1000, slower };
}

const bad = (r: Result) => grade(r).findings.filter((f) => f.level !== "good").map((f) => `${f.side ?? ""} ${f.kind} ${f.level}`.trim());

test("a perfect controller gets 100, in under a minute", () => {
  const { result, seconds } = play();
  assert.deepEqual([grade(result).score, grade(result).level, bad(result)], [100, "good", []]);
  assert.ok(seconds < 60);
});

test("the smallest offsets a real DualShock 4 shows cost nothing", () => {
  assert.equal(grade(play({ left: [[0.016, -0.016]], noise: 0.0079 }).result).score, 100);
});

test("drift is found on the right side, and more drift costs more", () => {
  const some = play({ left: [[0.08, 0]] }).result;
  const lots = play({ left: [[0.3, 0]] }).result;
  assert.deepEqual(bad(some), ["left center watch"]);
  assert.ok(bad(lots).includes("left center problem"));
  assert.ok(grade(lots).score < grade(some).score && grade(some).score < 100);
});

test("a stick that stops somewhere else each time is found", () => {
  const { result } = play({ left: [[0, 0], [0.1, 0], [-0.1, 0], [0, 0.1]] });
  assert.equal(result.left.settled.length, 4);
  assert.ok(bad(result).includes("left return problem"));
});

test("a stick that can't reach one side is found", () => {
  const flat = (a: number) => Math.min(1, 0.7 / Math.max(0.01, Math.cos(a)));
  assert.deepEqual(bad(play({ reach: flat }).result), ["left reach problem"]);
});

test("dead and stuck buttons, and a weak trigger", () => {
  assert.deepEqual(bad(play({ broken: B.west }).result), ["buttons problem"]);
  const stuck = play({ stuck: B.l1 }).result;
  assert.deepEqual([stuck.stuck, stuck.missing, bad(stuck)], [B.l1, 0, ["stuck problem"]]);
  assert.deepEqual(bad(play({ triggerMax: 0.7 }).result), ["left trigger problem"]);
});

test("a trigger that jumps straight to full is found, and the user is asked to pull slower first", () => {
  const { result, slower } = play({ triggerJumps: true });
  assert.ok(slower);
  assert.equal(result.l2.travel, 0);
  assert.ok(result.r2.travel! > 200);
  assert.deepEqual(bad(result), ["left jump problem"]);
  assert.ok(!play().slower);
  // Checkups saved before Fettle timed the pull aren't marked down.
  const old = { ...result, l2: { rest: 0, peak: 1 } };
  assert.deepEqual(bad(old), []);
});

test("moving it during the first test starts the three seconds again", () => {
  const run = new Checkup("ds4", null);
  const frame = (x: number): Frame => ({
    id: "x", left: [x, 0], right: [0, 0], l2: 0, r2: 0, buttons: 0, pressed: 0,
    battery: null, touches: [], leftTrail: [], rightTrail: [], rate: null,
  });
  for (let t = 0; t < 2500; t += 16) { run.feed(frame(0)); run.tick(t); }
  run.feed(frame(0.8));
  run.tick(2500);
  assert.deepEqual([run.step, run.disturbed, run.progress()], ["rest", true, 0]);
  // One that never lies still doesn't keep anyone there forever.
  for (let t = 2516; t < 13000; t += 16) { run.feed(frame(t % 64 < 32 ? 0.3 : -0.3)); run.tick(t); }
  assert.equal(run.step, "release");
});

test("a controller that's silent at rest still finishes the first test", () => {
  const run = new Checkup("xbox", null);
  run.tick(0);
  assert.equal(run.progress(), 0);
  run.feed({
    id: "x", left: [0, 0], right: [0, 0], l2: 0, r2: 0, buttons: 0, pressed: 0,
    battery: null, touches: [], leftTrail: [], rightTrail: [], rate: null,
  });
  for (let t = 0; t < 3100; t += 16) run.tick(t);
  assert.equal(run.step, "release");
  assert.equal(buttonsOf("xbox") & B.home, 0);
});

test("trembling at the edge doesn't count as rolling", () => {
  const run = new Checkup("ds4", null);
  run.next();
  run.next();
  for (let i = 0; i < 5000; i++) run.left.watchRoll([[1, i % 2 ? 0.01 : -0.01]]);
  assert.ok(run.left.rolled < 0.05);
});
