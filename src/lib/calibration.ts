import { LIMITS, RELEASES, StickTest, Travel, jumps, offCenter, spread, triggerMiss, type TriggerResult } from "./checkup.ts";
import type { Frame, Point } from "./pad.ts";

/** How far off center each stick was left lying, at worst, and whether it stops somewhere else each time. */
export type Sticks = { left: number; right: number; worn: boolean };

const SIDES = ["left", "right"] as const;
const FAR = 0.6;

function stick() {
  const s = new StickTest();
  // Drifting sticks come here, so be patient with ones that lie far out or tremble.
  s.near = 0.55;
  s.noise = 0.04;
  return s;
}

/** Waits until both sticks were pushed and let go `need` times, and measures where they stop. */
export class Pushes {
  left = stick();
  right = stick();
  private need: number;

  constructor(need: number = RELEASES) {
    this.need = need;
  }

  tick(frame: Frame, now: number) {
    for (const side of SIDES) {
      const s = this[side];
      // Waiting for a single moment with both still: pushed again means not still.
      if (this.need === 1 && s.settled.length && Math.hypot(...frame[side]) > FAR) s.settled = [];
      s.watchRelease(frame[side], now);
    }
  }

  part(side: "left" | "right") {
    return Math.min(1, this[side].settled.length / this.need);
  }

  get done() {
    return SIDES.every((side) => this[side].settled.length >= this.need && !this[side].away);
  }

  /** The user says that's all it does. A stick that never counted is taken as it lies now. */
  takeAsIs(frame: Frame) {
    for (const side of SIDES) if (!this[side].settled.length) this[side].settled = [frame[side]];
  }

  measured(): Sticks {
    return {
      left: offCenter(this.left.result()),
      right: offCenter(this.right.result()),
      worn: SIDES.some((side) => spread(this[side].settled) > WORN),
    };
  }
}

/** Moving the center can't help a stick that stops in places this far apart. */
const WORN = LIMITS.return.fine + 0.45 * (LIMITS.return.bad - LIMITS.return.fine);

export const letGo = (frame: Frame) => SIDES.every((side) => Math.hypot(...(frame[side] as Point)) < FAR);

export const healthy = (s: Sticks) => Math.max(s.left, s.right) <= LIMITS.center.fine;

/** Smaller than this could be chance. */
const NOTICEABLE = 0.02;

type Change = "better" | "same" | "worse";
type Sides = { left: number; right: number };

export const compare = (before: Sticks, after: Sticks) => change(before, after, LIMITS.center.fine);

function change(before: Sides, after: Sides, fine: number): Change {
  if (SIDES.some((s) => after[s] > before[s] + NOTICEABLE && after[s] > fine)) return "worse";
  return SIDES.some((s) => after[s] < before[s] - NOTICEABLE) ? "better" : "same";
}

// ---------- Controllers that calibrate themselves ----------

/** As named in `src-tauri/src/identify.rs`. Its buttons start a calibration of its own, which Fettle can only explain and measure. */
export const ULTIMATE_C = "8BitDo Ultimate C for Xbox";

/** Where each trigger stays when let go, and the furthest it went. 0 to 1. */
export type Pulled = { left: TriggerResult; right: TriggerResult };

/** Watches both triggers until the user says they're done. A bad one may never reach the end. */
export class Pulls {
  private now: Sides = { left: 0, right: 0 };
  peak: Sides = { left: 0, right: 0 };
  private travel = { left: new Travel(), right: new Travel() };

  watch({ l2, r2 }: Pick<Frame, "l2" | "r2">, at = performance.now()) {
    this.now = { left: l2, right: r2 };
    for (const side of SIDES) {
      this.peak[side] = Math.max(this.peak[side], this.now[side]);
      this.travel[side].watch(this.now[side], at);
    }
  }

  /** One was pulled, and neither is held now. One that sticks half way still counts as let go. */
  get ready() {
    return SIDES.some((s) => this.peak[s] > 0.2) && SIDES.every((s) => this.now[s] < FAR);
  }

  measured(): Pulled {
    const one = (s: "left" | "right") => ({ rest: this.now[s], peak: this.peak[s], travel: this.travel[s].slowest });
    return { left: one("left"), right: one("right") };
  }
}

const misses = (p: Pulled): Sides => ({ left: triggerMiss(p.left), right: triggerMiss(p.right) });

/** Both go from zero to full, through everything in between. */
export const fullPull = (p: Pulled) => SIDES.every((s) => misses(p)[s] <= LIMITS.trigger.fine) && !jumpy(p);

/** At least one trigger only jumps between let go and full. */
export const jumpy = (p: Pulled) => SIDES.some((s) => jumps(p[s]));

export const comparePulls = (before: Pulled, after: Pulled) => change(misses(before), misses(after), LIMITS.trigger.fine);
