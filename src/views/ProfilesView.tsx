import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { EliteProfiles } from "../components/EliteProfiles.tsx";
import { ProfileEditor } from "../components/ProfileEditor.tsx";
import { Question } from "../components/Question.tsx";
import { WithController, type ControllerChoice } from "../components/WithController.tsx";
import {
  bringBackPadProfile, changePadProfile, copyPadProfile, createPadProfile, deletePadProfile, exportPadProfile, importPadProfile, padCopies, padProfileInUse,
  padProfiles, undoPadProfile,
} from "../lib/api.ts";
import { ELITE } from "../lib/elite.ts";
import { moment, nameOf } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { NAME_LENGTH, changedButtons, freeName, samePlace, type Details, type PadProfiles, type PastCopy, type Place } from "../lib/padProfiles.ts";
import type { Macros } from "../lib/macros.ts";
import type { Controller } from "../lib/pad.ts";
import { useToast } from "../lib/toasts.tsx";
import { onUndoKey } from "../lib/undoKey.ts";

export function ProfilesView(choice: ControllerChoice) {
  return (
    <WithController {...choice}>
      {(current, picker) => {
        const Page = current.name === ELITE ? EliteProfiles : Profiles;
        return <Page key={current.id} controller={current} picker={picker} />;
      }}
    </WithController>
  );
}

type Asking = { what: "create"; to: Place | null } | { what: "copy"; from: Place } | { what: "copies"; copies: PastCopy[] };

function Profiles({ controller, picker }: { controller: Controller; picker: ReactNode }) {
  const { id } = controller;
  const toast = useToast();
  const [all, setAll] = useState<PadProfiles | null>(null);
  const [chosen, setChosen] = useState<Place | null>(null);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [busy, setBusy] = useState(false);

  const look = useCallback(async () => {
    const found = await padProfiles(id);
    // It may only be slow to answer. What was read before is still right.
    setAll((old) => ({ ...found, controller: found.controller ?? old?.controller ?? null }));
    return found;
  }, [id]);
  const readable = Boolean(all?.controller);
  useEffect(() => {
    let current = true;
    look().catch((e) => current && toast({ text: String(e), tone: "error" }));
    return () => {
      current = false;
    };
  }, [look, toast]);
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.hidden || busy || editing) return;
      if (!readable) return void look().catch(() => {});
      padProfileInUse(id).then(
        (inUse) => setAll((old) => (old?.controller && old.controller.inUse !== inUse ? { ...old, controller: { ...old.controller, inUse } } : old)),
        () => {},
      );
    }, 2000);
    return () => window.clearInterval(timer);
  }, [id, readable, busy, editing, look]);

  const working = useRef(false);
  /** `true` if it worked. `changes`: it can be undone. */
  const run = async (work: () => Promise<string | null>, changes = true) => {
    if (working.current) return false;
    working.current = true;
    setBusy(true);
    let said: string | null = null;
    let worked = false;
    try {
      said = await work();
      worked = true;
    } catch (e) {
      toast({ text: String(e), tone: "error" });
    }
    const undo = changes ? (await look().catch(() => null))?.undo : null;
    if (said) toast({ text: said, tone: "info", action: undo ? { label: t("undo"), run: () => goBack(undo.number) } : undefined });
    working.current = false;
    setBusy(false);
    return worked;
  };
  // A message with Undo can still be there when something is open for changes.
  const open = useRef(editing);
  useEffect(() => {
    open.current = editing;
  });
  const goBack = (number: number) => {
    if (open.current) return toast({ text: t("pads.undoLater"), tone: "info" });
    void run(async () => {
      await undoPadProfile(number).finally(() => look().catch(() => {}));
      return t("pads.undone");
    }, false);
  };
  const undo = all?.undo;
  useEffect(() => (undo && !editing && !asking ? onUndoKey(() => goBack(undo.number)) : undefined));

  if (!all) return <p className="looking">{t("pads.looking")}</p>;
  const slots = all.controller?.slots ?? [];
  const detailsOf = (p: Place) => ("slot" in p ? slots[p.slot] : all.kept.find((k) => k.id === p.kept)?.details) ?? null;
  const place: Place | null = chosen && ("slot" in chosen ? slots.length > 0 : detailsOf(chosen)) ? chosen : slots.length ? { slot: all.controller?.inUse ?? 0 } : null;
  const details = place && detailsOf(place);
  const inUse = place !== null && "slot" in place && place.slot === all.controller?.inUse;
  const names = [...slots.map((s) => s?.name ?? ""), ...all.kept.map((k) => k.details.name)];

  if (editing && place && details) {
    const save = (next: Details, macros: Macros | null) =>
      void run(async () => {
        await changePadProfile(id, place, next, macros);
        // Saving can turn the profile off.
        const on = "slot" in place && (await padProfileInUse(id).catch(() => null)) === place.slot;
        return "slot" in place && !on ? t("pads.savedElsewhere", { name: next.name }) : t("pads.saved", { name: next.name });
      }).then((worked) => worked && setEditing(false));
    return (
      <ProfileEditor
        controller={id}
        place={place}
        details={details}
        where={t("slot" in place ? "pads.inController" : "pads.onPc")}
        busy={busy}
        onSave={save}
        onCancel={() => setEditing(false)}
      />
    );
  }

  const card = (p: Place, d: Details | null) => (
    <button
      key={"slot" in p ? p.slot : p.kept}
      role="radio"
      className="pad-card"
      aria-checked={place !== null && samePlace(p, place)}
      onClick={() => setChosen(p)}
      onDoubleClick={() => d && !busy && setEditing(true)}
    >
      {"slot" in p && <span className="pad-slot">{p.slot + 1}</span>}
      <strong>{d?.name ?? t("pads.empty")}</strong>
      {d && <span>{about(d)}</span>}
      {"slot" in p && p.slot === all.controller?.inUse && <em>{t("pads.inUse")}</em>}
    </button>
  );

  return (
    <div className="bench">
      <section className="pads">
        <div>
          <h2>{t("pads.inController")}</h2>
          {slots.length ? (
            <>
              <div className="pad-slots" role="radiogroup" aria-label={t("pads.inController")}>{slots.map((d, slot) => card({ slot }, d))}</div>
              {all.controller?.inUse === null && slots.some(Boolean) && <p className="pads-note" role="status">{t("pads.noneInUse")}</p>}
            </>
          ) : (
            <p className="pads-note">{t(controller.family === "eightbitdo" ? "pads.notFound" : "pads.receiver")}</p>
          )}
        </div>
        <div>
          <h2>{t("pads.onPc")}</h2>
          {all.kept.length ? (
            <div className="pad-kept" role="radiogroup" aria-label={t("pads.onPc")}>{all.kept.map((k) => card({ kept: k.id }, k.details))}</div>
          ) : (
            <p className="pads-note">{t("pads.noneKept")}</p>
          )}
          <div className="pads-foot">
            <button className="btn btn-mat" disabled={busy} onClick={() => setAsking({ what: "create", to: null })}>{t("pads.new")}</button>
            <button
              className="btn btn-mat"
              disabled={busy}
              onClick={() => void run(async () => {
                const n = await importPadProfile();
                return n === null ? null : t("pads.imported");
              })}
            >
              {t("pads.import")}
            </button>
            <button
              className="btn btn-mat"
              disabled={busy}
              onClick={() => void padCopies().then((copies) => setAsking({ what: "copies", copies }), (e) => toast({ text: String(e), tone: "error" }))}
            >
              {t("pads.copies")}
            </button>
          </div>
        </div>
      </section>

      <aside className="side">
        {picker}
        {place && (
          <div className="tag" aria-busy={busy}>
            <h1 className="pad-name">{details?.name ?? t("pads.emptySlot", { n: "slot" in place ? place.slot + 1 : "" })}</h1>
            {details ? (
              <>
                <p>{"slot" in place ? t(inUse ? "pads.nowInUse" : "pads.notInUse", { n: place.slot + 1 }) : t("pads.keptText")}</p>
                <button className="btn btn-primary" disabled={busy} onClick={() => setEditing(true)}>{t("pads.change")}</button>
                <button className="btn" disabled={busy} onClick={() => setAsking({ what: "copy", from: place })}>{t("pads.copy")}</button>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => void run(async () => ((await exportPadProfile(id, place)) ? t("pads.exported") : null), false)}
                >
                  {t("pads.export")}
                </button>
                <button
                  className="btn"
                  disabled={busy}
                  onClick={() => void run(async () => {
                    await deletePadProfile(id, place);
                    return t("pads.deleted", { name: details.name });
                  })}
                >
                  {t("pads.delete")}
                </button>
              </>
            ) : (
              <>
                <p>{t("pads.emptyText")}</p>
                <button className="btn btn-primary" disabled={busy} onClick={() => setAsking({ what: "create", to: place })}>{t("pads.create")}</button>
              </>
            )}
          </div>
        )}
        {undo && (
          <div className="tag where">
            <p>{t(`pads.did.${undo.what}`, { name: undo.name })}</p>
            <button className="btn" disabled={busy} title="Ctrl+Z" onClick={() => goBack(undo.number)}>{t("undo")}</button>
          </div>
        )}
        <div className="tag where">
          <h2>{t("pads.whereTitle")}</h2>
          <p>{t("pads.where")}</p>
          <p>{t("pads.button", { name: nameOf(controller) })}</p>
        </div>
      </aside>

      {asking?.what === "create" && (
        <NameQuestion
          start={freeName(t("pads.newName"), names)}
          onNo={() => setAsking(null)}
          onName={(name) => {
            setAsking(null);
            void run(async () => {
              await createPadProfile(id, asking.to, name);
              return t("pads.created", { name });
            });
          }}
        />
      )}
      {asking?.what === "copy" && detailsOf(asking.from) && (
        <CopyQuestion
          all={all}
          from={asking.from}
          name={detailsOf(asking.from)!.name}
          onNo={() => setAsking(null)}
          onCopy={(to) => {
            setAsking(null);
            void run(async () => {
              await copyPadProfile(id, asking.from, to);
              return t("pads.copied");
            });
          }}
        />
      )}
      {asking?.what === "copies" && (
        <Question title={t("pads.copies")} onNo={() => setAsking(null)}>
          <p>{t(asking.copies.length ? "pads.copiesText" : "pads.noCopies")}</p>
          <div className="copies">
            {asking.copies.map(({ at, slots }) => (
              <section key={at}>
                <h2>{moment(at)}</h2>
                {slots.map((d, slot) => d && (
                  <div key={slot} className="macro">
                    <p><strong>{d.name}</strong><span>{about(d)}</span></p>
                    <button
                      className="btn"
                      aria-label={`${t("pads.bringBack")}: ${d.name}`}
                      onClick={() => {
                        setAsking(null);
                        void run(async () => {
                          await bringBackPadProfile(at, slot);
                          return t("pads.broughtBack", { name: d.name });
                        });
                      }}
                    >
                      {t("pads.bringBack")}
                    </button>
                  </div>
                ))}
              </section>
            ))}
          </div>
          <div className="actions"><button className="btn" data-first onClick={() => setAsking(null)}>{t("close")}</button></div>
        </Question>
      )}
    </div>
  );
}

/** What makes a profile different, in a few words. */
function about(d: Details): string {
  const buttons = changedButtons(d);
  const said = [
    buttons === 1 ? t("pads.oneButton") : buttons > 1 ? t("pads.buttons", { n: buttons }) : null,
    d.macros === 1 ? t("pads.oneMacro") : d.macros > 1 ? t("pads.macros", { n: d.macros }) : null,
  ].filter(Boolean);
  return said.join(", ") || t("pads.usual");
}

function NameQuestion({ start, onName, onNo }: { start: string; onName: (name: string) => void; onNo: () => void }) {
  const [name, setName] = useState(start);
  return (
    <Question title={t("pads.createTitle")} onNo={onNo}>
      <form
        className="name-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) onName(name.trim());
        }}
      >
        <NameField name={name} onChange={setName} first />
        <div className="actions">
          <button className="btn btn-primary" disabled={!name.trim()}>{t("pads.create")}</button>
          <button type="button" className="btn" onClick={onNo}>{t("cancel")}</button>
        </div>
      </form>
    </Question>
  );
}

export function NameField({ name, onChange, first }: { name: string; onChange: (name: string) => void; first?: boolean }) {
  return (
    <label className="field">
      {t("pads.name")}
      <input
        type="text" value={name} maxLength={NAME_LENGTH} spellCheck={false} data-first={first || undefined}
        onFocus={(e) => first && e.target.select()}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function CopyQuestion({ all, from, name, onCopy, onNo }: { all: PadProfiles; from: Place; name: string; onCopy: (to: Place | null) => void; onNo: () => void }) {
  const places: { to: Place | null; label: string; loses: string | null }[] = [
    ...(all.controller?.slots ?? []).map((d, slot) => ({ to: { slot }, label: t("pads.slot", { n: slot + 1 }), loses: d?.name ?? null })),
    { to: null, label: t("pads.onPc"), loses: null },
  ].filter(({ to }) => !to || !samePlace(to, from));
  const [picked, setPicked] = useState(() => Math.max(0, places.findIndex((p) => !p.loses)));
  const { loses } = places[picked];
  return (
    <Question title={t("pads.copyTitle", { name })} onNo={onNo}>
      <div className="targets" role="radiogroup" aria-label={t("pads.copyTitle", { name })}>
        {places.map(({ label, loses }, i) => (
          <label key={i} className="check">
            <input type="radio" name="to" checked={picked === i} data-first={picked === i || undefined} onChange={() => setPicked(i)} />
            <span>{label}{loses && <span className="small"> {t("pads.has", { name: loses })}</span>}</span>
          </label>
        ))}
      </div>
      <p className="loses">{loses ? t("pads.loses", { name: loses }) : t("pads.losesNothing")}</p>
      <div className="actions">
        <button className="btn btn-primary" onClick={() => onCopy(places[picked].to)}>{t(loses ? "pads.replace" : "pads.copyYes")}</button>
        <button className="btn" onClick={onNo}>{t("cancel")}</button>
      </div>
    </Question>
  );
}
