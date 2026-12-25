// Chooses where a licence applies and what it covers. Places come from the shared geography; nothing is typed freely.
import { useEffect, useId, useState } from "react";
import { X } from "lucide-react";
import type { Category, Path, Territory } from "./client";
import type { SaasTranslate } from "./copy";
import type { Locale } from "../ui/copy";
import { categoryName, countries, countryName, pathKey, territoryName } from "./model";

export type LoadTerritories = (parent: string | null) => Promise<Territory[]>;
/** Loads each level once and remembers names, so a saved path can be shown in words. */
export function createTerritoryBook(load: LoadTerritories) {
  const levels = new Map<string, Promise<Territory[]>>();
  const names = new Map<string, string>();
  const children = (parent: string) => {
    let level = levels.get(parent);
    if (!level) {
      level = load(parent).then((rows) => { rows.forEach((r) => names.set(r.id, r.name)); return rows; }).catch(() => { levels.delete(parent); return []; });
      levels.set(parent, level);
    }
    return level;
  };
  async function resolve(paths: readonly Path[]) {
    for (const path of paths) for (let i = 1; i < path.length; i += 1) if (!names.has(path[i])) await children(path[i - 1]);
  }
  return { names, children, resolve };
}
export type TerritoryBook = ReturnType<typeof createTerritoryBook>;

/** One place, chosen level by level from a country down. An empty path is worldwide, offered only when allowed. */
export function TerritoryPicker({ value, onChange, book, locale, t, allowWorldwide = false, label }: {
  value: Path; onChange: (path: Path) => void; book: TerritoryBook; locale: Locale; t: SaasTranslate; allowWorldwide?: boolean; label: string;
}) {
  const id = useId();
  const [levels, setLevels] = useState<Territory[][]>([]);
  const key = pathKey(value);
  useEffect(() => {
    let current = true;
    void Promise.all(value.map((node) => book.children(node))).then((rows) => { if (current) setLevels(rows); });
    return () => { current = false; };
  }, [key, book]);
  const sorted = countries.map((code) => [code, countryName(code, locale)] as const).sort((a, b) => a[1].localeCompare(b[1], locale));
  return <div className="es-place" role="group" aria-label={label}>
    <label htmlFor={`${id}-c`}>{label}<select id={`${id}-c`} value={value[0] ?? ""} onChange={(e) => onChange(e.target.value ? [e.target.value] : [])}>
      <option value="">{allowWorldwide ? t("worldwide") : t("country")}</option>
      {sorted.map(([code, name]) => <option key={code} value={code}>{name}</option>)}
    </select></label>
    {value.map((node, depth) => {
      const options = levels[depth] ?? [];
      if (!options.length) return null;
      const parent = depth === 0 ? countryName(node, locale) : book.names.get(node) ?? node;
      return <label key={node}><span>{t("within")} {parent}</span><select value={value[depth + 1] ?? ""} onChange={(e) => onChange([...value.slice(0, depth + 1), ...(e.target.value ? [e.target.value] : [])])}>
        <option value="">{t("wholeArea")} {parent}</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select></label>;
    })}
  </div>;
}

export interface RightsValue { territories: Path[]; categories: Path[]; exclusive: boolean }
export function RightsEditor({ value, onChange, book, categories, exclusiveAllowed, locale, t }: {
  value: RightsValue; onChange: (value: RightsValue) => void; book: TerritoryBook; categories: Category[]; exclusiveAllowed: boolean; locale: Locale; t: SaasTranslate;
}) {
  const [draft, setDraft] = useState<Path>(["in"]);
  const [, refresh] = useState(0);
  useEffect(() => { void book.resolve(value.territories).then(() => refresh((n) => n + 1)); }, [JSON.stringify(value.territories), book]);
  const everywhere = value.territories.some((p) => !p.length), everything = value.categories.some((p) => !p.length);
  const toggle = (path: Path, on: boolean) => onChange({ ...value, categories: on ? [...value.categories.filter((p) => p.length), path] : value.categories.filter((p) => pathKey(p) !== pathKey(path)) });
  return <div className="es-rights">
    <fieldset><legend>{t("where")}</legend>
      <label className="es-check"><input type="checkbox" checked={everywhere} onChange={(e) => onChange({ ...value, territories: e.target.checked ? [[]] : [] })} />{t("worldwide")}</label>
      {!everywhere && <>
        <ul className="es-chips" aria-label={t("chosenPlaces")}>{value.territories.map((path) => { const name = territoryName(path, book.names, locale, t("worldwide"));
          return <li key={pathKey(path)}>{name}<button type="button" aria-label={`${t("removePlace")}: ${name}`} onClick={() => onChange({ ...value, territories: value.territories.filter((p) => p !== path) })}><X size={14} aria-hidden="true" /></button></li>; })}</ul>
        <TerritoryPicker value={draft} onChange={setDraft} book={book} locale={locale} t={t} label={t("country")} />
        <button type="button" className="vu-button" data-variant="outline" disabled={!draft.length || value.territories.some((p) => pathKey(p) === pathKey(draft))}
          onClick={() => onChange({ ...value, territories: [...value.territories, draft] })}>{t("addPlace")}</button>
      </>}
    </fieldset>
    <fieldset><legend>{t("what")}</legend>
      <label className="es-check"><input type="checkbox" checked={everything} onChange={(e) => onChange({ ...value, categories: e.target.checked ? [[]] : [] })} />{t("allCategories")}</label>
      {!everything && <div className="es-category-grid">{categories.map((c) => {
        const inherited = value.categories.some((p) => p.length < c.path.length && pathKey(c.path).startsWith(`${pathKey(p)}/`));
        return <label key={pathKey(c.path)} className="es-check" data-depth={c.path.length}><input type="checkbox" disabled={inherited} checked={inherited || value.categories.some((p) => pathKey(p) === pathKey(c.path))}
          onChange={(e) => toggle(c.path, e.target.checked)} />{categoryName(categories, c.path, locale, t("allCategories")).split(" › ").pop()}</label>;
      })}</div>}
    </fieldset>
    {exclusiveAllowed ? <label className="es-check"><input type="checkbox" checked={value.exclusive} onChange={(e) => onChange({ ...value, exclusive: e.target.checked })} />{t("exclusive")}</label>
      : <p className="es-help">{t("exclusiveNotInPlan")}</p>}
  </div>;
}
