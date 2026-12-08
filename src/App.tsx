import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Question } from "./components/Question.tsx";
import { PulseMark } from "./components/PulseMark.tsx";
import { RecordingStrip } from "./components/RecordingStrip.tsx";
import { UpdateCard } from "./components/UpdateCard.tsx";
import { WindowControls } from "./components/WindowControls.tsx";
import { answerClosing, inApp, loadSettings, logError, onClosing, onControllers, onHidden, preview, saveSettings, uiReady, type Settings } from "./lib/api.ts";
import { ELITE } from "./lib/elite.ts";
import { setLanguage, systemLanguage, t, useLanguage, type Lang } from "./lib/i18n.ts";
import { forgetOthers } from "./lib/light.ts";
import type { Controller } from "./lib/pad.ts";
import { usePulse } from "./lib/pulse.ts";
import { note, PULSE } from "./lib/recorder.ts";
import { useToast } from "./lib/toasts.tsx";
import { useUpdates } from "./lib/useUpdates.ts";
import { AgreementView } from "./views/AgreementView.tsx";
import { BenchView } from "./views/BenchView.tsx";
import { CalibrateView } from "./views/CalibrateView.tsx";
import { CheckupView } from "./views/CheckupView.tsx";
import { LabView } from "./views/LabView.tsx";
import { LightsView } from "./views/LightsView.tsx";
import { ProfilesView } from "./views/ProfilesView.tsx";
import { ReportsView } from "./views/ReportsView.tsx";
import { SettingsView } from "./views/SettingsView.tsx";
import { TeachView } from "./views/TeachView.tsx";

const ALL_PAGES = ["lab", "bench", "reports", "checkup", "calibrate", "lights", "profiles", "settings"] as const;
const PAGES = ALL_PAGES.filter((p) => PULSE || (p !== "lab" && p !== "reports"));
/** "teach" is opened from the Lab. */
type Page = (typeof PAGES)[number] | "teach";

const windowsIsLight = window.matchMedia("(prefers-color-scheme: light)");

function applyTheme(theme: Settings["theme"]) {
  // Fettle Pulse has only one look.
  const light = PULSE ? false : theme === "system" ? windowsIsLight.matches : theme === "light";
  document.documentElement.dataset.theme = light ? "light" : "dark";
  if (inApp) {
    // What shows for a moment at the edges while the window is being resized.
    const color = getComputedStyle(document.documentElement).getPropertyValue("--chrome").trim();
    getCurrentWindow().setBackgroundColor(color as `#${string}`).catch((e) => logError(String(e)));
  }
}

const asLang = (code: string | null): Lang => (code === "en" || code === "pt" || code === "es" ? code : systemLanguage());

export default function App() {
  useLanguage();
  const toast = useToast();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [page, setPage] = useState<Page>((preview.get("page") as Page | null) ?? PAGES[0]);
  const [controllers, setControllers] = useState<Controller[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [closing, setClosing] = useState(false);
  const [notes, setNotes] = useState(preview.get("view") === "notes");
  const updates = useUpdates();
  // Never changes while it runs.
  const pulse = PULSE ? usePulse() : null;
  const [review, setReview] = useState(preview.get("review"));
  const nav = useRef<HTMLElement>(null);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    let current = true;
    loadSettings()
      .catch((e) => {
        logError(String(e));
        return { settings: { theme: "system", language: null, onClose: "ask", warnBattery: true } as Settings, recovered: false, updated: false };
      })
      .then(({ settings, recovered, updated }) => {
        if (!current) return;
        setLanguage(asLang(settings.language));
        applyTheme(settings.theme);
        setSettings(settings);
        if (recovered) toast({ text: t("set.recovered"), tone: "error" });
        const read = () => {
          setNotes(true);
          setPage("settings");
        };
        if (updated) toast({ text: t("update.done", { v: __APP_VERSION__ }), tone: "info", action: { label: t("update.new"), run: read } });
      });
    const stops = [
      onControllers((list) => {
        forgetOthers(list);
        setControllers(list);
      }),
      onClosing(() => setClosing(true)),
      // Nobody is looking, so a calibration can't go on. Leaving its page ends it.
      onHidden(() => setPage((p) => (p === "calibrate" ? "bench" : p))),
    ];
    return () => {
      current = false;
      stops.forEach((stop) => stop());
    };
  }, [toast]);

  // Show the window once there's something in it.
  const ready = settings !== null && (!pulse || pulse.state !== null);
  useEffect(() => {
    if (ready) uiReady().catch((e) => logError(String(e)));
  }, [ready]);

  const theme = settings?.theme;
  useEffect(() => {
    if (!theme) return;
    const follow = () => applyTheme(theme);
    windowsIsLight.addEventListener("change", follow);
    return () => windowsIsLight.removeEventListener("change", follow);
  }, [theme]);

  const change = (next: Settings) => {
    setSettings(next);
    setLanguage(asLang(next.language));
    applyTheme(next.theme);
    saveSettings(next).catch((e) => toast({ text: String(e), tone: "error" }));
  };

  const answer = (how: "stay" | "quit" | "cancel", always = false) => {
    setClosing(false);
    const done = () => answerClosing(how).catch((e) => toast({ text: String(e), tone: "error" }));
    if (!settings || !always || how === "cancel") return void done();
    const next = { ...settings, onClose: how };
    setSettings(next);
    // Saved before Fettle is gone. If that fails, it only asks again next time.
    void saveSettings(next).catch((e) => logError(String(e))).then(done);
  };

  const agreed = pulse?.state?.agreed;
  useEffect(() => {
    if (agreed) note("page", { page });
  }, [page, agreed]);
  const showRecording = (name: string | null) => {
    setReview(name);
    setPage("reports");
  };

  // Coming back to Settings later shows Settings.
  useEffect(() => {
    if (page !== "settings") setNotes(false);
  }, [page]);

  // Only these have profiles inside.
  const hasProfiles = page === "profiles" || (controllers ?? []).some((c) => c.family === "eightbitdo" || c.name?.startsWith("8BitDo") || c.name === ELITE);
  const turnPage = useCallback((by: number) => {
    const pages = PAGES.filter((p) => p !== "profiles" || hasProfiles);
    setPage((p) => pages[(pages.indexOf(p === "teach" ? "lab" : p) + by + pages.length) % pages.length]);
    nav.current?.focus();
  }, [hasProfiles]);

  // Ctrl+Tab turns pages from anywhere. In the menu, Tab does too, Enter goes into the page, Esc comes back.
  const onKeyDown = (e: KeyboardEvent) => {
    const inMenu = nav.current?.contains(e.target as Node) ?? false;
    if (e.key === "Tab" && (e.ctrlKey || inMenu)) {
      e.preventDefault();
      turnPage(e.shiftKey ? -1 : 1);
    } else if (e.key === "Enter" && inMenu) {
      e.preventDefault();
      const first = main.current?.querySelector<HTMLElement>("button:not(:disabled)");
      (first ?? main.current)?.focus();
    } else if (e.key === "Escape" && !inMenu) {
      nav.current?.focus();
    }
  };

  if (!settings || !ready) return null;
  const asking = pulse && !agreed;
  const choice = { controllers, chosen, onChoose: setChosen };
  return (
    <div className="app" onKeyDown={onKeyDown}>
      <header className="top" data-tauri-drag-region>
        {PULSE ? <PulseMark /> : (
          <svg className="mark" viewBox="0 0 24 24" aria-hidden>
            <circle className="mark-ring" cx="12" cy="12" r="8.5" />
            <path className="mark-ring" d="M12 1v5M12 18v5M1 12h5M18 12h5" />
            <circle className="mark-stick" cx="12" cy="12" r="4.5" />
          </svg>
        )}
        <span className="wordmark" data-tauri-drag-region>Fettle{PULSE && <b data-tauri-drag-region> Pulse</b>}</span>
        <nav ref={nav} tabIndex={asking ? -1 : 0} aria-label={t("nav.label")}>
          {!asking && PAGES.filter((p) => p !== "profiles" || hasProfiles).map((p) => (
            <button
              key={p}
              tabIndex={-1}
              aria-current={p === page || (p === "lab" && page === "teach") ? "page" : undefined}
              onClick={() => {
                setReview(null);
                setPage(p);
              }}
            >
              {t(`nav.${p}`)}
            </button>
          ))}
        </nav>
        <WindowControls />
      </header>
      {PULSE ? pulse && !asking && <RecordingStrip pulse={pulse} page={page} onEnded={showRecording} /> : <UpdateCard updates={updates} />}
      <main ref={main} tabIndex={-1}>
        {asking ? <AgreementView onAgree={pulse.agree} onLanguage={(language) => change({ ...settings, language })} /> : <>
        {page === "bench" && <BenchView {...choice} onCheckup={() => setPage("checkup")} />}
        {page === "checkup" && <CheckupView {...choice} onCalibrate={() => setPage("calibrate")} />}
        {page === "calibrate" && <CalibrateView {...choice} onCheckup={() => setPage("checkup")} />}
        {page === "lights" && <LightsView {...choice} warns={settings.warnBattery} />}
        {page === "profiles" && <ProfilesView {...choice} />}
        {page === "settings" && <SettingsView settings={settings} onChange={change} updates={updates} notes={notes} onNotes={setNotes} />}
        {PULSE && pulse && page === "lab" && <LabView {...choice} pulse={pulse} onTeach={() => setPage("teach")} />}
        {PULSE && pulse && page === "reports" && <ReportsView running={pulse.state?.recording?.name} review={review} onReview={setReview} />}
        {PULSE && pulse && page === "teach" && (
          <TeachView
            controllers={controllers}
            pulse={pulse}
            onBack={() => setPage("lab")}
            onEnd={() => void pulse.end().then(showRecording, (e) => toast({ text: String(e), tone: "error" }))}
          />
        )}
        </>}
      </main>
      {closing && <ClosingQuestion onAnswer={answer} />}
    </div>
  );
}

function ClosingQuestion({ onAnswer }: { onAnswer: (how: "stay" | "quit" | "cancel", always?: boolean) => void }) {
  const [always, setAlways] = useState(false);
  return (
    <Question title={t("closing.title")} onNo={() => onAnswer("cancel")}>
      <p>{t("closing.text")}</p>
      <label className="check">
        <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
        {t("closing.always")}
      </label>
      <div className="actions">
        <button className="btn btn-primary" data-first onClick={() => onAnswer("stay", always)}>{t("closing.stay")}</button>
        <button className="btn" onClick={() => onAnswer("quit", always)}>{t("closing.quit")}</button>
      </div>
    </Question>
  );
}
