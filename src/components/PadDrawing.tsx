import { memo, type ReactNode } from "react";
import { L2, R2 } from "../lib/checkup.ts";
import { B, type Family, type Frame, type Point } from "../lib/pad.ts";

/** Where a curve starts, then its pieces: two handles and an end. */
type Half = [Point, ...[Point, Point, Point][]];

/** Controllers are drawn from the front in a 480 x 320 box. Only left halves are written; the right is mirrored. */
type Shape = {
  /** From the top middle, around the left side, to the bottom middle. */
  body: Half;
  /** A dark middle in a light controller. What's outside the body isn't drawn. */
  middle?: Half;
  /** Both go on behind the body, so they always meet it. The button covers the bottom of the trigger. */
  trigger: string;
  shoulder: string;
  /** What's seen of the trigger, down to where it meets the body on the outside. */
  pull: [top: number, bottom: number];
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
  body: [
    [240, 46],
    [[214, 46], [186, 46], [160, 46]],
    [[150, 40], [102, 37], [84, 54]],
    [[56, 84], [20, 190], [14, 248]],
    [[10, 290], [30, 314], [56, 310]],
    [[86, 304], [100, 262], [120, 234]],
    [[127, 224], [134, 221], [141, 224]],
    [[156, 240], [188, 241], [204, 224]],
    [[210, 218], [228, 218], [240, 218]],
  ],
  trigger: "M82 66C82 46 87 16 102 10C116 5 134 6 141 14C148 24 151 44 153 64Z",
  shoulder: "M74 76C77 50 86 35 103 32C119 29 138 29 147 35C154 41 157 52 158 66Z",
  pull: [6, 48],
  leftStick: [170, 192],
  rightStick: [310, 192],
  dpad: [108, 122],
  face: [372, 122],
  select: [151, 72],
  start: [329, 72],
  home: [240, 194],
  touchpad: { x: 168, y: 52, w: 144, h: 86 },
};

const DUALSENSE: Shape = {
  body: [
    [240, 44],
    [[214, 44], [190, 44], [166, 44]],
    [[150, 38], [102, 35], [84, 52]],
    [[50, 86], [14, 186], [12, 254]],
    [[11, 298], [38, 318], [62, 304]],
    [[90, 288], [104, 244], [134, 230]],
    [[160, 219], [200, 224], [240, 224]],
  ],
  middle: [
    [240, 146],
    [[214, 146], [190, 146], [170, 145]],
    [[142, 146], [128, 168], [121, 196]],
    [[114, 224], [98, 264], [70, 304]],
    [[110, 330], [200, 330], [240, 330]],
  ],
  trigger: "M80 66C80 44 84 14 100 8C115 3 136 4 143 12C151 22 154 42 156 62Z",
  shoulder: "M72 76C75 48 85 34 103 31C120 28 141 28 150 34C157 40 161 50 162 62Z",
  pull: [4, 47],
  leftStick: [172, 186],
  rightStick: [308, 186],
  dpad: [106, 122],
  face: [374, 122],
  select: [146, 72],
  start: [334, 72],
  home: [240, 178],
  touchpad: { x: 168, y: 49, w: 144, h: 90 },
  mute: [240, 203],
};

/** Offset sticks: Xbox and most 8BitDo controllers. */
const OFFSET: Shape = {
  body: [
    [240, 54],
    [[214, 54], [200, 44], [168, 42]],
    [[124, 38], [96, 48], [78, 80]],
    [[48, 130], [16, 206], [16, 260]],
    [[16, 304], [44, 318], [70, 298]],
    [[96, 278], [112, 246], [150, 240]],
    [[180, 236], [210, 238], [240, 238]],
  ],
  trigger: "M98 70C99 42 104 13 121 7C136 2 154 4 161 13C169 24 173 42 175 60Z",
  shoulder: "M72 96C84 56 106 35 146 31C176 28 201 33 217 46L218 66Z",
  pull: [3, 54],
  leftStick: [114, 122],
  rightStick: [302, 190],
  dpad: [178, 190],
  face: [366, 122],
  select: [208, 122],
  start: [272, 122],
  home: [240, 84],
};

const SWITCH: Shape = { ...OFFSET, select: [196, 92], start: [284, 92], home: [268, 124] };

export function shapeOf(family: Family): Shape {
  return family === "ds4" ? DS4 : family === "dualsense" ? DUALSENSE : family === "switch" ? SWITCH : OFFSET;
}

const MIRROR = "translate(480 0) scale(-1 1)";

/** Both halves as one path: down the left side, and back up the right. */
function whole([start, ...pieces]: Half): string {
  const ends = [start, ...pieces.map((p) => p[2])];
  const flip = ([x, y]: Point): Point => [480 - x, y];
  const back = pieces.map(([a, b], i) => [flip(b), flip(a), flip(ends[i])]).reverse();
  return `M${start}${[...pieces, ...back].map((p) => `C${p.join(" ")}`).join("")}Z`;
}

const circle = (r: number) => `M${-r} 0A${r} ${r} 0 1 1 ${r} 0A${r} ${r} 0 1 1 ${-r} 0Z`;
const box = (w: number, h: number, r: number) =>
  `M${r - w / 2} ${-h / 2}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z`;

/** One arm of the D-pad, turned by quarters, so that light still comes from above. Sony's has four loose ones. */
function arm(quarters: number, loose: boolean): string {
  const turn = ([x, y]: Point): Point => {
    for (let i = 0; i < quarters; i++) [x, y] = [-y, x];
    return [x, y];
  };
  const [w, top, shoulder, tip] = loose ? [10.5, 35, 16, 5] : [11, 34, 11, 0];
  const p = ([[-w, -shoulder], [-w, 3 - top], [-w, -top], [3 - w, -top], [w - 3, -top], [w, -top], [w, 3 - top], [w, -shoulder], [0, -tip]] as Point[]).map(turn);
  return `M${p[0]}L${p[1]}Q${p[2]} ${p[3]}L${p[4]}Q${p[5]} ${p[6]}L${p[7]}L${p[8]}Z`;
}

/** The colors come from `tokens.css`, once for dark plastic and once for light. */
function Paints({ of }: { of: "black" | "white" }) {
  return (
    <defs className={`pad-${of}`}>
      {(["shell", "part", "on"] as const).map((what) => (
        <linearGradient key={what} id={`${of}-${what}`} x2="0" y2="1">
          <stop className={`${what}-top`} />
          <stop className={`${what}-low`} offset="1" />
        </linearGradient>
      ))}
      <linearGradient id={`${of}-rim`} x2="0" y2="1">
        <stop className="rim" />
        <stop className="rim none" offset="0.6" />
      </linearGradient>
      <radialGradient id={`${of}-bulge`}>
        <stop className="bulge" />
        <stop className="bulge none" offset="1" />
      </radialGradient>
      <linearGradient id={`${of}-dish`} x2="0" y2="1">
        <stop className="dish-top" />
        <stop className="dish-low" offset="1" />
      </linearGradient>
    </defs>
  );
}

type State = "" | "on" | "todo";

/** Something that sticks out of the body. It goes in when pressed. */
function Part({ d, at = [0, 0], state, children }: { d: string; at?: Point; state: State; children?: ReactNode }) {
  return (
    <g transform={`translate(${at[0]} ${at[1]})`}>
      <path className="pad-under" d={d} />
      <g className={`pad-part ${state}`}>
        <path className="pad-face" d={d} />
        <path className="pad-rim" d={d} />
        {children}
      </g>
    </g>
  );
}

const LETTERS = { south: "A", east: "B", west: "X", north: "Y" };
const NINTENDO = { south: "B", east: "A", west: "Y", north: "X" };
const SIGNS = {
  south: "M-5 -5l10 10m0 -10l-10 10",
  east: "M-6 0a6 6 0 1 0 12 0a6 6 0 1 0 -12 0",
  west: "M-5 -5h10v10h-10z",
  north: "M0 -6.5l6.5 10.5h-13z",
};

function Sign({ family, kind }: { family: Family; kind: keyof typeof SIGNS }) {
  if (family === "ds4" || family === "dualsense") return <path className={`pad-symbol ${family}-${kind}`} d={SIGNS[kind]} />;
  return <text className={`pad-letter ${family}-${kind}`} y="5.5">{(family === "switch" ? NINTENDO : LETTERS)[kind]}</text>;
}

function Stick({ at, value: [x, y], state }: { at: Point; value: Point; state: State }) {
  return (
    <g transform={`translate(${at[0]} ${at[1]})`}>
      <circle className="pad-collar" r={37} />
      <circle className="pad-well" r={32} />
      <ellipse className="pad-cast" cx={x * 7} cy={y * 7 + 6} rx={25} ry={25} />
      <g transform={`translate(${x * 10} ${y * 10})`}>
        <g className={`pad-stick ${state}`}>
          <circle className="pad-face" r={24} />
          <circle className="pad-rim" r={23} />
          <circle className="pad-cap" r={16.5} />
        </g>
      </g>
    </g>
  );
}

/** The trigger comes out from behind the shoulder button. It fills, and goes down, as it's pulled. */
function Trigger({ shape, value, shoulder, todo, flip }: { shape: Shape; value: number; shoulder: State; todo: boolean; flip?: boolean }) {
  const [top, bottom] = shape.pull;
  const id = flip ? "pull-r" : "pull-l";
  return (
    <g transform={flip ? MIRROR : undefined}>
      <g transform={`translate(0 ${value * 6})`}>
        <g className={todo ? "pad-part todo" : "pad-part"}>
          <path className="pad-face" d={shape.trigger} />
          <clipPath id={id}>
            <rect x="60" y={bottom - (bottom - top) * value} width="130" height={(bottom - top) * value} />
          </clipPath>
          <path className="pad-fill" clipPath={`url(#${id})`} d={shape.trigger} />
          <path className="pad-rim" d={shape.trigger} />
        </g>
      </g>
      <path className="pad-gap" d={shape.shoulder} />
      <g className={`pad-part ${shoulder}`}>
        <path className="pad-face" d={shape.shoulder} />
        <path className="pad-rim" d={shape.shoulder} />
      </g>
    </g>
  );
}

/** Wider lines in the same place make a soft edge, without a filter to work out for every frame. */
const soft = (className: string, d: string, widest: number, lines: number) =>
  Array.from({ length: lines }, (_, i) => <path key={i} className={className} d={d} strokeWidth={(widest * (i + 1)) / lines} />);

/** Nothing here moves. */
const Body = memo(function Body({ shape }: { shape: Shape }) {
  const body = whole(shape.body);
  return (
    <g>
      <clipPath id="pad-body"><path d={body} /></clipPath>
      <path className="pad-shell" d={body} />
      <g clipPath="url(#pad-body)">
        {[undefined, MIRROR].map((side) => (
          <g key={side ?? "left"} transform={side}>
            <ellipse className="pad-bulge" cx="62" cy="214" rx="38" ry="104" transform="rotate(17 62 214)" />
            <ellipse className="pad-bulge" cx="122" cy="62" rx="84" ry="34" />
          </g>
        ))}
        {shape.middle && <path className="pad-middle" d={whole(shape.middle)} />}
        {soft("pad-edge", body, 38, 12)}
        <path className="pad-shell-rim" d={body} />
      </g>
    </g>
  );
});

const Shadow = memo(function Shadow({ shape }: { shape: Shape }) {
  return <g transform="translate(0 9)">{soft("pad-shadow", whole(shape.body), 28, 12)}</g>;
});

const ARROWS = ["up", "right", "down", "left"] as const;
const FACE = [["north", 0, -27], ["east", 27, 0], ["south", 0, 27], ["west", -27, 0]] as const;

/** `todo` outlines what the checkup is still waiting for. */
export function PadDrawing({ family, frame, todo = 0 }: { family: Family; frame: Frame | null; todo?: number }) {
  const shape = shapeOf(family);
  const state = (bit: number): State => ((frame?.buttons ?? 0) & bit ? "on" : todo & bit ? "todo" : "");
  const { touchpad: pad, face, dpad } = shape;
  const sony = family === "ds4" || family === "dualsense";
  const small = box(10, 18, 5);

  return (
    <g className={family === "dualsense" ? "pad-white" : "pad-black"}>
      <Paints of="black" />
      <Paints of="white" />
      <Shadow shape={shape} />
      <g className={family === "dualsense" ? "pad-black" : undefined}>
        <Trigger shape={shape} value={frame?.l2 ?? 0} shoulder={state(B.l1)} todo={(todo & L2) !== 0} />
        <Trigger shape={shape} value={frame?.r2 ?? 0} shoulder={state(B.r1)} todo={(todo & R2) !== 0} flip />
      </g>
      <Body shape={shape} />

      {pad && (
        <g>
          <Part d={box(pad.w, pad.h, 9)} at={[pad.x + pad.w / 2, pad.y + pad.h / 2]} state={state(B.touchpad)} />
          {/* Light from a window, across the corner. */}
          <path className="pad-gloss" d={`M${pad.x + 10} ${pad.y + 3}H${pad.x + pad.w * 0.62}L${pad.x + pad.w * 0.36} ${pad.y + pad.h - 3}H${pad.x + 10}Q${pad.x + 3} ${pad.y + pad.h - 3} ${pad.x + 3} ${pad.y + pad.h - 10}V${pad.y + 10}Q${pad.x + 3} ${pad.y + 3} ${pad.x + 10} ${pad.y + 3}Z`} />
          {frame?.touches.map(([x, y], i) => (
            <circle key={i} className="pad-finger" cx={pad.x + 7 + x * (pad.w - 14)} cy={pad.y + 7 + y * (pad.h - 14)} r="6" />
          ))}
        </g>
      )}

      <circle className="pad-dish" cx={dpad[0]} cy={dpad[1]} r={sony ? 45 : 41} />
      {sony && <circle className="pad-dish" cx={face[0]} cy={face[1]} r={47} />}
      {ARROWS.map((key, i) => <Part key={key} d={arm(i, sony)} at={dpad} state={state(B[key])} />)}
      {FACE.map(([key, dx, dy]) => (
        <Part key={key} d={circle(14)} at={[face[0] + dx, face[1] + dy]} state={state(B[key])}>
          <Sign family={family} kind={key} />
        </Part>
      ))}

      <Part d={small} at={shape.select} state={state(B.select)} />
      <Part d={small} at={shape.start} state={state(B.start)} />
      <g className="pad-black">
        <Part d={circle(family === "xbox" ? 13 : 10)} at={shape.home} state={state(B.home)} />
        {shape.mute && <Part d={box(22, 7, 3.5)} at={shape.mute} state={state(B.mute)} />}
        <Stick at={shape.leftStick} value={frame?.left ?? [0, 0]} state={state(B.l3)} />
        <Stick at={shape.rightStick} value={frame?.right ?? [0, 0]} state={state(B.r3)} />
      </g>
    </g>
  );
}
