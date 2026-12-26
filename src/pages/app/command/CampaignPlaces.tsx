import { useMemo } from "react";
import type { Signer } from "../../../types";
import type { Language } from "../../../i18n/provider";
import { commandWord } from "./copy";

/** Every signature of the chosen period, so the ways of signing add up to the total above. District counts from what each person typed or chose. It needs no map match, so it also works before locations are matched. */
export function CampaignPlaces({ signers, language, onOpenMap }: { signers: readonly Signer[]; language: Language; onOpenMap: () => void }) {
  const w = (key: Parameters<typeof commandWord>[1], values?: Record<string, string | number>) => commandWord(language, key, values);
  const { rows, sources, rest, total } = useMemo(() => {
    const places = new Map<string, { name: string; state: string; count: number }>(); const by = { online: 0, field: 0, scan: 0 }; let all = 0;
    for (const signer of signers) {
      by[signer.source] += 1; all += 1; const name = signer.district?.trim(); if (!name) continue;
      const key = `${signer.state}|${name}`.toLowerCase(); const found = places.get(key) ?? { name, state: signer.state, count: 0 };
      found.count += 1; places.set(key, found);
    }
    const sorted = [...places.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return { rows: sorted.slice(0, 7), rest: Math.max(0, sorted.length - 7), sources: by, total: all };
  }, [signers]);
  const number = (value: number) => value.toLocaleString(language === "en" ? "en-IN" : language);
  const most = rows[0]?.count ?? 1;
  return <section className="cc-places">
    <header><h3>{w("places")}</h3><button type="button" className="cc-link" onClick={onOpenMap}>{w("map")}</button></header>
    {rows.length ? <ol>{rows.map(row => <li key={row.state + row.name}><span>{row.name} <small>{row.state}</small></span>
      <i aria-hidden="true"><b style={{ inlineSize: `${row.count / most * 100}%` }} /></i><strong>{number(row.count)}</strong></li>)}</ol> : <p>{w("noPlaces")}</p>}
    <p className="cc-note">{w("placesNote")}{rest > 0 && <> ({w("others", { n: rest })})</>}</p>
    {total > 0 && <div className="cc-how"><h4>{w("how")}</h4>
      <div className="cc-how-bar" aria-hidden="true">{(["online", "field", "scan"] as const).map(key => sources[key] > 0 && <i key={key} data-source={key} style={{ flexGrow: sources[key] }} />)}</div>
      <ul>{(["online", "field", "scan"] as const).map(key => <li key={key} data-source={key}>{w(key)} <strong>{number(sources[key])}</strong></li>)}</ul></div>}
  </section>;
}
