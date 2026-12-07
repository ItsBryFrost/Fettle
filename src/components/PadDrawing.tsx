import { L2, R2 } from "../lib/checkup.ts";
import { B, type Family, type Frame, type Point } from "../lib/pad.ts";

/** Controllers are drawn from above in a 480 x 320 box. Only left halves are written; the right is mirrored. */
type Shape = {
  /** From the top middle, around the left side, to the bottom middle. */
  half: string;
  leftStick: Point;
  rightStick: Point;
  dpad: Point;
  face: Point;
  /** Centers of the two small buttons and of the home button. */
  select: Point;
  start: Point;
  home: Point;
  touchpad?: { x: number; y: number; w: number; h: number };
  mute?: Point;
};

const DS4: Shape = {
  half: "M240 50H158C150 42 92 40 78 60C52 98 22 196 18 252C16 292 34 314 62 308C94 300 106 250 130 226A48 48 0 0 0 208 220H240",
  leftStick: [170, 192],
  rightStick: [310, 192],
  dpad: [106, 124],
  face: [374, 124],
  select: [150, 78],
  start: [330, 78],
  home: [240, 196],
  touchpad: { x: 166, y: 52, w: 148, h: 88 },
};

const DUALSENSE: Shape = {
  half: "M240 46H160C140 40 98 40 80 60C50 98 16 190 14 256C14 300 40 318 66 304C92 290 108 246 136 232C160 222 200 226 240 226",
  leftStick: [172, 186],
  rightStick: [308, 186],
  dpad: [104, 124],
  face: [376, 124],
  select: [146, 76],
  start: [334, 76],
  home: [240, 182],
  touchpad: { x: 164, y: 48, w: 152, h: 94 },
  mute: [240, 206],
};

/** Offset sticks: Xbox, Nintendo and most 8BitDo controllers. */
const OFFSET: Shape = {
  half: "M240 52C200 52 190 44 160 44C118 42 92 50 76 80C46 130 18 208 18 262C18 304 46 318 72 298C98 278 116 246 150 240C180 236 210 238 240 238",
  leftStick: [114, 122],
  rightStick: [302, 190],
  dpad: [178, 190],
  face: [366, 122],
  select: [208, 122],
  start: [272, 122],
  home: [240, 82],
};

export function shapeOf(family: Family): Shape {
  return family === "ds4" ? DS4 : family === "dualsense" ? DUALSENSE : OFFSET;
}

const STICK_R = 33;

function Symbol({ family, at, kind }: { family: Family; at: Point; kind: "south" | "east" | "west" | "north" }) {
  const [x, y] = at;
  if (family === "ds4" || family === "dualsense") {
    const d = {
      south: `M${x - 5} ${y - 5}l10 10m0 -10l-10 10`,
      east: `M${x - 6} ${y}a6 6 0 1 0 12 0a6 6 0 1 0 -12 0`,
      west: `M${x - 5} ${y - 5}h10v10h-10z`,
      north: `M${x} ${y - 6}l6 10h-12z`,
    }[kind];
    return <path className="pad-symbol" d={d} />;
  }
  const letters = family === "switch"
    ? { south: "B", east: "A", west: "Y", north: "X" }
    : { south: "A", east: "B", west: "X", north: "Y" };
  return <text className="pad-letter" x={x} y={y + 5}>{letters[kind]}</text>;
}

function Stick({ at, value, pressed, todo }: { at: Point; value: Point; pressed: boolean; todo: boolean }) {
  return (
    <g>
      <circle className="pad-well" cx={at[0]} cy={at[1]} r={STICK_R} />
      <g transform={`translate(${at[0] + value[0] * 10} ${at[1] + value[1] * 10})`}>
        <circle className="pad-stick" r={24} />
        <circle className={pressed ? "pad-cap on" : todo ? "pad-cap todo" : "pad-cap"} r={16} />
      </g>
    </g>
  );
}

/** Seen from above, the trigger sticks out behind the shoulder button. It fills as it's pulled. */
function Trigger({ value, shoulder, todo, flip }: { value: number; shoulder: string; todo: boolean; flip?: boolean }) {
  const height = 29;
  return (
    <g transform={flip ? "translate(480 0) scale(-1 1)" : undefined}>
      <path className={todo ? "pad-part todo" : "pad-part"} d="M78 38L88 17Q92 9 102 9H132Q142 9 145 17L153 38Z" />
      <clipPath id={flip ? "pull-r" : "pull-l"}>
        <rect x="77" y={38 - height * value} width="76" height={height * value} />
      </clipPath>
      <path className="pad-fill" clipPath={`url(#pull-${flip ? "r" : "l"})`} d="M78 38L88 17Q92 9 102 9H132Q142 9 145 17L153 38Z" />
      <path className={shoulder} d="M74 56Q78 36 100 36H134Q152 36 156 52Z" />
    </g>
  );
}

const ARROWS: [keyof typeof B, number][] = [["up", 0], ["right", 90], ["down", 180], ["left", 270]];

/** `todo` outlines what the checkup is still waiting for. */
export function PadDrawing({ family, frame, todo = 0 }: { family: Family; frame: Frame | null; todo?: number }) {
  const shape = shapeOf(family);
  const down = (bit: number) => ((frame?.buttons ?? 0) & bit) !== 0;
  const on = (bit: number) => (down(bit) ? "pad-part on" : todo & bit ? "pad-part todo" : "pad-part");
  const { touchpad: pad, face, dpad } = shape;
  const buttons = [
    ["north", 0, -27], ["east", 27, 0], ["south", 0, 27], ["west", -27, 0],
  ] as const;

  return (
    <g>
      <Trigger value={frame?.l2 ?? 0} shoulder={on(B.l1)} todo={(todo & L2) !== 0} />
      <Trigger value={frame?.r2 ?? 0} shoulder={on(B.r1)} todo={(todo & R2) !== 0} flip />
      <path className="pad-shell" d={shape.half} />
      <path className="pad-shell" d={shape.half} transform="translate(480 0) scale(-1 1)" />

      {pad && (
        <g>
          <rect className={on(B.touchpad)} x={pad.x} y={pad.y} width={pad.w} height={pad.h} rx="8" />
          {frame?.touches.map(([x, y], i) => (
            <circle key={i} className="pad-finger" cx={pad.x + 7 + x * (pad.w - 14)} cy={pad.y + 7 + y * (pad.h - 14)} r="6" />
          ))}
        </g>
      )}

      {ARROWS.map(([key, angle]) => (
        <path
          key={key}
          className={on(B[key])}
          d="M-10 -36Q-10 -38 -8 -38H8Q10 -38 10 -36V-16L0 -6L-10 -16Z"
          transform={`translate(${dpad[0]} ${dpad[1]}) rotate(${angle}) scale(.88)`}
        />
      ))}

      {buttons.map(([key, dx, dy]) => {
        const at: Point = [face[0] + dx, face[1] + dy];
        return (
          <g key={key} className={down(B[key]) ? "on" : undefined}>
            <circle className={on(B[key])} cx={at[0]} cy={at[1]} r="14" />
            <Symbol family={family} at={at} kind={key} />
          </g>
        );
      })}

      <rect className={on(B.select)} x={shape.select[0] - 5} y={shape.select[1] - 9} width="10" height="18" rx="5" />
      <rect className={on(B.start)} x={shape.start[0] - 5} y={shape.start[1] - 9} width="10" height="18" rx="5" />
      <circle className={on(B.home)} cx={shape.home[0]} cy={shape.home[1]} r="10" />
      {shape.mute && <rect className={on(B.mute)} x={shape.mute[0] - 11} y={shape.mute[1] - 3} width="22" height="6" rx="3" />}

      <Stick at={shape.leftStick} value={frame?.left ?? [0, 0]} pressed={down(B.l3)} todo={(todo & B.l3) !== 0} />
      <Stick at={shape.rightStick} value={frame?.right ?? [0, 0]} pressed={down(B.r3)} todo={(todo & B.r3) !== 0} />
    </g>
  );
}
