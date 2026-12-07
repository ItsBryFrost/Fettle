import type { ReactNode } from "react";
import { openBluetoothSettings } from "../lib/api.ts";
import { nameOf } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { Controller } from "../lib/pad.ts";
import { useToast } from "../lib/toasts.tsx";

export type ControllerChoice = {
  controllers: Controller[] | null;
  chosen: string | null;
  onChoose: (id: string) => void;
};

/** Pages about a controller: helps connect one, and lets people choose when there are more. */
export function WithController({ controllers, chosen, onChoose, children }: ControllerChoice & {
  children: (current: Controller, picker: ReactNode) => ReactNode;
}) {
  if (!controllers) return <p className="looking">{t("bench.looking")}</p>;
  if (!controllers.length) return <Connect />;
  const current = controllers.find((c) => c.id === chosen) ?? controllers.find((c) => c.status === "live") ?? controllers[0];
  const picker = controllers.length > 1 && (
    <div className="picker" role="radiogroup" aria-label={t("bench.choose")}>
      {controllers.map((c) => (
        <button key={c.id} role="radio" aria-checked={c === current} onClick={() => onChoose(c.id)}>
          {nameOf(c)} <span>{t(`tag.${c.connection}`)}</span>
        </button>
      ))}
    </div>
  );
  return children(current, picker);
}

/** Why a controller isn't moving on the screen. */
export function NotLive({ status }: { status: "recognized" | "blocked" }) {
  return (
    <>
      <h2>{t(`${status}.title`)}</h2>
      <p>{t(`${status}.text`)}</p>
    </>
  );
}

/** Over Bluetooth, Fettle changes how this one talks while it's on the screen. See `src-tauri/src/switch.rs`. */
export function SwitchNote({ controller }: { controller: Controller }) {
  if (controller.family !== "switch" || controller.connection !== "bluetooth" || controller.status !== "live") return null;
  return (
    <div className="tag where">
      <p>{t("switch.bluetooth")}</p>
    </div>
  );
}

function Connect() {
  const toast = useToast();
  return (
    <div className="connect">
      <h1>{t("connect.title")}</h1>
      <p className="lead">{t("connect.lead")}</p>
      <div className="ways">
        <section className="tag">
          <h2>{t("connect.cable")}</h2>
          <p>{t("connect.cableText")}</p>
        </section>
        <section className="tag">
          <h2>{t("connect.bluetooth")}</h2>
          <p>{t("connect.wake")}</p>
          <p>{t("connect.first")}</p>
          <dl>
            <dt>PS4</dt>
            <dd>{t("connect.ds4")}</dd>
            <dt>PS5</dt>
            <dd>{t("connect.dualsense")}</dd>
            <dt>Xbox</dt>
            <dd>{t("connect.xbox")}</dd>
            <dt>Switch Pro</dt>
            <dd>{t("connect.switch")}</dd>
          </dl>
          <button
            className="btn btn-primary"
            onClick={() => openBluetoothSettings().catch((e) => toast({ text: String(e), tone: "error" }))}
          >
            {t("connect.openBluetooth")}
          </button>
        </section>
      </div>
    </div>
  );
}
