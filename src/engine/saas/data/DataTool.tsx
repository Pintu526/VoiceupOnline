// "Your data": one file with everything that is the person's own, and listings brought in from such a file.
import { useMemo, useState } from "react";
import { Button } from "../../../businessOs/design/Primitives";
import type { Locale } from "../../ui/copy";
import { download } from "../commerce/csv";
import { explainCommerce, translateCommerce } from "../commerce/copy";
import { formatMoment, useLoad, useRun } from "../commerce/parts";
import { formatNumber } from "../model";
import { Message, type Saas } from "../shared";
import { translateData } from "./copy";
import { createExchangeClient, designFrom, listingsFrom, openExport, type ExportScope, type ImportListing, type ImportResult, type RestoreResult } from "./exchange";

export function DataTool({ saas, id, scope, locale, onImported }: { saas: Saas; id: string; scope: ExportScope; locale: Locale; onImported?: () => Promise<void> }) {
  const api = useMemo(() => createExchangeClient(saas.supabase), [saas]), t = useMemo(() => translateData(locale), [locale]), tc = useMemo(() => translateCommerce(locale), [locale]);
  const action = useRun(tc), n = (x: number) => formatNumber(x, locale);
  const [progress, setProgress] = useState<string>();
  const [found, setFound] = useState<{ listings: ImportListing[]; result: ImportResult; key: string }>();
  const past = useLoad(async () => scope === "business" ? { exports: [], imports: [] } : { exports: await api.exports(id), imports: scope === "seller" ? await api.imports(id) : [] }, [api, id, scope]);
  const save = () => void action.run(async () => {
    const file = await api.exportAll(scope, id, (a, b) => setProgress(t("working", { a: n(a), b: n(b) })));
    download(`voiceup-${scope}-${file.at.slice(0, 10)}.json`, JSON.stringify(file, null, 1), "application/json");
    setProgress(t("done", { n: n(Object.values(file.counts).reduce((a, b) => a + b, 0)) })); await past.reload();
  }).then((ok) => { if (!ok) setProgress(undefined); });
  const choose = (file?: File) => void action.run(async () => {
    setFound(undefined); if (!file) return;
    const opened = await openExport(await file.text());
    if (!opened.ok) { setProgress(t(opened.reason === "changed" ? "changed" : "notExport")); return; }
    const listings = listingsFrom(opened.file).slice(0, 200);
    if (!listings.length) { setProgress(t("empty")); return; }
    const key = crypto.randomUUID(); setProgress(undefined); setFound({ listings, key, result: await api.importListings(id, listings, true, key) });
  });
  return <section className="es-panel es-form"><h2>{t("title")}</h2><p>{t("help")}</p><p className="es-help">{t(`w_${scope}`)}</p>
    <div className="es-actions"><Button variant="primary" busy={action.busy} onClick={save}>{t("download")}</Button></div><p role="status">{progress}</p><Message value={action.message} />
    {(past.data?.exports.length ?? 0) > 0 && <details className="ec-tool"><summary>{t("earlier")}</summary><ul className="es-rows">{past.data!.exports.map((x) => <li key={x.exportId}><div><strong>{formatMoment(x.at, locale)}</strong><small>{t("records", { n: n(x.records) })}</small></div></li>)}</ul></details>}
    {scope === "marketplace" && <DesignImport saas={saas} id={id} locale={locale} onImported={onImported} />}
    {scope === "seller" && <><h3>{t("bring")}</h3><label>{t("file")}<input type="file" accept=".json,application/json" onChange={(e) => choose(e.target.files?.[0])} /></label>
      {found && <div role="status"><p>{t("preview", { a: n(found.result.new), b: n(found.result.duplicates), c: n(found.result.refused) })}</p>{found.result.refused > 0 && <ul>{found.result.rows.filter((r) => r.result === "refused").slice(0, 20).map((r) => <li key={r.row}>{t("row", { n: n(r.row) })}: {r.title} · {explainCommerce({ code: r.code ?? "", detail: r.detail }, tc)}</li>)}</ul>}
        {found.result.refused === 0 && found.result.new > 0 && <Button variant="primary" busy={action.busy} onClick={() => void action.run(async () => { const r = await api.importListings(id, found.listings, false, found.key); setFound(undefined); setProgress(t("added", { n: n(r.new) })); await past.reload(); await onImported?.(); })}>{t("add", { n: n(found.result.new) })}</Button>}</div>}
      {(past.data?.imports.length ?? 0) > 0 && <><h4>{t("imports")}</h4><ul className="es-rows">{past.data!.imports.map((x) => <li key={x.importId}><div><strong>{formatMoment(x.at, locale)}</strong><small>{t("records", { n: n(x.listings) })}</small></div>{x.status === "applied" ? <Button variant="outline" busy={action.busy} onClick={() => void action.run(async () => { await api.undo(x.importId); await past.reload(); await onImported?.(); }, "saved")}>{t("undo")}</Button> : <span className="es-tag">{t("undone")}</span>}</li>)}</ul></>}</>}</section>;
}
/** Another marketplace's file: first a trial that shows every piece, then the real thing. */
function DesignImport({ saas, id, locale, onImported }: { saas: Saas; id: string; locale: Locale; onImported?: () => Promise<void> }) {
  const api = useMemo(() => createExchangeClient(saas.supabase), [saas]), t = useMemo(() => translateData(locale), [locale]), tc = useMemo(() => translateCommerce(locale), [locale]), action = useRun(tc), n = (x: number) => formatNumber(x, locale);
  const [found, setFound] = useState<{ sections: ReturnType<typeof designFrom>; result: RestoreResult; left: string[] }>(), [note, setNote] = useState<string>();
  const choose = (file?: File) => void action.run(async () => {
    setFound(undefined); setNote(undefined); if (!file) return; const opened = await openExport(await file.text()); if (!opened.ok) { setNote(t(opened.reason === "changed" ? "changed" : "notExport")); return; }
    const sections = opened.file.scope === "marketplace" ? designFrom(opened.file) : {}; if (!Object.keys(sections).length) { setNote(t("noDesign")); return; }
    setFound({ sections, result: await api.restore(id, sections, true), left: Object.entries(opened.file.sections).filter(([k, v]) => v.length && !(k in sections)).map(([k]) => k) });
  });
  return <><h3>{t("bringDesign")}</h3><p>{t("designHelp")}</p><label>{t("file")}<input type="file" accept=".json,application/json" onChange={(e) => choose(e.target.files?.[0])} /></label><p role="status">{note}</p><Message value={action.message} />
    {found && <div className="es-form"><p role="status"><strong>{t("preview", { a: n(found.result.new), b: n(found.result.exists), c: n(found.result.refused) })}</strong></p><ul className="es-rows">{found.result.rows.slice(0, 200).map((r, i) => <li key={i}><div><strong>{r.name}</strong><small>{t(`d_${r.section}` as "d_pages")}{r.code && ` · ${r.code.replace(/_/g, " ")}${r.detail ? `: ${r.detail}` : ""}`}</small></div><span className="es-tag" data-state={r.result === "new" ? "active" : r.result === "refused" ? "rejected" : undefined}>{t(`r_${r.result}`)}</span></li>)}</ul>{found.left.length > 0 && <p className="es-help">{t("staysBehind", { n: n(found.left.length) })}</p>}
      {!found.result.applied && found.result.new > 0 && <Button variant="primary" busy={action.busy} onClick={() => void action.run(async () => { const result = await api.restore(id, found.sections, false); setFound({ ...found, result }); setNote(t("designDone", { n: n(result.new) })); await onImported?.(); })}>{t("designAdd", { n: n(found.result.new) })}</Button>}</div>}</>;
}
