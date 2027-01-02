import { useEffect, useMemo, useState } from "react";
import { authorityWords } from "./copy";
import { findLocalPlaces, listPlaces, placesOfDistrict, type DistrictPlaces, type LocalPlace, type PlaceKind } from "./places";

const same = (a: LocalPlace, b: LocalPlace | null) => Boolean(b && !b.typed && a.kind === b.kind && a.code === b.code);
/** From the district down to a village or a ward: by typing a few letters, or step by step. */
export function PlacePicker({ language, district, value, onChange }: { language: string; district: string; value: LocalPlace | null; onChange: (place: LocalPlace | null) => void }) {
  const w = authorityWords(language), [open, setOpen] = useState(false), [data, setData] = useState<DistrictPlaces>(), [failed, setFailed] = useState(false), [attempt, setAttempt] = useState(0);
  const [typed, setTyped] = useState(""), [area, setArea] = useState<"rural" | "urban">("rural"), [own, setOwn] = useState("");
  useEffect(() => { // only when somebody opens it, and only this district
    if (!open) return;
    let current = true; setFailed(false); setData(undefined);
    placesOfDistrict(district).then(found => { if (current) found ? setData(found) : setFailed(true); }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [open, district, attempt]);
  const all = useMemo(() => data ? listPlaces(data) : [], [data]);
  const found = useMemo(() => findLocalPlaces(all, typed), [all, typed]);
  const of = (kind: PlaceKind, test: (place: LocalPlace) => boolean = () => true) => all.filter(place => place.kind === kind && test(place));
  const names: Record<PlaceKind, string> = { block: w("block"), panchayat: w("panchayat"), village: w("village"), town: w("town"), ward: w("ward") };
  const above = (place: LocalPlace) => [place.kind !== "panchayat" && place.panchayat, place.kind !== "block" && (place.block ?? (place.town ? "" : w("blockOpen"))), place.kind === "ward" && place.town].filter(Boolean).join(", ");
  const at = (kind: PlaceKind) => value && !value.typed ? kind === value.kind ? value.code ?? "" : all.find(place => place.kind === kind && (kind === "block" ? place.block === value.block : kind === "town" ? place.town === value.town : kind === "panchayat" && place.panchayat === value.panchayat && place.block === value.block))?.code ?? "" : "";
  const field = (kind: PlaceKind, places: LocalPlace[], up: PlaceKind | null) => places.length > 0 && <label className="field"><span>{names[kind]}</span>
    <select value={at(kind)} onChange={event => onChange(places.find(place => place.code === event.target.value) ?? (up ? all.find(place => place.kind === up && place.code === at(up)) ?? null : null))}>
      <option value="">{w("choose")}</option>{places.map(place => <option key={place.code} value={place.code}>{place.name}{place.placed ? "" : ` (${w("blockOpen")})`}</option>)}</select></label>;
  return <details className="vu-lower" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{w("lowerTitle")}</summary>
    <p className="helper-text">{w("lowerHelp")}</p>
    {failed ? <p role="alert">{w("lowerFailed")} <button type="button" className="secondary-button" onClick={() => setAttempt(attempt + 1)}>{w("again")}</button></p> : !data ? <p role="status">{w("lowerLoading")}</p> : <>
      <label className="field"><span>{w("lowerFind")}</span><input type="search" autoComplete="off" value={typed} onChange={event => setTyped(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (found[0]) { onChange(found[0]); setTyped(""); } } }} /></label>
      {found.length > 0 && <div className="vu-places">{found.map(place => <button key={`${place.kind}${place.code}`} type="button" className="secondary-button" aria-pressed={same(place, value)}
        onClick={() => { onChange(place); setTyped(""); setArea(place.town ? "urban" : "rural"); }}><span lang="en">{place.name}</span> · {names[place.kind]}{above(place) && `, ${above(place)}`}</button>)}</div>}
      {typed.trim().length >= 2 && found.length === 0 && <p role="status">{w("lowerNothing")}</p>}
      <div className="form-grid">
        <label className="field"><span>{w("area")}</span><select value={area} onChange={event => { setArea(event.target.value as typeof area); onChange(null); }}><option value="rural">{w("rural")}</option>{data.towns.length > 0 && <option value="urban">{w("urban")}</option>}</select></label>
        {area === "rural" ? <>{field("block", of("block"), null)}
          {value && !value.typed && value.block && field("panchayat", of("panchayat", place => place.block === value.block), "block")}
          {value && !value.typed && !value.block && value.panchayat && field("panchayat", of("panchayat", place => !place.placed), null)}
          {value && !value.typed && value.panchayat && field("village", of("village", place => place.panchayat === value.panchayat && place.block === value.block), "panchayat")}</>
          : <>{field("town", of("town"), null)}{value && !value.typed && value.town && field("ward", of("ward", place => place.town === value.town), "town")}</>}
      </div>
      <details className="vu-lower-own"><summary>{w("notListed")}</summary>
        <label className="field"><span>{w("typedPlace")}</span><input value={own} maxLength={120} onChange={event => setOwn(event.target.value)} onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} /></label>
        <button type="button" className="secondary-button" disabled={!own.trim()} onClick={() => onChange({ kind: "village", name: own.trim(), district, placed: false, typed: true })}>{w("useTyped")}</button></details>
    </>}
  </details>;
}
