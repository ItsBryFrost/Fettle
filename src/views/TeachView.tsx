import { useEffect, useRef, useState, type ReactNode } from "react";
import { preview } from "../lib/api.ts";
import { nameOf } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { Controller } from "../lib/pad.ts";
import { EXTRAS, PARTS, study, type Found, type Outcome, type Pulse } from "../lib/pulse.ts";
import { useToast } from "../lib/toasts.tsx";

type Phase =
  | { at: "find" }
  | { at: "connect" }
  | { at: "about"; found: Found }
  | { at: "rest"; listening: boolean }
  | { at: "press"; n: number }
  | { at: "more"; pressing: string | null }
  | { at: "done"; deaf: boolean };

const REST = 4000;
const demo: Record<string, Phase> = {
  connect: { at: "connect" },
  about: { at: "about", found: { name: "Wireless Gamepad", listening: 2, devices: 4 } },
  rest: { at: "rest", listening: false },
  press: { at: "press", n: 10 },
  more: { at: "more", pressing: null },
  done: { at: "done", deaf: false },
  deaf: { at: "done", deaf: true },
};

type Props = { controllers: Controller[] | null; pulse: Pulse; onBack: () => void; onEnd: () => void };

/** For a controller Fettle doesn't support yet: what it is, and what it sends for each button. It all goes into the recording. */
export function TeachView({ controllers, pulse, onBack, onEnd }: Props) {
  const toast = useToast();
  const [phase, setPhase] = useState<Phase>(() => demo[preview.get("view") ?? ""] ?? { at: "find" });
  const [felt, setFelt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState<string[]>([]);
  const [name, setName] = useState("");
  const card = useRef<HTMLDivElement>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    await work().catch((e) => toast({ text: String(e), tone: "error" }));
    setBusy(false);
  };
  const lost = () => {
    toast({ text: t("teach.lost"), tone: "error" });
    setPhase({ at: "find" });
  };

  // Leaving the page ends it.
  useEffect(() => () => void study.stop().catch(() => {}), []);
  const step = phase.at === "press" ? PARTS[phase.n] : phase.at === "more" ? phase.pressing : null;
  useEffect(() => card.current?.focus({ preventScroll: true }), [phase.at, step]);

  // Everything it finds out goes into the recording, so without one there's no point.
  const recording = !!pulse.state?.recording;
  const started = phase.at !== "find" && phase.at !== "done";
  useEffect(() => {
    if (started && pulse.state && !recording) lost();
  }, [started, recording]);

  // Wait for something new on this PC.
  useEffect(() => {
    if (phase.at !== "connect") return;
    let current = true;
    void (async () => {
      while (current) {
        const found = await study.found();
        if (found && current) return setPhase({ at: "about", found });
        await new Promise((done) => setTimeout(done, 700));
      }
    })().catch((e) => {
      toast({ text: String(e), tone: "error" });
      if (current) setPhase({ at: "find" });
    });
    return () => {
      current = false;
    };
  }, [phase.at, toast]);

  // What it sends with nobody touching it.
  const resting = phase.at === "rest" && phase.listening;
  useEffect(() => {
    if (!resting) return;
    let current = true;
    void (async () => {
      await study.step("rest");
      await new Promise((done) => setTimeout(done, REST));
      if (!current) return;
      await study.done("done");
      if (current) setPhase({ at: "press", n: 0 });
    })().catch((e) => toast({ text: String(e), tone: "error" }));
    return () => {
      current = false;
    };
  }, [resting, toast]);

  const next = (outcome: Outcome) => {
    if (phase.at === "press") setPhase(phase.n + 1 < PARTS.length ? { at: "press", n: phase.n + 1 } : { at: "more", pressing: null });
    if (phase.at === "more" && phase.pressing) {
      if (outcome !== "absent") setMore((m) => [...m, phase.pressing!]);
      setName("");
      setPhase({ at: "more", pressing: null });
    }
  };
  const answer = (outcome: Outcome) => run(async () => {
    await study.done(outcome);
    next(outcome);
  });

  // It goes on by itself once something moved and went back.
  useEffect(() => {
    setFelt(false);
    if (!step || preview.has("hold")) return;
    let current = true;
    void (async () => {
      await study.step(step);
      while (current) {
        await new Promise((done) => setTimeout(done, 80));
        const p = await study.progress();
        if (!current) return;
        if (!p) return lost();
        setFelt(p.felt);
        if (p.felt && p.released) {
          // A moment more, for what comes late.
          await new Promise((done) => setTimeout(done, 250));
          if (current) return answer("done");
        }
      }
    })().catch((e) => toast({ text: String(e), tone: "error" }));
    return () => {
      current = false;
    };
  }, [step]);

  const begin = (work: () => Promise<void>) => run(async () => {
    if (!recording) await pulse.begin();
    setMore([]);
    await work();
  });
  const stop = <button className="btn btn-quiet" onClick={() => { void study.stop().catch(() => {}); setPhase({ at: "find" }); }}>{t("teach.stop")}</button>;
  const pressing = (title: string, text: string) => (
    <>
      <div aria-live="polite" className="says">
        <h1>{title}</h1>
        <p className={felt ? "felt" : undefined}>{felt ? t("teach.letGo") : text}</p>
      </div>
      <div className="actions">
        <button className="btn" disabled={busy} onClick={() => answer("silent")}>{t("teach.silent")}</button>
        <button className="btn" disabled={busy} onClick={() => answer("absent")}>{t("teach.absent")}</button>
      </div>
    </>
  );

  let body: ReactNode;
  switch (phase.at) {
    case "find":
      body = (
        <>
          <h1>{t("teach.title")}</h1>
          <p>{t("teach.lead")}</p>
          {!!controllers?.length && (
            <section>
              <h2>{t("teach.listed")}</h2>
              <div className="past">
                {controllers.map((c) => (
                  <button key={c.id} disabled={busy} onClick={() => begin(async () => {
                    const found = await study.choose(c.id);
                    if (found) setPhase({ at: "about", found });
                    else lost();
                  })}>
                    <strong>{nameOf(c)}</strong><span>{t(`tag.${c.connection}`)}</span>
                  </button>
                ))}
              </div>
            </section>
          )}
          <section>
            <h2>{t("teach.unlisted")}</h2>
            <p>{t("teach.unlistedText")}</p>
            <button className="btn btn-primary" disabled={busy} onClick={() => begin(async () => { await study.look(); setPhase({ at: "connect" }); })}>
              {t("teach.disconnected")}
            </button>
          </section>
          <button className="btn btn-quiet" onClick={onBack}>{t("review.back")}</button>
        </>
      );
      break;
    case "connect":
      body = (
        <>
          <div aria-live="polite" className="says">
            <h1>{t("teach.connect")}</h1>
            <p>{t("teach.connectText")}</p>
          </div>
          <div className="waiting" aria-hidden />
          {stop}
        </>
      );
      break;
    case "about": {
      const { found } = phase;
      body = (
        <About found={found} busy={busy} onAnswer={(answers) => run(async () => {
          await study.about(answers);
          if (found.listening) setPhase({ at: "rest", listening: false });
          else {
            await study.stop();
            setPhase({ at: "done", deaf: true });
          }
        })}>
          {stop}
        </About>
      );
      break;
    }
    case "rest":
      body = (
        <>
          <div aria-live="polite" className="says">
            <h1>{t("teach.rest")}</h1>
            <p>{t("teach.restText")}</p>
          </div>
          {phase.listening ? (
            <><p>{t("teach.listening")}</p><div className="waiting" aria-hidden /></>
          ) : (
            <button className="btn btn-primary" onClick={() => setPhase({ at: "rest", listening: true })}>{t("teach.restGo")}</button>
          )}
          {stop}
        </>
      );
      break;
    case "press":
      body = (
        <>
          <p className="count">{t("teach.count", { n: phase.n + 1, all: PARTS.length })}</p>
          <progress max={PARTS.length} value={phase.n} aria-hidden />
          {pressing(t(`teach.${PARTS[phase.n]}`), t(PARTS[phase.n] === "home" ? "teach.homeText" : "teach.press"))}
          <div className="actions">
            {phase.n > 0 && <button className="btn btn-quiet" disabled={busy} onClick={() => setPhase({ at: "press", n: phase.n - 1 })}>{t("teach.again")}</button>}
            {stop}
          </div>
        </>
      );
      break;
    case "more":
      body = phase.pressing ? pressing(phase.pressing, t("teach.press")) : (
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) setPhase({ at: "more", pressing: name.trim() }); }}>
          <h1>{t("teach.more")}</h1>
          <p>{t("teach.moreText")}</p>
          {more.length > 0 && <ul className="learned">{more.map((m, i) => <li key={i}>{m}</li>)}</ul>}
          <label className="field">
            {t("teach.moreName")}
            <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="actions">
            <button type="submit" className={name.trim() ? "btn btn-primary" : "btn"} disabled={!name.trim()}>{t("teach.moreGo")}</button>
            <button type="button" className={name.trim() ? "btn" : "btn btn-primary"} disabled={busy} onClick={() => run(async () => { await study.stop(); setPhase({ at: "done", deaf: false }); })}>
              {t("teach.finish")}
            </button>
          </div>
        </form>
      );
      break;
    case "done":
      body = (
        <>
          <h1>{t("teach.done")}</h1>
          {phase.deaf && <p>{t("teach.deaf")}</p>}
          <p>{t("teach.doneText")}</p>
          <div className="actions">
            <button className="btn btn-primary" disabled={!recording} onClick={onEnd}>{t("rec.end")}</button>
            <button className="btn" onClick={() => setPhase({ at: "find" })}>{t("teach.another")}</button>
          </div>
        </>
      );
  }
  return (
    <div className="teach">
      <div className="tag" ref={card} tabIndex={-1}>{body}</div>
    </div>
  );
}

type AboutProps = { found: Found; busy: boolean; onAnswer: (answers: Record<string, unknown>) => void; children: ReactNode };

function About({ found, busy, onAnswer, children }: AboutProps) {
  const [brand, setBrand] = useState("");
  const [model, setModel] = useState("");
  const [mode, setMode] = useState("");
  const [notes, setNotes] = useState("");
  const [has, setHas] = useState<string[]>([]);
  const complete = !!brand.trim() && !!model.trim();
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (complete) onAnswer({ brand: brand.trim(), model: model.trim(), mode: mode.trim(), has, notes: notes.trim() }); }}>
      <h1>{t("teach.about")}</h1>
      {found.name && <p>{t("teach.foundAs", { name: found.name })}</p>}
      <div className="two">
        <label className="field">{t("teach.brand")}<input autoFocus maxLength={60} value={brand} onChange={(e) => setBrand(e.target.value)} /></label>
        <label className="field">{t("teach.model")}<input maxLength={100} value={model} onChange={(e) => setModel(e.target.value)} /></label>
      </div>
      <label className="field">{t("teach.mode")}<input maxLength={100} placeholder={t("teach.modeHint")} value={mode} onChange={(e) => setMode(e.target.value)} /></label>
      <fieldset>
        <legend>{t("teach.has")}</legend>
        {EXTRAS.map((x) => (
          <label key={x} className="check">
            <input type="checkbox" checked={has.includes(x)} onChange={(e) => setHas(e.target.checked ? [...has, x] : has.filter((h) => h !== x))} />
            {t(`teach.${x}`)}
          </label>
        ))}
      </fieldset>
      <label className="field">{t("teach.notes")}<textarea rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={!complete || busy}>{t("teach.next")}</button>
        {children}
      </div>
    </form>
  );
}
