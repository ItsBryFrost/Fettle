import { useState } from "react";
import { t } from "../lib/i18n.ts";
import { clock, detail, type PulseEvent } from "../lib/pulse.ts";
import type { StringKey } from "../lib/strings.ts";
import { STRINGS } from "../lib/strings.ts";

const kind = (k: string) => (`event.${k}` in STRINGS ? t(`event.${k}` as StringKey) : k);

/** One line for each. Clicking shows exactly what's in the file. */
export function Events({ events }: { events: PulseEvent[] }) {
  const [open, setOpen] = useState<PulseEvent | null>(null);
  return (
    <ol className="events">
      {events.map((e, i) => {
        // While recording, the same event is a new object every second.
        const isOpen = open?.t === e.t && open.k === e.k && JSON.stringify(open.d) === JSON.stringify(e.d);
        return (
          <li key={`${e.t} ${e.k} ${events.length - i}`} className={e.k === "mark" ? "mark" : e.l}>
            <button aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : e)}>
              <time>{clock(e.t)}</time>
              <strong>{kind(e.k)}{e.l && <em>{t(e.l === "error" ? "event.isError" : "event.isWarning")}</em>}</strong>
              <span>{detail(e)}</span>
            </button>
            {isOpen && <pre>{JSON.stringify(e.d, null, 1)}</pre>}
          </li>
        );
      })}
    </ol>
  );
}
