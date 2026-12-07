import { useEffect, useState } from "react";
import { setStartsWithWindows, startsWithWindows } from "../lib/api.ts";
import { t } from "../lib/i18n.ts";
import { useToast } from "../lib/toasts.tsx";

export function StartWithWindows() {
  const toast = useToast();
  /** `null` until Windows has answered. Task Manager can change it too, so it isn't one of our settings. */
  const [on, setOn] = useState<boolean | null>(null);

  useEffect(() => {
    let current = true;
    const ask = () => void startsWithWindows().then((v) => current && setOn(v), () => {});
    ask();
    window.addEventListener("focus", ask);
    return () => {
      current = false;
      window.removeEventListener("focus", ask);
    };
  }, []);

  const change = (next: boolean) => {
    setOn(next);
    setStartsWithWindows(next).catch((e) => {
      setOn(!next);
      toast({ text: String(e), tone: "error" });
    });
  };
  return (
    <label className="check">
      <input type="checkbox" checked={on ?? false} disabled={on === null} onChange={(e) => change(e.target.checked)} />
      {t("start.label")}
    </label>
  );
}
