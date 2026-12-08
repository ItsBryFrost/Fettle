import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { eliteProfiles, setEliteButtons } from "../lib/api.ts";
import { INPUTS, OTHERS, PADDLES, USUAL, forget, lastChange, nameOfInput, remember, same, type Change, type EliteProfiles as All } from "../lib/elite.ts";
import { nameOf } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { BACK } from "../lib/models.ts";
import type { Controller } from "../lib/pad.ts";
import { useToast } from "../lib/toasts.tsx";
import { onUndoKey } from "../lib/undoKey.ts";
import { useFrame } from "../lib/useFrame.ts";
import { Scene } from "./Scene.tsx";

/** What the paddles and buttons of an Xbox Elite Series 2 do, in each of its three profiles. */
export function EliteProfiles({ controller, picker }: { controller: Controller; picker: ReactNode }) {
  const { id } = controller;
  const toast = useToast();
  const frame = useFrame(id);
  /** `null`: it can't be read. */
  const [all, setAll] = useState<All | null | undefined>(undefined);
  const [chosen, setChosen] = useState<number | null>(null);
  /** Not saved yet, for each profile. */
  const [drafts, setDrafts] = useState<Record<number, number[]>>({});
  const [busy, setBusy] = useState(false);
  /** The button whose row is being used. */
  const [at, setAt] = useState<number | null>(null);

  const look = useCallback(async () => {
    const found = await eliteProfiles(id);
    // It may only be slow to answer. What was read before is still right.
    setAll((old) => found ?? old ?? null);
  }, [id]);
  useEffect(() => {
    void look().catch(() => setAll((old) => old ?? null));
  }, [look]);
  // The button on the controller changes which one is in use.
  useEffect(() => {
    const timer = window.setInterval(() => !document.hidden && !busy && void look().catch(() => {}), 2000);
    return () => window.clearInterval(timer);
  }, [busy, look]);

  const working = useRef(false);
  const write = async (profile: number, buttons: number[]) => {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    let worked = true;
    try {
      await setEliteButtons(id, profile, buttons);
      setAll((old) => old && { ...old, profiles: old.profiles.map((p, i) => (i === profile ? { ...p, buttons } : p)) });
    } catch (e) {
      worked = false;
      toast({ text: String(e), tone: "error" });
    }
    working.current = false;
    setBusy(false);
    return worked;
  };

  const drop = (profile: number) => setDrafts(({ [profile]: _, ...rest }) => rest);
  const undo = async (change: Change) => {
    const { all, drafts } = newest.current;
    if (drafts[change.profile]) return toast({ text: t("pads.undoLater"), tone: "info" });
    if (!all || lastChange(id, all) !== change) return;
    if (await write(change.profile, change.before)) {
      forget(id, change);
      // The one before it can be undone now.
      setAll((old) => old && { ...old });
      toast({ text: t("pads.undone"), tone: "info" });
    }
  };
  // A message with Undo stays while other things change.
  const newest = useRef({ all, drafts, undo });
  useEffect(() => {
    newest.current = { all, drafts, undo };
  });
  const last = all ? lastChange(id, all) : null;
  useEffect(() => (last ? onUndoKey(() => void newest.current.undo(last)) : undefined), [last]);

  if (all === undefined) return <p className="looking">{t("pads.looking")}</p>;
  if (!all) {
    return (
      <div className="bench">
        <section className="pads"><p className="pads-note">{t("elite.cable")}</p></section>
        <aside className="side">{picker}</aside>
      </div>
    );
  }

  const profile = chosen ?? all.inUse ?? 0;
  const { buttons: saved, locked } = all.profiles[profile];
  const now = drafts[profile] ?? saved;
  const changed = !same(now, saved);
  const name = (n: number) => t("elite.profile", { n: n + 1 });
  const change = (buttons: number[]) => {
    // It stays on this one, also when the controller's button is pressed.
    setChosen(profile);
    if (same(buttons, saved)) drop(profile);
    else setDrafts((d) => ({ ...d, [profile]: buttons }));
  };
  const save = async () => {
    const done: Change = { profile, before: saved, after: now };
    if (!(await write(profile, now))) return;
    drop(profile);
    remember(id, done);
    toast({
      text: t(all.inUse === profile ? "pads.saved" : "pads.savedElsewhere", { name: name(profile) }),
      tone: "info",
      action: { label: t("undo"), run: () => void newest.current.undo(done) },
    });
  };
  const row = (i: number) => {
    const held = i < 4 && ((frame?.buttons ?? 0) & INPUTS[i].bit) !== 0;
    return (
      <label
        key={i}
        className={[now[i] !== INPUTS[i].does && "changed", held && "held"].filter(Boolean).join(" ") || undefined}
        onPointerEnter={() => setAt(i)}
        onPointerLeave={() => setAt(null)}
        onFocus={() => setAt(i)}
        onBlur={() => setAt(null)}
      >
        <span>{nameOfInput(i)}</span>
        <select value={now[i]} disabled={busy} onChange={(e) => change(now.with(i, Number(e.target.value)))}>
          <option value={0}>{t("pads.nothing")}</option>
          {OTHERS.map((n) => <option key={n} value={INPUTS[n].does}>{nameOfInput(n)}</option>)}
        </select>
      </label>
    );
  };

  return (
    <div className="bench">
      <section className="elite">
        <Scene controller={controller} frame={frame} start={BACK} todo={at === null ? 0 : INPUTS[at].bit} />
        <div className="tag">
          {locked ? (
            <>
              <h2>{name(profile)}</h2>
              <p>{t("elite.locked")}</p>
            </>
          ) : (
            <>
              <h2>{t("elite.paddles")}</h2>
              <p>{t("elite.paddlesText")}</p>
              <div className="button-list">{PADDLES.map(row)}</div>
              <h2>{t("pads.buttonsTitle")}</h2>
              <div className="button-list">{OTHERS.map(row)}</div>
            </>
          )}
        </div>
      </section>
      <aside className="side">
        {picker}
        <div className="picker" role="radiogroup" aria-label={t("pads.inController")}>
          {all.profiles.map((_, n) => (
            <button key={n} role="radio" aria-checked={n === profile} onClick={() => setChosen(n)}>
              {name(n)} <span>{[n === all.inUse && t("pads.inUse"), drafts[n] && t("elite.unsaved")].filter(Boolean).join(" · ") || "\u00a0"}</span>
            </button>
          ))}
        </div>
        <div className="tag" aria-busy={busy}>
          <h1>{name(profile)}</h1>
          <button className="btn btn-primary" disabled={busy || locked || !changed} onClick={() => void save()}>{t(busy ? "pads.saving" : "pads.save")}</button>
          <button className="btn" disabled={busy || !changed} onClick={() => drop(profile)}>{t("pads.discard")}</button>
          <button className="btn" disabled={busy || locked || same(now, USUAL)} onClick={() => change(USUAL)}>{t("elite.usual")}</button>
        </div>
        {last && (
          <div className="tag where">
            <p>{t("pads.did.change", { name: name(last.profile) })}</p>
            <button className="btn" disabled={busy} title="Ctrl+Z" onClick={() => void undo(last)}>{t("undo")}</button>
          </div>
        )}
        <div className="tag where">
          {all.inUse === null && <p role="status">{t("elite.noneInUse")}</p>}
          <p>{t("elite.where")}</p>
          <p>{t("pads.button", { name: nameOf(controller) })}</p>
        </div>
      </aside>
    </div>
  );
}
