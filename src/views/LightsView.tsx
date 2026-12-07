import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Scene } from "../components/Scene.tsx";
import { StartWithWindows } from "../components/StartWithWindows.tsx";
import { NotLive, SwitchNote, WithController, type ControllerChoice } from "../components/WithController.tsx";
import { feelSound, feltSound, keepProfile, keptProfile, onFrame, playEffect, ringEffect, rumble, setLight, setRingEffect, setTriggers, watch } from "../lib/api.ts";
import { nameOf, percent } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import {
  COLORS, COLOR_NAMES, EFFECTS, FEELS, NORMAL, NOTHING, RING_EFFECTS, fromHex, isOff, nameOfColor, newestOnly, remember, remembered, toHex,
  type Light, type Profile, type RingEffect, type Trigger, type Triggers,
} from "../lib/light.ts";
import type { Controller, Frame } from "../lib/pad.ts";
import { useToast } from "../lib/toasts.tsx";

const possible = (c: Controller) => c.family === "ds4" || c.family === "dualsense";

export function LightsView({ warns, ...choice }: ControllerChoice & { warns: boolean }) {
  return (
    <WithController {...choice}>
      {(current, picker) =>
        possible(current) && current.status === "live" ? (
          <Lights key={current.id} controller={current} picker={picker} warns={warns} />
        ) : current.rumbles && current.status === "live" ? (
          <OnlyRumble key={current.id} controller={current} picker={picker} />
        ) : (
          <NotPossible controller={current} picker={picker} />
        )}
    </WithController>
  );
}

function NotPossible({ controller, picker }: { controller: Controller; picker: ReactNode }) {
  return (
    <div className="bench">
      <section className="mat">
        <Scene family={controller.family} name={nameOf(controller)} frame={null} />
      </section>
      <aside className="side">
        {picker}
        <div className="tag">
          {possible(controller) ? (
            <NotLive status={controller.status === "blocked" ? "blocked" : "recognized"} />
          ) : (
            <>
              <h1>{t("cal.later")}</h1>
              <p>{t("light.laterText")}</p>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}

/** Other brands have no light that programs can set, except one 8BitDo. */
function OnlyRumble({ controller, picker }: { controller: Controller; picker: ReactNode }) {
  const frame = useFrame(controller.id);
  const [shaking, setShaking] = useState(false);
  const [ring, pickRing] = useRing(controller);
  return (
    <div className="bench">
      <section className={shaking ? "mat shaking" : "mat"}>
        <Scene family={controller.family} name={nameOf(controller)} frame={frame} />
        <Rumble id={controller.id} effects={false} onShake={setShaking} />
      </section>
      <aside className="side">
        {picker}
        <div className="tag">
          <h1>{nameOf(controller)}</h1>
          <p>{t(ring ? "ring.text" : "rumble.only")}</p>
        </div>
        {ring && (
          <div className="tag">
            <h2>{t("light.title")}</h2>
            <div className="feels ring" role="radiogroup" aria-label={t("light.title")}>
              {RING_EFFECTS.map((e) => (
                <button key={e} role="radio" aria-checked={ring === e} onClick={() => pickRing(e)}>{t(`ring.${e}`)}</button>
              ))}
            </div>
            <p>{t(`ringText.${ring}`)}</p>
            <p>{t("ring.star")}</p>
          </div>
        )}
        <SwitchNote controller={controller} />
      </aside>
    </div>
  );
}

/** Asked again now and then, because the controller's Star button changes it too. */
function useRing({ id, family }: Controller) {
  const toast = useToast();
  const [ring, setRing] = useState<RingEffect | null>(null);
  const changes = useRef(0);
  const look = useMemo(() => async () => {
    const before = changes.current;
    const now = await ringEffect(id).catch(() => null);
    // Something picked meanwhile is newer. One missed answer doesn't take the choices away.
    if (before === changes.current) setRing((old) => now ?? old);
  }, [id]);
  useEffect(() => {
    if (family !== "eightbitdo") return;
    look();
    const timer = window.setInterval(() => !document.hidden && look(), 3000);
    return () => window.clearInterval(timer);
  }, [family, look]);
  const send = useMemo(() => newestOnly((e: RingEffect) => setRingEffect(id, e), (e) => {
    toast({ text: String(e), tone: "error" });
    look();
  }), [id, look, toast]);
  const pick = (e: RingEffect) => {
    changes.current++;
    setRing(e);
    send(e);
  };
  return [ring, pick] as const;
}

function useFrame(id: string) {
  const [frame, setFrame] = useState<Frame | null>(null);
  useEffect(() => {
    const stop = onFrame((f) => f.id === id && setFrame(f));
    watch(id);
    return () => {
      stop();
      watch(null);
    };
  }, [id]);
  return frame;
}

function Lights({ controller, picker, warns }: { controller: Controller; picker: ReactNode; warns: boolean }) {
  const toast = useToast();
  const { id, unit } = controller;
  const frame = useFrame(id);
  /** Parts are `null` until something is picked: a controller can't be asked what it's set to. */
  const [now, setNow] = useState<Profile>({ unit, ...NOTHING });
  const [kept, setKept] = useState(false);
  const picked = useRef(false);
  const cable = controller.connection === "cable";

  useEffect(() => {
    let current = true;
    Promise.all([keptProfile(unit), feltSound(id)]).then(
      ([saved, felt]) => {
        if (!current || picked.current) return;
        // The sound goes on while this page is closed, kept or not.
        setNow({ unit, ...NOTHING, ...(saved ?? remembered(id)), sound: felt ?? saved?.sound ?? null });
        setKept(!!saved);
      },
      (e) => current && toast({ text: String(e), tone: "error" }),
    );
    return () => {
      current = false;
    };
  }, [id, toast, unit]);

  const [sendLight, sendTriggers, sendSound, save] = useMemo(() => {
    const failed = (e: unknown) => toast({ text: String(e), tone: "error" });
    return [
      newestOnly((l: Light) => setLight(id, l), failed),
      newestOnly((pair: Triggers) => setTriggers(id, pair), failed),
      newestOnly((strength: number | null) => feelSound(id, strength), (e) => {
        failed(e);
        feltSound(id).then((sound) => setNow((n) => ({ ...n, sound })), failed);
      }),
      newestOnly(keepProfile, (e) => {
        failed(e);
        // Show what's really saved.
        keptProfile(unit).then((saved) => setKept(!!saved), failed);
      }),
    ];
  }, [id, toast, unit]);

  const change = (part: Partial<Profile>) => {
    picked.current = true;
    const next = { ...now, ...part };
    setNow(next);
    remember(id, next);
    if (part.light) sendLight(part.light);
    if (part.triggers) sendTriggers(part.triggers);
    if (part.sound !== undefined) sendSound(part.sound);
    if (kept) {
      save(next);
      // With nothing left to keep, it's forgotten.
      if (!next.light && !next.triggers && next.sound === null) setKept(false);
    }
  };
  const keep = (on: boolean) => {
    setKept(on);
    remember(id, now);
    save(on ? now : { unit, ...NOTHING });
  };

  const inController = now.light !== null || now.triggers !== null;
  const set = inController || now.sound !== null;
  const battery = frame?.battery;
  const low = warns && !!battery && !battery.charging && battery.percent <= 10;
  const place = !set ? "unset" : kept ? "kept" : inController ? "now" : "sound";
  const [shaking, setShaking] = useState(false);
  return (
    <div className="bench">
      <section className={shaking ? "mat shaking" : "mat"}>
        <Scene family={controller.family} name={nameOf(controller)} frame={frame} light={now.light} />
        {controller.family === "dualsense" && (
          <TriggerFeel value={now.triggers ?? [NORMAL, NORMAL]} onChange={(triggers) => change({ triggers })} />
        )}
        <Rumble id={id} effects={controller.family === "dualsense" && cable} onShake={setShaking} />
      </section>
      <aside className="side">
        {picker}
        {low && (
          <div className="tag where">
            <h2>{t("warn.low")}</h2>
            <p>{t("warn.lowText")}</p>
          </div>
        )}
        <div className="tag">
          <LightPicker light={now.light} onChange={(light) => change({ light })} />
        </div>
        {controller.family === "dualsense" && <Sound value={now.sound} cable={cable} onChange={(sound) => change({ sound })} />}
        <div className="tag">
          <label className="check">
            <input type="checkbox" checked={kept} disabled={!set} onChange={(e) => keep(e.target.checked)} />
            {t("light.keep")}
          </label>
          {kept && <StartWithWindows />}
        </div>
        {controller.connection === "bluetooth" && (
          <div className="tag where">
            <p>{t("light.bluetooth")}</p>
          </div>
        )}
        <div className="tag where">
          <h2>{t("lightWhere.title")}</h2>
          <p><strong>{t(`lightWhere.${place}`)}</strong></p>
          <p>{t(`lightWhere.${place}Text`)}</p>
        </div>
      </aside>
    </div>
  );
}

function LightPicker({ light, onChange }: { light: Light | null; onChange: (l: Light) => void }) {
  const name = light && nameOfColor(light.color);
  const pick = (color: Light["color"]) => onChange({ color, brightness: light?.brightness ?? 100 });
  return (
    <>
      <h1>{t("light.title")}</h1>
      <div className="swatches" role="radiogroup" aria-label={t("light.title")}>
        {COLOR_NAMES.map((n) => (
          <button
            key={n}
            role="radio"
            className={n === "off" ? "swatch swatch-off" : "swatch"}
            aria-checked={name === n}
            aria-label={t(`color.${n}`)}
            title={t(`color.${n}`)}
            style={n === "off" ? undefined : { background: toHex(COLORS[n]) }}
            onClick={() => pick([...COLORS[n]])}
          />
        ))}
      </div>
      <label className="own">
        <input
          type="color"
          value={toHex(light && !isOff(light.color) ? light.color : COLORS.white)}
          onChange={(e) => pick(fromHex(e.target.value))}
        />
        {t("light.own")}
      </label>
      <Slider
        label={t("light.brightness")}
        value={light?.brightness ?? 100}
        min={5}
        disabled={!light || isOff(light.color)}
        onChange={(brightness) => light && onChange({ ...light, brightness })}
      />
    </>
  );
}

function TriggerFeel({ value, onChange }: { value: Triggers; onChange: (v: Triggers) => void }) {
  const one = (i: 0 | 1, label: string) => {
    const trigger = value[i];
    const set = (part: Partial<Trigger>) => {
      const next: Triggers = [...value];
      next[i] = { ...trigger, ...part };
      onChange(next);
    };
    const off = trigger.feel === "normal";
    return (
      <div className="feel">
        <h2>{label}</h2>
        <div className="feels" role="radiogroup" aria-label={label}>
          {FEELS.map((feel) => (
            <button key={feel} role="radio" aria-checked={trigger.feel === feel} title={t(`feelText.${feel}`)} onClick={() => set({ feel })}>
              {t(`feel.${feel}`)}
            </button>
          ))}
        </div>
        <div className="feel-sliders">
          <Slider label={t("rumble.strength")} value={trigger.strength} min={1} max={8} step={1} disabled={off} onChange={(strength) => set({ strength })} />
          {/* A click can't begin earlier or later than this. */}
          <Slider
            label={t("feel.start")}
            value={trigger.feel === "click" ? Math.min(7, Math.max(2, trigger.start)) : trigger.start}
            min={trigger.feel === "click" ? 2 : 0}
            max={trigger.feel === "click" ? 7 : 9}
            of={10}
            step={1}
            disabled={off}
            onChange={(start) => set({ start })}
          />
        </div>
      </div>
    );
  };
  return (
    <div className="tag triggers">
      {one(0, t("checkup.leftTrigger"))}
      {one(1, t("checkup.rightTrigger"))}
    </div>
  );
}

/** The PC's low tones, through the haptics. */
function Sound({ value, cable, onChange }: { value: number | null; cable: boolean; onChange: (v: number | null) => void }) {
  const [strength, setStrength] = useState(70);
  return (
    <div className="tag">
      <h2>{t("sound.title")}</h2>
      <label className="check">
        <input type="checkbox" checked={value !== null && cable} disabled={!cable} onChange={(e) => onChange(e.target.checked ? strength : null)} />
        {t("sound.on")}
      </label>
      {cable && value !== null && (
        <Slider
          label={t("rumble.strength")}
          value={value}
          min={10}
          onChange={(v) => {
            setStrength(v);
            onChange(v);
          }}
        />
      )}
      <p className="small">{t(cable ? "sound.text" : "sound.cable")}</p>
    </div>
  );
}

const RUMBLE_MS = 1000;
const EFFECT_MS = 3000;

function Rumble({ id, effects, onShake }: { id: string; effects: boolean; onShake: (on: boolean) => void }) {
  const toast = useToast();
  const [strength, setStrength] = useState(60);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = (started: Promise<void>, ms: number) =>
    started.then(
      () => {
        onShake(true);
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => onShake(false), ms);
      },
      (e) => toast({ text: String(e), tone: "error" }),
    );
  const shake = (left: boolean, right: boolean) => {
    const power = Math.round((strength / 100) * 255);
    void show(rumble(id, left ? power : 0, right ? power : 0), RUMBLE_MS);
  };
  return (
    <div className="tag rumble">
      <div>
        <h2>{t("rumble.title")}</h2>
        <p>{t("rumble.text")}</p>
      </div>
      <Slider label={t("rumble.strength")} value={strength} min={20} onChange={setStrength} />
      <div className="rumble-buttons">
        <button className="btn" onClick={() => shake(true, false)}>{t("rumble.left")}</button>
        <button className="btn" onClick={() => shake(true, true)}>{t("rumble.both")}</button>
        <button className="btn" onClick={() => shake(false, true)}>{t("rumble.right")}</button>
        {effects && EFFECTS.map((e) => (
          <button key={e} className="btn" onClick={() => void show(playEffect(id, e, strength), EFFECT_MS)}>{t(`effect.${e}`)}</button>
        ))}
      </div>
    </div>
  );
}

function Slider({ label, value, min, max = 100, of = max, step = 5, disabled, onChange }: {
  label: string;
  value: number;
  min: number;
  max?: number;
  /** What counts as 100%. */
  of?: number;
  step?: number;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
  const text = percent(value / of);
  return (
    <label className="slider">
      <span>{label}</span>
      <span>{text}</span>
      <input
        type="range" min={min} max={max} step={step} value={value} disabled={disabled} aria-valuetext={text}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}
