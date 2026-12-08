import { listen } from "@tauri-apps/api/event";
import { grade, type PastCheckup, type Result } from "./checkup.ts";
import { USUAL, type EliteProfiles } from "./elite.ts";
import { COLORS, RING_EFFECTS, withColors, type EFFECTS, type Light, type Profile, type Ring, type RingColors, type RingEffect, type Triggers } from "./light.ts";
import { FOREVER, finished, noMacros, nothing, type Macros } from "./macros.ts";
import type { Release } from "./notes.ts";
import { asNew, pretendProfiles, type Details, type PadProfiles, type PastCopy, type Place } from "./padProfiles.ts";
import { B, SLICES, type Controller, type Family, type Frame, type Point } from "./pad.ts";
import { invoke } from "./recorder.ts";

/**
 * The screen also opens in a plain browser, with a pretend controller, to check its looks:
 * http://localhost:1430/?demo=ds4&theme=light&lang=pt&page=settings
 * `demo` is a family, `elite`, `ultimatec`, `none`, `blocked`, `recognized` or `two`, and `bluetooth` changes a DualSense. On `page=checkup`, `view=run&step=roll`
 * opens a test, and `view=result&past=2` a result with that many checkups. On `page=calibrate`, the
 * pretend controller drifts and pushes its own sticks. `found` is the answer to the first check,
 * `original` offers to put the original back, `fail` a
 * command that goes wrong, and `view` a moment (see `demoPhase`). `low` is an empty battery. On `page=lights`, `kept` is a saved color
 * and `fail` is `light`, `triggers`, `keep`,
 * `rumble`, `effect`, `sound` or `ring`, and `noring` is an 8BitDo without light control. On
 * `page=profiles`, `noring` shows no profiles, `noelite` is an Elite that can't be read and `off` one with its profiles turned off, `locked` has profiles Fettle leaves alone, `kept` has some on this PC, `nocopies` has no safety copies, and `fail` is `profiles` or `macros`. `closing` asks the question about closing the window. On `page=settings`, `view` is `notes`, `report` or `restore`, and `fail`
 * is `backup`, `restore` or `check`. `update` offers a new version (`update=new` and `update=installing` open its windows), `fail=install` fails to install it, and `updated` is the first start after one.
 */
export const inApp = "__TAURI_INTERNALS__" in window;
export const preview = new URLSearchParams(inApp ? "" : location.search);

export type Theme = "system" | "light" | "dark";
/** What closing the window does while a controller needs Fettle. */
export type OnClose = "ask" | "stay" | "quit";
export type Settings = { theme: Theme; language: string | null; onClose: OnClose; warnBattery: boolean };

export async function loadSettings(): Promise<{ settings: Settings; recovered: boolean; updated: boolean }> {
  if (inApp) return invoke("load_settings");
  const settings = { theme: (preview.get("theme") ?? "system") as Theme, language: preview.get("lang"), onClose: "ask" as const, warnBattery: true };
  return { settings, recovered: preview.has("recovered"), updated: preview.has("updated") };
}

async function call(command: string, args?: Record<string, unknown>): Promise<void> {
  if (inApp) await invoke(command, args);
}

export const saveSettings = (s: Settings) => call("save_settings", { ...s });
export async function pastCheckups(unit: string): Promise<PastCheckup[]> {
  if (!inApp) return demoCheckups();
  const list = await invoke<PastCheckup[]>("past_checkups", { unit });
  return list.filter(({ result }) => {
    try {
      return Number.isFinite(grade(result).score);
    } catch {
      return false; // edited by hand, or from a version that measured other things
    }
  });
}
export const addCheckup = (unit: string, result: Result) => call("add_checkup", { unit, result });

/** Everything Fettle remembers, in one file. `false` or `null` when the user closed the window that asks which file. */
export type BackupSummary = { at: number; checkups: number; controllers: number };
export async function backUp(name: string): Promise<boolean> {
  await pretend("backup", async () => {});
  return inApp ? invoke("back_up", { name }) : true;
}
export const openBackup = async (): Promise<BackupSummary | null> =>
  inApp ? invoke("open_backup") : { at: Date.UTC(2026, 11, 6, 15), checkups: 12, controllers: 2 };
/** The one that was opened. */
export async function restoreBackup(): Promise<Settings> {
  await pretend("restore", async () => {});
  return inApp ? invoke("restore_backup") : (await loadSettings()).settings;
}
export const forgetBackup = () => void call("forget_backup").catch((e) => logError(String(e)));

/** What goes along with a report, and the page in the browser where the user sends it. */
export const problemDetails = async (): Promise<string> =>
  inApp ? invoke("problem_details") : "Fettle 0.1.0, Windows 25H2 (26200)\nController: DualShock 4, Cable, Live\n2026-12-07 01:00:00 light or rumble: The device is not connected.";
export const openReport = (url: string) => call("open_report", { url });

/** Light, triggers and rumble of PS4 and PS5 controllers. Only the PS5 one has trigger effects. */
export const setLight = (id: string, light: Light) => pretend("light", () => call("set_light", { id, light }));
export const setTriggers = (id: string, [left, right]: Triggers) => pretend("triggers", () => call("set_triggers", { id, left, right }));
/** Set again each time this controller connects. One with nothing in it is forgotten. */
export const keepProfile = (profile: Profile) => pretend("keep", () => call("keep_profile", { profile }));
export async function keptProfile(unit: string): Promise<Profile | null> {
  if (inApp) return invoke("kept_profile", { unit });
  if (!preview.has("kept")) return null;
  const triggers: Triggers = [{ feel: "firm", start: 3, strength: 6 }, { feel: "click", start: 4, strength: 8 }];
  return { unit, light: { color: [0, 255, 255], brightness: 80 }, triggers: unit === "dualsense" ? triggers : null, sound: unit === "dualsense" ? 70 : null };
}
/** Every brand, for a second, 0 to 255. The heavy motor is on the left, except in Nintendo's, which has two equal ones. */
export const rumble = (id: string, left: number, right: number) => pretend("rumble", () => call("rumble", { id, left, right }));

/** The lights of an 8BitDo Ultimate 2 Bluetooth. `null`: this controller doesn't let Fettle set them. */
export const getRing = async (id: string): Promise<Ring | null> =>
  inApp ? invoke("ring", { id }) : id === "eightbitdo" && !preview.has("noring") ? demoRing : null;
export const setRingEffect = (id: string, effect: RingEffect) =>
  pretend("ring", () => call("set_ring_effect", { id, effect }).then(() => void (demoRing = { ...demoRing, effect })));
/** Saved in that profile, inside the controller. */
export const setRingColors = (id: string, profile: number, colors: RingColors) =>
  pretend("ring", () => call("set_ring_colors", { id, profile, colors }).then(() => void (demoRing = withColors(demoRing, colors))));

/** The profiles of an 8BitDo Ultimate 2 Bluetooth, and the ones kept on this PC. */
export const padProfiles = async (id: string): Promise<PadProfiles> =>
  inApp ? invoke("pad_profiles", { id }) : id === "eightbitdo" && !preview.has("noring") ? demoProfiles.all() : { ...demoProfiles.all(), controller: null };
export const padProfileInUse = async (id: string): Promise<number | null> =>
  inApp ? invoke("pad_profile_in_use", { id }) : (demoProfiles.all().controller?.inUse ?? null);
const onProfiles = (command: string, args: Record<string, unknown>, demo: () => void) =>
  pretend("profiles", () => (inApp ? call(command, args) : new Promise((done) => setTimeout(() => done(demo()), 300))));
/** `to` is `null` for a new one on this PC. */
export const createPadProfile = (id: string, to: Place | null, name: string) =>
  onProfiles("create_pad_profile", { id, to, name }, () => demoProfiles.set("create", to, asNew(name)));
/** `macros` is `null` when they stay the same. */
export const changePadProfile = (id: string, at: Place, details: Details, macros: Macros | null) =>
  onProfiles("change_pad_profile", { id, at, details, macros }, () => demoProfiles.set("change", at, details, macros ?? demoProfiles.macrosOf(at)));
export async function padMacros(id: string, at: Place): Promise<Macros> {
  await pretend("macros", async () => {});
  return inApp ? invoke("pad_macros", { id, at }) : demoProfiles.macrosOf(at);
}
export const copyPadProfile = (id: string, from: Place, to: Place | null) =>
  onProfiles("copy_pad_profile", { id, from, to }, () => demoProfiles.set("copy", to, demoProfiles.get(from)));
export const deletePadProfile = (id: string, at: Place) => onProfiles("delete_pad_profile", { id, at }, () => demoProfiles.set("delete", at, null));
/** `number` is from the `undo` of `padProfiles`. */
export const undoPadProfile = (number: number) => onProfiles("undo_pad_profile", { number }, () => demoProfiles.undo());
/** Newest first. */
export async function padCopies(): Promise<PastCopy[]> {
  if (inApp) return invoke("pad_copies");
  return preview.has("nocopies") ? [] : [1, 5, 40].map((days) => ({ at: Date.UTC(2026, 11, 7 - days, 15, days), slots: demoProfiles.first }));
}
/** Adds it to the ones on this PC. */
export const bringBackPadProfile = (at: number, slot: number) =>
  onProfiles("bring_back_pad_profile", { at, slot }, () => demoProfiles.set("add", null, demoProfiles.first[slot]));
/** The same files as 8BitDo's own program. `false` or `null` when the user closed the window that asks which file. */
export const exportPadProfile = async (id: string, from: Place): Promise<boolean> => (inApp ? invoke("export_pad_profile", { id, from }) : true);
export const importPadProfile = async (): Promise<number | null> => {
  if (inApp) return invoke("import_pad_profile");
  demoProfiles.set("add", null, asNew("From a file"));
  return 1;
};

/** The profiles of an Xbox Elite Series 2 on a cable. `null`: Fettle can't read them. */
export const eliteProfiles = async (id: string): Promise<EliteProfiles | null> =>
  inApp ? invoke("elite_profiles", { id }) : preview.has("noelite") ? null : demoElite;
export const setEliteButtons = (id: string, profile: number, buttons: number[]) =>
  pretend("profiles", async () => {
    if (inApp) return call("set_elite_buttons", { id, profile, buttons });
    await new Promise((done) => setTimeout(done, 300));
    demoElite = { ...demoElite, profiles: demoElite.profiles.map((p, i) => (i === profile ? { ...p, buttons } : p)) };
  });

/** The fine haptics of a DualSense on a cable. Strengths are in percent, and `null` stops the sound. */
export const playEffect = (id: string, effect: (typeof EFFECTS)[number], strength: number) =>
  pretend("effect", () => call("play_effect", { id, effect, strength }));
export const feelSound = (id: string, strength: number | null) => pretend("sound", () => call("feel_sound", { id, strength }));
export const feltSound = async (id: string): Promise<number | null> => (inApp ? invoke("felt_sound", { id }) : null);

async function pretend(step: string, run: () => Promise<void>) {
  if (preview.get("fail") === step) throw "The controller didn't take it.";
  await run();
}

/** A version newer than this one, or `null`. */
export type NewVersion = { version: string; releases: unknown };
export async function checkUpdate(): Promise<NewVersion | null> {
  if (inApp) return invoke("check_update");
  await pretend("check", async () => {});
  if (!preview.has("update")) return null;
  const { next } = (await import("../../website/changelog.json")).default;
  const release: Release = { version: "9.9.0", date: "2026-12-07", changes: next };
  return { version: "9.9.0", releases: [release] };
}
/** Only comes back when it didn't work. */
export async function installUpdate(): Promise<void> {
  if (inApp) return invoke("install_update");
  await pretend("install", () => new Promise(() => {}));
}
/** 0 to 100. */
export function onUpdateProgress(fn: (percent: number) => void): () => void {
  if (!inApp) {
    fn(64);
    return () => {};
  }
  const unlisten = listen<number>("update-progress", (e) => fn(e.payload));
  return () => void unlisten.then((off) => off());
}

/** Someone closes the window while a controller needs Fettle. It stays open until `answerClosing`. */
export function onClosing(fn: () => void): () => void {
  if (!inApp) {
    if (preview.has("closing")) fn();
    return () => {};
  }
  const unlisten = listen("closing", fn);
  return () => void unlisten.then((off) => off());
}
export const answerClosing = (answer: "stay" | "quit" | "cancel") => call("answer_closing", { answer });

/** Flash and rumble for a moment, as with a low battery. */
export const tryWarning = () => pretend("warning", () => call("try_warning"));

/** Starting with Windows. Asked each time, because Task Manager can change it too. */
export const startsWithWindows = async (): Promise<boolean> => (inApp ? invoke("starts_with_windows") : preview.has("autostart"));
export const setStartsWithWindows = (on: boolean) => pretend("autostart", () => call("set_starts_with_windows", { on }));

/** The window was put away, by the clock. */
export function onHidden(fn: () => void): () => void {
  if (!inApp) return () => {};
  const unlisten = listen("hidden", fn);
  return () => void unlisten.then((off) => off());
}

type Readiness = "ready" | "refused" | "old" | "pending" | "unfinished";

/** See `src-tauri/src/trial.rs`. Only a DualShock 4 or DualSense on a cable. */
export const calibration = {
  check: (unit: string) => calibrate<Readiness>("check", unit, (preview.get("found") ?? "ready") as Readiness),
  /** When the original was written down, if it's a DualSense that has other numbers now. */
  original: (unit: string) => calibrate<number | null>("original", unit, preview.has("original") ? Date.UTC(2026, 11, 6, 15) : null),
  /** Put it back, as a trial. */
  restore: (unit: string) => calibrate<void>("restore", unit, undefined).then(() => void (demoDrift = 0.02)),
  begin: (unit: string) => calibrate<void>("begin", unit, undefined),
  sample: (unit: string) => calibrate<void>("sample", unit, undefined),
  finish: (unit: string) => calibrate<void>("finish", unit, undefined).then(() => void (demoDrift = 0.02)),
  /** `true`: it restarted, and the new calibration was still there. */
  keep: (unit: string) => calibrate<boolean>("keep", unit, !preview.has("unproven")),
  /** `false`: it restarted, but kept the trial. */
  back: (unit: string) => calibrate<boolean>("back", unit, !preview.has("stuck")),
};

async function calibrate<T>(step: string, unit: string, pretend: T): Promise<T> {
  if (inApp) return invoke(`calibration_${step}`, { unit });
  const restarts = step === "keep" || step === "back";
  if (restarts) window.dispatchEvent(new CustomEvent("demo-plug", { detail: false }));
  await new Promise((done) => setTimeout(done, 400));
  if (restarts) window.dispatchEvent(new CustomEvent("demo-plug", { detail: true }));
  if (preview.get("fail") === step) throw "The controller stopped answering. Check the cable, then look again.";
  return pretend;
}

/** `false` when the user closed the window that asks where to save it. */
export async function savePicture(name: string, png: Blob): Promise<boolean> {
  return inApp ? invoke("save_picture", { name, png: [...new Uint8Array(await png.arrayBuffer())] }) : true;
}

export const uiReady = () => call("ui_ready");
export const openLogFolder = () => call("open_log_folder");
export const openBluetoothSettings = () => call("open_bluetooth_settings");
export const logError = (text: string) => void call("log_error", { text }).catch(() => {});
export const watch = (id: string | null) => void call("watch", { id }).catch((e) => logError(String(e)));

/** Calls back with the controllers on the bench, now and whenever one comes or goes. */
export function onControllers(fn: (list: Controller[]) => void): () => void {
  if (!inApp) {
    fn(demoControllers());
    // Unplug and plug in the pretend one: dispatchEvent(new CustomEvent("demo-plug", { detail: false }))
    const plug = (e: Event) => fn((e as CustomEvent<boolean>).detail ? demoControllers() : []);
    window.addEventListener("demo-plug", plug);
    return () => window.removeEventListener("demo-plug", plug);
  }
  let stopped = false;
  let pushed = false;
  const unlisten = listen<Controller[]>("controllers", (e) => {
    pushed = true;
    if (!stopped) fn(e.payload);
  });
  unlisten
    .then(() => invoke<Controller[]>("controllers"))
    // If a change arrived while asking, that one is newer.
    .then((list) => !stopped && !pushed && fn(list))
    .catch((e) => logError(String(e)));
  return () => {
    stopped = true;
    unlisten.then((off) => off());
  };
}

export function onFrame(fn: (frame: Frame) => void): () => void {
  if (!inApp) return demoFrames(fn);
  const unlisten = listen<Frame>("frame", (e) => fn(e.payload));
  return () => void unlisten.then((off) => off());
}

// ---------- Pretend controllers, for the browser ----------

function demoControllers(): Controller[] {
  const demo = preview.get("demo") ?? "ds4";
  const make = (family: Family, name: string | null, rest: Partial<Controller> = {}): Controller => ({
    id: family, unit: family, family, name, known: family !== "other", connection: "cable", status: "live", rumbles: rest.status === undefined, ...rest,
  });
  switch (demo) {
    case "none": return [];
    case "other": return [make("xbox", null, { known: false })];
    case "elite": return [make("xbox", "Xbox Elite Series 2")];
    case "blocked": return [make("ds4", "DualShock 4", { status: "blocked" })];
    case "recognized": return [make("switch", "Switch Pro Controller", { status: "recognized", connection: "bluetooth" })];
    case "two": return [make("ds4", "DualShock 4", { connection: "bluetooth" }), make("xbox", null, { connection: "wireless" })];
    case "dualsense": return [make("dualsense", "DualSense", preview.has("bluetooth") ? { connection: "bluetooth" } : {})];
    case "xbox": return [make("xbox", "Xbox Series X|S")];
    case "switch": return [make("switch", "Switch Pro Controller", { connection: "bluetooth" })];
    case "eightbitdo": return [make("eightbitdo", "8BitDo Ultimate 2", { connection: "wireless" })];
    case "ultimatec": return [make("eightbitdo", "8BitDo Ultimate C for Xbox", { id: "ultimatec" })];
    default: return [make("ds4", "DualShock 4")];
  }
}

function demoCheckups(): PastCheckup[] {
  const stick = (off: number, flat: number): Result["left"] => ({
    rest: [off, 0],
    noise: 0.008,
    settled: [[off, 0.01], [off * 1.3, -0.02], [off * 0.7, 0.03], [off, -off / 3]],
    reach: Array.from({ length: SLICES }, (_, i) => Math.min(1.02, (1 - flat) / Math.max(0.01, Math.cos((i / SLICES) * 2 * Math.PI)))),
  });
  const make = (off: number, flat: number, missing: number): Result => ({
    family: "ds4", name: "DualShock 4", left: stick(off, flat), right: stick(0.012, 0),
    l2: { rest: 0, peak: 1 }, r2: { rest: 0, peak: 1 }, missing, stuck: 0,
  });
  const all = [{ at: Date.UTC(2026, 11, 3, 15), result: make(0.16, 0.2, B.west | B.l3) }, { at: Date.UTC(2026, 11, 6, 15), result: make(0.016, 0, 0) }];
  const n = Number(preview.get("past") ?? 0);
  return preview.has("worn") ? all.slice(0, 1) : all.slice(2 - n);
}

let demoDrift = 0.14;
const demoProfiles = (() => {
  const racing: Details = { ...asNew("Racing"), triggers: [[0, 140], [0, 255]], buttons: asNew("").buttons.map((b, i) => (i === 18 ? 0x2000 : i === 19 ? 0x10 : b)) };
  const shooter: Details = { ...asNew("Shooter"), sticks: [[8, 128], [4, 120]], macros: 2 };
  const kept = preview.has("kept") ? ["Platform games", "Old one", "Couch co-op", "Fighting"].map((name, i) => ({ id: String(i), details: { ...asNew(name), macros: i % 3 } })) : [];
  const macros = noMacros();
  macros[0] = { name: "Slide and jump", button: 21, repeats: 1, pause: 0, steps: finished([[120, 0x1000, 0, 0x007f, 0x7f7f], nothing(40), [60, 0x2000, 0, 0x007f, 0x7f7f]]) };
  macros[1] = { name: "Rapid fire", button: 19, repeats: FOREVER, pause: 30, steps: finished([[40, 0x8000, 0, 0x7f7f, 0x7f7f]]) };
  const first = [racing, shooter, null];
  return { ...pretendProfiles({ controller: { inUse: 0, slots: first }, kept }, new Map([[shooter, macros]])), first };
})();
let demoRing: Ring = {
  effect: RING_EFFECTS.find((e) => e === preview.get("ring")) ?? "off",
  profile: preview.has("noprofile") ? null : {
    index: 0,
    name: "Racing",
    colors: [
      { effect: "tracing", color: [0, 255, 255], background: [0, 0, 60] },
      { effect: "fire", color: [255, 70, 0], background: [200, 0, 0], speed: 7 },
      { effect: "own", colors: Array.from({ length: 24 }, (_, i) => [...Object.values(COLORS)[i % 10]]) },
    ],
  },
};

let demoElite: EliteProfiles = {
  inUse: preview.has("off") ? null : 0,
  profiles: [[5, 4, 7, 6], [0, 14, 8, 12], USUAL.slice(0, 4)].map((paddles) => ({ buttons: [...paddles, ...USUAL.slice(4)], color: null, locked: preview.has("locked") })),
};

function demoFrames(fn: (frame: Frame) => void): () => void {
  let n = 0;
  const still = preview.has("still");
  const paddle = preview.get("demo") === "elite" ? B.paddleUpperLeft : 0;
  const pushes = !still && preview.get("page") === "calibrate";
  const step = () => {
    const at = (i: number, r: number, way: number): Point => [Math.cos((i / 40) * way) * r, Math.sin((i / 40) * way) * r];
    const span = still ? Array.from({ length: 300 }, (_, i) => i) : [n, n + 0.5];
    const leftTrail = span.map((i) => at(i, 0.97 + 0.04 * Math.sin(i / 9), 1));
    const rightTrail = still ? span.slice(0, 190).map((i) => at(i, 1, -1)) : [];
    fn({
      id: demoControllers()[0]?.id ?? "",
      left: still ? [0.62, -0.38] : pushes ? (n % 60 < 20 ? [-0.7, -0.7] : [demoDrift, 0]) : leftTrail[1],
      right: pushes && n % 60 < 20 ? [-0.7, -0.7] : [0.024, -0.016],
      l2: still ? 0.6 : (Math.sin(n / 30) + 1) / 2,
      r2: 0,
      buttons: still ? B.south | B.up | B.l1 | paddle : 1 << Math.floor(n / 30) % (paddle ? 21 : 17),
      battery: preview.has("nobattery") ? null : preview.has("low") ? { percent: 5, charging: false } : { percent: 85, charging: true },
      touches: [[0.3, 0.4]],
      leftTrail,
      rightTrail,
      pressed: still ? B.south | B.up | B.l1 : 0,
      rate: 250,
    });
    n++;
  };
  const first = window.setTimeout(step);
  const timer = still ? 0 : window.setInterval(step, 16);
  return () => {
    window.clearTimeout(first);
    window.clearInterval(timer);
  };
}
