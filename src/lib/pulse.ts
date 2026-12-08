import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { inApp, logError, preview } from "./api.ts";
import { getLanguage } from "./i18n.ts";
import type { Controller } from "./pad.ts";
import type { Level } from "./recorder.ts";
import { TERMS_VERSION } from "./terms.ts";

/** One line of a recording. See `src-tauri/src/pulse.rs`. */
export type PulseEvent = { t: number; k: string; l?: Exclude<Level, "info">; d: Record<string, unknown> };
export type Counts = { events: number; inputs: number; warnings: number; errors: number; marks: number };
export type Recording = { name: string; ms: number; counts: Counts; recent: PulseEvent[] };
export type PulseState = { agreed: boolean; recording: Recording | null };
export type Session = { name: string; ms: number; counts: Counts; cut: boolean; bytes: number; controllers: Pick<Controller, "name" | "family">[]; report: string | null };

/** `00:04:32` */
export const clock = (ms: number) => [3600, 60, 1].map((s, i) => String(Math.floor(ms / 1000 / s) % (i ? 60 : 1000)).padStart(2, "0")).join(":");

/** Fettle can't do everything with it yet, so it's worth teaching. */
export const isNew = (c: Controller) => !c.known || c.status === "recognized" || c.name === null || c.name === "8BitDo";

/** A line of text for an event. Technical on purpose: it shows what's really in the report. */
export function detail({ k, d }: PulseEvent): string {
  const pad = d.controller as Partial<Controller> | undefined;
  switch (k) {
    case "controller":
    case "left": return [pad?.name ?? pad?.family, pad?.connection, pad?.status, d.numbers].filter(Boolean).join(" · ");
    case "page": return String(d.page);
    case "click": return String(d.on);
    case "change": return `${d.on} → ${d.to}`;
    case "command": return `${d.command} · ${d.ms} ms${d.error ? ` · ${d.error}` : ""}`;
    case "message":
    case "log":
    case "mark": return String(d.text);
    case "window": return d.front ? "in front" : "behind";
    case "freeze": return `${d.ms} ms`;
    case "state": return `${d.cpu}% · ${d.memory} MB${d.rate ? ` · ${d.rate} Hz` : ""}`;
    case "start": return `Fettle Pulse ${d.app}`;
    case "study": return String(d.step ? `${d.step} · ${d.outcome}` : (d.name ?? Object.keys(d).join(", ")));
    default: return Object.values(d).filter((v) => typeof v !== "object").join(" · ");
  }
}

const ask = <T>(command: string, args: Record<string, unknown>, demo: () => T): Promise<T> =>
  inApp ? invoke(command, args) : new Promise((done) => setTimeout(() => done(demo()), 60));

export const sessions = () => ask<Session[]>("pulse_sessions", {}, () => demoSessions);
export const openSession = (name: string) =>
  ask<{ session: Session; events: PulseEvent[] }>("pulse_open", { name }, () => ({ session: demoSessions.find((s) => s.name === name) ?? demoSessions[0], events: demoEvents }));
/** Opens the folder with its report selected. */
export const showReport = (name: string) => ask<void>("pulse_show", { name }, () => {});
export const deleteSession = (name: string) => ask<void>("pulse_delete", { name }, () => void (demoSessions = demoSessions.filter((s) => s.name !== name)));
export const openDiscord = () => ask<void>("pulse_discord", {}, () => {});
export const leave = () => ask<void>("pulse_leave", {}, () => {});

/** What's recorded right now, asked every second while the window can be seen. */
export function usePulse() {
  const [state, setState] = useState<PulseState | null>(null);
  const look = useCallback(async () => {
    try {
      setState(await ask<PulseState>("pulse_state", {}, demoState));
    } catch (e) {
      logError(String(e));
      setState((s) => s ?? { agreed: false, recording: null });
    }
  }, []);
  useEffect(() => {
    void look();
    const timer = window.setInterval(() => document.visibilityState === "visible" && void look(), 1000);
    return () => window.clearInterval(timer);
  }, [look]);
  const then = async <T,>(work: Promise<T>) => {
    const result = await work;
    await look();
    return result;
  };
  return {
    state,
    agree: () => then(ask<void>("pulse_agree", { version: TERMS_VERSION, language: getLanguage() }, () => void (demo.agreed = true))),
    begin: () => then(ask<void>("pulse_begin", {}, () => void Object.assign(demo, { on: true, since: Date.now() }))),
    /** The name of the one that ended. */
    end: () => then(ask<string | null>("pulse_end", {}, () => ((demo.on = false), demoSessions[0].name))),
    /** `ago`: ms since the tester began to write. */
    mark: (text: string, page: string, ago: number) => then(ask<void>("pulse_note", { kind: "mark", level: "info", data: { text, page, ago } }, () => {})),
  };
}
export type Pulse = ReturnType<typeof usePulse>;

// ---------- Teaching a controller. See `src-tauri/src/study.rs` ----------

export type Found = { name: string | null; listening: number; devices: number };
export type Progress = { messages: number; felt: boolean; released: boolean };
export type Outcome = "done" | "absent" | "silent";

let demoStep = 0;
const demoFound: Found = { name: "Wireless Gamepad", listening: preview.has("deaf") ? 0 : 2, devices: 4 };
export const study = {
  look: () => ask<void>("study_look", {}, () => {}),
  found: () => ask<Found | null>("study_found", {}, () => (preview.has("nothing") ? null : demoFound)),
  choose: (id: string) => ask<Found | null>("study_choose", { id }, () => demoFound),
  step: (step: string) => ask<void>("study_step", { step }, () => void (demoStep = Date.now())),
  progress: () =>
    ask<Progress | null>("study_progress", {}, () => {
      const ms = preview.has("still") ? 0 : Date.now() - demoStep;
      return { messages: Math.round(ms / 4), felt: ms > 900, released: ms > 1300 };
    }),
  done: (outcome: Outcome) => ask<void>("study_done", { outcome }, () => {}),
  about: (answers: Record<string, unknown>) => ask<void>("study_about", { answers }, () => {}),
  stop: () => ask<void>("study_stop", {}, () => {}),
};

/** One at a time, in the order hands find them. The names are for the report, the phrases are `teach.<name>`. */
export const PARTS = [
  "south", "east", "west", "north", "up", "down", "left", "right", "l1", "r1", "l2", "r2", "l3", "r3",
  "leftStickRight", "leftStickDown", "rightStickRight", "rightStickDown", "select", "start", "home", "share",
] as const;
export const EXTRAS = ["paddles", "gyro", "touchpad", "lights", "profiles", "turbo", "modes", "app"] as const;

// ---------- Pretend recordings, for the browser ----------

/** `?terms` shows the question, `?ended` has no recording running. */
const demo = { agreed: !preview.has("terms"), on: !preview.has("ended"), since: Date.now() - 272_000 };
const demoCounts: Counts = { events: 184, inputs: 12_480, warnings: 2, errors: 1, marks: 1 };
const demoEvents: PulseEvent[] = [
  { t: 0, k: "start", d: { app: "0.1.0" } },
  { t: 1200, k: "controller", d: { controller: { name: "8BitDo Ultimate C for Xbox", connection: "cable", status: "live" }, numbers: "2dc8:2027" } },
  { t: 14_000, k: "page", d: { page: "checkup" } },
  { t: 78_300, k: "command", d: { command: "add_checkup", ms: 12 } },
  { t: 161_000, k: "freeze", l: "warning", d: { ms: 640 } },
  { t: 188_400, k: "click", d: { on: "Calibrate" } },
  { t: 203_100, k: "command", l: "error", d: { command: "rumble", ms: 1004, error: "The controller didn't answer." } },
  { t: 231_000, k: "mark", d: { text: "The right trigger stops at 82%", page: "calibrate" } },
  { t: 268_000, k: "log", l: "warning", d: { text: "light or rumble: The device is not connected." } },
];
const demoReport = (name: string) => `D:\\Tests\\FettlePulse\\FettlePulse Data\\reports\\FettlePulse ${name}.fettletrace`;
let demoSessions: Session[] = preview.has("nothing") ? [] : [
  { name: "2026-12-08 15-04-05", ms: 272_000, counts: demoCounts, cut: false, bytes: 1_310_000, controllers: [{ name: "8BitDo Ultimate C for Xbox", family: "eightbitdo" }, { name: "DualSense", family: "dualsense" }], report: demoReport("2026-12-08 15-04-05") },
  { name: "2026-12-07 21-40-12", ms: 1_931_000, counts: { ...demoCounts, events: 902, errors: 0, marks: 0 }, cut: true, bytes: 5_200_000, controllers: [], report: demoReport("2026-12-07 21-40-12") },
];
const demoState = (): PulseState => ({
  agreed: demo.agreed,
  recording: demo.agreed && demo.on ? { name: "now", ms: Date.now() - demo.since, counts: demoCounts, recent: demoEvents } : null,
});
