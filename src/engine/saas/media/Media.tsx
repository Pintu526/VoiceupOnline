// Pictures, a short film, papers and other languages: added by a seller, looked at by the marketplace, seen by buyers.
import { TranslateHelp } from "../helper/Helper";
import { useEffect, useMemo, useRef, useState } from "react";
import { BadgeCheck, ImagePlus } from "lucide-react";
import { Button } from "../../../businessOs/design/Primitives";
import { useDo, useRpc, useRpcLoad } from "../catalogue/use";
import { Loaded, Message, type Commerce } from "../commerce/parts";
import { formatDate, formatNumber } from "../model";
import { mediaRefusal, translateMedia } from "./copy";
import { asIs, dataUrl, kindOf, shrinkPicture, type Ready } from "./shrink";
import "./media.css";

export interface MediaFile { mediaId: string; kind: "picture" | "film" | "paper"; mime: string; size: number; alt?: string; title?: string; number?: string; issuer?: string; validUntil?: string; status?: "waiting" | "shown" | "refused"; note?: string }
type Words = Partial<Record<"en" | "hi" | "or", { title: string; description?: string }>>;
export interface GalleryData { side: "seller" | "operator" | null; words: Words; waitingWords: Words | null; files: MediaFile[] }
export interface Card { listingId: string; picture?: string; alt?: string; title?: string; description?: string; checked: boolean }
const languages = ["en", "hi", "or"] as const;

const useMedia = (c: Commerce, reload?: () => Promise<void>) => { const t = translateMedia(c.locale), work = useDo(c, { done: t("done"), refused: (code, detail) => t(mediaRefusal[code] ?? "xGeneric", { n: detail ?? "" }), reload });
  /** A file that cannot be used is refused here, in the same words as by the database. */
  const prepared = async (make: () => Promise<Ready>) => { try { return await make(); } catch (e) { work.say({ kind: "error", text: t(mediaRefusal[(e as Error).message] ?? "xFile") }); return undefined; } };
  return { t, ...work, prepared }; };

/** One stored file, fetched when it is needed. */
function useFile(c: Commerce, id: string | undefined, small = false) {
  const rpc = useRpc(c), [url, setUrl] = useState<string>();
  useEffect(() => { let on = true; setUrl(undefined); if (id) void rpc<{ mime: string; content: string } | null>("market_media", { p_media_id: id, p_small: small }).then((f) => { if (on && f) setUrl(dataUrl(f.mime, f.content)); }).catch(() => undefined); return () => { on = false; }; }, [rpc, id, small]);
  return url;
}
function Thumb({ file, c, name }: { file: { mediaId: string; alt?: string }; c: Commerce; name: string }) { const url = useFile(c, file.mediaId, true); return url ? <img src={url} alt={file.alt || name} loading="lazy" /> : <span className="em-blank" />; }

/** Pictures, words and marks for the listings on the page, in one call. */
export function useCards(ids: string[], c: Commerce) {
  const rpc = useRpc(c), [cards, setCards] = useState<ReadonlyMap<string, Card>>(new Map()), key = ids.join();
  useEffect(() => { let on = true; const wanted = key ? key.split(",") : []; void (async () => { const out = new Map<string, Card>(); for (let i = 0; i < wanted.length; i += 24) { for (const x of await rpc<Card[]>("market_cards", { p_listing_ids: wanted.slice(i, i + 24), p_locale: c.locale })) out.set(x.listingId, x); if (on) setCards(new Map(out)); } })().catch(() => undefined); return () => { on = false; }; }, [rpc, key, c.locale]);
  return cards;
}
export function CardPicture({ card, title }: { card?: Card; title: string }) { return <span className="em-card">{card?.picture ? <img src={dataUrl(kindOf(card.picture), card.picture)} alt={card.alt || title} loading="lazy" /> : <span aria-hidden="true">{[...title.trim()][0]?.toUpperCase()}</span>}</span>; }
export function CheckedMark({ c }: { c: Commerce }) { return <span className="es-verified"><BadgeCheck size={15} aria-hidden="true" />{translateMedia(c.locale)("checked")}</span>; }

export const useGallery = (id: string, c: Commerce) => useRpcLoad<GalleryData>(c, "market_gallery", { p_listing_id: id });
export function Gallery({ data, title, c }: { data?: GalleryData; title: string; c: Commerce }) {
  const t = translateMedia(c.locale), pictures = useMemo(() => (data?.files ?? []).filter((f) => f.kind === "picture" && (!f.status || f.status === "shown")), [data]), film = data?.files.find((f) => f.kind === "film" && (!f.status || f.status === "shown"));
  const [at, setAt] = useState(0), url = useFile(c, pictures[at]?.mediaId), filmUrl = useFile(c, film?.mediaId);
  if (!pictures.length && !film) return null;
  return <div className="em-gallery">{pictures.length > 0 && <div className="em-main">{url && <img src={url} alt={pictures[at]?.alt || title} />}</div>}
    {pictures.length > 1 && <div className="em-thumbs">{pictures.map((p, i) => <button key={p.mediaId} type="button" aria-label={t("picture", { n: formatNumber(i + 1, c.locale) })} aria-pressed={i === at} onClick={() => setAt(i)}><Thumb file={p} name="" c={c} /></button>)}</div>}
    {film && filmUrl && <video controls preload="metadata" src={filmUrl} aria-label={film.alt || t("film")} />}</div>;
}
export function Papers({ data, c }: { data?: GalleryData; c: Commerce }) {
  const t = translateMedia(c.locale), papers = (data?.files ?? []).filter((f) => f.kind === "paper" && (!f.status || f.status === "shown"));
  return papers.length ? <><h3>{t("papers")}</h3><ul className="es-rows">{papers.map((p) => <Paper key={p.mediaId} p={p} c={c} />)}</ul></> : null;
}
function Paper({ p, c }: { p: MediaFile; c: Commerce }) {
  const t = translateMedia(c.locale);
  return <li><div><strong>{p.title}</strong><small>{[p.issuer, p.number, p.validUntil && `${t("validUntil")} ${formatDate(p.validUntil, c.locale)}`].filter(Boolean).join(" · ")}</small></div><OpenFile id={p.mediaId} name={p.title ?? ""} c={c} /></li>;
}
/** Opens a stored file in its own tab, from memory; nothing in it can run as part of this page. */
function OpenFile({ id, name, c }: { id: string; name: string; c: Commerce }) {
  const rpc = useRpc(c), t = translateMedia(c.locale), [busy, setBusy] = useState(false);
  return <Button variant="outline" busy={busy} aria-label={`${t("open")}: ${name}`} onClick={async () => { setBusy(true); try { const f = await rpc<{ mime: string; content: string }>("market_media", { p_media_id: id, p_small: false }); const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(f.content), (x) => x.charCodeAt(0))], { type: f.mime })); const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.rel = "noopener"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000); } catch { /* the button can be pressed again */ } finally { setBusy(false); } }}>{t("open")}</Button>;
}

/** Choosing pictures: from the device, from the camera, or dropped on the box. */
export function PicturePicker({ onFiles, busy, c }: { onFiles: (files: File[]) => void; busy?: boolean; c: Commerce }) {
  const t = translateMedia(c.locale), input = useRef<HTMLInputElement>(null), [over, setOver] = useState(false), take = (list: FileList | null) => { const files = [...(list ?? [])].filter((f) => f.type.startsWith("image/")).slice(0, 8); if (files.length) onFiles(files); if (input.current) input.current.value = ""; };
  return <label className="em-drop" data-over={over || undefined} data-busy={busy || undefined} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}>
    <ImagePlus size={22} aria-hidden="true" /><span><strong>{t("addPictures")}</strong><small>{t("drop")}</small></span><input ref={input} type="file" accept="image/*" multiple disabled={busy} aria-label={t("addPictures")} onChange={(e) => take(e.target.files)} /></label>;
}
/** Pictures chosen before the listing exists; they are sent right after it is saved. */
export function useNewPictures(c: Commerce) {
  const rpc = useRpc(c), [files, setFiles] = useState<{ file: File; url: string }[]>([]);
  const add = (more: File[]) => setFiles((old) => [...old, ...more.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, 8));
  const drop = (i: number) => setFiles((old) => old.filter((_, n) => n !== i));
  const send = async (listingId: string, alt: string) => { for (const { file } of files) { const ready = await shrinkPicture(file); await rpc("market_add_media", { p_listing_id: listingId, p_input: { kind: "picture", ...ready, alt } }); } setFiles([]); };
  return { files, add, drop, send };
}
export function NewPictures({ pictures, c }: { pictures: ReturnType<typeof useNewPictures>; c: Commerce }) {
  const t = translateMedia(c.locale);
  return <div className="es-form"><PicturePicker onFiles={pictures.add} c={c} />{pictures.files.length > 0 && <><p role="status">{t("picked", { n: formatNumber(pictures.files.length, c.locale) })}</p><div className="em-strip">{pictures.files.map((f, i) => <figure key={f.url}><img src={f.url} alt={f.file.name} /><Button aria-label={`${t("remove")}: ${f.file.name}`} onClick={() => pictures.drop(i)}>{t("remove")}</Button></figure>)}</div></>}</div>;
}

/** Everything the seller adds to a listing beyond its name and price. */
export function ListingFiles({ listing, c }: { listing: { listingId: string; title: string; description: string }; c: Commerce }) {
  const [open, setOpen] = useState(false), t = translateMedia(c.locale);
  return <details className="ec-tool" onToggle={(e) => setOpen(e.currentTarget.open)}><summary>{t("tab")}<span className="ec-sr">: {listing.title}</span></summary>{open && <Files listing={listing} c={c} />}</details>;
}
function Files({ listing, c }: { listing: { listingId: string; title: string; description: string }; c: Commerce }) {
  const data = useGallery(listing.listingId, c), work = useMedia(c, data.reload), { t } = work, blank = { title: "", number: "", issuer: "", validUntil: "" }, [paper, setPaper] = useState(blank), [file, setFile] = useState<File>(), [sending, setSending] = useState(false);
  const add = async (kind: MediaFile["kind"], make: () => Promise<Ready>, more: Record<string, string> = {}) => { const ready = await work.prepared(make); return ready && work.run("market_add_media", { p_listing_id: listing.listingId, p_input: { kind, ...ready, ...more } }); };
  const busy = work.busy || sending, state = (f: MediaFile) => <span className="es-tag" data-state={f.status === "shown" ? "published" : f.status === "refused" ? "rejected" : "pending"}>{t(f.status ?? "shown")}</span>;
  const step = (f: MediaFile, x: string) => void work.run("market_media_step", { p_media_id: f.mediaId, p_step: x });
  return <div className="es-form"><Message value={work.message} /><Loaded value={data} c={c}>{(d) => { const of = (k: MediaFile["kind"]) => d.files.filter((f) => f.kind === k); return <>
    <h4>{t("pictures")}</h4><PicturePicker busy={busy} onFiles={async (files) => { setSending(true); try { for (const f of files) if (!await add("picture", () => shrinkPicture(f), { alt: listing.title })) break; } finally { setSending(false); } }} c={c} />
    {of("picture").length > 0 && <div className="em-strip">{of("picture").map((f, i) => <figure key={f.mediaId}><Thumb file={f} name={listing.title} c={c} /><figcaption>{state(f)}{f.note && <small>{f.note}</small>}</figcaption><div className="es-actions">{i > 0 && <Button busy={busy} aria-label={`${t("first")}: ${t("picture", { n: String(i + 1) })}`} onClick={() => step(f, "first")}>{t("first")}</Button>}<Button busy={busy} aria-label={`${t("remove")}: ${t("picture", { n: String(i + 1) })}`} onClick={() => step(f, "remove")}>{t("remove")}</Button></div></figure>)}</div>}
    <h4>{t("film")}</h4>{of("film").map((f) => <p key={f.mediaId}>{f.mime} {state(f)} <Button busy={busy} onClick={() => step(f, "remove")}>{t("remove")}</Button></p>)}{!of("film").length && <label>{t("addFilm")}<small>{t("filmHelp")}</small><input type="file" accept="video/mp4,video/webm" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void add("film", () => asIs(f, ["video/mp4", "video/webm"], 3145728), { alt: listing.title }); }} /></label>}
    <h4>{t("papers")}</h4><p className="es-help">{t("papersHelp")}</p>{of("paper").length > 0 && <ul className="es-rows">{of("paper").map((f) => <li key={f.mediaId}><div><strong>{f.title}</strong><small>{[f.issuer, f.number, f.validUntil && formatDate(f.validUntil, c.locale), f.note].filter(Boolean).join(" · ")}</small></div>{state(f)}<Button busy={busy} aria-label={`${t("remove")}: ${f.title}`} onClick={() => step(f, "remove")}>{t("remove")}</Button></li>)}</ul>}
    <form className="es-form" onSubmit={(e) => { e.preventDefault(); if (file) void add("paper", () => asIs(file, ["application/pdf", "image/png", "image/jpeg", "image/webp"], 1048576), paper).then((r) => { if (r) { setPaper(blank); setFile(undefined); } }); }}><div className="es-pair"><label>{t("paperName")}<input required maxLength={120} value={paper.title} onChange={(e) => setPaper({ ...paper, title: e.target.value })} /></label><label>{t("issuer")}<input maxLength={120} value={paper.issuer} onChange={(e) => setPaper({ ...paper, issuer: e.target.value })} /></label><label>{t("number")}<input maxLength={80} value={paper.number} onChange={(e) => setPaper({ ...paper, number: e.target.value })} /></label><label>{t("validUntil")}<input type="date" value={paper.validUntil} onChange={(e) => setPaper({ ...paper, validUntil: e.target.value })} /></label><label>{t("file")}<input key={d.files.length} type="file" required accept="application/pdf,image/*" onChange={(e) => setFile(e.target.files?.[0])} /></label></div><Button type="submit" variant="outline" busy={busy}>{t("addPaper")}</Button></form>
    <WordsForm key={JSON.stringify([d.words, d.waitingWords])} listing={listing} c={c} d={d} busy={busy} t={t} onSave={(words) => void work.run("market_save_words", { p_listing_id: listing.listingId, p_words: words })} /></>; }}</Loaded></div>;
}
function WordsForm({ listing, d, busy, t, onSave, c }: { c: Commerce; listing: { title: string; description: string }; d: GalleryData; busy: boolean; t: ReturnType<typeof translateMedia>; onSave: (words: Words) => void }) {
  const [f, setF] = useState<Record<string, { title: string; description: string }>>(() => Object.fromEntries(languages.map((l) => { const w = (d.waitingWords ?? d.words)[l]; return [l, { title: w?.title ?? "", description: w?.description ?? "" }]; })));
  const set = (l: string, x: Partial<{ title: string; description: string }>) => setF({ ...f, [l]: { ...f[l], ...x } });
  return <form className="es-form" onSubmit={(e) => { e.preventDefault(); onSave(Object.fromEntries(languages.filter((l) => f[l].title.trim() || f[l].description.trim()).map((l) => [l, { title: f[l].title.trim(), ...(f[l].description.trim() ? { description: f[l].description.trim() } : {}) }]))); }}><h4>{t("words")} {d.waitingWords && <span className="es-tag" data-state="pending">{t("waiting")}</span>}</h4><p className="es-help">{t("wordsHelp")}</p><TranslateHelp listing={listing} onTake={(w) => setF({ ...f, ...w })} c={c} />
    {languages.map((l) => <div key={l} className="es-pair" lang={l}><label>{t("name", { l: t(`l_${l}`) })}<input maxLength={160} value={f[l].title} placeholder={listing.title} onChange={(e) => set(l, { title: e.target.value })} /></label><label>{t("about", { l: t(`l_${l}`) })}<textarea rows={2} maxLength={4000} value={f[l].description} onChange={(e) => set(l, { description: e.target.value })} /></label></div>)}<Button type="submit" variant="outline" busy={busy}>{t("saveWords")}</Button></form>;
}

interface Waiting { listingId: string; title: string; seller: string; mediaId?: string; kind: MediaFile["kind"] | "words"; mime?: string; paper?: string; number?: string; issuer?: string; validUntil?: string; words?: Words }
/** What the marketplace has not looked at yet. */
export function WaitingFiles({ c }: { c: Commerce }) {
  const data = useRpcLoad<Waiting[]>(c, "market_media_waiting", { p_installation_id: c.inst }), work = useMedia(c, data.reload), { t } = work, [why, setWhy] = useState("");
  if (!data.data?.length && !work.message) return null;
  const decide = (w: Waiting, yes: boolean) => { if (!yes && !why.trim() && w.kind !== "words") { work.say({ kind: "error", text: t("xReason") }); return; } void (w.kind === "words" ? work.run("market_words_step", { p_listing_id: w.listingId, p_show: yes }) : work.run("market_media_step", { p_media_id: w.mediaId, p_step: yes ? "show" : "refuse", p_note: why.trim() || null })).then((r) => { if (r) setWhy(""); }); };
  return <section><h2>{t("inbox")}</h2><Message value={work.message} />{data.data?.length ? <><label className="es-note">{t("why")}<input maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} /></label><ul className="es-rows">{data.data.map((w) => <li key={w.mediaId ?? `w-${w.listingId}`}>{w.kind === "picture" && w.mediaId && <span className="em-mini"><Thumb file={{ mediaId: w.mediaId }} name={w.title} c={c} /></span>}<div><strong>{w.title}</strong><small>{[w.seller, w.paper, w.issuer, w.number, w.validUntil && formatDate(w.validUntil, c.locale)].filter(Boolean).join(" · ")}</small>{w.words && Object.entries(w.words).map(([l, x]) => <small key={l} lang={l}>{x?.title}{x?.description && `: ${x.description}`}</small>)}</div>
    <div className="es-actions">{w.mediaId && w.kind !== "picture" && <OpenFile id={w.mediaId} name={w.paper || w.title} c={c} />}<Button variant="primary" busy={work.busy} aria-label={`${t("show")}: ${w.paper || w.title}`} onClick={() => decide(w, true)}>{t("show")}</Button><Button variant="outline" busy={work.busy} aria-label={`${t("refuse")}: ${w.paper || w.title}`} onClick={() => decide(w, false)}>{t("refuse")}</Button></div></li>)}</ul></> : <p>{t("none")}</p>}</section>;
}
