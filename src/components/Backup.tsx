import { useEffect, useState } from "react";
import { backUp, forgetBackup, openBackup, preview, restoreBackup, type BackupSummary, type Settings } from "../lib/api.ts";
import { date } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { useToast } from "../lib/toasts.tsx";
import { Question } from "./Question.tsx";

export function Backup({ onRestored }: { onRestored: (s: Settings) => void }) {
  const toast = useToast();
  const [found, setFound] = useState<BackupSummary | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (preview.get("view") === "restore") void openBackup().then(setFound);
  }, []);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    await work().catch((e) => toast({ text: String(e), tone: "error" }));
    setBusy(false);
  };
  const save = () => run(async () => {
    const today = new Date();
    const name = `Fettle ${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}.json`;
    if (await backUp(name)) toast({ text: t("backup.saved"), tone: "info" });
  });
  const restore = () => run(async () => {
    setFound(null);
    onRestored(await restoreBackup());
    toast({ text: t("backup.restored"), tone: "info" });
  });
  const no = () => {
    forgetBackup();
    setFound(null);
  };
  return (
    <div>
      <p>{t("backup.text")}</p>
      <div className="buttons">
        <button className="btn" disabled={busy} onClick={save}>{t("backup.save")}</button>
        <button className="btn" disabled={busy} onClick={() => run(async () => setFound(await openBackup()))}>{t("backup.restore")}</button>
      </div>
      {found && (
        <Question title={t("backup.question")} onNo={no}>
          <p>{t("backup.found", { date: date(found.at), controllers: found.controllers, checkups: found.checkups })}</p>
          <p>{t("backup.adds")}</p>
          <p>{t("backup.replaces")}</p>
          <div className="actions">
            <button className="btn btn-primary" data-first onClick={restore}>{t("backup.yes")}</button>
            <button className="btn" onClick={no}>{t("cancel")}</button>
          </div>
        </Question>
      )}
    </div>
  );
}
