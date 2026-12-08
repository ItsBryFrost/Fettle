import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Events } from "../components/Events.tsx";
import { Question } from "../components/Question.tsx";
import { Scene } from "../components/Scene.tsx";
import { Signal } from "../components/Signal.tsx";
import { Terms } from "../components/Terms.tsx";
import { NotLive, type ControllerChoice } from "../components/WithController.tsx";
import { onFrame, watch } from "../lib/api.ts";
import { moment, nameOf, percent } from "../lib/format.ts";
import { locale, t } from "../lib/i18n.ts";
import type { Controller, Frame } from "../lib/pad.ts";
import { clock, deleteSession, exportSession, isNew, leave, openDiscord, openSession, sessions, type Counts, type Pulse, type PulseEvent, type Session } from "../lib/pulse.ts";
import { useToast } from "../lib/toasts.tsx";

const number = (n: number) => new Intl.NumberFormat(locale()).format(n);

/** "2026-12-08 15-04-05", the name of its file. */
function when(name: string) {
  const [day, time] = name.split(" ");
  const at = new Date(`${day}T${time?.replaceAll("-", ":")}`).getTime();
  return Number.isNaN(at) ? name : moment(at);
}

type Props = ControllerChoice & { pulse: Pulse; review: string | null; onReview: (name: string | null) => void; onTeach: () => void };

export function LabView({ pulse, review, onReview, onTeach, ...choice }: Props) {
  if (review) return <Review key={review} name={review} onBack={() => onReview(null)} />;
  const recording = pulse.state?.recording;
  return (
    <div className="lab">
      <Device {...choice} onTeach={onTeach} />
      {recording && <Totals counts={recording.counts} />}
      <section className="panel">
        <h2>{t("lab.timeline")}</h2>
        {recording ? <div className="events-box"><Events events={[...recording.recent].reverse()} /></div> : <p>{t("lab.quiet")}</p>}
      </section>
      <Past running={recording?.name} onReview={onReview} />
      <Taking />
    </div>
  );
}

function Totals({ counts }: { counts: Counts }) {
  return (
    <dl className="totals">
      {(["events", "inputs", "warnings", "errors", "marks"] as const).map((c) => (
        <div key={c} className={counts[c] ? `panel some-${c}` : "panel"}>
          <dt>{t(`lab.${c}`)}</dt>
          <dd>{number(counts[c])}</dd>
        </div>
      ))}
    </dl>
  );
}

function Device({ controllers, chosen, onChoose, onTeach }: ControllerChoice & { onTeach: () => void }) {
  const current = controllers?.find((c) => c.id === chosen) ?? controllers?.find((c) => c.status === "live") ?? controllers?.[0];
  const [frame, setFrame] = useState<Frame | null>(null);
  const id = current?.status === "live" ? current.id : null;
  useEffect(() => {
    setFrame(null);
    if (!id) return;
    const stop = onFrame((f) => f.id === id && setFrame(f));
    watch(id);
    return () => {
      stop();
      watch(null);
    };
  }, [id]);
  const teach = (primary: boolean) => <button className={primary ? "btn btn-primary" : "btn"} onClick={onTeach}>{t("teach.title")}</button>;
  if (!current) {
    return (
      <section className="panel">
        <h2>{controllers ? t("lab.none") : t("bench.looking")}</h2>
        {controllers && <p>{t("lab.noneText")}</p>}
        {teach(true)}
      </section>
    );
  }
  const picks = controllers!.length > 1 && (
    <select aria-label={t("bench.choose")} value={current.id} onChange={(e) => onChoose(e.target.value)}>
      {controllers!.map((c) => <option key={c.id} value={c.id}>{nameOf(c)}, {t(`tag.${c.connection}`)}</option>)}
    </select>
  );
  return (
    <>
      <div className="lab-top">
        <section className="panel device">
          <div className="panel-head">
            <h2>{nameOf(current)}</h2>
            {picks || <span className="data">{facts(current, frame)}</span>}
          </div>
          <Scene key={current.id} controller={current} frame={frame} />
          {picks && <p className="data">{facts(current, frame)}</p>}
        </section>
        {current.status === "live" ? <Signal key={current.id} frame={frame} /> : <section className="panel"><NotLive status={current.status} /></section>}
      </div>
      <section className={isNew(current) ? "panel offer wanted" : "panel offer"}>
        <div>
          <h2>{t(isNew(current) ? "teach.new" : "teach.other")}</h2>
          <p>{t(isNew(current) ? "teach.newText" : "teach.lead")}</p>
        </div>
        {teach(isNew(current))}
      </section>
    </>
  );
}

const facts = (c: Controller, frame: Frame | null) =>
  [t(`tag.${c.connection}`), frame?.battery && `${t("tag.battery")} ${percent(frame.battery.percent / 100)}`].filter(Boolean).join(" · ");

function Past({ running, onReview }: { running?: string; onReview: (name: string) => void }) {
  const toast = useToast();
  const [list, setList] = useState<Session[]>([]);
  // One more when a recording ends.
  useEffect(() => {
    let current = true;
    sessions().then((s) => current && setList(s), (e) => toast({ text: String(e), tone: "error" }));
    return () => {
      current = false;
    };
  }, [running, toast]);
  return (
    <section className="panel">
      <h2>{t("lab.past")}</h2>
      {!list.length && <p>{t("lab.noPast")}</p>}
      {list.length > 0 && (
        <ul className="past">
          {list.map((s) => (
            <li key={s.name}>
              <button onClick={() => onReview(s.name)}>
                <strong>{when(s.name)}</strong>
                <time>{clock(s.ms)}</time>
                <span>
                  {[s.counts.errors && `${t("lab.errors")}: ${s.counts.errors}`, s.counts.marks && `${t("lab.marks")}: ${s.counts.marks}`, s.cut && t("lab.cut")].filter(Boolean).join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Taking() {
  const toast = useToast();
  const [asking, setAsking] = useState<"terms" | "leave" | null>(null);
  const close = () => setAsking(null);
  return (
    <section className="panel taking">
      <h2>{t("lab.test")}</h2>
      <button className="btn" onClick={() => setAsking("terms")}>{t("lab.terms")}</button>
      <button className="btn" onClick={() => setAsking("leave")}>{t("lab.leave")}</button>
      {asking === "terms" && (
        <Question title={t("terms.name")} onNo={close}>
          <Terms />
          <div className="actions"><button className="btn btn-primary" data-first onClick={close}>{t("win.close")}</button></div>
        </Question>
      )}
      {asking === "leave" && (
        <Question title={t("lab.leaveTitle")} onNo={close}>
          <p>{t("lab.leaveText")}</p>
          <div className="actions">
            <button className="btn btn-primary" data-first onClick={close}>{t("cancel")}</button>
            <button className="btn" onClick={() => leave().catch((e) => toast({ text: String(e), tone: "error" }))}>{t("lab.leaveYes")}</button>
          </div>
        </Question>
      )}
    </section>
  );
}

/** At a time, so a long recording doesn't slow the window down. */
const ROWS = 200;

/** What's in a recording, before it's saved as a report. */
function Review({ name, onBack }: { name: string; onBack: () => void }) {
  const toast = useToast();
  const [found, setFound] = useState<{ session: Session; events: PulseEvent[] } | null>(null);
  const [all, setAll] = useState(true);
  const [rows, setRows] = useState(ROWS);
  const [deleting, setDeleting] = useState(false);
  const fail = useCallback((e: unknown) => toast({ text: String(e), tone: "error" }), [toast]);
  useEffect(() => {
    let current = true;
    openSession(name).then((f) => current && setFound(f), (e) => {
      fail(e);
      if (current) onBack();
    });
    return () => {
      current = false;
    };
    // `onBack` is new every second, with the clock.
  }, [name, fail]);

  const save = () => exportSession(name).then((saved) => saved && toast({ text: t("review.saved"), tone: "info" }), fail);
  const events = found?.events.filter((e) => all || e.l || e.k === "mark") ?? [];
  let body: ReactNode = null;
  if (found) {
    body = (
      <>
        <Totals counts={found.session.counts} />
        <section className="panel">
          <p>{t("review.send")}</p>
          <div className="actions">
            <button className="btn btn-primary" onClick={save}>{t("review.export")}</button>
            <button className="btn" onClick={() => openDiscord().catch(fail)}>{t("review.discord")}</button>
            <button className="btn" onClick={() => setDeleting(true)}>{t("review.delete")}</button>
          </div>
        </section>
        <section className="panel">
          <div className="panel-head">
            <p>{t("review.movements", { n: number(found.session.counts.inputs) })}</p>
            <div className="feels" role="radiogroup" aria-label={t("review.show")}>
              <button role="radio" aria-checked={all} onClick={() => setAll(true)}>{t("review.all")}</button>
              <button role="radio" aria-checked={!all} onClick={() => setAll(false)}>{t("review.problems")}</button>
            </div>
          </div>
          {events.length ? <Events events={events.slice(0, rows)} /> : <p>{t("review.nothing")}</p>}
          {events.length > rows && <button className="btn" onClick={() => setRows(rows + ROWS)}>{t("review.more")}</button>}
        </section>
      </>
    );
  }
  return (
    <div className="lab">
      <div className="panel-head">
        <h1>{t("review.title", { when: when(name) })}</h1>
        {found && <time aria-label={t("review.length")}>{clock(found.session.ms)}</time>}
        <button className="btn btn-mat" onClick={onBack}>{t("review.back")}</button>
      </div>
      {body}
      {deleting && (
        <Question title={t("review.deleteTitle")} onNo={() => setDeleting(false)}>
          <p>{t("review.deleteText")}</p>
          <div className="actions">
            <button className="btn btn-primary" data-first onClick={() => setDeleting(false)}>{t("cancel")}</button>
            <button className="btn" onClick={() => deleteSession(name).then(onBack, fail)}>{t("review.delete")}</button>
          </div>
        </Question>
      )}
    </div>
  );
}
