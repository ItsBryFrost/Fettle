import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import { inApp } from "../lib/api.ts";
import { t } from "../lib/i18n.ts";

/** Not reachable with Tab, like in other Windows apps: Alt+F4 and Win+arrows do the same. */
export function WindowControls() {
  const [maximized, setMaximized] = useState(false);
  const win = inApp ? getCurrentWindow() : null;

  useEffect(() => {
    if (!inApp) return;
    const win = getCurrentWindow();
    const check = () => void win.isMaximized().then(setMaximized);
    check();
    const unlisten = win.onResized(check);
    return () => void unlisten.then((off) => off());
  }, []);

  const button = (label: string, path: string, run: () => void, className = "") => (
    <button tabIndex={-1} className={className} aria-label={label} title={label} onClick={run}>
      <svg viewBox="0 0 10 10" aria-hidden>
        <path d={path} />
      </svg>
    </button>
  );

  return (
    <div className="wincontrols">
      {button(t("win.minimize"), "M0 5H10", () => void win?.minimize())}
      {maximized
        ? button(t("win.restore"), "M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2", () => void win?.toggleMaximize())
        : button(t("win.maximize"), "M.5 .5h9v9h-9z", () => void win?.toggleMaximize())}
      {button(t("win.close"), "M0 0L10 10M10 0L0 10", () => void win?.close(), "close")}
    </div>
  );
}
