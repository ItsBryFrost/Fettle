import { percent } from "../lib/format.ts";
import { t } from "../lib/i18n.ts";

export function Meter({ label, value }: { label: string; value: number }) {
  return (
    <div className="meter" role="progressbar" aria-label={label} aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <span>{label}</span>
      <span>{value >= 1 ? t("checkup.ok") : percent(value)}</span>
      <i><b style={{ width: `${Math.min(1, value) * 100}%` }} /></i>
    </div>
  );
}
