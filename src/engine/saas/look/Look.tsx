// The marketplace's own colours, letters and mark, and ready designs to start from.
import { useEffect, useState, type CSSProperties } from "react";
import { Button } from "../../../businessOs/design/Primitives";
import { say } from "../../forms/model";
import { useDo, useRpc, useRpcLoad } from "../catalogue/use";
import type { Commerce } from "../commerce/parts";
import type { RestoreResult } from "../data/exchange";
import { formatNumber } from "../model";
import { Message, useSaas } from "../shared";
import { brandStyle, colourSets, contrast, type Brand } from "./brand";
import { translateLook } from "./copy";
import type { ReadyDesign } from "./designs";
import { Picture } from "../pages/PageView";
import { LookVersions } from "../leads/Leads";
import { setApp } from "./meta";

/** The mark beside the name, at the top of every page. */
export default function Logo({ id }: { id: string }) {
  const saas = useSaas(), [src, setSrc] = useState<string>();
  useEffect(() => { let now = true; void saas?.supabase.rpc("voiceup_engine_market_image", { p_image_id: id }).then(({ data }) => { const r = data as { mime: string; content: string } | null; if (now && r && /^image\/(png|jpeg|webp)$/.test(r.mime)) { const x = `data:${r.mime};base64,${r.content}`; setSrc(x); setApp({ icon: x }); } }); return () => { now = false; }; }, [id, saas]);
  return src ? <img className="er-logo" src={src} alt="" width={36} height={36} /> : null;
}

export function LookTool({ slug, c }: { slug: string; c: Commerce }) {
  const site = useRpcLoad<{ marketplace?: { name: string; branding: Brand } }>(c, "runtime", { p_slug: slug, p_host: null }), b = site.data?.marketplace, [turn, setTurn] = useState(0);
  return <section className="es-panel"><h2>{translateLook(c.locale)("title")}</h2>{b && <><LookForm key={turn} name={b.name} start={b.branding} reload={site.reload} c={c} /><LookVersions key={`v${JSON.stringify(b.branding)}`} onChanged={async () => { await site.reload(); setTurn(turn + 1); }} c={c} /></>}</section>;
}
function LookForm({ name, start, reload, c }: { name: string; start: Brand; reload: () => Promise<void>; c: Commerce }) {
  const t = translateLook(c.locale), [b, setB] = useState<Brand>(start), set = (x: Partial<Brand>) => setB({ ...b, ...x }), work = useDo(c, { done: t("done"), refused: (code, detail) => t(code === "hard_to_read" ? detail === "paper" ? "xPaper" : "xColor" : code.includes("image") ? "xImage" : "xGeneric") });
  const color = b.color ?? "#14382c", paper = b.paper ?? "#ffffff", problem = contrast(color, "#ffffff") < 4.5 ? "xColor" : contrast(paper, "#1b1b1f") < 11 || contrast(color, paper) < 4.5 ? "xPaper" : undefined;
  const send = (file?: File) => { if (!file) return; if (file.size > 524288 || !/^image\/(png|jpeg|webp)$/.test(file.type)) { work.say({ kind: "error", text: t("xImage") }); return; } const reader = new FileReader(); reader.onload = () => void work.run<{ imageId: string }>("market_add_image", { p_installation_id: c.inst, p_name: file.name.slice(0, 120), p_mime: file.type, p_content: String(reader.result).split(",")[1] ?? "" }).then((r) => { if (r?.imageId) set({ logo: r.imageId }); }); reader.readAsDataURL(file); };
  // The new look is on the page at once; a reload would lose the owner's place.
  const show = () => { const shell = document.querySelector<HTMLElement>(".er-shell"); if (!shell) return; for (const k of ["--es-brand", "--es-paper", "--es-accent"]) shell.style.removeProperty(k); for (const [k, v] of Object.entries(brandStyle(b))) shell.style.setProperty(k, v); shell.dataset.type = b.type ?? "plain"; shell.dataset.corners = b.corners ?? "soft"; };
  return <form className="es-form" onSubmit={(e) => { e.preventDefault(); if (!problem) void work.run("market_save_look", { p_installation_id: c.inst, p_input: b }).then((r) => { if (r) { show(); void reload(); } }); }}><p className="es-help">{t("help")}</p>
    <fieldset className="ec-options"><legend>{t("ready")}</legend>{colourSets.map((s, i) => <label key={s.color}><input type="radio" name="colours" checked={b.color === s.color && b.paper === s.paper} onChange={() => set(s)} /><span className="el-set" aria-hidden="true">{[s.color, s.accent, s.paper].map((x) => <i key={x} style={{ background: x }} />)}</span><span className="ec-sr">{formatNumber(i + 1, c.locale)}</span></label>)}</fieldset>
    <div className="es-pair"><label>{t("color")}<input type="color" value={color} onChange={(e) => set({ color: e.target.value })} /></label><label>{t("accent")}<input type="color" value={b.accent ?? "#8a6a1f"} onChange={(e) => set({ accent: e.target.value })} /></label><label>{t("paper")}<input type="color" value={paper} onChange={(e) => set({ paper: e.target.value })} /></label></div>
    <div className="es-pair"><label>{t("type")}<select value={b.type ?? "plain"} onChange={(e) => set({ type: e.target.value as Brand["type"] })}>{(["plain", "serif", "round"] as const).map((x) => <option key={x} value={x}>{t(`t_${x}`)}</option>)}</select></label><label>{t("corners")}<select value={b.corners ?? "soft"} onChange={(e) => set({ corners: e.target.value as Brand["corners"] })}>{(["soft", "square", "round"] as const).map((x) => <option key={x} value={x}>{t(`c_${x}`)}</option>)}</select></label></div>
    <label>{t("tagline")}<input maxLength={160} value={b.tagline ?? ""} onChange={(e) => set({ tagline: e.target.value || undefined })} /></label><label>{t("logo")}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => send(e.target.files?.[0])} /></label>{b.logo && <Button onClick={() => set({ logo: undefined })}>{t("drop")}</Button>}
    <div className="el-sample er-shell" data-marketplace="" data-type={b.type ?? "plain"} data-corners={b.corners ?? "soft"} style={brandStyle(b) as CSSProperties} role="img" aria-label={t("sample")}><strong className="er-brand">{b.logo && <Picture id={b.logo} alt="" c={c} />}{name}</strong><h3>{b.tagline ?? t("sample")}</h3><span className="vu-button" data-variant="primary">{c.t("view")}</span></div>
    {problem && <p role="alert" className="es-message" data-kind="error">{t(problem)}</p>}<Message value={work.message} /><Button type="submit" variant="primary" busy={work.busy} disabled={Boolean(problem)}>{t("save")}</Button></form>;
}

/** Offered to an owner whose marketplace is still empty, and always under Pages. */
export function DesignPicker({ industry, base, onlyEmpty = false, c }: { industry?: string; base: string; onlyEmpty?: boolean; c: Commerce }) {
  const t = translateLook(c.locale), rpc = useRpc(c), [designs, setDesigns] = useState<readonly ReadyDesign[]>([]), pages = useRpcLoad<unknown[]>(c, "market_pages", { p_installation_id: c.inst }), [busy, setBusy] = useState(false), [result, setResult] = useState<RestoreResult>(), [failed, setFailed] = useState(false);
  useEffect(() => { void import("./designs").then((m) => setDesigns([...m.readyDesigns].sort((a, b) => Number(b.industries.includes(industry ?? "")) - Number(a.industries.includes(industry ?? ""))))).catch(() => undefined); }, [industry]);
  if (!designs.length || !pages.data || (onlyEmpty && !result && (pages.data.length > 0 || !designs[0].industries.includes(industry ?? "")))) return null;
  const use = async (d: ReadyDesign) => {
    setBusy(true); setFailed(false);
    try { const { designSections } = await import("./designs"); setResult(await rpc<RestoreResult>("market_restore", { p_installation_id: c.inst, p_trial: false, p_sections: await designSections(d, async (file) => { const r = await fetch(file); if (!r.ok) throw new Error("picture"); return new Uint8Array(await r.arrayBuffer()); }) })); await pages.reload(); }
    catch { setFailed(true); } finally { setBusy(false); }
  };
  const refused = result?.rows.filter((r) => r.result === "refused") ?? [];
  return <section className="es-panel"><h2>{t("designs")}</h2><p>{t("designsHelp")}</p><ul className="el-designs">{designs.map((d) => <li key={d.key}><img src={d.preview} alt="" loading="lazy" /><div><h3>{say(d.name, c.locale)}</h3><p>{say(d.about, c.locale)}</p><Button variant="primary" busy={busy} aria-label={`${t("use")}: ${say(d.name, c.locale)}`} onClick={() => void use(d)}>{t("use")}</Button></div></li>)}</ul>
    {busy && <p role="status">{t("working")}</p>}{failed && <p role="alert" className="es-message" data-kind="error">{t("xGeneric")}</p>}{result && <p role="status" className="es-message" data-kind="ok">{t("used", { n: formatNumber(result.new, c.locale) })} <a href={base || "/"}>{t("open")}</a></p>}{refused.length > 0 && <p className="es-message" data-kind="error">{t("left", { n: formatNumber(refused.length, c.locale), x: refused.map((r) => r.name).join(", ") })}</p>}</section>;
}
