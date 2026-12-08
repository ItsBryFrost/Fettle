import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Events } from "../components/Events.tsx";
import { Question } from "../components/Question.tsx";
import { Totals } from "../components/Totals.tsx";
import { moment, nameOf, number } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { clock, deleteSession, openDiscord, openSession, sessions, showReport, type PulseEvent, type Session } from "../lib/pulse.ts";
import { useToast } from "../lib/toasts.tsx";

/** "2026-12-08 15-04-05", the name of its file. */
function when(name: string) {
  const [day, time] = name.split(" ");
  const at = new Date(`${day}T${time?.replaceAll("-", ":")}`).getTime();
  return Number.isNaN(at) ? name : moment(at);
}

type Props = { running?: string; review: string | null; onReview: (name: string | null) => void };

/** Every recording on this PC, and where its file is. */
export function ReportsView({ running, review, onReview }: Props) {
  const toast = useToast();
  const [list, setList] = useState<Session[] | null>(null);
  // One more when a recording ends, one less when it's deleted.
  useEffect(() => {
    if (review) return;
    let current = true;
    sessions().then((s) => current && setList(s), (e) => toast({ text: String(e), tone: "error" }));
    return () => {
      current = false;
    };
  }, [running, review, toast]);
  if (review) return <Review key={review} name={review} onBack={() => onReview(null)} />;
  return (
    <div className="lab">
      <section className="panel">
        <h1>{t("nav.reports")}</h1>
        <p>{t("reports.send")}</p>
        {running && <p>{t("reports.running")}</p>}
      </section>
      {list && !list.length && <section className="panel"><p>{t("lab.noPast")}</p></section>}
      {list && list.length > 0 && (
        <ul className="reports">
          {list.map((s) => (
            <li key={s.name} className="panel">
              <div>
                <h2>{when(s.name)} <time aria-label={t("review.length")}>{clock(s.ms)}</time></h2>
                <p>{[...new Set(s.controllers.map(nameOf))].join(", ") || t("reports.noController")}</p>
                <p className="data">{[`${t("lab.errors")}: ${s.counts.errors}`, `${t("lab.marks")}: ${s.counts.marks}`, s.cut && t("lab.cut")].filter(Boolean).join(" · ")}</p>
                <FilePath session={s} />
              </div>
              <ShowFile name={s.name} />
              <button className="btn" onClick={() => onReview(s.name)}>{t("reports.look")}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const FilePath = ({ session }: { session: Session }) => session.report && <p className="data path">{session.report}</p>;

function ShowFile({ name }: { name: string }) {
  const toast = useToast();
  const show = () => showReport(name).then(() => toast({ text: t("reports.shown"), tone: "info" }), (e) => toast({ text: String(e), tone: "error" }));
  return <button className="btn btn-primary" onClick={show}>{t("reports.show")}</button>;
}

/** At a time, so a long recording doesn't slow the window down. */
const ROWS = 200;

/** What's in a recording, before it's sent. */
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

  const events = found?.events.filter((e) => all || e.l || e.k === "mark") ?? [];
  let body: ReactNode = null;
  if (found) {
    body = (
      <>
        <Totals counts={found.session.counts} />
        <section className="panel">
          <p>{t("reports.send")}</p>
          <FilePath session={found.session} />
          <div className="actions">
            <ShowFile name={name} />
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
