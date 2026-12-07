import { LIMITS, RELEASES, StickTest, offCenter, spread } from "./checkup.ts";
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

export function compare(before: Sticks, after: Sticks): "better" | "same" | "worse" {
  if (SIDES.some((s) => after[s] > before[s] + NOTICEABLE && after[s] > LIMITS.center.fine)) return "worse";
  return SIDES.some((s) => after[s] < before[s] - NOTICEABLE) ? "better" : "same";
}
