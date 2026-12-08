import { useCallback, useEffect, useState } from "react";
import { padMacros } from "../lib/api.ts";
import { BUTTONS, ORDER, nameOfButton } from "../lib/buttons.ts";
import { duration } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { STARTERS, lasts, noMacros, type Macro, type Macros } from "../lib/macros.ts";
import { CAN_DO, SWITCHES, freeName, moveEnd, type Details, type Place, type Range } from "../lib/padProfiles.ts";
import { useToast } from "../lib/toasts.tsx";
import { NameField } from "../views/ProfilesView.tsx";
import { MacroEditor, repeatText } from "./MacroEditor.tsx";
import { Slider } from "./Slider.tsx";

/** Nothing is written until it's saved. */
export function ProfileEditor({ controller, place, details, where, busy, onSave, onCancel }: {
  controller: string;
  place: Place;
  details: Details;
  where: string;
  busy: boolean;
  /** `null`: the macros stay the same. */
  onSave: (d: Details, macros: Macros | null) => void;
  onCancel: () => void;
}) {
  const [now, setNow] = useState(details);
  const change = (part: Partial<Details>) => setNow((d) => ({ ...d, ...part }));
  const toast = useToast();
  const [from] = useState(place);
  const [had, setHad] = useState<Macros | null>(() => (details.macros ? null : noMacros()));
  const [macros, setMacros] = useState(had);
  const [lost, setLost] = useState(false);
  const [open, setOpen] = useState<{ place: number; macro: Macro } | null>(null);
  const read = useCallback(() => {
    padMacros(controller, from).then(
      (found) => {
        setHad(found);
        setMacros(found);
        setLost(false);
      },
      () => setLost(true),
    );
  }, [controller, from]);
  const unread = had === null;
  useEffect(() => {
    if (unread) read();
  }, [unread, read]);
  const macrosChanged = JSON.stringify(macros) !== JSON.stringify(had);
  const changed = macrosChanged || JSON.stringify(now) !== JSON.stringify(details);
  const onButton = (i: number) => macros?.find((m) => m?.button === i);
  const taken = (except?: number) => (macros ?? []).flatMap((m, i) => (m && m.button !== null && i !== except ? [m.button] : []));
  const ranges = (key: "sticks" | "triggers", side: 0 | 1) => {
    const most = key === "sticks" ? 128 : 255;
    const set = (end: 0 | 1) => (value: number) =>
      change({ [key]: now[key].map((r, i) => (i === side ? moveEnd(r, end, value, most) : r)) as [Range, Range] });
    return (
      <div className="feel">
        <h3>{t(side ? "pads.right" : "pads.left")}</h3>
        <Slider label={t("pads.from")} value={now[key][side][0]} min={0} max={most} step={1} onChange={set(0)} />
        <Slider label={t("pads.to")} value={now[key][side][1]} min={0} max={most} step={1} onChange={set(1)} />
      </div>
    );
  };
  const flip = (bit: number, label: string) => (
    <label className="check">
      <input type="checkbox" checked={(now.switches & bit) !== 0} onChange={(e) => change({ switches: e.target.checked ? now.switches | bit : now.switches & ~bit })} />
      {label}
    </label>
  );

  if (open && macros) {
    return (
      <MacroEditor
        start={open.macro}
        controller={controller}
        taken={taken(open.place)}
        onCancel={() => setOpen(null)}
        onDone={(macro) => {
          setMacros(macros.with(open.place, macro));
          // The button only starts the macro from now on.
          change({ buttons: now.buttons.map((b, i) => (i === macro.button ? BUTTONS[i].does : b)) });
          setOpen(null);
        }}
      />
    );
  }
  const create = (all: Macros) => {
    const button = STARTERS.find((i) => !onButton(i))!;
    const name = freeName(t("macro.newName"), all.map((m) => m?.name ?? ""));
    setOpen({ place: all.indexOf(null), macro: { name, button, repeats: 1, pause: 0, steps: [] } });
  };
  const remove = (place: number, macro: Macro) => {
    setMacros((all) => all && all.with(place, null));
    // Its place or its button may have another one by then.
    const back = (all: Macros | null) => (all && !all[place] && all.every((m) => m?.button !== macro.button) ? all.with(place, macro) : all);
    toast({ text: t("macro.deleted", { name: macro.name }), tone: "info", action: { label: t("undo"), run: () => setMacros(back) } });
  };

  return (
    <div className="bench editor">
      <section className="editor-parts">
        <div className="tag">
          <h2>{t("pads.buttonsTitle")}</h2>
          <p>{t("pads.buttonsText")}</p>
          <div className="button-list">
            {ORDER.map((i) => (
              <label key={i} className={now.buttons[i] === BUTTONS[i].does ? undefined : "changed"}>
                <span>{nameOfButton(i)}</span>
                {onButton(i) ? (
                  <span className="has-macro">{t("macro.on", { name: onButton(i)!.name })}</span>
                ) : (
                  <select value={now.buttons[i]} onChange={(e) => change({ buttons: now.buttons.map((b, n) => (n === i ? Number(e.target.value) : b)) })}>
                    <option value={0}>{t("pads.nothing")}</option>
                    {CAN_DO.map((n) => <option key={n} value={BUTTONS[n].does}>{nameOfButton(n)}</option>)}
                  </select>
                )}
              </label>
            ))}
          </div>
        </div>
        <div className="tag">
          <h2>{t("macro.all")}</h2>
          <p>{t("macro.allText")}</p>
          {macros?.map((m, i) => m && (
            <div key={i} className="macro">
              <p>
                <strong>{m.name}</strong>
                <span>{[m.button === null ? t("macro.unknownButton") : nameOfButton(m.button), duration(lasts(m.steps)), repeatText(m)].join(" · ")}</span>
              </p>
              <button className="btn" aria-label={`${t("pads.change")}: ${m.name}`} onClick={() => setOpen({ place: i, macro: m })}>{t("pads.change")}</button>
              <button className="btn" aria-label={`${t("pads.delete")}: ${m.name}`} onClick={() => remove(i, m)}>{t("pads.delete")}</button>
            </div>
          ))}
          {!macros && <p>{t(lost ? "macro.lost" : "macro.reading")}</p>}
          <div className="actions">
            {macros?.includes(null) && <button className="btn" onClick={() => create(macros)}>{t("macro.new")}</button>}
            {macros && !macros.includes(null) && <p>{t("macro.full")}</p>}
            {lost && !macros && <button className="btn" onClick={read}>{t("macro.readAgain")}</button>}
          </div>
        </div>
        <div className="tag">
          <h2>{t("pads.sticks")}</h2>
          <p>{t("pads.sticksText")}</p>
          <div className="two">{ranges("sticks", 0)}{ranges("sticks", 1)}</div>
          <div className="two">
            <div className="feel">
              {flip(SWITCHES.leftX, t("pads.flipX"))}
              {flip(SWITCHES.leftY, t("pads.flipY"))}
            </div>
            <div className="feel">
              {flip(SWITCHES.rightX, t("pads.flipX"))}
              {flip(SWITCHES.rightY, t("pads.flipY"))}
            </div>
          </div>
          {flip(SWITCHES.sticks, t("pads.swapSticks"))}
          {flip(SWITCHES.dpad, t("pads.swapDpad"))}
        </div>
        <div className="tag">
          <h2>{t("pads.triggers")}</h2>
          <p>{t("pads.triggersText")}</p>
          <div className="two">{ranges("triggers", 0)}{ranges("triggers", 1)}</div>
          {flip(SWITCHES.triggers, t("pads.swapTriggers"))}
        </div>
        <div className="tag">
          <h2>{t("pads.vibration")}</h2>
          <div className="two">
            {([0, 1] as const).map((side) => (
              <Slider
                key={side}
                label={t(side ? "pads.right" : "pads.left")}
                value={now.vibration[side]}
                min={0}
                step={20}
                onChange={(v) => change({ vibration: now.vibration.map((old, i) => (i === side ? v : old)) as [number, number] })}
              />
            ))}
          </div>
        </div>
      </section>
      <aside className="side">
        <div className="tag">
          <h1 className="pad-name">{details.name}</h1>
          <p>{where}</p>
          <NameField name={now.name} onChange={(name) => change({ name })} />
          <button className="btn btn-primary" disabled={busy || !changed || !now.name.trim()} onClick={() => onSave({ ...now, name: now.name.trim() }, macrosChanged ? macros : null)}>
            {t(busy ? "pads.saving" : "pads.save")}
          </button>
          <button className="btn" disabled={busy} onClick={onCancel}>{t(changed ? "pads.discard" : "pads.back")}</button>
        </div>
        <div className="tag where">
          <p>{t("pads.elsewhere")}</p>
        </div>
      </aside>
    </div>
  );
}
