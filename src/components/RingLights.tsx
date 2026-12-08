import { useEffect, useMemo, useRef, useState } from "react";
import { getRing, setRingColors, setRingEffect } from "../lib/api.ts";
import { t } from "../lib/i18n.ts";
import { COLORS, RING_EFFECTS, toHex, withColors, type Light, type Ring, type RingColors, type RingEffect } from "../lib/light.ts";
import type { Controller } from "../lib/pad.ts";
import { useToast } from "../lib/toasts.tsx";
import { ColorChoice } from "./ColorChoice.tsx";
import { Slider } from "./Slider.tsx";

/** Colors are written to the controller's memory, so this waits until the hand rests. */
const REST_MS = 400;

/** Asked again now and then, because the controller's own buttons change it too. */
export function useRing({ id, family }: Controller) {
  const toast = useToast();
  const [now, setNow] = useState<Ring | null>(null);
  const line = useMemo(() => {
    let changes = 0;
    /** Changes that the controller doesn't have yet. */
    let left = 0;
    let last = Promise.resolve();
    let resting: { timer: number; send: () => void } | null = null;
    const look = async () => {
      const before = changes;
      if (left) return;
      const ring = await getRing(id).catch(() => null);
      // Something picked meanwhile is newer. One missed answer doesn't take the choices away.
      if (before === changes) setNow((old) => ring ?? old);
    };
    const add = (send: () => Promise<void>) => {
      last = last.then(send).catch((e) => toast({ text: String(e), tone: "error" })).then(() => {
        left--;
        return look();
      });
    };
    const flush = () => {
      if (!resting) return;
      window.clearTimeout(resting.timer);
      resting.send();
      resting = null;
    };
    return {
      look,
      flush,
      effect(effect: RingEffect) {
        flush();
        changes++;
        left++;
        add(() => setRingEffect(id, effect));
      },
      colors(profile: number, colors: RingColors) {
        if (resting) {
          window.clearTimeout(resting.timer);
        } else {
          left++;
        }
        changes++;
        resting = { timer: window.setTimeout(flush, REST_MS), send: () => add(() => setRingColors(id, profile, colors)) };
      },
    };
  }, [id, toast]);
  useEffect(() => {
    if (family !== "eightbitdo") return;
    line.look();
    const timer = window.setInterval(() => !document.hidden && line.look(), 3000);
    return () => {
      window.clearInterval(timer);
      line.flush();
    };
  }, [family, line]);
  return {
    now,
    pickEffect(effect: RingEffect) {
      setNow((r) => r && { ...r, effect });
      line.effect(effect);
    },
    pickColors(colors: RingColors) {
      if (!now?.profile) return;
      setNow((r) => r && withColors(r, colors));
      line.colors(now.profile.index, colors);
    },
  };
}

export function RingLights({ ring, onEffect, onColors }: { ring: Ring; onEffect: (e: RingEffect) => void; onColors: (c: RingColors) => void }) {
  const colors = ring.profile?.colors.find((c) => c.effect === ring.effect);
  return (
    <>
      <div className="tag">
        <h2>{t("light.title")}</h2>
        <div className="feels ring" role="radiogroup" aria-label={t("light.title")}>
          {RING_EFFECTS.map((e) => (
            <button key={e} role="radio" aria-checked={ring.effect === e} onClick={() => onEffect(e)}>{t(`ring.${e}`)}</button>
          ))}
        </div>
        <p>{t(`ringText.${ring.effect}`)}</p>
        {colors?.effect === "own" && <Paint colors={colors.colors} onChange={(c) => onColors({ effect: "own", colors: c })} />}
        {colors && colors.effect !== "own" && <TwoColors key={colors.effect} value={colors} onChange={onColors} />}
      </div>
      <div className="tag where">
        <h2>{t("lightWhere.title")}</h2>
        <p><strong>{ring.profile?.name ? t("ring.inProfile", { name: ring.profile.name }) : t("ring.inController")}</strong></p>
        <p>{t(ring.profile ? "ring.profileText" : "ring.noProfile")}</p>
        <p>{t("ring.star")}</p>
      </div>
    </>
  );
}

function TwoColors({ value, onChange }: { value: Exclude<RingColors, { effect: "own" }>; onChange: (c: RingColors) => void }) {
  const [which, setWhich] = useState<"color" | "background">("color");
  return (
    <>
      <div className="feels" role="radiogroup" aria-label={t("ring.which")}>
        {(["color", "background"] as const).map((w) => (
          <button key={w} role="radio" aria-checked={which === w} onClick={() => setWhich(w)}>
            <span className="dot" style={{ background: toHex(value[w]) }} />
            {t(`ring.${w}`)}
          </button>
        ))}
      </div>
      <ColorChoice label={t(`ring.${which}`)} color={value[which]} onPick={(color) => onChange({ ...value, [which]: color })} />
      {value.effect === "fire" && (
        <Slider label={t("ring.speed")} value={value.speed} min={1} max={15} step={1} text={String(value.speed)} onChange={(speed) => onChange({ ...value, speed })} />
      )}
    </>
  );
}

/** One light of a ring, as a piece of a circle around 0, 0. */
const arc = (i: number) => {
  const at = (turn: number) => [Math.sin(turn), -Math.cos(turn)].map((n) => (n * 40).toFixed(2)).join(" ");
  const middle = (i / 12) * 2 * Math.PI;
  return `M${at(middle - 0.22)}A40 40 0 0 1 ${at(middle + 0.22)}`;
};

function Paint({ colors, onChange }: { colors: Light["color"][]; onChange: (c: Light["color"][]) => void }) {
  const [brush, setBrush] = useState<Light["color"]>([...COLORS.cyan]);
  // Faster than the screen is drawn again, while the mouse moves over them.
  const newest = useRef(colors);
  newest.current = colors;
  const paint = (lights: (i: number) => boolean) => {
    newest.current = newest.current.map((c, i) => (lights(i) ? brush : c));
    onChange(newest.current);
  };
  return (
    <>
      <div className="rings">
        {([0, 12] as const).map((first) => (
          <svg key={first} viewBox="-52 -52 104 104" role="group" aria-label={t(first ? "ring.right" : "ring.left")}>
            <circle className="ring-back" r="51" />
            {colors.slice(first, first + 12).map((c, i) => (
              <g
                key={i}
                role="button"
                tabIndex={0}
                aria-label={t("ring.light", { n: i + 1 })}
                onPointerDown={(e) => {
                  e.currentTarget.releasePointerCapture(e.pointerId);
                  paint((n) => n === first + i);
                }}
                onPointerEnter={(e) => e.buttons === 1 && paint((n) => n === first + i)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" && e.key !== " ") return;
                  e.preventDefault();
                  paint((n) => n === first + i);
                }}
              >
                <path className="ring-edge" d={arc(i)} />
                <path className="ring-light" d={arc(i)} style={{ stroke: toHex(c) }} />
              </g>
            ))}
          </svg>
        ))}
      </div>
      <div className="rumble-buttons paint">
        <button className="btn" onClick={() => paint((n) => n < 12)}>{t("rumble.left")}</button>
        <button className="btn" onClick={() => paint(() => true)}>{t("rumble.both")}</button>
        <button className="btn" onClick={() => paint((n) => n >= 12)}>{t("rumble.right")}</button>
      </div>
      <ColorChoice label={t("ring.brush")} color={brush} onPick={setBrush} />
    </>
  );
}
