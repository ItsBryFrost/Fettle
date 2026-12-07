import { percent, signed } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { isOff, toHex, type Light } from "../lib/light.ts";
import { reachPath, type Family, type Frame, type Point, type Reach } from "../lib/pad.ts";
import { PadDrawing, shapeOf } from "./PadDrawing.tsx";

/** Where things lie on the mat, in the drawing's own units. */
const PAD: Point = [200, 14];
const DIAL_R = 100;
const DIALS: { left: Point; right: Point } = { left: [262, 470], right: [618, 470] };

type Props = {
  family: Family;
  name: string;
  frame: Frame | null;
  /** Without dials, only the controller is drawn. */
  dials?: { left: Reach; right: Reach; leftMarks?: Point[]; rightMarks?: Point[] };
  todo?: number;
  /** The color of its light, where that's known. */
  light?: Light | null;
};

/** The controller on the mat, moving live, with a large drawing of each stick. */
export function Scene({ family, name, frame, dials, todo, light }: Props) {
  const shape = shapeOf(family);
  return (
    <svg className="scene" viewBox={dials ? "0 0 880 590" : "0 0 880 350"} role="img" aria-label={t("bench.picture", { name })}>
      <g transform={`translate(${PAD[0]} ${PAD[1]})`}>
        {light && !isOff(light.color) && family === "ds4" && <Glow light={light} />}
        <PadDrawing family={family} frame={frame} todo={todo} />
        {light && (family === "ds4" ? <LightBar light={light} /> : <LightStrips light={light} />)}
      </g>
      {dials && (
        <>
          <Dial side="left" stick={shape.leftStick} value={frame?.left} reach={dials.left} marks={dials.leftMarks} />
          <Dial side="right" stick={shape.rightStick} value={frame?.right} reach={dials.right} marks={dials.rightMarks} />
        </>
      )}
    </svg>
  );
}

/** The light shines away from the player, onto the mat behind the controller. */
function Glow({ light }: { light: Light }) {
  const color = toHex(light.color);
  return (
    <g opacity={0.25 + (0.75 * light.brightness) / 100}>
      <radialGradient id="glow">
        <stop offset="0" stopColor={color} stopOpacity="0.95" />
        <stop offset="0.45" stopColor={color} stopOpacity="0.45" />
        <stop offset="1" stopColor={color} stopOpacity="0" />
      </radialGradient>
      <ellipse cx="240" cy="48" rx="250" ry="62" fill="url(#glow)" />
    </g>
  );
}

/** A DualSense shines from both edges of its touchpad, over its own shell. */
function LightStrips({ light }: { light: Light }) {
  const color = toHex(light.color);
  const strong = 0.35 + (0.65 * light.brightness) / 100;
  return (
    <g>
      <radialGradient id="shine">
        <stop offset="0" stopColor={color} stopOpacity="0.7" />
        <stop offset="1" stopColor={color} stopOpacity="0" />
      </radialGradient>
      {[158, 322].map((x) => (
        <g key={x}>
          {!isOff(light.color) && <ellipse cx={x} cy="95" rx="24" ry="62" fill="url(#shine)" opacity={strong} pointerEvents="none" />}
          <rect className="lightbar" x={x - 4} y="52" width="8" height="86" rx="4" />
          {!isOff(light.color) && <rect x={x - 3} y="53" width="6" height="84" rx="3" fill={color} opacity={strong} />}
        </g>
      ))}
    </g>
  );
}

function LightBar({ light }: { light: Light }) {
  const off = isOff(light.color);
  return (
    <g>
      <rect className="lightbar" x="186" y="43" width="108" height="12" rx="4" />
      {!off && <rect x="187" y="44" width="106" height="10" rx="3" fill={toHex(light.color)} opacity={0.35 + (0.65 * light.brightness) / 100} />}
    </g>
  );
}

type DialProps = { side: "left" | "right"; stick: Point; value?: Point; reach: Reach; marks?: Point[] };

/** A stick, enlarged: where it is, how far from the center, and the edge it has reached. */
function Dial({ side, stick, value, reach, marks = [] }: DialProps) {
  const [cx, cy] = DIALS[side];
  const [x, y] = value ?? [0, 0];
  const from: Point = [PAD[0] + stick[0], PAD[1] + stick[1] + 33];
  // The numbers go on the outer side, so both dials sit under the controller.
  const textX = side === "left" ? -DIAL_R - 22 : DIAL_R + 22;
  return (
    <g>
      <path className="leader" d={`M${from[0]} ${from[1]}V${cy - DIAL_R - 24}L${cx} ${cy - DIAL_R}`} />
      <circle className="leader-dot" cx={from[0]} cy={from[1]} r="3.5" />
      <g transform={`translate(${cx} ${cy})`}>
        <circle className="dial" r={DIAL_R} />
        {[0.25, 0.5, 0.75].map((r) => <circle key={r} className="dial-line" r={r * DIAL_R} />)}
        <path className="dial-line" d={`M${-DIAL_R} 0H${DIAL_R}M0 ${-DIAL_R}V${DIAL_R}`} />
        <path className="reach" d={reachPath(reach, DIAL_R)} />
        {value && (
          <>
            <path className="needle" d={`M0 0L${x * DIAL_R} ${y * DIAL_R}`} />
            <circle className="dot" cx={x * DIAL_R} cy={y * DIAL_R} r="6" />
          </>
        )}
        {marks.map((m, i) => <circle key={i} className="settled" cx={m[0] * DIAL_R} cy={m[1] * DIAL_R} r="4" />)}
        <g className="readout" textAnchor={side === "left" ? "end" : "start"}>
          <text className="readout-name" x={textX} y="-34">{t(`bench.${side}`)}</text>
          {value && (
            <>
              <text className="readout-big" x={textX} y="0">{percent(Math.hypot(x, y), 1)}</text>
              <text x={textX} y="20">{t("bench.fromCenter")}</text>
              <text x={textX} y="46">{t("bench.across")} {signed(x)}</text>
              <text x={textX} y="66">{t("bench.upDown")} {signed(-y)}</text>
            </>
          )}
        </g>
      </g>
    </g>
  );
}
