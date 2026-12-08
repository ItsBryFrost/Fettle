import { t } from "../lib/i18n.ts";
import { COLORS, COLOR_NAMES, fromHex, isOff, nameOfColor, toHex, type Light } from "../lib/light.ts";

export function ColorChoice({ label, color, onPick }: { label: string; color: Light["color"] | null; onPick: (c: Light["color"]) => void }) {
  const name = color && nameOfColor(color);
  return (
    <>
      <div className="swatches" role="radiogroup" aria-label={label}>
        {COLOR_NAMES.map((n) => (
          <button
            key={n}
            role="radio"
            className={n === "off" ? "swatch swatch-off" : "swatch"}
            aria-checked={name === n}
            aria-label={t(`color.${n}`)}
            title={t(`color.${n}`)}
            style={n === "off" ? undefined : { background: toHex(COLORS[n]) }}
            onClick={() => onPick([...COLORS[n]])}
          />
        ))}
      </div>
      <label className="own">
        <input type="color" value={toHex(color && !isOff(color) ? color : COLORS.white)} onChange={(e) => onPick(fromHex(e.target.value))} />
        {t("light.own")}
      </label>
    </>
  );
}
