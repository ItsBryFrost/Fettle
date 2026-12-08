import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { logError } from "../lib/api.ts";
import { t } from "../lib/i18n.ts";
import type { Model, Sticks, Turn } from "../lib/models.ts";
import type { Pose, Stage } from "../lib/stage.ts";

type Props = Pose & { model: Model; turn: Turn; onTurn: (turn: Turn) => void; onSticks: (sticks: Sticks) => void; onFail: () => void };

const KEYS: Record<string, [yaw: number, pitch: number]> = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, -15], ArrowDown: [0, 15] };

/** The controller in 3D. It's turned with the mouse or the arrow keys. */
export function Pad3D({ model, turn, onTurn, onSticks, onFail, frame, todo, light }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const on = useRef<Stage | null>(null);
  const drag = useRef<{ x: number; y: number; from: Turn } | null>(null);
  const newest = useRef({ turn, onSticks, onFail, pose: { frame, todo, light } });
  newest.current = { turn, onSticks, onFail, pose: { frame, todo, light } };

  useEffect(() => {
    let stop = () => {};
    let current = true;
    (async () => {
      // The 3D part of the program is large, so it isn't loaded with the window.
      const { load, stage } = await import("../lib/stage.ts");
      const pad = await load(model);
      const box = host.current;
      if (!current || !box) return;
      const s = stage();
      on.current = s;
      s.onSticks = (sticks) => newest.current.onSticks(sticks);
      s.setPose(newest.current.pose);
      s.setTurn(newest.current.turn);
      s.show(pad);
      const fit = () => s.resize(box.getBoundingClientRect().width);
      fit();
      box.append(s.canvas);
      window.addEventListener("resize", fit);
      stop = () => {
        window.removeEventListener("resize", fit);
        on.current = null;
        // The next page may already have it.
        if (s.canvas.parentNode === box) s.canvas.remove();
      };
    })().catch((e) => {
      logError(`3D: ${e}`);
      if (current) newest.current.onFail();
    });
    return () => {
      current = false;
      stop();
    };
  }, [model]);

  useEffect(() => on.current?.setPose({ frame, todo, light }), [frame, todo, light]);
  useEffect(() => on.current?.setTurn(turn), [turn]);

  const go = (from: Turn, yaw: number, pitch: number) =>
    onTurn({ yaw: from.yaw + yaw, pitch: Math.max(-90, Math.min(120, from.pitch + pitch)) });
  const move = (e: PointerEvent) => {
    if (drag.current) go(drag.current.from, (e.clientX - drag.current.x) * 0.45, (e.clientY - drag.current.y) * 0.45);
  };
  const key = (e: KeyboardEvent) => {
    const by = KEYS[e.key];
    if (!by) return;
    e.preventDefault();
    go(turn, ...by);
  };
  return (
    <div
      ref={host}
      className="pad-3d"
      role="group"
      tabIndex={0}
      aria-label={t("turn.label")}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY, from: turn };
      }}
      onPointerMove={move}
      onLostPointerCapture={() => void (drag.current = null)}
      onKeyDown={key}
    />
  );
}
