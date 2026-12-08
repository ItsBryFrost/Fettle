import { invoke as send } from "@tauri-apps/api/core";

/** This is Fettle Pulse, the edition for testers. In the normal Fettle, everything here does nothing. */
export const PULSE = import.meta.env.MODE === "pulse";

const inApp = "__TAURI_INTERNALS__" in window;

export type Level = "info" | "warning" | "error";
type Kind = "page" | "click" | "change" | "command" | "message" | "window" | "freeze" | "mark";

/** Into the recording, if one is running. What's recorded has to stay within `terms.ts`. */
export function note(kind: Kind, data: Record<string, unknown>, level: Level = "info") {
  if (PULSE && inApp) void send("pulse_note", { kind, level, data }).catch(() => {});
}

/** Those that only serve the screen or the recorder, or are written down elsewhere. */
const QUIET = /^(pulse_|study_|watch$|log_error$|ui_ready$|controllers$|past_checkups$)/;
/** Asked again and again, so only a new answer counts. */
const ASKED_OFTEN = new Set(["pad_profile_in_use"]);
const answers = new Map<string, string>();

/** Writes down what the app asked of its other half, and the answer. */
const recorded: typeof send = async (command, args, options) => {
  if (QUIET.test(command)) return send(command, args, options);
  const began = performance.now();
  const ms = () => Math.round(performance.now() - began);
  // A picture is large, and the recording doesn't need it.
  const said = command === "save_picture" ? undefined : args;
  try {
    const answer = await send(command, args, options);
    const text = JSON.stringify(answer);
    if (!ASKED_OFTEN.has(command) || answers.get(command) !== text) note("command", { command, args: said, answer, ms: ms() });
    answers.set(command, text);
    return answer as never;
  } catch (e) {
    note("command", { command, args: said, error: String(e), ms: ms() }, "error");
    throw e;
  }
};

export const invoke: typeof send = PULSE ? recorded : send;

const LABELLED = "button, [role=radio], [role=button], a, summary, select, input, textarea, [role=group]";

function nameOf(e: Element): string {
  const label = e.getAttribute("aria-label") ?? e.closest("label")?.textContent ?? e.textContent ?? "";
  return (label.trim() || e.tagName.toLowerCase()).replace(/\s+/g, " ").slice(0, 80);
}

/** A window that doesn't draw for this long feels stuck. */
const STUCK = 500;

/** Clicks, choices, freezes, and whether the window is in front. Never what's typed. */
export function recordScreen() {
  if (!PULSE || !inApp) return;
  document.addEventListener("click", (e) => {
    const on = e.target instanceof Element ? e.target.closest(LABELLED) : null;
    if (on && !(on instanceof HTMLTextAreaElement)) note("click", { on: nameOf(on) });
  }, true);
  document.addEventListener("change", (e) => {
    const on = e.target;
    if (on instanceof HTMLSelectElement) note("change", { on: on.getAttribute("aria-label") ?? "select", to: on.selectedOptions[0]?.textContent });
    else if (on instanceof HTMLInputElement) {
      const to = on.type === "checkbox" ? on.checked : on.type === "range" || on.type === "color" || on.type === "number" ? on.value : "(text)";
      note("change", { on: nameOf(on), to });
    }
  }, true);
  window.addEventListener("focus", () => note("window", { front: true }));
  window.addEventListener("blur", () => note("window", { front: false }));
  let last = 0;
  // Windows stops drawing a window that can't be seen, which isn't a freeze.
  document.addEventListener("visibilitychange", () => void (last = 0));
  const drawn = (now: number) => {
    if (last && document.visibilityState === "visible" && now - last > STUCK) note("freeze", { ms: Math.round(now - last) }, "warning");
    last = now;
    requestAnimationFrame(drawn);
  };
  requestAnimationFrame(drawn);
}
