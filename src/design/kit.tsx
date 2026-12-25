import type { ReactNode } from "react";

/** The product marks share one megaphone. The ground colour names the product; the dot is the voice. */
export type VoiceUpProductKey = "os" | "campaign" | "engine";
const ground: Record<VoiceUpProductKey, string> = { os: "#14233b", campaign: "#1f47c7", engine: "#0b6650" };

export function ProductMark({ product = "os", size = 32 }: { product?: VoiceUpProductKey; size?: number }) {
  return <svg className="v-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
    <rect width="32" height="32" rx="7" fill={ground[product]} />
    <path d="M6 13h5l12-5.5v16L11 18H6zM11 18l1.8 6.5H9.6L8 18" fill="none" stroke="#fff" strokeWidth="2" strokeLinejoin="round" />
    <circle cx="26.6" cy="15.5" r="1.9" fill="#f5b02e" />
  </svg>;
}

export function StatusText({ tone = "plain", children }: { tone?: "plain" | "ok" | "wait" | "bad" | "brand"; children: ReactNode }) {
  return <span className="v-status" data-tone={tone}>{children}</span>;
}

/** Facts in a ruled row. Use this in place of a row of cards. */
export function Facts({ items, label }: { label: string; items: readonly { label: string; value: ReactNode; note?: ReactNode; onClick?: () => void }[] }) {
  return <dl className="v-facts" aria-label={label}>{items.map(item => <div key={item.label}>
    <dt>{item.onClick ? <button type="button" onClick={item.onClick}>{item.label}</button> : item.label}</dt>
    <dd>{item.value}{item.note && <small>{item.note}</small>}</dd>
  </div>)}</dl>;
}
