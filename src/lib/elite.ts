import { t } from "./i18n.ts";
import { B } from "./pad.ts";
import type { StringKey } from "./strings.ts";

/** The name from `identify.rs`. */
export const ELITE = "Xbox Elite Series 2";

/** The profiles inside an Xbox Elite Series 2, as sent by `src-tauri/src/elite.rs`. */
export type EliteProfile = { buttons: number[]; color: [number, number, number] | null; /** It has keyboard keys or a shift button, so Fettle leaves it alone. */ locked: boolean };
export type EliteProfiles = { inUse: number | null; profiles: EliteProfile[] };

/** Every button that can be changed, in the controller's own order, with what it does on a new one. */
export const INPUTS: { name: string | { text: StringKey }; does: number; bit: number }[] = [
  { name: { text: "elite.upperRight" }, does: 5, bit: B.paddleUpperRight },
  { name: { text: "elite.lowerRight" }, does: 7, bit: B.paddleLowerRight },
  { name: { text: "elite.upperLeft" }, does: 4, bit: B.paddleUpperLeft },
  { name: { text: "elite.lowerLeft" }, does: 6, bit: B.paddleLowerLeft },
  { name: "A", does: 4, bit: B.south },
  { name: "B", does: 5, bit: B.east },
  { name: "X", does: 6, bit: B.west },
  { name: "Y", does: 7, bit: B.north },
  { name: { text: "button.up" }, does: 8, bit: B.up },
  { name: { text: "button.down" }, does: 9, bit: B.down },
  { name: { text: "button.left" }, does: 10, bit: B.left },
  { name: { text: "button.right" }, does: 11, bit: B.right },
  { name: "LB", does: 12, bit: B.l1 },
  { name: "RB", does: 13, bit: B.r1 },
  { name: { text: "button.l3" }, does: 14, bit: B.l3 },
  { name: { text: "button.r3" }, does: 15, bit: B.r3 },
];
export const USUAL = INPUTS.map((i) => i.does);
/** In two columns, the paddles are where the picture from behind has them. */
export const PADDLES = [0, 2, 1, 3];
export const OTHERS = INPUTS.map((_, i) => i).slice(4);

export const nameOfInput = (i: number) => {
  const { name } = INPUTS[i];
  return typeof name === "string" ? name : t(name.text);
};

export const same = (a: number[], b: number[]) => a.every((x, i) => x === b[i]);

/** Saved changes, until Fettle closes. */
export type Change = { profile: number; before: number[]; after: number[] };
const changes = new Map<string, Change[]>();

export const remember = (id: string, change: Change) => void changes.set(id, [...(changes.get(id) ?? []), change]);
export const forget = (id: string, change: Change) => void changes.set(id, (changes.get(id) ?? []).filter((c) => c !== change));
/** The last one, unless another program changed the same buttons since. */
export function lastChange(id: string, { profiles }: EliteProfiles): Change | null {
  const last = changes.get(id)?.at(-1);
  return last && same(profiles[last.profile].buttons, last.after) ? last : null;
}
