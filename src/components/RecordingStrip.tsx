import { useRef, useState } from "react";
import { t } from "../lib/i18n.ts";
import { clock, type Pulse } from "../lib/pulse.ts";
import { useToast } from "../lib/toasts.tsx";
import { Question } from "./Question.tsx";

/** On every page of Fettle Pulse: whether it's recording, and what to do about it. */
export function RecordingStrip({ pulse, page, onEnded }: { pulse: Pulse; page: string; onEnded: (name: string) => void }) {
  const toast = useToast();
  const [marking, setMarking] = useState(false);
  const [text, setText] = useState("");
  const began = useRef(0);
  const recording = pulse.state?.recording;
  const run = (work: () => Promise<void>) => void work().catch((e) => toast({ text: String(e), tone: "error" }));

  const save = () => run(async () => {
    await pulse.mark(text.trim(), page, Math.round(performance.now() - began.current));
    setMarking(false);
    setText("");
    toast({ text: t("rec.marked"), tone: "info" });
  });
  const end = () => run(async () => {
    const name = await pulse.end();
    if (name) onEnded(name);
  });
  return (
    <div className={recording ? "strip on" : "strip"}>
      <i aria-hidden />
      <span>{t(recording ? "rec.on" : "rec.off")}</span>
      {recording ? (
        <>
          <time>{clock(recording.ms)}</time>
          <button className="btn" onClick={() => { began.current = performance.now(); setMarking(true); }}>{t("rec.mark")}</button>
          <button className="btn btn-primary" onClick={end}>{t("rec.end")}</button>
        </>
      ) : (
        <button className="btn btn-primary" onClick={() => run(pulse.begin)}>{t("rec.start")}</button>
      )}
      {marking && recording && (
        <Question title={t("rec.mark")} onNo={() => setMarking(false)}>
          <label className="field">
            {t("report.happened")}
            <textarea data-first rows={4} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <p className="small">{t("rec.markNote")}</p>
          <div className="actions">
            <button className="btn btn-primary" disabled={!text.trim()} onClick={save}>{t("rec.save")}</button>
            <button className="btn" onClick={() => setMarking(false)}>{t("cancel")}</button>
          </div>
        </Question>
      )}
    </div>
  );
}
