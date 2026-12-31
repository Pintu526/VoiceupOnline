import { CampaignAIContext } from "../../components/CampaignAIUpload";
import { GoalNumberWords } from "../../components/GoalNumberWords";
import {CampaignMedia,CampaignDownloads} from "../../campaignStudio/CampaignMedia";
import {previewBanner} from "../../campaignStudio/mediaClient";
import { PreviewModes } from "../../campaignStudio/PreviewModes";
import { useEffect, useRef, useState } from "react";
import { loadCampaignStudioEditor, loadCampaignStudioPreview, loadMoreCampaignStudioRevisions, publishCampaignStudioEditor, saveCampaignStudioEditor } from "../../backend";
import { CampaignStudioLifecyclePanel } from "./CampaignStudioLifecyclePanel";
import { CampaignStudioFeaturesPanel } from "./CampaignStudioFeaturesPanel";
import { CampaignStudioDelegationPanel } from "./CampaignStudioDelegationPanel";
import { CampaignStudioConfigurationFields } from "./CampaignStudioConfigurationFields";
import { renderCampaignStudioPublicPreview } from "./campaignStudioPublicPreview";
import {
  isStudioConfigurationReady,
  sameStudioConfiguration,
  setStudioVerificationMode,
  studioVerificationMode,
  type CampaignStudioConfiguration,
  type CampaignStudioEditorRevision,
  type CampaignStudioEditorState,
  type CampaignStudioVerificationMode
} from "../../campaignStudio/editor";
import { newStops, publishChecks } from "../../campaignStudio/publishChecks";
import { PublishList } from "../../campaignStudio/StudioNotices";
import { useTranslation } from "../../i18n";

type TextField = "title" | "description" | "appealContent" | "consentText" | "thankYouMessage" | "socialShareText" | "participantUpdateMessage" | "qrLabel" | "donationCaption";
const copyLanguages = ["en", "hi", "or"] as const;
const translatedCopyFields = ["title", "description", "appealContent", "consentText", "thankYouMessage",
  "socialShareText", "participantUpdateMessage", "qrLabel", "donationCaption"] as const;
const categories = ["Civic", "Environment", "Education", "Health", "Transport", "Housing", "Other"] as const;
const participantFields = ["name","email","phone","address","postalCode","country","state","district","block","panchayat"] as const;
const verificationModes = ["screen", "sms", "both", "direct"] as const;
const previewFields: TextField[] = ["title", "description", "appealContent", "consentText"];

export function CampaignStudioRevisionEditor({ campaignId, onPublished }: { campaignId: string; onPublished: (campaignId: string) => void }) {
  const i18n = useTranslation();
  const [mediaBusy,setMediaBusy]=useState(false);
  const [previewMode, setPreviewMode] = useState(0);
  const { t, language } = i18n;
  const [workspaceId, setWorkspaceId] = useState("");
  const [state, setState] = useState<CampaignStudioEditorState | null>(null);
  const [configuration, setConfiguration] = useState<CampaignStudioConfiguration | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [copyLanguage, setCopyLanguage] = useState<(typeof copyLanguages)[number]>("en");
  const [preview, setPreview] = useState<CampaignStudioEditorRevision | null>(null);
  const [previewDocument, setPreviewDocument] = useState("");
  const [operation, setOperation] = useState<"load" | "save" | "publish" | "restore" | "history" | "preview" | null>("load");
  const [errorKey, setErrorKey] = useState("");
  const [noticeKey, setNoticeKey] = useState("");
  const [retry, setRetry] = useState(0);
  const inFlight = useRef(false);
  const active = useRef(false);
  const generation = useRef(0);

  function showState(next: CampaignStudioEditorState) {
    setState(previous => ({ ...next, context: next.context ?? previous?.context }));
    setConfiguration(next.revisions[0]?.status === "draft" ? next.revisions[0].configuration : next.current);
    setPreview(null);
    setPreviewDocument("");
  }

  function showError(error: unknown) {
    const message = error instanceof Error ? error.message : "";
    const cause = /campaign_studio_stale|campaign_studio_projection_conflict|lock_not_available|lock timeout|504/i.test(message) ? "stale"
      : message === "campaign_studio_canonical_location_required" ? "canonicalRequired"
      : message === "campaign_studio_location_label_mismatch" ? "canonicalRequired"
      : message === "campaign_studio_sms_not_allocated" ? "smsUnavailable"
      : /forbidden|locked|publish_unavailable/i.test(message) ? "denied"
      : /invalid|incomplete/i.test(message) ? "invalid" : "unavailable";
    setErrorKey(cause);
  }

  useEffect(() => {
    generation.current += 1;
    active.current = true;
    let cancelled = false;
    setState(null); setConfiguration(null); setWorkspaceId(""); setPreview(null); setPreviewDocument("");
    setOperation("load");
    setErrorKey("");
    setNoticeKey("");
    loadCampaignStudioEditor(campaignId).then(({ workspaceId: scope, state: next }) => {
      if (cancelled) return;
      setWorkspaceId(scope);
      showState(next);
    }).catch(error => {
      if (!cancelled) showError(error);
    }).finally(() => {
      if (!cancelled) setOperation(null);
    });
    return () => {
      cancelled = true;
      active.current = false;
    };
  }, [campaignId, retry]);

  async function perform(action: "save" | "publish" | "restore", revision?: CampaignStudioEditorRevision) {
    if (!state || !configuration || inFlight.current) return;
    inFlight.current = true;
    const origin = generation.current;
    setOperation(action);
    setErrorKey("");
    setNoticeKey("");
    try {
      const next = action === "publish" && revision
        ? await publishCampaignStudioEditor(workspaceId, campaignId, revision)
        : await saveCampaignStudioEditor(workspaceId, campaignId, state,
          action === "restore" ? null : configuration, action === "restore" ? revision?.id : undefined);
      if (!active.current || generation.current !== origin) return;
      showState(next);
      setNoticeKey(action === "publish" ? "publishedNotice" : "saved");
      if (action === "publish") onPublished(campaignId);
    } catch (error) {
      if (active.current && generation.current === origin) showError(error);
    } finally {
      inFlight.current = false;
      if (active.current && generation.current === origin) setOperation(null);
    }
  }

  async function showPreview(revision: CampaignStudioEditorRevision) {
    if (inFlight.current) return;
    inFlight.current = true;
    const origin = generation.current;
    setOperation("preview");
    setPreviewMode(0);
    setErrorKey("");
    setPreview(null);
    setPreviewDocument("");
    try {
      const payload = await loadCampaignStudioPreview(workspaceId, campaignId, revision);
      const banner = await previewBanner({workspaceId,campaignId},revision.configuration.campaignMedia??[]);
      if(banner) payload.campaign={...payload.campaign,heroImage:banner};
      const document = await renderCampaignStudioPublicPreview(payload, i18n);
      if (active.current && generation.current === origin) { setPreview(revision); setPreviewDocument(document); }
    } catch (error) {
      if (active.current && generation.current === origin) showError(error);
    } finally {
      inFlight.current = false;
      if (active.current && generation.current === origin) setOperation(null);
    }
  }

  async function loadMoreHistory() {
    const before = state?.revisions[state.revisions.length - 1]?.sequence;
    if (!before || inFlight.current) return;
    inFlight.current = true;
    const origin = generation.current;
    setOperation("history");
    setErrorKey("");
    try {
      const more = await loadMoreCampaignStudioRevisions(workspaceId, campaignId, before);
      if (active.current && generation.current === origin) setState(current => current && ({
        ...current, revisions: [...current.revisions, ...more], hasMoreRevisions: more.length === 30
      }));
    } catch (error) {
      if (active.current && generation.current === origin) showError(error);
    } finally {
      inFlight.current = false;
      if (active.current && generation.current === origin) setOperation(null);
    }
  }

  const tr = (key: string) => t("cp2Studio." + key);
  const basis = state?.revisions[0]?.status === "draft" ? state.revisions[0].configuration : state?.current;
  const dirty = Boolean(configuration && basis && !sameStudioConfiguration(configuration, basis));
  const busy = operation !== null || mediaBusy;
  const latest = state?.revisions[0];
  // The address is fixed here and has no field; a value the studio leaves to the campaign ("existing") is not judged.
  const checksOf = (value: CampaignStudioConfiguration) => publishChecks({
    ...Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== null)), title: value.title, description: value.description, consentText: value.consentText,
    slug: state?.context?.slug ?? "kept", goal: value.goal ?? 1, startDate: value.startDate ?? "", endDate: value.endDate ?? "9999-12-31"
  }, { authorityChosen: Boolean(value.selectedAuthorityId), placeReady: Boolean(value.geographyMode === "global" ? value.country : value.state && value.district) }).filter((check) => check.id !== "address");
  const checks = configuration ? checksOf(configuration) : [];
  const stops = configuration ? newStops(checks, state?.published ? checksOf(state.current) : undefined) : [];
  const canPublish = Boolean(preview && preview.id === latest?.id && preview.status === "draft"
    && (state?.published || state?.firstPublicationEligible) && isStudioConfigurationReady(preview.configuration) && !stops.length && !dirty);
  const currentMode = configuration && !(state?.versionedVerification && !configuration.studioVerificationUsesCampaignFlags)
    ? studioVerificationMode(configuration) : "existing";

  const textField = (field: TextField, value: string) => (
    <label className="wide" key={field}>
      <span>{tr(field)}</span>
      {field === "title" ? (
        <input value={value} maxLength={200} disabled={busy}
          onChange={event => setConfiguration(previous => previous && ({ ...previous, title: event.target.value }))} />
      ) : (
        <textarea value={value} rows={3} maxLength={12000} disabled={busy}
          onChange={event => setConfiguration(previous => previous && ({ ...previous, [field]: event.target.value }))} />
      )}
    </label>
  );

  return <CampaignAIContext.Provider value={{title:String(configuration?.title??""),goal:String(configuration?.description??""),category:String(configuration?.category??""),jurisdiction:""}}>{(
    <div className="page-stack" aria-label={tr("heading")} aria-busy={busy}>
      <p>{tr("intro")}</p>
      {errorKey && <div role="alert" className="error-message">{tr(errorKey)}</div>}
      {noticeKey && <div role="status" className="info-message">{tr(noticeKey)}</div>}
      {latest?.status === "draft" && (
        <div role="status" className="warning-message" style={{ padding: "8px 12px", borderRadius: 8, background: "rgba(245, 158, 11, 0.12)", border: "1px solid rgba(245, 158, 11, 0.4)" }}>
          <strong>{tr("draft")} #{latest.sequence}</strong> — {tr("draftPendingNotice")}
        </div>
      )}
      {!busy && (!state || errorKey === "stale") && (
        <button className="button secondary" type="button" onClick={() => setRetry(value => value + 1)}>{tr("reload")}</button>
      )}
      {busy && <p role="status">{tr("working")}</p>}
      {state && configuration && errorKey !== "stale" && (
        <>
          <div className="inline-actions" role="group" aria-label={tr("editMode")}>
            <button type="button" className="button secondary" aria-pressed={!advanced} onClick={() => setAdvanced(false)}>{tr("quick")}</button>
            <button type="button" className="button secondary" aria-pressed={advanced} onClick={() => setAdvanced(true)}>{tr("advanced")}</button>
          </div>
          <div className="form-grid">
            {textField("title", configuration.title)}
            {textField("description", configuration.description)}
            {advanced && textField("appealContent", configuration.appealContent)}
            {advanced && textField("thankYouMessage", configuration.thankYouMessage ?? "")}
            {advanced && textField("socialShareText", configuration.socialShareText ?? "")}
            {advanced && textField("participantUpdateMessage", configuration.participantUpdateMessage ?? "")}
            {advanced && textField("qrLabel", configuration.qrLabel ?? "")}
            {advanced && textField("donationCaption", configuration.donationCaption ?? "")}
            {advanced && (
              <fieldset className="wide" disabled={busy}>
                <legend>{tr("localizedCopy")}</legend>
                <label>
                  {tr("copyLanguage")}
                  <select value={copyLanguage} onChange={event => {
                    const selected = copyLanguages.find(candidate => candidate === event.target.value);
                    if (selected) setCopyLanguage(selected);
                  }}>
                    {copyLanguages.map(locale => <option key={locale} value={locale}>{tr("locale_" + locale)}</option>)}
                  </select>
                </label>
                <p>{tr("copyFallback")}</p>
                <div className="form-grid">
                  {translatedCopyFields.map(field => (
                    <label key={field}>
                      {tr(field)}
                      <textarea rows={2} maxLength={field === "title" ? 200 : 12000}
                        value={configuration.localizedContent?.[copyLanguage]?.[field] ?? ""}
                        onChange={event => {
                          const value = event.target.value;
                          setConfiguration(previous => {
                            if (!previous) return previous;
                            const localizedContent = { ...previous.localizedContent };
                            const bundle = { ...localizedContent[copyLanguage] };
                            if (value) bundle[field] = value;
                            else delete bundle[field];
                            if (Object.keys(bundle).length) localizedContent[copyLanguage] = bundle;
                            else delete localizedContent[copyLanguage];
                            return { ...previous, localizedContent: Object.keys(localizedContent).length ? localizedContent : null };
                          });
                        }} />
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            {advanced && (
              <>
                <label>
                  {tr("category")}
                  <select value={configuration.category ?? ""} disabled={busy} onChange={event => {
                    const category = categories.find(value => value === event.target.value) ?? null;
                    setConfiguration(previous => previous && ({ ...previous, category }));
                  }}>
                    <option value="">{tr("existing")}</option>
                    {categories.map(category => <option key={category} value={category}>{tr("category" + category)}</option>)}
                  </select>
                </label>
                <label>
                  {tr("goal")}
                  <input type="number" min={1} max={2147483647} step={1} value={configuration.goal ?? ""} disabled={busy}
                    onChange={event => {
                      const goal = event.target.value === "" ? null : event.target.valueAsNumber;
                      if (goal === null || Number.isSafeInteger(goal)) setConfiguration(previous => previous && ({ ...previous, goal }));
                    }} />
<GoalNumberWords value={configuration.goal ?? ""} />
                </label>
                {(["startDate", "endDate"] as const).map(field => (
                  <label key={field}>
                    {tr(field)}
                    <input type="date" value={configuration[field] ?? ""} disabled={busy}
                      onChange={event => setConfiguration(previous => previous && ({ ...previous, [field]: event.target.value }))} />
                  </label>
                ))}
                <fieldset className="wide" disabled={busy}>
                  <legend>{tr("participantFields")}</legend>
                  {participantFields.map(field => (
                    <label className="check-row" key={field}>
                      <input type="checkbox" checked={configuration.requiredFields?.includes(field) ?? false}
                        onChange={event => {
                          const checked = event.target.checked;
                          setConfiguration(previous => previous && ({
                            ...previous,
                            requiredFields: participantFields.filter(candidate =>
                              candidate === field ? checked : previous.requiredFields?.includes(candidate))
                          }));
                        }} />
                      {tr("participant_" + field)}
                    </label>
                  ))}
                </fieldset>
              </>
            )}
            <fieldset disabled={operation!==null}><CampaignMedia key={workspaceId+":"+campaignId} language={i18n.language} scope={{workspaceId,campaignId}} files={configuration.campaignMedia??[]} pending={setMediaBusy} change={files=>{setPreview(null);setConfiguration(prev=>prev?{...prev,campaignMedia:files,...(files.some(f=>f.mime==="image/jpeg")?{heroImage:""}:{})}:prev);}} /></fieldset>
            {advanced && <CampaignStudioConfigurationFields value={configuration} update={setConfiguration}
              workspaceId={workspaceId} context={state.context} disabled={busy} />}
            {textField("consentText", configuration.consentText)}
            {advanced && (
              <label className="wide">
                <span>{tr("verification")}</span>
                <select value={currentMode} disabled={busy} onChange={event => {
                  const mode = event.target.value as CampaignStudioVerificationMode;
                  setConfiguration(previous => previous && setStudioVerificationMode(previous, mode, state.current));
                }}>
                  {(state.versionedVerification || state.current.screenOtpEnabled === null || currentMode === "existing") && <option value="existing">{tr("existing")}</option>}
                  {verificationModes.map(mode => <option value={mode} key={mode}>{tr(mode)}</option>)}
                </select>
                <small>{tr(state.versionedVerification ? "versionedHelp" : "verificationHelp")}</small>
              </label>
            )}
          </div>
          <PublishList checks={checks} blocked={false} />
          {(state.campaignStatus ? state.campaignStatus === "Draft" : !state.published) && <p>{tr(state.firstPublicationEligible ? "firstPublicationReview" : "firstPublicationDenied")}</p>}
          <div className="inline-actions">
            <button type="button" className="button primary" disabled={busy || (!dirty && latest?.status === "draft")}
              onClick={() => void perform("save")}>{tr("save")}</button>
            <button type="button" className="button secondary" disabled={busy || dirty || !latest}
              onClick={() => latest && void showPreview(latest)}>{tr("preview")}</button>
          </div>
          {preview && (
            <section className="page-stack" aria-label={tr("savedPreview")}>
              <h3>{tr("savedPreview")} #{preview.sequence}</h3>
              <CampaignDownloads files={preview.configuration.campaignMedia} scope={{workspaceId,campaignId}} language={i18n.language}/>
              <PreviewModes language={i18n.language} view={previewMode} select={setPreviewMode}
                title={preview.configuration.title} description={preview.configuration.description} />
              {previewDocument && previewMode !== 2 && <div style={{overflow:"auto",maxWidth:"100%"}}>
                <iframe sandbox="" title={tr("renderedPreview")} srcDoc={previewDocument}
                  style={{ width: previewMode === 1 ? 390 : 1200, minHeight: 660, border: 0 }} />
              </div>}
              <dl>
                {previewFields.map(field => <div key={field}><dt>{tr(field)}</dt><dd style={{ whiteSpace: "pre-wrap" }}>{preview.configuration[field]}</dd></div>)}
                <div><dt>{tr("verification")}</dt><dd>{tr(studioVerificationMode(preview.configuration))}</dd></div>
                {preview.configuration.secondaryAuthorityIds?.length ? (
                  <div>
                    <dt>{tr("secondaryRecipients")}</dt>
                    <dd>{preview.configuration.secondaryAuthorityIds.map(id => state.context?.authorities.find(authority => authority.id === id)?.name ?? id).join(", ")}</dd>
                  </div>
                ) : null}
                {preview.configuration.ccAuthorityIds?.length ? (
                  <div>
                    <dt>{tr("ccRecipients")}</dt>
                    <dd>{preview.configuration.ccAuthorityIds.map(id => state.context?.authorities.find(authority => authority.id === id)?.name ?? id).join(", ")}</dd>
                  </div>
                ) : null}
              </dl>
              {canPublish && <button type="button" className="button primary" disabled={busy}
                onClick={() => void perform("publish", preview)}>{tr("publish")}</button>}
            </section>
          )}
          {state.canManageDelegations && <CampaignStudioLifecyclePanel key={workspaceId + ':' + campaignId}
            workspaceId={workspaceId} campaignId={campaignId} editable={!busy && !dirty} onChanged={id => { setRetry(value => value + 1); onPublished(id); }} />}
          <CampaignStudioFeaturesPanel workspaceId={workspaceId} campaignId={campaignId} />
          {state.canManageDelegations && <CampaignStudioDelegationPanel workspaceId={workspaceId} campaignId={campaignId} />}
          {state.revisions.length > 0 && (
            <section aria-label={tr("history")}>
              <h3>{tr("history")}</h3>
              <ul>
                {state.revisions.map(revision => (
                  <li key={revision.id}>
                    <span>#{revision.sequence} · {tr(revision.status)} · {new Intl.DateTimeFormat(language).format(new Date(revision.createdAt))}</span>{" "}
                    <button type="button" className="button secondary" disabled={busy || dirty} onClick={() => void showPreview(revision)}>{tr("preview")}</button>{" "}
                    {revision.status === "superseded" && <button type="button" className="button secondary" disabled={busy || dirty}
                      onClick={() => void perform("restore", revision)}>{tr("restore")}</button>}
                  </li>
                ))}
              </ul>
              {state.hasMoreRevisions && <button type="button" className="button secondary" disabled={busy}
                onClick={() => void loadMoreHistory()}>{tr("olderRevisions")}</button>}
            </section>
          )}
        </>
      )}
    </div>
  )}</CampaignAIContext.Provider>;
}
