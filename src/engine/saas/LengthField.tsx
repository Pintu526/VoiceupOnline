import type { Locale } from "../ui/copy";
import { translateLength, type Length } from "./length";

/** The choice how long a plan runs, with what it means below it. */
export function LengthField({ value, days, wrong, locale, onChange }: { value: Length; days: string; wrong?: boolean; locale: Locale; onChange: (next: { interval: Length; days: string }) => void }) {
  const t = translateLength(locale);
  return <div className="es-length"><div className="es-pair"><label>{t("length")}<select value={value} onChange={(e) => onChange({ interval: e.target.value as Length, days })}>{(["month", "year", "days", "forever"] as const).map((k) => <option key={k} value={k}>{t(k)}</option>)}</select></label>
    {value === "days" && <label>{t("number")}<input inputMode="numeric" value={days} aria-invalid={wrong || undefined} onChange={(e) => onChange({ interval: value, days: e.target.value })} /></label>}</div><p className="es-help">{t(`h_${value}`)}</p></div>;
}
