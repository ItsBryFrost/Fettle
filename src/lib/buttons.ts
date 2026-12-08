import { t } from "./i18n.ts";
import type { StringKey } from "./strings.ts";

/** Each button with what it does unless it's changed. A name that isn't a phrase is the same in every language. */
export const BUTTONS: { name: string | { text: StringKey }; does: number; fixed?: true; extra?: true }[] = [
  { name: "B", does: 0x1000 },
  { name: "A", does: 0x2000 },
  { name: "Y", does: 0x20 },
  { name: "X", does: 0x10 },
  { name: "LB", does: 0x400 },
  { name: "RB", does: 0x800 },
  { name: "LT", does: 0x4000 },
  { name: "RT", does: 0x8000 },
  { name: { text: "button.l3" }, does: 0x2 },
  { name: { text: "button.r3" }, does: 0x4 },
  { name: "View", does: 0x8 },
  { name: "Menu", does: 0x1 },
  // 8BitDo's program doesn't change these two either.
  { name: "Share", does: 0x10000, fixed: true },
  { name: "Home", does: 0x20000, fixed: true },
  { name: { text: "button.up" }, does: 0x200 },
  { name: { text: "button.down" }, does: 0x100 },
  { name: { text: "button.left" }, does: 0x80 },
  { name: { text: "button.right" }, does: 0x40 },
  // 8BitDo's program shows these from behind, so there the right ones are on the left.
  { name: { text: "pads.paddleRight" }, does: 0, extra: true },
  { name: { text: "pads.paddleLeft" }, does: 0, extra: true },
  { name: "L4", does: 0, extra: true },
  { name: "R4", does: 0, extra: true },
];

export const nameOfButton = (i: number) => {
  const { name } = BUTTONS[i];
  return typeof name === "string" ? name : t(name.text);
};

/** The order people look for them in. */
export const ORDER = [20, 21, 19, 18, 1, 0, 3, 2, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15, 16, 17];
