import { useEffect, useRef, useState } from "react";
import { onFrame, watch } from "../lib/api.ts";
import { nameOfButton } from "../lib/buttons.ts";
import { duration, list } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import {
  FOREVER, HOLDS, MOST_MS, MOST_PAUSE, MOST_REPEATS, MOST_STEPS, Recorder, STARTERS, WAYS, finished, holds, isNothing, lasts, nothing, shown, toggle,
  usable, wayOf, type Macro, type Step,
} from "../lib/macros.ts";
import { onUndoKey } from "../lib/undoKey.ts";
import { NameField } from "../views/ProfilesView.tsx";

/** What a step holds, in words. */
function about(s: Step): string {
  const stick = (at: number, name: string) => (wayOf(at).way === "middle" ? [] : [`${name}: ${t(`way.${wayOf(at).way}`)}`]);
  const all = [...HOLDS.filter((i) => holds(s, i)).map(nameOfButton), ...stick(s[3], t("macro.leftStick")), ...stick(s[4], t("macro.rightStick"))];
  return all.length ? list(all) : t("macro.nothing");
}

export const repeatText = (m: Macro) => (m.repeats === FOREVER ? t("macro.endless") : m.repeats === 1 ? t("macro.once") : t("macro.times", { n: m.repeats }));

/** Changes one macro. The profile gets it when it's done, and the controller when the profile is saved. */
export function MacroEditor({ start, controller, taken, onDone, onCancel }: {
  start: Macro;
  /** To record from. */
  controller: string;
  /** Buttons of other macros. */
  taken: number[];
  onDone: (m: Macro) => void;
  onCancel: () => void;
}) {
  const [first] = useState<Macro>(() => ({ ...start, steps: shown(start.steps) }));
  const [now, setNow] = useState(first);
  const [past, setPast] = useState<Macro[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [recording, setRecording] = useState(false);
  const last = useRef("");
  const changed = JSON.stringify(now) !== JSON.stringify(first);

  /** Changes with the same `what` in a row are undone together, like the letters of a name. */
  const change = (part: Partial<Macro>, what = "") => {
    if (!what || what !== last.current) setPast([...past, now]);
    last.current = what;
    setNow({ ...now, ...part });
  };
  const setStep = (i: number, step: Step, what = "") => change({ steps: now.steps.with(i, step) }, what && `${what}${i}`);
  const undo = () => {
    if (!past.length || recording) return;
    last.current = "";
    setNow(past[past.length - 1]);
    setPast(past.slice(0, -1));
    setOpen(null);
  };
  useEffect(() => onUndoKey(undo));
  const move = (i: number, to: number) => {
    change({ steps: now.steps.with(i, now.steps[to]).with(to, now.steps[i]) });
    setOpen(to);
  };
  const add = () => {
    const at = open === null ? now.steps.length : open + 1;
    change({ steps: now.steps.toSpliced(at, 0, nothing(50)) });
    setOpen(at);
  };
  const recorded = (steps: Step[]) => {
    setRecording(false);
    if (steps.length) change({ steps });
  };
  const repeats = now.repeats === FOREVER ? "endless" : now.repeats === 1 ? "once" : "times";

  return (
    <div className="bench editor">
      <section className="editor-parts">
        <div className="tag">
          <h2>{t("macro.steps")}</h2>
          {recording ? (
            <Recording controller={controller} onStop={recorded} />
          ) : (
            <>
              <p>{t(now.steps.length ? "macro.stepsText" : "macro.noSteps")}</p>
              <ol className="steps">
                {now.steps.map((s, i) => (
                  <li key={i} className={open === i ? "open" : undefined}>
                    <div className="step">
                      <button className="step-name" aria-expanded={open === i} onClick={() => setOpen(open === i ? null : i)}>
                        <span>{i + 1}</span>
                        <span className={isNothing(s) ? "quiet" : undefined}>{about(s)}</span>
                      </button>
                      <NumberInput label={t("macro.howLong")} value={s[0]} min={0} max={MOST_MS} onChange={(ms) => setStep(i, s.with(0, ms) as Step, "ms")} />
                      <span>ms</span>
                    </div>
                    {open === i && (
                      <div className="step-open">
                        <div className="holds" role="group" aria-label={t("macro.held")}>
                          {HOLDS.map((b) => (
                            <button key={b} aria-pressed={holds(s, b)} onClick={() => setStep(i, toggle(s, b))}>{nameOfButton(b)}</button>
                          ))}
                        </div>
                        <div className="two">
                          {([3, 4] as const).map((side) => (
                            <label key={side} className="field">
                              {t(side === 3 ? "macro.leftStick" : "macro.rightStick")}
                              <select value={wayOf(s[side]).at} onChange={(e) => setStep(i, s.with(side, Number(e.target.value)) as Step)}>
                                {WAYS.map((w) => <option key={w.way} value={w.at}>{t(`way.${w.way}`)}</option>)}
                              </select>
                            </label>
                          ))}
                        </div>
                        <div className="actions">
                          <button className="btn" disabled={i === 0} onClick={() => move(i, i - 1)}>{t("macro.earlier")}</button>
                          <button className="btn" disabled={i === now.steps.length - 1} onClick={() => move(i, i + 1)}>{t("macro.later")}</button>
                          <button
                            className="btn"
                            onClick={() => {
                              change({ steps: now.steps.toSpliced(i, 1) });
                              setOpen(null);
                            }}
                          >
                            {t("macro.removeStep")}
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ol>
              <div className="actions">
                <button
                  className={now.steps.length ? "btn" : "btn btn-primary"}
                  onClick={() => {
                    setOpen(null);
                    setRecording(true);
                  }}
                >
                  {t(now.steps.length ? "macro.recordAgain" : "macro.record")}
                </button>
                <button className="btn" disabled={now.steps.length >= MOST_STEPS} onClick={add}>{t("macro.addStep")}</button>
                <button className="btn" disabled={!past.length} title="Ctrl+Z" onClick={undo}>{t("undo")}</button>
              </div>
            </>
          )}
        </div>
      </section>
      <aside className="side">
        <div className="tag">
          <h1 className="pad-name">{start.name}</h1>
          <NameField name={now.name} onChange={(name) => change({ name }, "name")} />
          <label className="field">
            {t("macro.button")}
            <select value={now.button ?? ""} onChange={(e) => change({ button: Number(e.target.value) })}>
              {now.button === null && <option value="" disabled>{t("macro.unknownButton")}</option>}
              {STARTERS.filter((i) => !taken.includes(i)).map((i) => <option key={i} value={i}>{nameOfButton(i)}</option>)}
            </select>
          </label>
          <p className="small">{t("macro.buttonText")}</p>
          <label className="field">
            {t("macro.repeats")}
            <select
              value={repeats}
              onChange={({ target: { value } }) =>
                change(value === "once" ? { repeats: 1, pause: 0 } : { repeats: value === "endless" ? FOREVER : 2, pause: now.pause || 30 })}
            >
              <option value="once">{t("macro.once")}</option>
              <option value="times">{t("macro.several")}</option>
              <option value="endless">{t("macro.endless")}</option>
            </select>
          </label>
          {repeats === "endless" && <p className="small">{t("macro.endlessText")}</p>}
          {repeats !== "once" && (
            <div className="two">
              {repeats === "times" && (
                <label className="field">
                  {t("macro.howMany")}
                  <NumberInput value={now.repeats} min={2} max={MOST_REPEATS} onChange={(n) => change({ repeats: n }, "repeats")} />
                </label>
              )}
              <label className="field">
                {t("macro.pause")}
                <NumberInput value={now.pause} min={0} max={MOST_PAUSE} onChange={(pause) => change({ pause }, "pause")} />
              </label>
            </div>
          )}
          <button
            className="btn btn-primary"
            disabled={recording || !changed || !usable(now)}
            onClick={() => onDone({ ...now, name: now.name.trim(), steps: finished(now.steps) })}
          >
            {t("macro.done")}
          </button>
          <button className="btn" onClick={onCancel}>{t(changed ? "pads.discard" : "pads.back")}</button>
        </div>
        <div className="tag where">
          <p>{t("macro.length", { n: now.steps.length, most: MOST_STEPS, time: duration(lasts(now.steps)) })}</p>
          <p>{t("macro.saveLater")}</p>
        </div>
      </aside>
    </div>
  );
}

const LATEST = 8;

function Recording({ controller, onStop }: { controller: string; onStop: (steps: Step[]) => void }) {
  const [recorder] = useState(() => new Recorder());
  const [steps, setSteps] = useState<Step[]>([]);
  const stop = useRef(onStop);
  useEffect(() => {
    stop.current = onStop;
  });
  useEffect(() => {
    let full = false;
    const off = onFrame((f) => {
      if (f.id !== controller || full) return;
      full = !recorder.add(f, performance.now());
      setSteps(recorder.steps);
      if (full) stop.current(recorder.stop(performance.now()));
    });
    watch(controller);
    return () => {
      off();
      watch(null);
    };
  }, [controller, recorder]);
  const hidden = Math.max(0, steps.length - LATEST);
  return (
    <>
      <p role="status">{t(steps.length ? "macro.recording" : "macro.waiting")}</p>
      <ol className="steps">
        {steps.slice(hidden).map((s, i) => (
          <li key={hidden + i} className="step">
            <span className="step-name"><span>{hidden + i + 1}</span><span>{about(s)}</span></span>
            <span>{s[0]} ms</span>
          </li>
        ))}
      </ol>
      <div className="actions">
        <button className="btn btn-primary" onClick={() => onStop(recorder.stop(performance.now()))}>{t("macro.stop")}</button>
        <button className="btn" onClick={() => onStop([])}>{t("cancel")}</button>
      </div>
    </>
  );
}

/** Takes a number that fits while it's typed, and shows that one afterward. */
function NumberInput({ label, value, min, max, onChange }: { label?: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      type="number" min={min} max={max} value={typed ?? value} aria-label={label}
      onChange={(e) => {
        setTyped(e.target.value);
        const n = Math.round(Number(e.target.value));
        if (e.target.value && n >= min && n <= max && n !== value) onChange(n);
      }}
      onBlur={() => setTyped(null)}
    />
  );
}
