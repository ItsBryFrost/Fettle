/** A controller's light, as `src-tauri/src/lights.rs` takes it. All zero is off. */
export type Light = { color: [number, number, number]; brightness: number };

/** How a DualSense trigger feels. `start` is in tenths of the way down, `strength` 1 to 8. */
export const FEELS = ["normal", "firm", "click", "buzz"] as const;
export type Trigger = { feel: (typeof FEELS)[number]; start: number; strength: number };
/** Left and right. */
export type Triggers = [Trigger, Trigger];
export const NORMAL: Trigger = { feel: "normal", start: 3, strength: 6 };

/** What's set in a controller. `sound` is how strongly the PC's sound is felt, in percent. Kept ones are set again each time it connects. */
export type Profile = { unit: string; light: Light | null; triggers: Triggers | null; sound: number | null };
export const NOTHING = { light: null, triggers: null, sound: null };

/**
 * What was set in each connected controller, by its id. It stays set while other pages are open, kept or
 * not, and the controller can't be asked. Unplugging forgets it.
 */
const setNow = new Map<string, Profile>();
export const remember = (id: string, profile: Profile) => void setNow.set(id, profile);
export const remembered = (id: string) => setNow.get(id) ?? null;
export function forgetOthers(connected: { id: string }[]) {
  for (const id of setNow.keys()) if (!connected.some((c) => c.id === id)) setNow.delete(id);
}

/** The rings of an 8BitDo Ultimate 2 Bluetooth, in the order of its Star button. As in `src-tauri/src/ultimate.rs`. */
export const RING_EFFECTS = ["tracing", "fire", "own", "off"] as const;
export type RingEffect = (typeof RING_EFFECTS)[number];
/** The colors of an effect. Own ones are 12 for each ring, clockwise from the top. `speed` is 1 to 15. */
export type RingColors =
  | { effect: "tracing"; color: Light["color"]; background: Light["color"] }
  | { effect: "fire"; color: Light["color"]; background: Light["color"]; speed: number }
  | { effect: "own"; colors: Light["color"][] };
/** `profile` is the one the controller is using. Without it, only the effect can be set. */
export type Ring = { effect: RingEffect; profile: { index: number; name: string; colors: RingColors[] } | null };

export const withColors = (ring: Ring, colors: RingColors): Ring =>
  ring.profile ? { ...ring, profile: { ...ring.profile, colors: ring.profile.colors.map((c) => (c.effect === colors.effect ? colors : c)) } } : ring;

/** Short ones for the fine haptics of a DualSense, as in `src-tauri/src/haptics.rs`. */
export const EFFECTS = ["heartbeat", "rain", "engine"] as const;

/** Colors for a lamp, not for the screen. Pure ones, because a lamp washes out the ones in between. */
export const COLORS = {
  red: [255, 0, 0],
  orange: [255, 70, 0],
  yellow: [255, 170, 0],
  green: [0, 255, 0],
  cyan: [0, 255, 255],
  blue: [0, 0, 255],
  purple: [120, 0, 255],
  pink: [255, 0, 120],
  white: [255, 255, 255],
  off: [0, 0, 0],
} as const satisfies Record<string, Light["color"]>;
export type ColorName = keyof typeof COLORS;
export const COLOR_NAMES = Object.keys(COLORS) as ColorName[];

export const nameOfColor = (color: Light["color"]) => COLOR_NAMES.find((n) => COLORS[n].every((c, i) => c === color[i])) ?? null;

export const toHex = (color: readonly number[]) => `#${color.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
export const fromHex = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Light["color"];

export const isOff = (color: readonly number[]) => color.every((c) => c === 0);

/**
 * Runs `send` for the newest value only. Dragging a slider makes values faster than a controller takes
 * them, and the last one always has to arrive.
 */
export function newestOnly<T>(send: (value: T) => Promise<void>, failed: (e: unknown) => void) {
  let next: { value: T } | null = null;
  let busy = false;
  const run = async () => {
    busy = true;
    while (next) {
      const { value }: { value: T } = next;
      next = null;
      try {
        await send(value);
      } catch (e) {
        // If a newer one is waiting, that one decides.
        if (!next) failed(e);
      }
    }
    busy = false;
  };
  return (value: T) => {
    next = { value };
    if (!busy) void run();
  };
}
