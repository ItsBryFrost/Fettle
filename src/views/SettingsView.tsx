import { useState } from "react";
import { Backup } from "../components/Backup.tsx";
import { LanguagePicker } from "../components/LanguagePicker.tsx";
import { Report } from "../components/Report.tsx";
import { StartWithWindows } from "../components/StartWithWindows.tsx";
import { openLogFolder, preview, tryWarning, type OnClose, type Settings, type Theme } from "../lib/api.ts";
import { getLanguage, t } from "../lib/i18n.ts";
import { MODELS } from "../lib/models.ts";
import { PULSE } from "../lib/recorder.ts";
import { useToast } from "../lib/toasts.tsx";
import type { Updates } from "../lib/useUpdates.ts";
import { PatchNotesView } from "./PatchNotesView.tsx";

const THEMES: Theme[] = ["system", "light", "dark"];
const ON_CLOSE: OnClose[] = ["ask", "stay", "quit"];

type Props = { settings: Settings; onChange: (s: Settings) => void; updates: Updates; notes: boolean; onNotes: (open: boolean) => void };

export function SettingsView({ settings, onChange, updates, notes, onNotes }: Props) {
  const toast = useToast();
  const { answer } = updates;
  const [returned, setReturned] = useState(false);
  const [reporting, setReporting] = useState(preview.get("view") === "report");
  if (notes) return <PatchNotesView onBack={() => { onNotes(false); setReturned(true); }} />;
  return (
    <div className="settings">
      <h1>{t("nav.settings")}</h1>

      {!PULSE && <section>
        <h2>{t("set.appearance")}</h2>
        <div className="choices" role="radiogroup" aria-label={t("set.appearance")}>
          {THEMES.map((theme) => (
            <button key={theme} role="radio" aria-checked={settings.theme === theme} onClick={() => onChange({ ...settings, theme })}>
              {t(`set.${theme}`)}
            </button>
          ))}
        </div>
      </section>}

      <section>
        <h2>{t("set.language")}</h2>
        <LanguagePicker value={getLanguage()} label={t("set.language")} onChange={(language) => onChange({ ...settings, language })} />
      </section>

      <section>
        <h2>{t("warn.title")}</h2>
        <div>
          <label className="check">
            <input type="checkbox" checked={settings.warnBattery} onChange={(e) => onChange({ ...settings, warnBattery: e.target.checked })} />
            {t("warn.on")}
          </label>
          <p>{t("warn.text")}</p>
          <p>{t("warn.bluetooth")}</p>
          <button className="btn" onClick={() => tryWarning().catch((e) => toast({ text: String(e), tone: "error" }))}>
            {t("warn.try")}
          </button>
        </div>
      </section>

      {!PULSE && <section>
        <h2>{t("set.start")}</h2>
        <div>
          <StartWithWindows />
          <p>{t("set.startText")}</p>
        </div>
      </section>}

      {!PULSE && <section>
        <h2>{t("set.close")}</h2>
        <div>
          <p>{t("set.closeText")}</p>
          <div className="choices" role="radiogroup" aria-label={t("set.close")}>
            {ON_CLOSE.map((onClose) => (
              <button key={onClose} role="radio" aria-checked={settings.onClose === onClose} onClick={() => onChange({ ...settings, onClose })}>
                {t(onClose === "ask" ? "set.closeAsk" : `closing.${onClose}`)}
              </button>
            ))}
          </div>
        </div>
      </section>}

      <section>
        <h2>{t("backup.title")}</h2>
        <Backup onRestored={onChange} />
      </section>

      <section>
        <h2>{t("set.problems")}</h2>
        <div>
          {!PULSE && (
            <>
              <p>{t("set.problemsText")}</p>
              <button className="btn" onClick={() => setReporting(true)}>{t("report.title")}</button>
            </>
          )}
          {reporting && <Report onClose={() => setReporting(false)} />}
          <p className={PULSE ? undefined : "apart"}>{t("set.logText")}</p>
          <button className="btn" onClick={() => openLogFolder().catch((e) => toast({ text: String(e), tone: "error" }))}>
            {t("set.openLog")}
          </button>
        </div>
      </section>

      <section>
        <h2>{t("set.about")}</h2>
        <div>
          <p>{t(PULSE ? "set.pulseVersion" : "set.version", { v: __APP_VERSION__ })}</p>
          <div className="buttons">
            {!PULSE && <button className="btn" disabled={answer === "looking"} onClick={updates.check}>{t("update.check")}</button>}
            <button className="btn" autoFocus={returned} onClick={() => onNotes(true)}>{t("notes.title")}</button>
          </div>
          <p role="status" className="answer">
            {answer === "looking" ? t("update.looking") : answer === "newest" ? t("update.newest") : updates.offer ? t("update.ready", { v: updates.offer.version }) : answer?.error}
          </p>
          <p className="apart">{t("set.made")}</p>
          <p>{t(PULSE ? "set.pulsePrivacy" : "set.privacy")}</p>
          <p>{t("set.credits")}</p>
          <p className="apart">{t("set.models")}</p>
          <ul className="credits">
            {Object.values(MODELS).map((m) => <li key={m.id}>“{m.title}”, {m.by}</li>)}
          </ul>
        </div>
      </section>
    </div>
  );
}
