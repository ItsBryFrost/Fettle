import { BUTTONS } from "./buttons.ts";
import { noMacros, type Macros } from "./macros.ts";

/** Profiles of an 8BitDo Ultimate 2 Bluetooth, as sent by `src-tauri/src/ultimate_profiles.rs`. */
export type Range = [from: number, to: number];
export type Details = {
  name: string;
  /** Left and right. Sticks go from 0 to 128, triggers to 255. */
  sticks: [Range, Range];
  triggers: [Range, Range];
  /** In percent. */
  vibration: [number, number];
  switches: number;
  /** What each button does, in the order of `BUTTONS`. */
  buttons: number[];
  macros: number;
};
/** In the controller (0 to 2), or on this PC. */
export type Place = { slot: number } | { kept: string };
export type PadProfiles = {
  /** `inUse` is `null` when it's none of the three. */
  controller: { inUse: number | null; slots: (Details | null)[] } | null;
  kept: { id: string; details: Details }[];
  /** The last change, if it can be undone. */
  undo: Undo | null;
};
export type Undo = { number: number; what: "create" | "change" | "copy" | "delete" | "add"; name: string };
/** The profiles in the controller before Fettle changed them. */
export type PastCopy = { at: number; slots: (Details | null)[] };

export const samePlace = (a: Place, b: Place) => ("slot" in a ? "slot" in b && a.slot === b.slot : "kept" in b && a.kept === b.kept);

export const NAME_LENGTH = 16;

/** What a button can do: what any of the normal ones does. */
export const CAN_DO = [1, 0, 3, 2, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15, 16, 17, 13];

export const SWITCHES = { leftX: 0x1, leftY: 0x2, rightX: 0x4, rightY: 0x8, sticks: 0x10, triggers: 0x80, dpad: 0x100 } as const;

export const changedButtons = (d: Details) => d.buttons.filter((b, i) => b !== BUTTONS[i].does).length;

export const asNew = (name: string): Details => ({
  name,
  sticks: [[17, 128], [17, 128]],
  triggers: [[0, 255], [0, 255]],
  vibration: [100, 100],
  switches: 0,
  buttons: BUTTONS.map((b) => b.does),
  macros: 0,
});

/** Moves one end of a range, and the other one along if they would meet. */
export function moveEnd([from, to]: Range, end: 0 | 1, value: number, most: number): Range {
  const gap = Math.round(most / 10);
  if (end === 0) {
    const next = Math.min(value, most - gap);
    return [next, Math.max(to, next + gap)];
  }
  const next = Math.max(value, gap);
  return [Math.min(from, next - gap), next];
}

/** A free name for a copy or a new one: "Racing", "Racing 2", "Racing 3". */
export function freeName(wanted: string, taken: string[]): string {
  for (let n = 1; ; n++) {
    const end = n === 1 ? "" : ` ${n}`;
    const name = wanted.slice(0, NAME_LENGTH - end.length) + end;
    if (!taken.includes(name)) return name;
  }
}

/** For the browser: the same commands, on a pretend controller. */
export function pretendProfiles(start: Omit<PadProfiles, "undo">, macros = new Map<Details, Macros>()) {
  let now: PadProfiles = { ...start, undo: null };
  const past: PadProfiles[] = [];
  let made = 0;
  const get = (p: Place) => ("slot" in p ? now.controller?.slots[p.slot] : now.kept.find((k) => k.id === p.kept)?.details) ?? null;
  const set = (what: Undo["what"], p: Place | null, details: Details | null, list?: Macros) => {
    const name = (details ?? (p && get(p)))?.name ?? "";
    if (details && list) {
      details = { ...details, macros: list.filter(Boolean).length };
      macros.set(details, list);
    }
    past.push(now);
    now = { ...now, undo: { number: past.length, what, name } };
    if (p && "slot" in p) {
      const slots = now.controller?.slots.map((s, i) => (i === p.slot ? details : s)) ?? [];
      now = { ...now, controller: now.controller && { ...now.controller, slots } };
    } else if (!p) {
      now = { ...now, kept: [...now.kept, { id: `new${made++}`, details: details! }] };
    } else {
      now = { ...now, kept: now.kept.flatMap((k) => (k.id !== p.kept ? [k] : details ? [{ ...k, details }] : [])) };
    }
  };
  const undo = () => void (now = past.pop() ?? now);
  const macrosOf = (p: Place) => macros.get(get(p)!) ?? noMacros();
  return { all: () => now, get, set, undo, macrosOf };
}
