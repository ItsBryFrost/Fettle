import { useEffect, useRef, useState } from "react";
import { onUpdateProgress, preview } from "../lib/api.ts";
import { getLanguage, t } from "../lib/i18n.ts";
import { changesSince } from "../lib/notes.ts";
import type { Updates } from "../lib/useUpdates.ts";
import { ChangeList } from "../views/PatchNotesView.tsx";
import { Question } from "./Question.tsx";

/** Above every page when there's a new version, except in the middle of a checkup or a calibration. */
export function UpdateCard({ updates }: { updates: Updates }) {
  const [reading, setReading] = useState(preview.get("update") === "new");
  const { offer, installing, install, later } = updates;
  if (installing) return <Installing />;
  if (!offer) return null;
  const changes = changesSince(offer.releases, __APP_VERSION__);
  const lang = getLanguage();
  return (
    <section className="update" aria-label={t("update.ready", { v: offer.version })}>
      <div>
        <h2>{t("update.ready", { v: offer.version })}</h2>
        {changes.length > 0 && <p>{changes.map((c) => c.title[lang]).join(". ")}</p>}
      </div>
      <button className="btn btn-primary" onClick={install}>{t("update.install")}</button>
      {changes.length > 0 && <button className="btn" onClick={() => setReading(true)}>{t("update.new")}</button>}
      <button className="btn" onClick={later}>{t("update.later")}</button>
      {reading && (
        <Question title={t("update.newIn", { v: offer.version })} onNo={() => setReading(false)}>
          {/* Starts at the top, also when it has to scroll. */}
          <div data-first tabIndex={-1}><ChangeList changes={changes} /></div>
          <div className="actions">
            <button className="btn btn-primary" onClick={() => { setReading(false); install(); }}>{t("update.install")}</button>
            <button className="btn" onClick={() => setReading(false)}>{t("close")}</button>
          </div>
        </Question>
      )}
    </section>
  );
}

/** Over everything, so nobody starts something that the restart would cut off. */
function Installing() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [percent, setPercent] = useState(0);
  useEffect(() => {
    dialog.current?.showModal();
    return onUpdateProgress(setPercent);
  }, []);
  const text = t(percent < 100 ? "update.downloading" : "update.restarting");
  return (
    <dialog ref={dialog} className="tag" aria-labelledby="updating" onKeyDown={(e) => e.stopPropagation()} onCancel={(e) => e.preventDefault()} onClose={() => dialog.current?.showModal()}>
      <h1 id="updating">{t("update.title")}</h1>
      <div className="meter" role="progressbar" aria-label={text} aria-valuenow={percent}>
        <span>{text}</span>
        <span>{percent}%</span>
        <i><b style={{ width: `${percent}%` }} /></i>
      </div>
      <p className="small">{t("update.byItself")}</p>
    </dialog>
  );
}
