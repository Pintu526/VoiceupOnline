import { useEffect, useRef, useState } from "react";
import { authorityResearchWritesSupported, discoverCampaignAuthority, getCurrentWorkspaceId, subscribeWorkspaceEditingContextInvalidation } from "../backend";
import { useTranslation } from "../i18n/useTranslation";
import { applyOdishaAuthorityDraft } from "../businessOs/odishaAuthorityDraft";
import type { AuthorityRule, Campaign } from "../types";
import { publicProfileFields, type PublicProfileField } from "../../supabase/functions/_shared/publicOfficeholderProfiles.ts";
import { PublicOfficeholderProfileResults } from "./PublicOfficeholderProfileResults";

export function OdishaAuthorityDiscoveryPanel({ campaign, workspaceId, authorities, setAuthorities }: {
  campaign: Campaign;
  workspaceId: string;
  authorities: AuthorityRule[];
  setAuthorities(update: (previous: AuthorityRule[]) => AuthorityRule[]): void;
}) {
  const { t } = useTranslation();
  const tr = (key: string) => t("authorityDiscovery." + key);
  const [result, setResult] = useState<Awaited<ReturnType<typeof discoverCampaignAuthority>> | null>(null);
  const [message, setMessage] = useState("");
  const [applied, setApplied] = useState<AuthorityRule[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [profileField, setProfileField] = useState<PublicProfileField | "">("");
  const request = useRef<object | null>(null);
  const latestAuthorities = useRef(authorities);
  latestAuthorities.current = authorities;
  useEffect(() => {
    const unsubscribe = subscribeWorkspaceEditingContextInvalidation(() => {
      request.current = null;
      setResult(null);
      setBusy(false);
      setMessage("");
      setApplied(null);
    });
    return () => { request.current = null; unsubscribe(); };
  }, []);

  async function run(confirm: boolean, field?: PublicProfileField) {
    if (request.current || getCurrentWorkspaceId() !== workspaceId) return;
    const operation = {};
    request.current = operation;
    const current = () => request.current === operation && getCurrentWorkspaceId() === workspaceId;
    setBusy(true);
    setMessage("");
    setApplied(null);
    if (!confirm && !field) setResult(null);
    try {
      if (confirm) {
        if (!result || !(await authorityResearchWritesSupported())) throw new Error("research_storage_unavailable");
        if (!current()) return;
        const { discovery, locationReference } = result;
        const now = new Date();
        const base = latestAuthorities.current;
        const next = applyOdishaAuthorityDraft(base, discovery, locationReference, campaign.category, now);
        setAuthorities(previous => previous === base ? next : previous);
        setApplied(next);
        setResult(null);
      } else {
        const located = await discoverCampaignAuthority(workspaceId, campaign.id, field);
        if (current()) {
          const prior = field ? result?.discovery.publicProfile : undefined;
          const next = located.discovery.publicProfile;
          if (prior && next && prior.name === next.name && prior.constituency === next.constituency) {
            located.discovery.publicProfile = { ...next, fields: { ...prior.fields, ...next.fields } };
          }
          setResult(located);
        }
      }
    } catch {
      if (current()) setMessage(confirm ? "saveUnavailable" : "unavailable");
    } finally {
      if (request.current === operation) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return <div className="form-stack" aria-busy={busy}>
    <button type="button" className="secondary-button" disabled={busy} onClick={() => void run(false)}>{tr(result ? "refresh" : "find")}</button>
    <div className="button-row">
      <label className="field"><span>{t("officeholderProfile.findField")}</span>
        <select value={profileField} disabled={busy} onChange={event => setProfileField(event.target.value as PublicProfileField | "")}>
          <option value="">{t("officeholderProfile.chooseField")}</option>
          {publicProfileFields.map(field => <option key={field} value={field}>{t("officeholderProfile." + field)}</option>)}
        </select>
      </label>
      <button type="button" className="secondary-button" disabled={busy || !profileField}
        onClick={() => { if (profileField) void run(false, profileField); }}>{t("officeholderProfile.findSelected")}</button>
    </div>
    {result && <section className="form-stack">
      <h4>{tr("review")}</h4>
      <dl>{Object.entries(result.discovery.fields).map(([field, detail]) => <div key={field}>
        <dt>{t("authorityIntelligence." + field)}</dt>
        <dd><bdi>{detail.value}</bdi> <a href={detail.evidence.sourceUrl} target="_blank" rel="noopener noreferrer">{tr("source")}</a></dd>
      </div>)}</dl>
      {result.discovery.publicProfile && <PublicOfficeholderProfileResults profile={result.discovery.publicProfile} />}
      <button type="button" className="primary-button" disabled={busy} onClick={() => void run(true)}>{tr("confirm")}</button>
    </section>}
    {message && <p role="status">{tr(message)}</p>}
    {applied && applied === authorities && <p role="status">{tr("applied")}</p>}
  </div>;
}
