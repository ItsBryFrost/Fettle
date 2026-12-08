/** What a controller is and where its parts are right now, as sent by `src-tauri/src/bench.rs`. */

export type Family = "ds4" | "dualsense" | "xbox" | "switch" | "eightbitdo" | "other";
export type Point = [number, number];

export type Controller = {
  id: string;
  unit: string;
  family: Family;
  name: string | null;
  /** `false`: a brand Fettle doesn't know, maybe in Xbox mode. */
  known: boolean;
  connection: "cable" | "bluetooth" | "wireless";
  status: "live" | "recognized" | "blocked";
  /** Fettle can make it rumble. */
  rumbles: boolean;
};

export type Frame = {
  id: string;
  left: Point;
  right: Point;
  l2: number;
  r2: number;
  buttons: number;
  battery: { percent: number; charging: boolean } | null;
  touches: Point[];
  leftTrail: Point[];
  rightTrail: Point[];
  /** Every button that was down since the last frame. */
  pressed: number;
  rate: number | null;
};

/** The same bits as `button` in `src-tauri/src/report.rs`. */
export const B = {
  south: 1,
  east: 1 << 1,
  west: 1 << 2,
  north: 1 << 3,
  up: 1 << 4,
  down: 1 << 5,
  left: 1 << 6,
  right: 1 << 7,
  l1: 1 << 8,
  r1: 1 << 9,
  l3: 1 << 10,
  r3: 1 << 11,
  select: 1 << 12,
  start: 1 << 13,
  home: 1 << 14,
  touchpad: 1 << 15,
  mute: 1 << 16,
  // On the back of an Xbox Elite Series 2. Left and right are the player's.
  paddleUpperRight: 1 << 17,
  paddleLowerRight: 1 << 18,
  paddleUpperLeft: 1 << 19,
  paddleLowerLeft: 1 << 20,
} as const;

/** How far a stick has reached in each direction, as slices of a circle. */
export const SLICES = 72;
export type Reach = number[];

export const noReach = (): Reach => new Array(SLICES).fill(0);

/** Adds stick positions. Returns the same list when nothing got further, so nothing is redrawn. */
export function extendReach(reach: Reach, points: Point[]): Reach {
  let next = reach;
  for (const [x, y] of points) {
    const far = Math.hypot(x, y);
    // Near the middle the direction means nothing, and a resting stick shouldn't draw.
    if (far < 0.3) continue;
    const slice = Math.round(((Math.atan2(y, x) / (2 * Math.PI)) * SLICES + SLICES) % SLICES) % SLICES;
    if (far > next[slice]) {
      if (next === reach) next = [...reach];
      next[slice] = far;
    }
  }
  return next;
}

/** The drawn reach as an SVG path around 0,0. Directions not visited yet leave a gap. */
export function reachPath(reach: Reach, radius: number): string {
  const at = (i: number) => {
    const angle = ((i % SLICES) / SLICES) * 2 * Math.PI;
    const r = reach[i % SLICES] * radius;
    return `${(Math.cos(angle) * r).toFixed(1)} ${(Math.sin(angle) * r).toFixed(1)}`;
  };
  let path = "";
  for (let i = 0; i < SLICES; i++) {
    if (reach[i] && reach[(i + 1) % SLICES]) path += `M${at(i)}L${at(i + 1)}`;
  }
  return path;
}
