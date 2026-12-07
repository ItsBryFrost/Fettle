import { useEffect, useState, type ReactNode } from "react";
import { Scene } from "../components/Scene.tsx";
import { NotLive, SwitchNote, WithController, type ControllerChoice } from "../components/WithController.tsx";
import { onFrame, watch } from "../lib/api.ts";
import { nameOf, percent } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import { extendReach, noReach, type Controller, type Frame, type Reach } from "../lib/pad.ts";

export function BenchView({ onCheckup, ...choice }: ControllerChoice & { onCheckup: () => void }) {
  return (
    <WithController {...choice}>
      {(current, picker) => <LiveBench key={current.id} controller={current} picker={picker} onCheckup={onCheckup} />}
    </WithController>
  );
}

function LiveBench({ controller, picker, onCheckup }: { controller: Controller; picker: ReactNode; onCheckup: () => void }) {
  const [frame, setFrame] = useState<Frame | null>(null);
  const [left, setLeft] = useState<Reach>(noReach);
  const [right, setRight] = useState<Reach>(noReach);
  const live = controller.status === "live";

  useEffect(() => {
    if (!live) return;
    const stop = onFrame((f) => {
      if (f.id !== controller.id) return;
      setFrame(f);
      setLeft((r) => extendReach(r, f.leftTrail));
      setRight((r) => extendReach(r, f.rightTrail));
    });
    watch(controller.id);
    return () => {
      stop();
      watch(null);
    };
  }, [controller.id, live]);

  const name = nameOf(controller);
  const drawn = left.some(Boolean) || right.some(Boolean);

  return (
    <div className="bench">
      <section className="mat">
        <Scene family={controller.family} name={name} frame={frame} dials={live ? { left, right } : undefined} />
        {live && (
          <div className="mat-foot">
            <p>{frame ? t("bench.roll") : t("bench.waiting")}</p>
            <button className="btn btn-mat" disabled={!drawn} onClick={() => { setLeft(noReach()); setRight(noReach()); }}>
              {t("bench.clear")}
            </button>
          </div>
        )}
      </section>

      <aside className="side">
        {picker}
        <div className="tag">
          <h1>{name}</h1>
          <dl>
            <dt>{t("tag.connection")}</dt>
            <dd>{t(`tag.${controller.connection}`)}</dd>
            {frame && (
              <>
                <dt>{t("tag.battery")}</dt>
                <dd>
                  {!frame.battery
                    ? t("tag.batteryUnknown")
                    : frame.battery.charging
                      ? t("tag.charging", { n: percent(frame.battery.percent / 100) })
                      : percent(frame.battery.percent / 100)}
                </dd>
                {frame.rate !== null && (
                  <>
                    <dt>{t("tag.rate")}</dt>
                    <dd>{frame.rate}</dd>
                  </>
                )}
              </>
            )}
          </dl>
          {controller.status === "live" ? (
            <>
              <button className="btn btn-primary" onClick={onCheckup}>{t("bench.checkup")}</button>
              <p>{t("tag.readOnly")}</p>
            </>
          ) : (
            <NotLive status={controller.status} />
          )}
        </div>
        <SwitchNote controller={controller} />
      </aside>
    </div>
  );
}
