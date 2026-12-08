import { useEffect, useState } from "react";
import { Events } from "../components/Events.tsx";
import { Question } from "../components/Question.tsx";
import { Scene } from "../components/Scene.tsx";
import { Signal } from "../components/Signal.tsx";
import { Terms } from "../components/Terms.tsx";
import { Totals } from "../components/Totals.tsx";
import { NotLive, type ControllerChoice } from "../components/WithController.tsx";
import { onFrame, watch } from "../lib/api.ts";
import { nameOf, percent } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { Controller, Frame } from "../lib/pad.ts";
import { isNew, leave, type Pulse } from "../lib/pulse.ts";
import { useToast } from "../lib/toasts.tsx";

type Props = ControllerChoice & { pulse: Pulse; onTeach: () => void };

export function LabView({ pulse, onTeach, ...choice }: Props) {
  const recording = pulse.state?.recording;
  return (
    <div className="lab">
      <Device {...choice} onTeach={onTeach} />
      {recording && <Totals counts={recording.counts} />}
      <section className="panel">
        <h2>{t("lab.timeline")}</h2>
        {recording ? <div className="events-box"><Events events={[...recording.recent].reverse()} /></div> : <p>{t("lab.quiet")}</p>}
      </section>
      <Taking />
    </div>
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
