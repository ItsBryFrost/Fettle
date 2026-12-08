import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { logError, uiReady } from "./lib/api.ts";
import { t } from "./lib/i18n.ts";
import { recordScreen } from "./lib/recorder.ts";
import { ToastProvider } from "./lib/toasts.tsx";
import "./styles/tokens.css";
import "./styles/app.css";

window.addEventListener("error", (e) => logError(`${e.message} ${e.error?.stack ?? ""}`));
window.addEventListener("unhandledrejection", (e) => logError(`unhandled: ${e.reason?.stack ?? e.reason}`));

// Fettle Pulse has its own look. Written out like this, the normal Fettle is built without it.
if (import.meta.env.MODE === "pulse") await import("./styles/pulse.css");
recordScreen();

// Feel like a desktop app in release builds: no browser right-click menu.
if (import.meta.env.PROD) document.addEventListener("contextmenu", (e) => e.preventDefault());

class Safety extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    logError(`screen failed: ${error.stack ?? error}`);
    uiReady().catch(() => {}); // it may have failed before the window was shown
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="connect" role="alert">
        <h1>{t("error.title")}</h1>
        <p className="lead">{t("error.text")}</p>
        <button className="btn btn-primary" onClick={() => location.reload()}>{t("error.reload")}</button>
      </div>
    );
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Safety>
      <ToastProvider>
        <App />
      </ToastProvider>
    </Safety>
  </StrictMode>,
);
