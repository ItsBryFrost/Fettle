import { B, SLICES, extendReach, noReach, type Family, type Frame, type Point, type Reach } from "./pad.ts";

/**
 * The one-minute checkup. `Checkup` runs the five tests and measures; `grade` turns the measurements
 * into a score. Only measurements are saved, so old and new checkups are always scored the same way.
 */
export const STEPS = ["rest", "release", "roll", "triggers", "buttons"] as const;
export type Step = (typeof STEPS)[number];

export type StickResult = {
  /** Average position with hands off. */
  rest: Point;
  /** How much it trembles there, from side to side. */
  noise: number;
  /** Where it stopped each time it was pushed and let go. */
  settled: Point[];
  reach: Reach;
};
export type TriggerResult = {
  rest: number;
  peak: number;
  /**
   * The slowest pull from nearly let go to nearly full, in ms. Absent if it never got that far, and in
   * checkups from before Fettle measured it.
   */
  travel?: number;
};
export type Result = {
  family: Family;
  name: string | null;
  left: StickResult;
  right: StickResult;
  l2: TriggerResult;
  r2: TriggerResult;
  /** Buttons that were never felt, and buttons that were down with nobody touching them. */
  missing: number;
  stuck: number;
};
export type PastCheckup = { at: number; result: Result };

/** Only for showing what's left to do: triggers aren't buttons, but they're ticked off the same way. */
export const L2 = 1 << 24;
export const R2 = 1 << 25;

/** The home button is left out: it opens Steam or the Game Bar in the middle of the checkup. */
export function buttonsOf(family: Family): number {
  const all =
    B.south | B.east | B.west | B.north | B.up | B.down | B.left | B.right | B.l1 | B.r1 | B.l3 | B.r3 | B.select | B.start;
  return family === "ds4" ? all | B.touchpad : family === "dualsense" ? all | B.touchpad | B.mute : all;
}

const REST_MS = 3000;
/** A stick too worn to lie still would never finish the first test, so it ends anyway. */
const REST_LIMIT_MS = 12000;
export const RELEASES = 4;
const SETTLE_MS = 300;
const LAPS = 2;

const size = ([x, y]: Point) => Math.hypot(x, y);
const apart = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / (list.length || 1);
const average = (points: Point[]): Point => [mean(points.map((p) => p[0])), mean(points.map((p) => p[1]))];

export function spread(points: Point[]): number {
  if (!points.length) return 0;
  const range = (i: 0 | 1) => {
    const v = points.map((p) => p[i]);
    return Math.max(...v) - Math.min(...v);
  };
  return Math.max(range(0), range(1));
}

type Sample = { at: number; point: Point };

export class StickTest {
  /** How close to the middle it has to stop to count as let go. */
  near = 0.4;
  rest: Point = [0, 0];
  noise = 0;
  settled: Point[] = [];
  reach: Reach = noReach();
  recent: Sample[] = [];
  away = false;
  turned = 0;
  turnedMost = 0;
  lastAngle: number | null = null;

  /** Pushed most of the way out, then lying still again near the middle. */
  watchRelease(point: Point, now: number) {
    if (this.settled.length >= RELEASES) return;
    if (apart(point, this.rest) > 0.6) {
      this.away = true;
      this.recent = [];
      return;
    }
    if (!this.away) return;
    this.recent.push({ at: now, point });
    this.recent = this.recent.filter((s) => now - s.at <= SETTLE_MS);
    const points = this.recent.map((s) => s.point);
    const long = now - this.recent[0].at >= SETTLE_MS * 0.9;
    if (long && apart(point, this.rest) < this.near && spread(points) <= Math.max(0.04, this.noise * 1.5)) {
      this.settled.push(average(points));
      this.away = false;
      this.recent = [];
    }
  }

  watchRoll(trail: Point[]) {
    this.reach = extendReach(this.reach, trail);
    for (const point of trail) {
      if (size(point) < 0.5) {
        this.lastAngle = null;
        continue;
      }
      const angle = Math.atan2(point[1], point[0]);
      if (this.lastAngle !== null) {
        let step = angle - this.lastAngle;
        if (step > Math.PI) step -= 2 * Math.PI;
        if (step < -Math.PI) step += 2 * Math.PI;
        // With its direction, so trembling at the edge cancels out instead of counting as turning.
        this.turned += step;
        this.turnedMost = Math.max(this.turnedMost, Math.abs(this.turned));
      }
      this.lastAngle = angle;
    }
  }

  get rolled(): number {
    const laps = Math.min(1, this.turnedMost / (2 * Math.PI * LAPS));
    const seen = this.reach.filter(Boolean).length / SLICES;
    return Math.min(laps, seen);
  }

  result(): StickResult {
    return { rest: this.rest, noise: this.noise, settled: this.settled, reach: this.reach };
  }
}

/** Between these, a trigger is on its way. */
const LOW = 0.1;
const HIGH = 0.9;
/**
 * Pulled slowly, a working trigger takes far longer than this to cross the middle. One that jumps
 * there in a frame or two works like a button: no half throttle in a game.
 */
export const JUMP_MS = 120;

/** Times each pull across the middle, and keeps the slowest. */
export class Travel {
  slowest: number | undefined;
  private since: number | null = null;
  watch(value: number, now: number) {
    if (value <= LOW) this.since = null;
    else if (value < HIGH) this.since ??= now;
    else if (this.since !== -1) {
      // Straight from let go to full counts as no time at all.
      this.slowest = Math.max(this.slowest ?? 0, this.since === null ? 0 : now - this.since);
      this.since = -1;
    }
  }
}

/** It reached full, but jumped there every time. */
export const jumps = (t: TriggerResult) => t.travel !== undefined && t.travel < JUMP_MS;

class TriggerTest {
  rest = 0;
  peak = 0;
  value = 0;
  travel = new Travel();
  watch(value: number, now: number) {
    this.value = value;
    this.peak = Math.max(this.peak, value);
    this.travel.watch(value, now);
  }
  private get pulled() {
    return this.peak >= 0.98 && this.value <= this.rest + 0.05;
  }
  /** Pulled all the way and let go, slowly enough to see it move. */
  get done() {
    return this.pulled && !this.jumped;
  }
  /** So far it only jumped. Pulled slower, a working one shows that it doesn't. */
  get jumped() {
    return this.pulled && (this.travel.slowest ?? 0) < JUMP_MS;
  }
  result(): TriggerResult {
    return { rest: this.rest, peak: this.peak, travel: this.travel.slowest };
  }
}

export class Checkup {
  step: Step | "done" = "rest";
  left = new StickTest();
  right = new StickTest();
  l2 = new TriggerTest();
  r2 = new TriggerTest();
  felt = 0;
  stuck = 0;
  /** The rest test noticed movement and is starting its three seconds again. */
  disturbed = false;
  private frame: Frame | null = null;
  private restFrom = 0;
  private restStarted: number | null = null;
  private resting: { at: number; frame: Frame }[] = [];
  private family: Family;
  private name: string | null;

  constructor(family: Family, name: string | null) {
    this.family = family;
    this.name = name;
  }

  /** Everything the controller said since the last frame. */
  feed(frame: Frame, now = performance.now()) {
    this.frame = frame;
    if (this.step === "roll") {
      this.left.watchRoll(frame.leftTrail);
      this.right.watchRoll(frame.rightTrail);
    } else if (this.step === "triggers") {
      this.l2.watch(frame.l2, now);
      this.r2.watch(frame.r2, now);
    } else if (this.step === "buttons") {
      this.felt |= frame.pressed & ~this.stuck;
    }
  }

  /** Time passing. Some controllers say nothing while they lie still, so this runs on its own clock. */
  tick(now: number) {
    const frame = this.frame;
    if (!frame) return;
    if (this.step === "rest") this.tickRest(frame, now);
    else if (this.step === "release") {
      this.left.watchRelease(frame.left, now);
      this.right.watchRelease(frame.right, now);
    }
    if (this.step !== "rest" && this.step !== "done" && this.progress() >= 1) this.next();
  }

  private tickRest(frame: Frame, now: number) {
    this.restStarted ??= now;
    if (!this.resting.length) this.restFrom = now;
    this.resting.push({ at: now, frame });
    const out = now - this.restStarted >= REST_LIMIT_MS;
    const moved =
      spread(this.resting.map((r) => r.frame.left)) > 0.15 || spread(this.resting.map((r) => r.frame.right)) > 0.15;
    if (moved && !out) {
      this.resting = [];
      this.disturbed = true;
      return;
    }
    if (now - this.restFrom >= REST_MS || out) this.next();
  }

  /** On to the next test, with what was measured so far. */
  next() {
    if (this.step === "done") return;
    if (this.step === "rest") {
      const frames = this.resting.map((r) => r.frame);
      for (const side of ["left", "right"] as const) {
        this[side].rest = average(frames.map((f) => f[side]));
        this[side].noise = spread(frames.map((f) => f[side]));
      }
      this.l2.rest = mean(frames.map((f) => f.l2));
      this.r2.rest = mean(frames.map((f) => f.r2));
      this.stuck = frames.reduce((all, f) => all & f.buttons, frames.length ? buttonsOf(this.family) : 0);
    }
    this.step = STEPS[STEPS.indexOf(this.step) + 1] ?? "done";
  }

  /** How far each half of the current test is, 0 to 1. */
  parts(): { left: number; right: number } {
    switch (this.step) {
      case "release":
        return { left: this.left.settled.length / RELEASES, right: this.right.settled.length / RELEASES };
      case "roll":
        return { left: this.left.rolled, right: this.right.rolled };
      case "triggers": {
        // Full only once it's been let go again.
        const part = (t: TriggerTest) => (t.done ? 1 : Math.min(0.95, t.peak));
        return { left: part(this.l2), right: part(this.r2) };
      }
      default:
        return { left: 0, right: 0 };
    }
  }

  progress(): number {
    if (this.step === "rest") {
      const last = this.resting.at(-1);
      return last ? Math.min(1, (last.at - this.restFrom) / REST_MS) : 0;
    }
    if (this.step === "buttons") {
      const all = count(buttonsOf(this.family) & ~this.stuck);
      return all ? (all - count(this.todo())) / all : 1;
    }
    if (this.step === "done") return 1;
    const { left, right } = this.parts();
    return (left + right) / 2;
  }

  /** What to mark on the drawing as still to do. */
  /** A trigger reached full only by jumping there, so the user should pull it slower. */
  get jumped() {
    return this.step === "triggers" && (this.l2.jumped || this.r2.jumped);
  }

  todo(): number {
    if (this.step === "buttons") return buttonsOf(this.family) & ~this.stuck & ~this.felt;
    if (this.step === "triggers") return (this.l2.done ? 0 : L2) | (this.r2.done ? 0 : R2);
    return 0;
  }

  result(): Result {
    return {
      family: this.family,
      name: this.name,
      left: this.left.result(),
      right: this.right.result(),
      l2: this.l2.result(),
      r2: this.r2.result(),
      missing: buttonsOf(this.family) & ~this.stuck & ~this.felt,
      stuck: this.stuck,
    };
  }
}

export function count(bits: number): number {
  let n = 0;
  for (; bits; bits &= bits - 1) n++;
  return n;
}

// ---------- Score ----------

export type Level = "good" | "watch" | "problem";
export type Kind = "center" | "return" | "steady" | "reach" | "trigger" | "jump" | "buttons" | "stuck";
export type Finding = {
  kind: Kind;
  side?: "left" | "right";
  level: Level;
  /** What was measured, or `null` if the test was passed over. */
  value: number | null;
  lost: number;
};
export type Grade = { score: number; level: Level; findings: Finding[] };

/** Furthest from the center it was ever left lying. */
export const offCenter = (s: StickResult) => Math.max(size(s.rest), ...s.settled.map(size));

/** How much is missing at either end: let go, or pulled all the way. */
export const triggerMiss = (t: TriggerResult) => Math.max(t.rest, 1 - t.peak);

/** The weakest eighth of the circle: how far it falls short of the edge there. */
function shortfall(reach: Reach): number | null {
  if (!reach.some(Boolean)) return null;
  const width = SLICES / 8;
  let worst = 0;
  for (let i = 0; i < SLICES; i++) {
    const part = Array.from({ length: width }, (_, j) => Math.max(0, 1 - reach[(i + j) % SLICES]));
    worst = Math.max(worst, mean(part));
  }
  return worst;
}

/**
 * Nothing is lost up to `fine`, everything at `bad`. The limits are our own judgement of what games
 * start to show: most ignore the first 5 to 10% around the center.
 */
export const LIMITS = {
  center: { fine: 0.05, bad: 0.2, points: 30 },
  return: { fine: 0.06, bad: 0.2, points: 10 },
  steady: { fine: 0.03, bad: 0.12, points: 10 },
  reach: { fine: 0.05, bad: 0.25, points: 15 },
  trigger: { fine: 0.03, bad: 0.2, points: 10 },
} as const;

/** As much as a trigger that misses badly at one end: in a game it's just as hard to use. */
const JUMP_POINTS = LIMITS.trigger.points;

function judge(kind: keyof typeof LIMITS, side: "left" | "right", value: number | null): Finding {
  const { fine, bad, points } = LIMITS[kind];
  const part = value === null ? 0 : Math.min(1, Math.max(0, (value - fine) / (bad - fine)));
  return { kind, side, value, lost: part * points, level: part === 0 ? "good" : part < 0.45 ? "watch" : "problem" };
}

export function grade(r: Result): Grade {
  const findings: Finding[] = [];
  for (const side of ["left", "right"] as const) {
    const s = r[side];
    findings.push(
      judge("center", side, offCenter(s)),
      judge("return", side, s.settled.length > 1 ? spread(s.settled) : null),
      judge("steady", side, s.noise),
      judge("reach", side, shortfall(s.reach)),
    );
    const t = side === "left" ? r.l2 : r.r2;
    findings.push(judge("trigger", side, triggerMiss(t)));
    const jumped = jumps(t);
    findings.push({ kind: "jump", side, value: t.travel ?? null, lost: jumped ? JUMP_POINTS : 0, level: jumped ? "problem" : "good" });
  }
  const buttons = (kind: "buttons" | "stuck", bits: number, each: number): Finding => ({
    kind,
    value: count(bits),
    lost: count(bits) * each,
    level: bits ? "problem" : "good",
  });
  findings.push(buttons("buttons", r.missing, 8), buttons("stuck", r.stuck, 12));
  const level = findings.some((f) => f.level === "problem") ? "problem" : findings.some((f) => f.level === "watch") ? "watch" : "good";
  const raw = Math.round(100 - findings.reduce((all, f) => all + f.lost, 0));
  // 100 is only for a controller with nothing to watch.
  return { score: Math.max(0, Math.min(level === "good" ? 100 : 99, raw)), level, findings };
}
