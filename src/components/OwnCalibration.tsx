import { useEffect, useRef, useState, type ReactNode } from "react";
import { onFrame, preview, watch } from "../lib/api.ts";
import { Pulls, comparePulls, fullPull, jumpy, type Pulled } from "../lib/calibration.ts";
import { percent } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { TRIGGERS } from "../lib/models.ts";
import type { Controller, Frame } from "../lib/pad.ts";
import { Meter } from "./Meter.tsx";
import { Scene } from "./Scene.tsx";

type Phase =
  | { at: "intro" }
  | { at: "before" }
  | { at: "do"; before: Pulled }
  | { at: "after"; before: Pulled }
  | { at: "done"; before: Pulled; after: Pulled };

type Props = {
  controller: Controller;
  /** It's connected now. The page stays while it's away for a moment. */
  here: boolean;
  picker: ReactNode;
  onHold: (c: Controller | null) => void;
  onCheckup: () => void;
};

/** For a controller with a calibration of its own, started with its buttons. Fettle sends it nothing. */
export function OwnCalibration({ controller, here, picker, onHold, onCheckup }: Props) {
  const [phase, setPhase] = useState<Phase>(demoPhase);
  const [frame, setFrame] = useState<Frame | null>(null);
  const pulls = useRef(new Pulls());
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const stop = onFrame((f) => {
      if (f.id !== controller.id) return;
      pulls.current.watch(f);
      setFrame(f);
    });
    watch(controller.id);
    return () => {
      stop();
      watch(null);
    };
  }, [controller.id]);

  const busy = phase.at !== "intro";
  useEffect(() => {
    onHold(busy ? controller : null);
    return () => onHold(null);
    // The one that was here at the start is the one to keep.
  }, [busy, onHold]);
  useEffect(() => card.current?.focus({ preventScroll: true }), [phase.at]);

  const measure = (next: Phase) => {
    pulls.current = new Pulls();
    setPhase(next);
  };
  const stop = <button className="btn btn-quiet" onClick={() => setPhase({ at: "intro" })}>{t("cal.stop")}</button>;
  const pulling = (onDone: (p: Pulled) => void) => (
    <>
      <Meter label={t("checkup.leftTrigger")} value={pulls.current.peak.left} />
      <Meter label={t("checkup.rightTrigger")} value={pulls.current.peak.right} />
      <button className="btn btn-primary" disabled={!here || !pulls.current.ready} onClick={() => onDone(pulls.current.measured())}>
        {t("own.pulled")}
      </button>
      {stop}
    </>
  );
  const says = (title: string, text: string, n?: number) => (
    <>
      {n && <p className="count">{t("cal.count", { n, all: 3 })}</p>}
      <div aria-live="polite" className="says">
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
    </>
  );
  const pullText = here && frame ? t("own.pull") : t("bench.waiting");

  let body: ReactNode;
  switch (phase.at) {
    case "intro":
      body = (
        <>
          {says(t("nav.calibrate"), t("own.intro"))}
          <p>{t("own.limits")}</p>
          <button className="btn btn-primary" onClick={() => measure({ at: "before" })}>{t("own.measure")}</button>
        </>
      );
      break;
    case "before":
      body = (
        <>
          {says(t("own.measure"), pullText, 1)}
          {pulling((before) => setPhase({ at: "do", before }))}
        </>
      );
      break;
    case "do": {
      const { before } = phase;
      body = (
        <>
          {says(t("own.do"), t("own.permanent"), 2)}
          {fullPull(before) && <p>{t("own.fine")}</p>}
          {jumpy(before) && <p>{t("own.jumpsBefore")}</p>}
          <ol className="steps">
            <li>{t("own.step.hold")}</li>
            <li>{t("own.step.roll")}</li>
            <li>{t("own.step.pull")}</li>
            <li>{t("own.step.end")}</li>
          </ol>
          <button className="btn btn-primary" onClick={() => measure({ at: "after", before })}>{t("own.did")}</button>
          {stop}
        </>
      );
      break;
    }
    case "after": {
      const { before } = phase;
      body = (
        <>
          {says(t("own.measure"), pullText, 3)}
          {pulling((after) => setPhase({ at: "done", before, after }))}
        </>
      );
      break;
    }
    case "done": {
      const { before, after } = phase;
      const good = fullPull(after);
      const jumping = !good && jumpy(after);
      const again = (
        <button className={good ? "btn" : "btn btn-primary"} onClick={() => setPhase({ at: "do", before: after })}>{t("own.again")}</button>
      );
      const checkup = <button className={good ? "btn btn-primary" : "btn"} onClick={onCheckup}>{t("bench.checkup")}</button>;
      body = (
        <>
          {says(
            t(good ? "own.good" : jumping ? "own.jumps" : `own.${comparePulls(before, after)}`),
            t(good ? "own.goodText" : jumping ? "own.jumpsText" : "own.againText"),
          )}
          <Ranges before={before} after={after} />
          {good ? <>{checkup}{again}</> : <>{again}{checkup}</>}
          <button className="btn btn-quiet" onClick={() => setPhase({ at: "intro" })}>{t("cal.close")}</button>
        </>
      );
      break;
    }
  }

  return (
    <div className="bench">
      <section className="mat">
        <Scene controller={controller} frame={frame} start={TRIGGERS} />
      </section>
      <aside className="side">
        {!busy && picker}
        <div className="tag" ref={card} tabIndex={-1}>{body}</div>
      </aside>
    </div>
  );
}

function Ranges({ before, after }: { before: Pulled; after: Pulled }) {
  const cell = ({ rest, peak }: Pulled["left"]) => <td>{percent(rest)} → {percent(peak)}</td>;
  const row = (label: string, p: Pulled) => <tr><th scope="row">{label}</th>{cell(p.left)}{cell(p.right)}</tr>;
  return (
    <table className="numbers">
      <caption>{t("own.range")}</caption>
      <thead>
        <tr><td /><th scope="col">{t("checkup.left")}</th><th scope="col">{t("checkup.right")}</th></tr>
      </thead>
      <tbody>
        {row(t("picture.before"), before)}
        {row(t("picture.now"), after)}
      </tbody>
    </table>
  );
}

/** In the browser, `view` opens the page at any moment. */
function demoPhase(): Phase {
  const good = { rest: 0, peak: 1 };
  const before: Pulled = { left: { rest: 0.04, peak: 0.82 }, right: good };
  const after: Pulled = preview.has("same") ? before : { left: good, right: good };
  switch (preview.get("view")) {
    case "before": return { at: "before" };
    case "do": return { at: "do", before };
    case "after": return { at: "after", before };
    case "done": return { at: "done", before, after };
    default: return { at: "intro" };
  }
}
