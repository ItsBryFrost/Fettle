import { useRef, useState } from "react";
import { percent } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { Frame } from "../lib/pad.ts";

const SECONDS = 6;
const W = 600;
const H = 200;

/** Like an oscilloscope: how far both sticks or triggers are, over the last seconds. */
export function Signal({ frame }: { frame: Frame | null }) {
  const [what, setWhat] = useState<"sticks" | "triggers">("sticks");
  const past = useRef<{ at: number; frame: Frame }[]>([]);
  const now = performance.now();
  if (frame && past.current.at(-1)?.frame !== frame) {
    past.current.push({ at: now, frame });
    while (past.current[0].at < now - SECONDS * 1000) past.current.shift();
  }
  const value = (f: Frame, side: "left" | "right") =>
    Math.min(1, what === "sticks" ? Math.hypot(...f[side]) : side === "left" ? f.l2 : f.r2);
  const line = (side: "left" | "right") =>
    past.current.map((p) => `${(W - ((now - p.at) / SECONDS / 1000) * W).toFixed(1)},${(H - value(p.frame, side) * H).toFixed(1)}`).join(" ");
  const legend = (side: "left" | "right") => (
    <span className={`signal-${side}`}>
      <i aria-hidden /> {t(`checkup.${side}`)} <b>{frame ? percent(value(frame, side)) : "–"}</b>
    </span>
  );
  return (
    <section className="panel signal">
      <div className="panel-head">
        <h2>{t("lab.signal")}</h2>
        {frame?.rate != null && <span className="data">{t("lab.perSecond", { n: frame.rate })}</span>}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        <path className="signal-grid" d={`${[0, 1, 2, 3, 4].map((i) => `M0 ${(i * H) / 4}H${W}`).join("")}${Array.from({ length: SECONDS + 1 }, (_, i) => `M${(i * W) / SECONDS} 0V${H}`).join("")}`} />
        <polyline className="signal-right" points={line("right")} />
        <polyline className="signal-left" points={line("left")} />
      </svg>
      <p className="small">{t("lab.axis", { n: SECONDS })}</p>
      <div className="signal-foot">
        {legend("left")}
        {legend("right")}
        <div className="feels" role="radiogroup" aria-label={t("lab.signal")}>
          {(["sticks", "triggers"] as const).map((w) => (
            <button key={w} role="radio" aria-checked={what === w} onClick={() => setWhat(w)}>{t(`lab.${w}`)}</button>
          ))}
        </div>
      </div>
    </section>
  );
}
