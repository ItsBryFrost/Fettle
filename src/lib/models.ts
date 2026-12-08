import type { Controller, Point } from "./pad.ts";

/** The 3D controllers in `public/models`, made by `scripts/models.mjs`. All are shared as CC BY 4.0, which asks for the maker's name. */
export const MODELS = {
  ds4: { title: "DualShock 4", by: "RoohianMax", id: "dualshock-4-afe2c6ba51c44d6295e5fd8d4cd64106" },
  dualsense: { title: "Dualsense", by: "Chizuko V", id: "dualsense-98bcc300aba0450a83f7a044f616b544" },
  xbox: { title: "Xbox Inalambric Controller (White)", by: "DogexorRexUwU", id: "xbox-inalambric-controller-white-f18a70fc10414ef5a39b55de68f12823" },
  elite: { title: "Xbox Elite Controller", by: "Rusfort", id: "xbox-elite-controller-32aad0ff25f7446b8afe649ea3cc9e43" },
  switch: { title: "Nintendo Switch Pro Controller", by: "lucasmunillaclavero", id: "nintendo-switch-pro-controller-7b739b6bde5445e3ba4b861ed84fdfdf" },
  eightbitdo: { title: "8BitDo Controller", by: "neowise_cg", id: "8bitdo-controller-0a96b19ad1dc4dc98aa6eaaf19bc7784" },
  generic: { title: "Game Controller", by: "Tidominer", id: "game-controller-9887e6b0bf8e4edabbc3ed9e24aae2c1" },
} as const;

export type Model = keyof typeof MODELS;

/** The size of the picture in 3D, in the units of `Scene.tsx`. */
export const VIEW = { width: 620, height: 400 };

/** Degrees. Tilted a little at first, so the triggers can be seen. */
export type Turn = { yaw: number; pitch: number };
export const FRONT: Turn = { yaw: 0, pitch: 36 };
/** For when the triggers are what matters. */
export const TRIGGERS: Turn = { yaw: 0, pitch: 66 };

/** For the paddles. */
export const BACK: Turn = { yaw: 180, pitch: -10 };

/** Where the sticks are in the picture. `null` when they're on the other side. */
export type Sticks = { left: Point; right: Point } | null;

export function modelOf({ family, name, known }: Pick<Controller, "family" | "name" | "known">): Model {
  if (!known || family === "other") return "generic";
  if (family === "xbox") return name?.startsWith("Xbox Elite") ? "elite" : "xbox";
  // Over Bluetooth, one from 8BitDo acts like one of Nintendo's.
  if (name?.startsWith("8BitDo")) return "eightbitdo";
  return family;
}
