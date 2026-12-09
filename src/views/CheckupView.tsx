import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import { Meter } from "../components/Meter.tsx";
import { Scene } from "../components/Scene.tsx";
import { NotLive, WithController, type ControllerChoice } from "../components/WithController.tsx";
import { addCheckup, logError, onFrame, pastCheckups, preview, savePicture, watch } from "../lib/api.ts";
import { Checkup, STEPS, grade, type Finding, type PastCheckup, type Result, type Step } from "../lib/checkup.ts";
import { buttonNames, day, list, nameOf, percent } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { ULTIMATE_C } from "../lib/calibration.ts";
import { TRIGGERS } from "../lib/models.ts";
import type { Controller, Frame } from "../lib/pad.ts";
import { asUrl, drawPicture, toPng } from "../lib/picture.ts";
import { useToast } from "../lib/toasts.tsx";

export function CheckupView({ onCalibrate, ...choice }: ControllerChoice & { onCalibrate: () => void }) {
  return (
    <WithController {...choice}>
      {(current, picker) => <OneController key={current.id} controller={current} picker={picker} onCalibrate={onCalibrate} />}
    </WithController>
  );
}

function OneController({ controller, picker, onCalibrate }: { controller: Controller; picker: ReactNode; onCalibrate: () => void }) {
  const toast = useToast();
  const [past, setPast] = useState<PastCheckup[]>([]);
  const [view, setView] = useState<"intro" | "run" | "result">((preview.get("view") as "run" | "result") ?? "intro");

  useEffect(() => {
    let current = true;
    pastCheckups(controller.unit)
      .then((list) => current && setPast(list))
      .catch((e) => logError(String(e)));
    return () => {
      current = false;
    };
  }, [controller.unit]);

  const finish = useCallback((result: Result) => {
    setPast((list) => [...list, { at: Date.now(), result }]);
    setView("result");
    addCheckup(controller.unit, result).catch((e) => toast({ text: String(e), tone: "error" }));
  }, [controller.unit, toast]);
  const stop = useCallback(() => setView("intro"), []);

  const last = past.at(-1);
  if (view === "run" && controller.status === "live") return <Run controller={controller} onDone={finish} onStop={stop} />;
  if (view === "result" && last) {
    return <ResultSheet now={last} before={past.at(-2) ?? null} onAgain={() => setView("run")} onCalibrate={onCalibrate} />;
  }

  return (
    <div className="bench">
      <section className="mat">
        <Scene controller={controller} frame={null} />
      </section>
      <aside className="side">
        {picker}
        <div className="tag">
          <h1>{t("nav.checkup")}</h1>
          {controller.status === "live" ? (
            <>
              <p>{t("checkup.intro")}</p>
              <ol className="steps">
                {STEPS.map((step) => <li key={step}>{t(`step.${step}`)}</li>)}
              </ol>
              <button className="btn btn-primary" onClick={() => setView("run")}>{t("checkup.start")}</button>
              {last && (
                <>
                  <p>{t("checkup.last", { day: day(last.at), n: grade(last.result).score })}</p>
                  <button className="btn" onClick={() => setView("result")}>{t("checkup.seeLast")}</button>
                </>
              )}
            </>
          ) : (
            <NotLive status={controller.status} />
          )}
        </div>
      </aside>
    </div>
  );
}

function Run({ controller, onDone, onStop }: { controller: Controller; onDone: (r: Result) => void; onStop: () => void }) {
  const toast = useToast();
  const [frame, setFrame] = useState<Frame | null>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [run] = useState(() => {
    const run = new Checkup(controller.family, controller.name);
    while (preview.has("step") && run.step !== "done" && run.step !== preview.get("step")) run.next();
    return run;
  });
  const card = useRef<HTMLDivElement>(null);
  /** The user or the last test ended it. Otherwise leaving means it was cut short. */
  const ended = useRef(false);
  const begun = useRef(false);

  useEffect(() => {
    const stop = onFrame((f) => {
      if (f.id !== controller.id) return;
      begun.current = true;
      setFrame(f);
      run.feed(f);
    });
    watch(controller.id);
    const timer = window.setInterval(() => {
      if (ended.current) return;
      run.tick(performance.now());
      if (run.step === "done") {
        ended.current = true;
        onDone(run.result());
      } else redraw();
    }, 16);
    return () => {
      window.clearInterval(timer);
      stop();
      watch(null);
    };
  }, [controller.id, onDone, run]);

  useEffect(() => {
    card.current?.focus();
    return () => {
      if (begun.current && !ended.current) toast({ text: t("checkup.cut"), tone: "info" });
    };
  }, [toast]);

  if (run.step === "done") return null;
  const step: Step = run.step;
  const { left, right } = run.parts();
  const sides = step === "release" || step === "roll" || step === "triggers";

  return (
    <div className="bench">
      <section className="mat">
        <Scene
          controller={controller}
          frame={frame}
          todo={run.todo()}
          start={step === "triggers" ? TRIGGERS : undefined}
          dials={{ left: run.left.reach, right: run.right.reach, leftMarks: run.left.settled, rightMarks: run.right.settled }}
        />
      </section>
      <aside className="side">
        <div className="tag" ref={card} tabIndex={-1}>
          <p className="count">{t("checkup.count", { n: STEPS.indexOf(step) + 1, all: STEPS.length })}</p>
          <div aria-live="polite" className="instruction">
            <h1>{t(`step.${step}`)}</h1>
            <p>{frame ? t(`do.${step}`) : t("bench.waiting")}</p>
          </div>
          {sides ? (
            <>
              <Meter label={step === "triggers" ? t("checkup.leftTrigger") : t("bench.left")} value={left} />
              <Meter label={step === "triggers" ? t("checkup.rightTrigger") : t("bench.right")} value={right} />
            </>
          ) : (
            <Meter label={t(step === "rest" ? "checkup.still" : "checkup.pressed")} value={run.progress()} />
          )}
          {step === "rest" && run.disturbed && <p>{t("checkup.disturbed")}</p>}
          {run.jumped && <p>{t("checkup.slower")}</p>}
          {step !== "rest" && (
            <button className="btn" disabled={!frame} onClick={() => run.next()}>{t("checkup.enough")}</button>
          )}
          <button className="btn btn-quiet" onClick={() => { ended.current = true; onStop(); }}>{t("checkup.stop")}</button>
        </div>
      </aside>
    </div>
  );
}

const SIDED = ["center", "return", "steady", "reach", "trigger"] as const;

function explain(f: Finding, result: Result): string {
  if (f.kind === "buttons") return t("find.buttons", { list: list(buttonNames(result.missing, result.family)) });
  if (f.kind === "stuck") return t("find.stuck", { list: list(buttonNames(result.stuck, result.family)) });
  const side = f.kind === "trigger" || f.kind === "jump"
    ? t(f.side === "left" ? "checkup.leftTrigger" : "checkup.rightTrigger")
    : t(f.side === "left" ? "bench.left" : "bench.right");
  return `${side}: ${t(`find.${f.kind}.${f.level === "problem" ? "problem" : "watch"}`)}`;
}

type SheetProps = { now: PastCheckup; before: PastCheckup | null; onAgain: () => void; onCalibrate: () => void };

function ResultSheet({ now, before, onAgain, onCalibrate }: SheetProps) {
  const toast = useToast();
  const svg = useMemo(() => drawPicture(now, before), [now, before]);
  const { score, level, findings } = grade(now.result);
  const worth = findings.filter((f) => f.level !== "good").sort((a, b) => b.lost - a.lost);
  const name = nameOf(now.result);
  const calibrates = now.result.family === "ds4" || now.result.name === "DualSense";
  const ownWay = now.result.name === ULTIMATE_C && worth.some((f) => f.kind === "center" || f.kind === "reach" || f.kind === "trigger" || f.kind === "jump");
  const canHelp = ownWay || (calibrates && worth.some((f) => f.kind === "center"));
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => sheet.current?.focus({ preventScroll: true }), []);

  const failed = (e: unknown) => {
    logError(`picture: ${e}`);
    toast({ text: t("picture.failed"), tone: "error" });
  };
  const save = async () => {
    let png: Blob;
    try {
      png = await toPng(svg);
    } catch (e) {
      return failed(e);
    }
    try {
      const date = new Date(now.at).toLocaleDateString("sv"); // 2026-12-06, which sorts well
      if (await savePicture(`Fettle ${name} ${date}.png`, png)) toast({ text: t("picture.saved"), tone: "info" });
    } catch (e) {
      toast({ text: String(e), tone: "error" });
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": toPng(svg) })]);
      toast({ text: t("picture.copied"), tone: "info" });
    } catch (e) {
      failed(e);
    }
  };
  const value = (kind: Finding["kind"], side: "left" | "right") => {
    const f = findings.find((f) => f.kind === kind && f.side === side)!;
    return <td className={f.level}>{f.value === null ? "–" : percent(f.value, 1)}</td>;
  };

  return (
    <div className="result">
      <section>
        <img src={asUrl(svg)} alt={t("picture.alt", { name, n: score })} />
        <div className="actions">
          <button className="btn btn-primary" onClick={save}>{t("picture.save")}</button>
          <button className="btn btn-mat" onClick={copy}>{t("picture.copy")}</button>
          <button className="btn btn-mat" onClick={onAgain}>{t("checkup.again")}</button>
        </div>
      </section>
      <aside className="tag" ref={sheet} tabIndex={-1}>
        <h1>{t(`level.${level}`)}</h1>
        {worth.length ? (
          <ul>{worth.map((f) => <li key={`${f.kind}${f.side}`} className={f.level}>{explain(f, now.result)}</li>)}</ul>
        ) : (
          <p>{t("find.none")}</p>
        )}
        {canHelp && <button className="btn" onClick={onCalibrate}>{t(ownWay ? "nav.calibrate" : "checkup.calibrate")}</button>}
        <table>
          <thead>
            <tr><td /><th scope="col">{t("checkup.left")}</th><th scope="col">{t("checkup.right")}</th></tr>
          </thead>
          <tbody>
            {SIDED.map((kind) => (
              <tr key={kind}><th scope="row">{t(`row.${kind}`)}</th>{value(kind, "left")}{value(kind, "right")}</tr>
            ))}
          </tbody>
        </table>
        <p className="small">{t("checkup.how")}</p>
      </aside>
    </div>
  );
}
