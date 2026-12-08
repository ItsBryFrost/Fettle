import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from "react";
import { Meter } from "../components/Meter.tsx";
import { OwnCalibration } from "../components/OwnCalibration.tsx";
import { Question } from "../components/Question.tsx";
import { Scene } from "../components/Scene.tsx";
import { NotLive, WithController, type ControllerChoice } from "../components/WithController.tsx";
import { calibration, onFrame, preview, watch } from "../lib/api.ts";
import { Pushes, ULTIMATE_C, compare, healthy, letGo, type Sticks } from "../lib/calibration.ts";
import { RELEASES } from "../lib/checkup.ts";
import { day, percent } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { noReach, type Controller, type Frame, type Point } from "../lib/pad.ts";
import { useToast } from "../lib/toasts.tsx";

/** The Edge has sticks with a memory of their own, which work differently. */
const possible = (c: Controller) => c.family === "ds4" || (c.family === "dualsense" && c.name === "DualSense");
const wired = (c: Controller) => possible(c) && c.connection === "cable" && c.status === "live";

/** Windows doesn't always say which model it is. Then the user can. */
const couldBeUltimateC = (c: Controller) => c.status === "live" && (c.name === null || c.name === "8BitDo") && c.family !== "switch";

export function CalibrateView({ onCheckup, ...choice }: ControllerChoice & { onCheckup: () => void }) {
  /** The one being worked on. It stays on the page while it restarts, when Windows doesn't see it. */
  const [held, setHeld] = useState<Controller | null>(null);
  /** The user says this one is an Ultimate C. */
  const [said, setSaid] = useState<string | null>(null);
  const all = choice.controllers;
  const shown: ControllerChoice = held
    ? { ...choice, controllers: [held], chosen: held.id }
    : { ...choice, chosen: choice.chosen ?? all?.find(wired)?.id ?? null };
  return (
    <WithController {...shown}>
      {(current, picker) => {
        // The same controller can be here twice, by Bluetooth and by cable.
        const best = wired(current) ? current : (all?.find((c) => wired(c) && c.unit === current.unit) ?? current);
        if (best.status === "live" && (best.name === ULTIMATE_C || best.id === said)) {
          const here = all?.some((c) => c.id === best.id) ?? false;
          return <OwnCalibration key={best.id} controller={best} here={here} picker={picker} onHold={setHeld} onCheckup={onCheckup} />;
        }
        if (!wired(best)) return <NotPossible controller={best} picker={picker} onSay={() => setSaid(best.id)} />;
        const here = all?.some((c) => c.unit === best.unit && wired(c)) ?? false;
        return <Session key={best.unit} controller={best} here={here} picker={picker} onHold={setHeld} onCheckup={onCheckup} />;
      }}
    </WithController>
  );
}

function NotPossible({ controller, picker, onSay }: { controller: Controller; picker: ReactNode; onSay: () => void }) {
  return (
    <div className="bench">
      <section className="mat">
        <Scene controller={controller} frame={null} />
      </section>
      <aside className="side">
        {picker}
        <div className="tag">
          {!possible(controller) ? (
            <>
              <h1>{t("cal.later")}</h1>
              <p>{t("cal.laterText")}</p>
              {couldBeUltimateC(controller) && <button className="btn" onClick={onSay}>{t("own.itIs")}</button>}
            </>
          ) : controller.connection !== "cable" ? (
            <>
              <h1>{t("cal.needsCable")}</h1>
              <p>{t("cal.needsCableText")}</p>
            </>
          ) : (
            <NotLive status={controller.status === "blocked" ? "blocked" : "recognized"} />
          )}
        </div>
      </aside>
    </div>
  );
}

type Done = "saved" | "unproven" | "back" | "stuck";
type Phase =
  /** `original`: when the original was written down, if it can be put back. */
  | { at: "intro"; original: number | null }
  | { at: "checking" | "refused" | "old" | "lost" | "before" | "unfinished" }
  | { at: "failed"; text: string }
  | { at: "verdict"; before: Sticks }
  | { at: "busy"; doing: "start" | "finish" | "restore" | "save" | "back" }
  | { at: "centering"; before: Sticks; n: number }
  /** `restoring`: the original is on trial, not a new center. */
  | { at: "after"; before: Sticks | null; restoring?: boolean }
  /** Nothing measured when a trial from an earlier visit is found. */
  | { at: "decide"; before: Sticks | null; after: Sticks | null; restoring?: boolean }
  | { at: "done"; how: Done };

/** Nothing under way: another controller can be chosen. */
const IDLE: Phase["at"][] = ["checking", "intro", "refused", "old"];
/** Unplugging it here needs explaining. While busy, the step itself says what went wrong. */
const NEEDS_IT: Phase["at"][] = ["before", "verdict", "centering", "after", "decide", "unfinished"];

type SessionProps = {
  controller: Controller;
  here: boolean;
  picker: ReactNode;
  onHold: (c: Controller | null) => void;
  onCheckup: () => void;
};

function Session({ controller, here, picker, onHold, onCheckup }: SessionProps) {
  const toast = useToast();
  const { unit } = controller;
  const [phase, setPhase] = useState<Phase>(demoPhase);
  const [frame, setFrame] = useState<Frame | null>(null);
  const latest = useRef<Frame | null>(null);
  const [marks, setMarks] = useState<{ left: Point[]; right: Point[] }>({ left: [], right: [] });
  const [asking, setAsking] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const now = useRef(phase.at);
  /** The page was left. Steps still running finish, and report with a toast. */
  const gone = useRef(false);

  const go = useCallback((next: Phase) => {
    if (gone.current) return;
    now.current = next.at;
    setPhase(next);
    setAsking(false);
    if (next.at !== "decide") setMarks({ left: [], right: [] });
    onHold(IDLE.includes(next.at) ? null : controller);
    if (next.at !== "checking" && next.at !== "intro") card.current?.focus({ preventScroll: true });
  }, [controller, onHold]);

  const fail = useCallback((e: unknown) => {
    if (gone.current) toast({ text: String(e), tone: "error" });
    else go({ at: "failed", text: String(e) });
  }, [go, toast]);

  const look = useCallback(() => {
    go({ at: "checking" });
    calibration.check(unit).then(async (found) => {
      // Not knowing it only means that it isn't offered.
      const original = found === "ready" ? await calibration.original(unit).catch(() => null) : null;
      // Something else may have begun since, or a second question gave the same answer.
      if (gone.current || now.current !== "checking") return;
      if (found === "ready") go({ at: "intro", original });
      else if (found === "pending") go({ at: "decide", before: null, after: null });
      else go({ at: found });
    }, (e) => !gone.current && now.current === "checking" && fail(e));
  }, [fail, go, unit]);

  // Leaving in the middle of centering: nobody would finish it, so undo it.
  useEffect(() => {
    gone.current = false;
    if (!IDLE.includes(now.current)) onHold(controller); // only the browser opens in the middle
    if (now.current === "checking") look();
    return () => {
      gone.current = true;
      if (now.current === "centering") {
        toast({ text: t("cal.left"), tone: "info" });
        calibration.back(unit).catch((e) => toast({ text: String(e), tone: "error" }));
      }
    };
    // Only on arriving and leaving: `look` changes together with the controller, and so does this page.
  }, []);

  useEffect(() => {
    if (!here) {
      latest.current = null;
      setFrame(null);
      if (NEEDS_IT.includes(now.current)) go({ at: "lost" });
      return;
    }
    if (now.current === "lost") look();
    const stop = onFrame((f) => {
      if (f.id !== controller.id) return;
      latest.current = f;
      setFrame(f);
    });
    watch(controller.id);
    return () => {
      stop();
      watch(null);
    };
  }, [controller.id, go, here, look]);

  const start = (before: Sticks) => {
    go({ at: "busy", doing: "start" });
    calibration.begin(unit).then(() => {
      if (gone.current) calibration.back(unit).catch(fail);
      else go({ at: "centering", before, n: 0 });
    }, fail);
  };

  const restore = () => {
    go({ at: "busy", doing: "restore" });
    calibration.restore(unit).then(() => go({ at: "decide", before: null, after: null, restoring: true }), fail);
  };

  const sample = (before: Sticks, n: number) => {
    calibration.sample(unit).then(() => {
      if (gone.current || now.current !== "centering") return;
      if (n + 1 < RELEASES) return go({ at: "centering", before, n: n + 1 });
      go({ at: "busy", doing: "finish" });
      calibration.finish(unit).then(() => go({ at: "after", before }), fail);
    }, (e) => !gone.current && now.current === "centering" && fail(e));
  };

  const end = (doing: "save" | "back") => {
    go({ at: "busy", doing });
    const ended: Promise<Done> =
      doing === "save"
        ? calibration.keep(unit).then((proven) => (proven ? "saved" : "unproven"))
        : calibration.back(unit).then((restored) => (restored ? "back" : "stuck"));
    ended.then((how) => {
      if (gone.current) toast({ text: t(`cal.done.${how}`), tone: "info" });
      else go({ at: "done", how });
    }, fail);
  };

  const lookAgain = () => (here ? look() : go({ at: "lost" }));
  const backButton = (primary: boolean) => (
    <button className={primary ? "btn btn-primary" : "btn"} onClick={() => end("back")}>{t("cal.back")}</button>
  );
  const pushing = (onDone: (s: Sticks) => void) => <Pushing latest={latest} ready={!!frame} onMarks={setMarks} onDone={onDone} />;

  let body: ReactNode;
  switch (phase.at) {
    case "checking":
      body = <Says title={t("nav.calibrate")} text={t("cal.checking")} />;
      break;
    case "intro":
      body = (
        <>
          <Says title={t("nav.calibrate")} text={t("cal.intro")} />
          <ol className="steps">
            <li>{t("cal.step.before")}</li>
            <li>{t("cal.step.try")}</li>
            <li>{t("cal.step.choose")}</li>
          </ol>
          <button className="btn btn-primary" onClick={() => go({ at: "before" })}>{t("cal.measure")}</button>
          {phase.original !== null && (
            <>
              <p>{t("cal.originalText", { day: day(phase.original) })}</p>
              <button className="btn" onClick={restore}>{t("cal.restore")}</button>
            </>
          )}
        </>
      );
      break;
    case "refused":
      body = (
        <>
          <Says title={t("cal.refused")} text={t("cal.refusedText")} />
          <button className="btn" onClick={lookAgain}>{t("cal.lookAgain")}</button>
        </>
      );
      break;
    case "old":
      body = (
        <>
          <Says title={t("cal.old")} text={t("cal.oldText")} />
          <button className="btn" onClick={lookAgain}>{t("cal.lookAgain")}</button>
        </>
      );
      break;
    case "failed":
      body = (
        <>
          <Says title={t("cal.failed")} text={phase.text} />
          <button className="btn btn-primary" onClick={lookAgain}>{t("cal.lookAgain")}</button>
        </>
      );
      break;
    case "lost":
      body = <Says title={t("cal.lost")} text={t("cal.lostText")} />;
      break;
    case "before":
      body = (
        <>
          <Says count={1} title={t("cal.step.before")} text={frame ? t("do.release") : t("bench.waiting")} />
          {pushing((before) => go({ at: "verdict", before }))}
          <button className="btn btn-quiet" onClick={look}>{t("cal.stop")}</button>
        </>
      );
      break;
    case "verdict": {
      const { before } = phase;
      const fine = healthy(before);
      body = (
        <>
          <Says title={t(fine ? "cal.fine" : "cal.off")} text={t(fine ? "cal.fineText" : "cal.offText")} />
          <Numbers before={before} after={null} />
          {before.worn && <p>{t("cal.worn")}</p>}
          <button className={fine ? "btn" : "btn btn-primary"} onClick={() => start(before)}>{t(fine ? "cal.tryAnyway" : "cal.try")}</button>
          <button className="btn btn-quiet" onClick={look}>{t("cal.notNow")}</button>
        </>
      );
      break;
    }
    case "busy":
      body = <Says title={t(`cal.busy.${phase.doing}`)} text={t("cal.busyText")} />;
      break;
    case "centering": {
      const { before, n } = phase;
      body = (
        <>
          <Says count={2} title={t(`cal.corner.${n as 0 | 1 | 2 | 3}`)} text={t("cal.cornerText")} />
          <Meter label={t("cal.corners")} value={n / RELEASES} />
          <Corner key={n} latest={latest} ready={!!frame} onStill={() => sample(before, n)} />
          <button className="btn btn-quiet" onClick={() => end("back")}>{t("cal.stop")}</button>
        </>
      );
      break;
    }
    case "after": {
      const { before, restoring } = phase;
      body = (
        <>
          <Says count={restoring ? undefined : 3} title={t("cal.step.after")} text={t("do.release")} />
          {pushing((after) => go({ at: "decide", before, after, restoring }))}
          {backButton(false)}
        </>
      );
      break;
    }
    case "decide": {
      const { before, after, restoring } = phase;
      const change = before && after ? compare(before, after) : null;
      // Without a "before", lying close to the center is what counts.
      const better = change ? change === "better" : !!after && healthy(after);
      const save = (
        <button className={better ? "btn btn-primary" : "btn"} onClick={() => setAsking(true)}>{t("cal.save")}</button>
      );
      body = (
        <>
          <Says title={t(change ? `cal.${change}` : restoring ? "cal.restoring" : "cal.pending")} text={t(change ? `cal.${change}Text` : after ? "cal.measuredText" : "cal.pendingText")} />
          {after && <Numbers before={before} after={after} />}
          {after?.worn && <p>{t("cal.worn")}</p>}
          {!after && (
            <button className="btn btn-primary" onClick={() => go({ at: "after", before: null, restoring })}>{t("cal.measure")}</button>
          )}
          {better ? <>{save}{backButton(false)}</> : <>{backButton(!!after)}{save}</>}
          {asking && <Confirm family={controller.family} restoring={restoring} onYes={() => end("save")} onNo={() => setAsking(false)} />}
        </>
      );
      break;
    }
    case "unfinished":
      body = (
        <>
          <Says title={t("cal.unfinished")} text={t("cal.unfinishedText")} />
          {backButton(true)}
        </>
      );
      break;
    case "done":
      body = (
        <>
          <Says title={t(`cal.done.${phase.how}`)} text={t(`cal.doneText.${phase.how}`)} />
          {phase.how !== "back" && <button className="btn btn-primary" onClick={onCheckup}>{t("bench.checkup")}</button>}
          <button className="btn" onClick={lookAgain}>{t("cal.close")}</button>
        </>
      );
      break;
  }

  const place = whereIsIt(phase);
  return (
    <div className="bench">
      <section className="mat">
        <Scene
          controller={controller}
          frame={frame}
          dials={{ left: noReach(), right: noReach(), leftMarks: marks.left, rightMarks: marks.right }}
        />
      </section>
      <aside className="side">
        {IDLE.includes(phase.at) && picker}
        <div className="tag" ref={card} tabIndex={-1}>{body}</div>
        {place && (
          <div className="tag where">
            <h2>{t("where.title")}</h2>
            <p><strong>{t(`where.${place}`)}</strong></p>
            <p>{t(`where.${place}Text`)}</p>
          </div>
        )}
      </aside>
    </div>
  );
}

/** What people most need to know: where the calibration is, and whether Fettle has to stay open. */
function whereIsIt(phase: Phase): "own" | "trial" | "saved" | null {
  switch (phase.at) {
    case "intro":
    case "before":
    case "verdict":
      return "own";
    case "centering":
    case "after":
    case "decide":
      return "trial";
    case "done":
      return phase.how === "back" ? "own" : phase.how === "unproven" ? null : "saved";
    default:
      return null;
  }
}

function Says({ count, title, text }: { count?: number; title: string; text: string }) {
  return (
    <>
      {count && <p className="count">{t("cal.count", { n: count, all: 3 })}</p>}
      <div aria-live="polite" className="says">
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
    </>
  );
}

function Numbers({ before, after }: { before: Sticks | null; after: Sticks | null }) {
  const row = (label: string, s: Sticks) => (
    <tr><th scope="row">{label}</th><td>{percent(s.left, 1)}</td><td>{percent(s.right, 1)}</td></tr>
  );
  return (
    <table className="numbers">
      <caption>{t("cal.furthest")}</caption>
      <thead>
        <tr><td /><th scope="col">{t("checkup.left")}</th><th scope="col">{t("checkup.right")}</th></tr>
      </thead>
      <tbody>
        {before && row(after ? t("picture.before") : t("picture.now"), before)}
        {after && row(t("picture.now"), after)}
      </tbody>
    </table>
  );
}

type Watching = { latest: RefObject<Frame | null>; ready: boolean };

/** Four pushes of each stick, to see where they stop. */
function Pushing({ latest, ready, onMarks, onDone }: Watching & {
  onMarks: (m: { left: Point[]; right: Point[] }) => void;
  onDone: (s: Sticks) => void;
}) {
  const [pushes] = useState(() => new Pushes());
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });
  useEffect(() => {
    let seen = 0;
    const timer = window.setInterval(() => {
      if (!latest.current) return;
      pushes.tick(latest.current, performance.now());
      const n = pushes.left.settled.length + pushes.right.settled.length;
      if (n !== seen) {
        seen = n;
        onMarks({ left: [...pushes.left.settled], right: [...pushes.right.settled] });
        redraw();
      }
      if (pushes.done) {
        window.clearInterval(timer);
        done.current(pushes.measured());
      }
    }, 16);
    return () => window.clearInterval(timer);
  }, [latest, onMarks, pushes]);

  const enough = () => {
    if (!latest.current) return;
    pushes.takeAsIs(latest.current);
    onDone(pushes.measured());
  };
  return (
    <>
      <Meter label={t("bench.left")} value={pushes.part("left")} />
      <Meter label={t("bench.right")} value={pushes.part("right")} />
      <button className="btn" disabled={!ready} onClick={enough}>{t("checkup.enough")}</button>
    </>
  );
}

/** One corner: both sticks pushed, let go and lying still. The button is for sticks that never quite do. */
function Corner({ latest, ready, onStill }: Watching & { onStill: () => void }) {
  const [push] = useState(() => new Pushes(1));
  const [sent, setSent] = useState(false);
  const still = useRef(onStill);
  useEffect(() => {
    still.current = onStill;
  });
  useEffect(() => {
    if (sent) return;
    const timer = window.setInterval(() => {
      if (!latest.current) return;
      push.tick(latest.current, performance.now());
      if (push.done) {
        window.clearInterval(timer);
        setSent(true);
        still.current();
      }
    }, 16);
    return () => window.clearInterval(timer);
  }, [latest, push, sent]);

  const click = () => {
    if (!latest.current || !letGo(latest.current)) return;
    setSent(true);
    onStill();
  };
  return <button className="btn" disabled={!ready || sent} onClick={click}>{t("cal.still")}</button>;
}

function Confirm({ family, restoring, onYes, onNo }: {
  family: Controller["family"];
  restoring?: boolean;
  onYes: () => void;
  onNo: () => void;
}) {
  return (
    <Question title={t(restoring ? "confirm.restoreTitle" : "confirm.title")} onNo={onNo}>
      <p>{t(restoring ? "confirm.restore" : family === "dualsense" ? "confirm.canRestore" : "confirm.permanent")}</p>
      <p>{t("confirm.cable")}</p>
      <div className="actions">
        <button className="btn" data-first onClick={onNo}>{t("confirm.no")}</button>
        <button className="btn btn-primary" onClick={onYes}>{t("cal.save")}</button>
      </div>
    </Question>
  );
}

/** In the browser, `view` opens the page at any moment. */
function demoPhase(): Phase {
  const before: Sticks = { left: 0.143, right: 0.021, worn: preview.has("worn") };
  const after: Sticks = { left: preview.has("worse") ? 0.22 : 0.012, right: 0.016, worn: preview.has("worn") };
  switch (preview.get("view")) {
    case "before": return { at: "before" };
    case "verdict": return { at: "verdict", before: preview.has("fine") ? after : before };
    case "busy": return { at: "busy", doing: "back" };
    case "centering": return { at: "centering", before, n: 1 };
    case "after": return { at: "after", before };
    case "decide": return { at: "decide", before: preview.has("same") ? after : before, after };
    case "restoring": return { at: "decide", before: null, after: preview.has("measured") ? after : null, restoring: true };
    case "lost": return { at: "lost" };
    case "saved":
    case "unproven":
    case "back":
    case "stuck": return { at: "done", how: preview.get("view") as Done };
    default: return { at: "checking" };
  }
}
