import { useEffect, useState } from "react";
import { useTranslation } from "../i18n";

const words = {
  en: (shown: string, total: string) => `Showing ${shown} of ${total}`, hi: (shown: string, total: string) => `${total} में से ${shown} दिख रहे हैं`, or: (shown: string, total: string) => `${total} ମଧ୍ୟରୁ ${shown} ଦେଖାଯାଉଛି`
} as const;
const next = { en: (n: string) => `Show ${n} more`, hi: (n: string) => `${n} और दिखाएँ`, or: (n: string) => `ଆଉ ${n}ଟି ଦେଖାନ୍ତୁ` } as const;
const find = { en: "Find by name, phone or place", hi: "नाम, फ़ोन या जगह से खोजें", or: "ନାମ, ଫୋନ୍ କିମ୍ବା ସ୍ଥାନରେ ଖୋଜନ୍ତୁ" } as const;

/** A long register shown a page at a time, with a search over every row. Nothing is left out: totals and exports read the whole list. */
export function useRegister<T>(rows: readonly T[], text: (row: T) => string, step = 25) {
  const [count, setCount] = useState(step), [query, setQuery] = useState("");
  useEffect(() => { setCount(step); }, [query, step]);
  const wanted = query.trim().toLowerCase(), found = wanted ? rows.filter(row => text(row).toLowerCase().includes(wanted)) : rows;
  return { shown: found.slice(0, count), total: found.length, step, query, setQuery, more: () => setCount(n => n + step) };
}
type Register = Omit<ReturnType<typeof useRegister<unknown>>, "shown"> & { shown: readonly unknown[] };
const useWords = () => { const { language } = useTranslation(); const l = language === "hi" || language === "or" ? language : "en"; return { l, n: (x: number) => x.toLocaleString(l === "en" ? "en-IN" : `${l}-IN`) } as const; };
export function RegisterSearch({ register }: { register: Register }) {
  const { l } = useWords();
  return <label className="v-find"><span>{find[l]}</span><input type="search" value={register.query} onChange={event => register.setQuery(event.target.value)} /></label>;
}
export function RegisterFoot({ register }: { register: Register }) {
  const { l, n } = useWords(), left = register.total - register.shown.length;
  return <div className="v-more"><span role="status">{words[l](n(register.shown.length), n(register.total))}</span>{left > 0 && <button type="button" className="secondary-button" onClick={register.more}>{next[l](n(Math.min(left, register.step)))}</button>}</div>;
}
