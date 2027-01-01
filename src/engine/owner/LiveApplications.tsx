// R2: My applications on the Engine platform. Lists the signed-in account's installations with their addresses and
// publishes a local draft as a preview installation (server draft -> immutable release -> provisioning). The database
// re-checks every permission; this panel only offers the actions.
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "../../businessOs/design/Primitives";
import { signInHref } from "../platform/signIn";
import { getVoiceupSupabaseClient } from "../../voiceupSupabaseClient";
import { createEnginePlatformClient } from "../platform/client";
import type { Locale } from "../ui/copy";
import type { OwnerTranslate } from "./copy";
import { prepareBlueprint } from "./drafts";
import type { SavedDraft } from "./draftStore";
import { isValidSlug, loadLiveApplications, publishAndInstall, suggestSlug, type LiveApplication, type PublishOutcome } from "./ownerJourney";

function connect() {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !key) return null;
  const supabase = getVoiceupSupabaseClient(url, key);
  return { supabase, platform: createEnginePlatformClient(supabase) };
}

const Behind = ({ closed, label, children }: { closed: boolean; label: string; children: ReactNode }) => closed ? <details><summary>{label}</summary>{children}</details> : <>{children}</>;

export function LiveApplications({ drafts, locale, t }: { drafts: SavedDraft[]; locale: Locale; t: OwnerTranslate }) {
  const api = useMemo(connect, []);
  const [state, setState] = useState<"loading" | "signedOut" | "failed" | "ready">("loading");
  const [live, setLive] = useState<LiveApplication[]>([]);
  // Who looks after Engine sees the form that puts a draft online at once. For others it would fail, so it waits behind its name
  // for the few who look after a single application; the database decides every time.
  const [mayPublish, setMayPublish] = useState(false);
  const [workspaces, setWorkspaces] = useState<string[]>([]);
  const [draftId, setDraftId] = useState(drafts[0]?.id ?? "");
  const [workspace, setWorkspace] = useState("");
  const [slug, setSlug] = useState(drafts[0] ? suggestSlug(drafts[0].name, drafts[0].id) : "");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<PublishOutcome>();

  async function refresh() {
    if (!api) return;
    try {
      const { data } = await api.supabase.auth.getSession();
      const user = data.session?.user.id;
      if (!user) { setState("signedOut"); return; }
      const [apps, members] = await Promise.all([loadLiveApplications(api.platform),
        api.supabase.from("voiceup_workspace_members").select("workspace_id,role").eq("user_id", user).eq("active", true)]);
      // An unread membership is a failure, not "no workspace".
      if (members.error) throw members.error;
      const admin = (members.data ?? []).filter((m: { role: string }) => m.role === "platform_owner" || m.role === "workspace_admin")
        .map((m: { workspace_id: string }) => m.workspace_id);
      setMayPublish(drafts.length > 0 && !(await api.supabase.rpc("voiceup_engine_saas_platform_overview")).error);
      setLive(apps);
      setWorkspaces(admin);
      setWorkspace((current) => current || admin[0] || "");
      setState("ready");
    } catch { setState("failed"); }
  }
  useEffect(() => { void refresh(); }, [api]);
  if (!api) return null;

  async function publish(event: FormEvent, acceptBreaking = false) {
    event.preventDefault();
    const draft = drafts.find(({ id }) => id === draftId);
    if (!draft || !api || !workspace || !isValidSlug(slug)) return;
    setBusy(true);
    setOutcome(undefined);
    try {
      const result = await publishAndInstall(api.platform, { name: draft.name, blueprint: prepareBlueprint(draft, locale), workspaceId: workspace, slug, acceptBreaking });
      setOutcome(result);
      if (result.ok) await refresh();
    } finally { setBusy(false); }
  }

  return <section className="eo-live" aria-labelledby="eo-live-title">
    <h2 id="eo-live-title">{t("liveTitle")}</h2>
    <p>{t(mayPublish ? "liveIntro" : "liveMine")}</p>
    {state === "loading" && <p role="status">{t("publishing")}</p>}
    {state === "signedOut" && <p>{t("liveSignIn")} <a href={signInHref()}>{t("signInHere")}</a></p>}
    {state === "failed" && <p role="alert">{t("liveLoadFailed")}</p>}
    {state === "ready" && <>
      {live.length ? <ul className="eo-draft-list">{live.map((app) => <li key={app.installationId}>
        <div className="eo-draft-summary"><h3>{app.slug}</h3><span>{t(app.releaseClass === "production" ? "labelProduction" : "labelPreview")} · v{app.activeVersion ?? "-"} · {app.status}</span></div>
        <div className="eo-draft-actions"><a className="vu-button" data-variant="outline" href={app.href}>{t("openApp")}</a></div>
      </li>)}</ul> : <p className="eo-empty">{t("liveNone")}</p>}
      {drafts.length > 0 && <Behind closed={!mayPublish} label={t("liveOther")}>{(workspaces.length ? <form className="eo-publish" onSubmit={publish}>
        <label>{t("publishDraft")}<select value={draftId} onChange={(e) => {
          setDraftId(e.target.value);
          const next = drafts.find(({ id }) => id === e.target.value);
          if (next) setSlug(suggestSlug(next.name, next.id));
        }}>{drafts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label>{t("publishWorkspace")}<select value={workspace} onChange={(e) => setWorkspace(e.target.value)}>
          {workspaces.map((w) => <option key={w} value={w}>{w}</option>)}</select></label>
        <label>{t("publishAddress")}<span className="eo-address">/engine/<input value={slug} maxLength={64}
          aria-invalid={!isValidSlug(slug)} aria-describedby="eo-address-help" onChange={(e) => setSlug(e.target.value.trim().toLowerCase())} /></span></label>
        {!isValidSlug(slug) && <p id="eo-address-help" role="alert">{t("invalidAddress")}</p>}
        <Button type="submit" disabled={busy || !isValidSlug(slug)}>{busy ? t("publishing") : t("publishButton")}</Button>
      </form> : <p>{t("noWorkspace")} <a href="/engine/apps/business">{t("makeWorkspace")}</a></p>)}</Behind>}
      {outcome && (outcome.ok
        ? <p role="status">{t("published")} <a href={`/engine/${outcome.slug}`}>/engine/{outcome.slug}</a></p>
        : outcome.code === "upgrade_requires_confirmation" && outcome.impact
          ? <div role="alert" className="eo-impact"><p>{t("upgradeBreaking")}</p>
            {outcome.impact.removed.length > 0 && <p>{t("upgradeRemoved")}: {outcome.impact.removed.join(", ")}</p>}
            {outcome.impact.majorChanged.length > 0 && <p>{t("upgradeChanged")}: {outcome.impact.majorChanged.join(", ")}</p>}
            <Button disabled={busy} onClick={(event) => void publish(event, true)}>{t("upgradeConfirm")}</Button></div>
          : <p role="alert">{t("publishFailed")} ({outcome.stage}: {outcome.code})</p>)}
    </>}
  </section>;
}
