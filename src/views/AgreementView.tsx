import { useState } from "react";
import { LanguagePicker } from "../components/LanguagePicker.tsx";
import { Terms } from "../components/Terms.tsx";
import { getLanguage, t, type Lang } from "../lib/i18n.ts";
import { leave } from "../lib/pulse.ts";
import { useToast } from "../lib/toasts.tsx";

/** The first thing in Fettle Pulse. Until someone agrees, nothing is recorded and no controller is looked for. */
export function AgreementView({ onAgree, onLanguage }: { onAgree: () => Promise<void>; onLanguage: (lang: Lang) => void }) {
  const toast = useToast();
  const [accepts, setAccepts] = useState(false);
  const [records, setRecords] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    await work().catch((e) => toast({ text: String(e), tone: "error" }));
    setBusy(false);
  };
  return (
    <div className="agreement">
      <div className="agreement-head">
        <h1>{t("terms.title")}</h1>
        <LanguagePicker value={getLanguage()} label={t("set.language")} onChange={onLanguage} />
      </div>
      <p>{t("terms.lead")}</p>
      <Terms key={getLanguage()} />
      <label className="check">
        <input type="checkbox" checked={accepts} onChange={(e) => setAccepts(e.target.checked)} />
        {t("terms.accept")}
      </label>
      <label className="check">
        <input type="checkbox" checked={records} onChange={(e) => setRecords(e.target.checked)} />
        {t("terms.record")}
      </label>
      <div className="agreement-foot">
        <button className="btn btn-primary" disabled={!accepts || !records || busy} onClick={() => run(onAgree)}>{t("terms.yes")}</button>
        <button className="btn" disabled={busy} onClick={() => run(leave)}>{t("terms.no")}</button>
      </div>
    </div>
  );
}
