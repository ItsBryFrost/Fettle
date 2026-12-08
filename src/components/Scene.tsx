import { useCallback, useState } from "react";
import { nameOf, percent, signed } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { isOff, toHex, type Light } from "../lib/light.ts";
import { FRONT, modelOf, VIEW, type Sticks, type Turn } from "../lib/models.ts";
import { reachPath, type Controller, type Frame, type Point, type Reach } from "../lib/pad.ts";
import { Pad3D } from "./Pad3D.tsx";
import { PadDrawing, shapeOf } from "./PadDrawing.tsx";

/** Where things lie on the mat, in the drawing's own units. */
const PAD: Point = [200, 14];
const PAD_3D: Point = [130, -22];
const DIAL_R = 100;
const DIALS: { left: Point; right: Point } = { left: [262, 470], right: [618, 470] };

type Props = {
  controller: Controller;
  frame: Frame | null;
  /** Without dials, only the controller is drawn. */
  dials?: { left: Reach; right: Reach; leftMarks?: Point[]; rightMarks?: Point[] };
  todo?: number;
  /** The color of its light, where that's known. */
  light?: Light | null;
  /** How it lies at first. */
  start?: Turn;
};

/** The controller on the mat, moving live, with a large drawing of each stick. */
export function Scene({ controller, frame, dials, todo = 0, light = null, start = FRONT }: Props) {
  const { family } = controller;
  const [flat, setFlat] = useState(false);
  const [turned, setTurn] = useState<Turn | null>(null);
  const turn = turned ?? start;
  const [sticks, setSticks] = useState<Sticks>(null);
  const fail = useCallback(() => setFlat(true), []);
  const shape = shapeOf(family);
  const from = (side: "left" | "right"): Point | null => {
    if (flat) return [PAD[0] + shape[`${side}Stick`][0], PAD[1] + shape[`${side}Stick`][1] + 33];
    return sticks && [PAD_3D[0] + sticks[side][0], PAD_3D[1] + sticks[side][1] + 33];
  };
  return (
    <div className="scene">
      <svg viewBox={dials ? "0 0 880 590" : "0 0 880 370"} role="group" aria-label={t("bench.picture", { name: nameOf(controller) })}>
        {flat ? (
          // Without 3D graphics on this PC.
          <g transform={`translate(${PAD[0]} ${PAD[1]})`}>
            {light && !isOff(light.color) && family === "ds4" && <Glow light={light} />}
            <PadDrawing family={family} frame={frame} todo={todo} />
            {light && (family === "ds4" ? <LightBar light={light} /> : <LightStrips light={light} />)}
          </g>
        ) : (
          <>
            <radialGradient id="ground">
              <stop className="ground" />
              <stop className="ground none" offset="1" />
            </radialGradient>
            <ellipse cx="440" cy="216" rx="290" ry="150" fill="url(#ground)" />
            <foreignObject x={PAD_3D[0]} y={PAD_3D[1]} {...VIEW}>
              <Pad3D model={modelOf(controller)} turn={turn} onTurn={setTurn} onSticks={setSticks} onFail={fail} frame={frame} todo={todo} light={light} />
            </foreignObject>
          </>
        )}
        {dials && (
          <>
            <Dial side="left" from={from("left")} value={frame?.left} reach={dials.left} marks={dials.leftMarks} />
            <Dial side="right" from={from("right")} value={frame?.right} reach={dials.right} marks={dials.rightMarks} />
          </>
        )}
      </svg>
      {!flat && (!turned ? <p className="turn">{t("turn.hint")}</p> : <button className="btn btn-mat turn" onClick={() => setTurn(null)}>{t("turn.back")}</button>)}
    </div>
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
      {[163, 317].map((x) => (
        <g key={x}>
          {!isOff(light.color) && <ellipse cx={x} cy="94" rx="26" ry="62" fill="url(#shine)" opacity={strong} pointerEvents="none" />}
          <rect className="lightbar" x={x - 3.5} y="52" width="7" height="84" rx="3.5" />
          {!isOff(light.color) && <rect x={x - 2.5} y="53" width="5" height="82" rx="2.5" fill={color} opacity={strong} />}
        </g>
      ))}
    </g>
  );
}

function LightBar({ light }: { light: Light }) {
  const off = isOff(light.color);
  return (
    <g>
      <rect className="lightbar" x="180" y="46" width="120" height="9" rx="4" />
      {!off && <rect x="181" y="47" width="118" height="7" rx="3" fill={toHex(light.color)} opacity={0.35 + (0.65 * light.brightness) / 100} />}
    </g>
  );
}

type DialProps = { side: "left" | "right"; from: Point | null; value?: Point; reach: Reach; marks?: Point[] };

/** A stick, enlarged: where it is, how far from the center, and the edge it has reached. */
function Dial({ side, from, value, reach, marks = [] }: DialProps) {
  const [cx, cy] = DIALS[side];
  const [x, y] = value ?? [0, 0];
  // The numbers go on the outer side, so both dials sit under the controller.
  const textX = side === "left" ? -DIAL_R - 22 : DIAL_R + 22;
  return (
    <g>
      {from && (
        <>
          <path className="leader" d={`M${from[0]} ${from[1]}V${cy - DIAL_R - 24}L${cx} ${cy - DIAL_R}`} />
          <circle className="leader-dot" cx={from[0]} cy={from[1]} r="3.5" />
        </>
      )}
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
