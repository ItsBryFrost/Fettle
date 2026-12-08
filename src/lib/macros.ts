import { BUTTONS, ORDER } from "./buttons.ts";
import { B, type Frame, type Point } from "./pad.ts";

/** Macros of an 8BitDo Ultimate 2 Bluetooth, as sent by `src-tauri/src/ultimate_profiles.rs`. */
export type Step = [ms: number, buttons: number, triggers: number, left: number, right: number];
export type Macro = {
  name: string;
  /** Its place in `BUTTONS`. `null`: one that Fettle doesn't know. */
  button: number | null;
  repeats: number;
  /** Between repeats, in ms. */
  pause: number;
  /** Each is everything that's held, and for how long. */
  steps: Step[];
};
/** A profile has four places for them. */
export type Macros = (Macro | null)[];

export const noMacros = (): Macros => [null, null, null, null];
export const FOREVER = 0xffffffff;
export const MOST_REPEATS = 999;
export const MOST_PAUSE = 60000;
/** One less than fit, because the last one lets go of everything. */
export const MOST_STEPS = 199;
export const MOST_MS = 60000;

/** Buttons that can start one: not View, Menu, Share or Home. */
export const STARTERS = ORDER.filter((i) => i < 10 || i > 13);
/** Buttons that a step can hold. */
export const HOLDS = ORDER.filter((i) => BUTTONS[i].does);

const MIDDLE = 0x7f7f;
/** Where a stick can be: X in the low byte, Y in the high one. */
export const WAYS = [
  { way: "middle", at: MIDDLE },
  { way: "up", at: 0x007f },
  { way: "upRight", at: 0x00ff },
  { way: "right", at: 0x7fff },
  { way: "downRight", at: 0xffff },
  { way: "down", at: 0xff7f },
  { way: "downLeft", at: 0xff00 },
  { way: "left", at: 0x7f00 },
  { way: "upLeft", at: 0x0000 },
] as const;

/** Where 8BitDo's program counts a stick as pushed. */
const snap = (v: number) => (v < 67 ? 0 : v > 187 ? 0xff : 0x7f);
const snapped = (x: number, y: number) => snap(x) | (snap(y) << 8);
export const wayOf = (at: number) => WAYS.find((w) => w.at === snapped(at & 0xff, at >> 8))!;

const LT = 0x4000;
const RT = 0x8000;
/** Triggers can be among the buttons or on their own. */
const held = (s: Step) => s[1] | (s[2] & 0xff00 ? LT : 0) | (s[2] & 0xff ? RT : 0);
export const holds = (s: Step, button: number) => (held(s) & BUTTONS[button].does) !== 0;
export function toggle(s: Step, button: number): Step {
  const { does } = BUTTONS[button];
  const triggers = s[2] & (does === LT ? 0x00ff : does === RT ? 0xff00 : 0xffff);
  return [s[0], holds(s, button) ? s[1] & ~does : s[1] | does, triggers, s[3], s[4]];
}

export const nothing = (ms: number): Step => [ms, 0, 0, MIDDLE, MIDDLE];
export const isNothing = (s: Step) => !held(s) && wayOf(s[3]).way === "middle" && wayOf(s[4]).way === "middle";

/** Without the last step that only lets go, which the user doesn't need to see. */
export function shown(steps: Step[]): Step[] {
  const last = steps.at(-1);
  return last && isNothing(last) && last[0] === 0 ? steps.slice(0, -1) : steps;
}
/** With it, so nothing stays held. */
export const finished = (steps: Step[]): Step[] => [...shown(steps), nothing(0)];

export const lasts = (steps: Step[]) => steps.reduce((sum, s) => sum + s[0], 0);
export const usable = (m: Macro) =>
  Boolean(m.name.trim()) && m.button !== null && m.steps.length <= MOST_STEPS && lasts(m.steps) > 0 && m.steps.some((s) => !isNothing(s));

/** Which of the controller's buttons is which. */
const READS = [
  [B.south, 0x2000], [B.east, 0x1000], [B.west, 0x10], [B.north, 0x20], [B.up, 0x200], [B.down, 0x100], [B.left, 0x80], [B.right, 0x40],
  [B.l1, 0x400], [B.r1, 0x800], [B.l3, 0x2], [B.r3, 0x4], [B.select, 0x8], [B.start, 0x1],
];
const PULLED = 0.3;
const stick = ([x, y]: Point) => snapped((x + 1) * 127.5, (y + 1) * 127.5);

/** Turns what the controller does into steps. It begins with the first press. */
export class Recorder {
  steps: Step[] = [];
  private now: Step | null = null;
  private since = 0;
  private down = 0;

  /** `false` once it's full. */
  add(f: Pick<Frame, "buttons" | "pressed" | "l2" | "r2" | "left" | "right">, at: number): boolean {
    // A tap can be over before the frame comes.
    this.down = f.buttons | (f.pressed & ~this.down);
    let keys = (f.l2 > PULLED ? LT : 0) | (f.r2 > PULLED ? RT : 0);
    for (const [bit, key] of READS) if (this.down & bit) keys |= key;
    const next: Step = [0, keys, 0, stick(f.left), stick(f.right)];
    if (this.now ? next.every((v, i) => v === this.now![i]) : isNothing(next)) return true;
    this.close(at);
    this.now = next;
    this.since = at;
    return this.steps.length < MOST_STEPS;
  }

  /** The wait after the last press isn't part of it. */
  stop(at: number): Step[] {
    if (this.now && !isNothing(this.now) && this.steps.length < MOST_STEPS) this.close(at);
    this.now = null;
    return this.steps;
  }

  private close(at: number) {
    if (!this.now) return;
    const [, ...state] = this.now;
    this.steps = [...this.steps, [Math.max(1, Math.min(MOST_MS, Math.round(at - this.since))), ...state]];
  }
}
