import { useEffect, useState } from "react";
import { logError, openReport, problemDetails } from "../lib/api.ts";
import { t } from "../lib/i18n.ts";
import { reportText, reportUrl } from "../lib/problem.ts";
import { useToast } from "../lib/toasts.tsx";
import { Question } from "./Question.tsx";

/** Everything in a report is on the screen and can be changed. The user sends it on GitHub. */
export function Report({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [happened, setHappened] = useState("");
  const [details, setDetails] = useState("");
  useEffect(() => {
    let current = true;
    problemDetails().then((d) => current && setDetails(d), (e) => logError(String(e)));
    return () => {
      current = false;
    };
  }, []);

  const text = reportText(happened, details);
  const copy = () => navigator.clipboard.writeText(text).then(() => true, () => false);
  const copyOnly = async () => {
    const copied = await copy();
    toast({ text: t(copied ? "report.copied" : "report.notCopied"), tone: copied ? "info" : "error" });
  };
  const open = async () => {
    const { url, whole } = reportUrl(text, t("report.paste"));
    if (!whole && !(await copy())) return toast({ text: t("report.notCopied"), tone: "error" });
    try {
      await openReport(url);
      if (!whole) toast({ text: t("report.pasteThere"), tone: "info" });
      onClose();
    } catch (e) {
      toast({ text: String(e), tone: "error" });
    }
  };
  return (
    <Question title={t("report.title")} onNo={onClose}>
      <label className="field">
        {t("report.happened")}
        <textarea data-first rows={4} value={happened} onChange={(e) => setHappened(e.target.value)} />
      </label>
      <label className="field">
        {t("report.details")}
        <textarea className="details" rows={6} spellCheck={false} value={details} onChange={(e) => setDetails(e.target.value)} />
      </label>
      <p className="small">{t("report.where")}</p>
      <div className="actions">
        <button className="btn btn-primary" disabled={!happened.trim()} onClick={open}>{t("report.open")}</button>
        <button className="btn" disabled={!text} onClick={copyOnly}>{t("report.copy")}</button>
        <button className="btn" onClick={onClose}>{t("cancel")}</button>
      </div>
    </Question>
  );
}
