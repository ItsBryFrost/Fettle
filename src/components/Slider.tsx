import { percent } from "../lib/format.ts";

export function Slider({ label, value, min, max = 100, of = max, step = 5, text = percent(value / of), disabled, onChange }: {
  label: string;
  value: number;
  min: number;
  max?: number;
  /** What counts as 100%. */
  of?: number;
  step?: number;
  /** A percentage, if not this. */
  text?: string;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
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
