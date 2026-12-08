import { number } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";
import type { Counts } from "../lib/pulse.ts";

export function Totals({ counts }: { counts: Counts }) {
  return (
    <dl className="totals">
      {(["events", "inputs", "warnings", "errors", "marks"] as const).map((c) => (
        <div key={c} className={counts[c] ? `panel some-${c}` : "panel"}>
          <dt>{t(`lab.${c}`)}</dt>
          <dd>{number(counts[c])}</dd>
        </div>
      ))}
    </dl>
  );
}
