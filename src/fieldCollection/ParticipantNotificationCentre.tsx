import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./participantNotificationCentre.css";
import {
  buildSelection,
  classifyParticipantError,
  cleanFilters,
  createParticipantNotificationClient,
  hasActiveFilters,
  isSelectionEmpty,
  type HistoryItem,
  type NotificationPreview,
  type ParticipantChannel,
  type ParticipantFilters,
  type ParticipantLanguage,
  type ParticipantSelection,
  type ParticipantTemplate,
  type RecipientPage,
  type RecipientRow,
  type RpcCaller
} from "./participantNotificationClient.ts";
import { pnText, type CopyKey } from "./participantNotificationCopy.ts";

export interface ParticipantNotificationCentreProps {
  workspaceId: string;
  campaignId: string;
  language: ParticipantLanguage;
  /** e.g. (fn, args) => supabase.rpc(fn, args) */
  rpc: RpcCaller;
}

interface FilterForm {
  state: string; district: string; block: string; panchayat: string; village: string; ward: string;
  from: string; to: string; collector: string;
  phone: "any" | "yes" | "no"; email: "any" | "yes" | "no";
  activation: string; previous: string;
}

const EMPTY_FORM: FilterForm = {
  state: "", district: "", block: "", panchayat: "", village: "", ward: "",
  from: "", to: "", collector: "", phone: "any", email: "any", activation: "", previous: ""
};

const PAGE_SIZE = 25;
const CHANNELS: ParticipantChannel[] = ["sms", "whatsapp", "email"];
const GEO_FIELDS = ["state", "district", "block", "panchayat", "village", "ward"] as const;
const ACTIVATION = ["not_started", "active", "claimed", "existing_account_recognized"] as const;
const PREVIOUS = ["never", "queued", "sent", "delivered", "failed", "blocked", "suppressed"] as const;

function toFilters(form: FilterForm): ParticipantFilters {
  const geography: Record<string, string> = {};
  for (const key of GEO_FIELDS) geography[key] = form[key];
  return cleanFilters({
    source: "paper",
    geography,
    collectionFrom: form.from || undefined,
    collectionTo: form.to || undefined,
    collectorId: form.collector,
    hasPhone: form.phone === "any" ? undefined : form.phone === "yes",
    hasEmail: form.email === "any" ? undefined : form.email === "yes",
    activation: (form.activation || undefined) as ParticipantFilters["activation"],
    previousCommunication: (form.previous || undefined) as ParticipantFilters["previousCommunication"]
  });
}

function statusClass(status: string): string {
  if (status === "eligible" || status === "delivered") return "pnc-ok";
  if (status === "failed" || status === "missing_contact" || status === "consent_unavailable") return "pnc-bad";
  return "pnc-warn";
}

export function ParticipantNotificationCentre({ workspaceId, campaignId, language, rpc }: ParticipantNotificationCentreProps) {
  const client = useMemo(() => createParticipantNotificationClient(rpc, workspaceId, campaignId), [rpc, workspaceId, campaignId]);
  const t = useCallback((key: CopyKey, n?: number) => pnText(language, key, n), [language]);

  const [tab, setTab] = useState<"recipients" | "history">("recipients");
  const [channel, setChannel] = useState<ParticipantChannel>("sms");
  const [template, setTemplate] = useState<ParticipantTemplate>("participant_services_invite");
  const [form, setForm] = useState<FilterForm>(EMPTY_FORM);
  const [applied, setApplied] = useState<ParticipantFilters>({});
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState<RecipientPage | null>(null);
  const [preview, setPreview] = useState<NotificationPreview | null>(null);
  const [previewLanguage, setPreviewLanguage] = useState<ParticipantLanguage>(language);
  const [allMatching, setAllMatching] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [resumeBatch, setResumeBatch] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [history, setHistory] = useState<HistoryItem[] | null>(null);
  const listRequest = useRef(0);
  const previewRequest = useRef(0);

  const browseSelection: ParticipantSelection = useMemo(
    () => (hasActiveFilters(applied)
      ? { mode: "filter", filters: applied, excludeIds: [] }
      : { mode: "all", excludeIds: [] }),
    [applied]
  );

  const actionSelection: ParticipantSelection = useMemo(() => {
    if (allMatching) return buildSelection(hasActiveFilters(applied) ? "filter" : "all", selected, excluded, applied);
    return buildSelection("ids", selected, excluded, applied);
  }, [allMatching, applied, selected, excluded]);

  const previewSelection = isSelectionEmpty(actionSelection) ? browseSelection : actionSelection;
  const previewKey = JSON.stringify([previewSelection, channel, template]);

  const total = page?.total ?? 0;
  const selectedCount = allMatching ? Math.max(0, total - excluded.size) : selected.size;

  const fail = useCallback((error: unknown) => {
    const kind = classifyParticipantError(error);
    setNotice({ kind: "error", text: t(kind === "not_authorized" ? "errAuth" : kind === "selection_too_large" ? "errLarge" : kind === "invalid_selection" ? "unsupported" : "errGeneric") });
  }, [t]);

  // Recipient list (always browses by filters; ticking boxes never changes what is listed).
  useEffect(() => {
    const id = ++listRequest.current;
    setLoading(true);
    client.listRecipients(browseSelection, channel, template, PAGE_SIZE, offset)
      .then((result) => { if (id === listRequest.current) setPage(result); })
      .catch((error: unknown) => { if (id === listRequest.current) fail(error); })
      .finally(() => { if (id === listRequest.current) setLoading(false); });
  }, [client, browseSelection, channel, template, offset, fail]);

  // Summary and message preview follow the ticked selection (or the filtered list when nothing is ticked).
  useEffect(() => {
    const id = ++previewRequest.current;
    client.preview(previewSelection, channel, template)
      .then((result) => { if (id === previewRequest.current) setPreview(result); })
      .catch((error: unknown) => { if (id === previewRequest.current) fail(error); });
    // previewKey captures previewSelection, channel and template
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, previewKey, fail]);

  useEffect(() => {
    if (tab !== "history") return;
    client.history().then(setHistory).catch(fail);
  }, [tab, client, fail]);

  const rows: RecipientRow[] = page?.items ?? [];
  const isChecked = (id: string) => (allMatching ? !excluded.has(id) : selected.has(id));

  function toggleRow(id: string) {
    const flip = (source: ReadonlySet<string>) => { const next = new Set(source); if (next.has(id)) next.delete(id); else next.add(id); return next; };
    if (allMatching) setExcluded(flip); else setSelected(flip);
  }

  function selectPage() {
    if (allMatching) setExcluded((current) => { const next = new Set(current); rows.forEach((row) => next.delete(row.supporterId)); return next; });
    else setSelected((current) => { const next = new Set(current); rows.forEach((row) => next.add(row.supporterId)); return next; });
  }

  function selectAllMatching() { setAllMatching(true); setSelected(new Set()); setExcluded(new Set()); }
  function clearSelection() { setAllMatching(false); setSelected(new Set()); setExcluded(new Set()); setConfirming(false); }

  function applyFilters() { setApplied(toFilters(form)); setOffset(0); clearSelection(); setNotice(null); }

  async function sendTest() {
    setBusy(true); setNotice(null);
    try {
      const result = await client.sendTest(channel, previewLanguage);
      setNotice({ kind: result.queued ? "ok" : "error", text: result.message ?? t("notSent") });
    } catch (error) { fail(error); } finally { setBusy(false); }
  }

  async function queueNow() {
    setBusy(true); setNotice(null); setConfirming(false);
    try {
      let result = await client.queue(actionSelection, channel, template);
      setResumeBatch(result.status === "processing" ? result.batchId ?? null : null);
      // Large selections are handled in bounded server-side chunks; keep going until the server says completed.
      for (let guard = 0; result.status === "processing" && result.batchId && guard < 1000; guard += 1) {
        setNotice({ kind: "ok", text: `${t("queuedOk")} (${result.queued})` });
        result = await client.advance(result.batchId);
      }
      if (result.status === "completed") setResumeBatch(null);
      setNotice({ kind: result.queued > 0 ? "ok" : "error", text: result.queued > 0 ? `${t("queuedOk")} (${result.queued})` : (result.message ?? t("notSent")) });
      clearSelection();
      setOffset(0);
      const refreshed = await client.listRecipients(browseSelection, channel, template, PAGE_SIZE, 0);
      setPage(refreshed);
    } catch (error) { fail(error); } finally { setBusy(false); }
  }

  async function resumeNow() {
    if (!resumeBatch) return;
    setBusy(true); setNotice(null);
    try {
      let result = await client.advance(resumeBatch);
      for (let guard = 0; result.status === "processing" && result.batchId && guard < 1000; guard += 1) {
        result = await client.advance(result.batchId);
      }
      if (result.status === "completed") setResumeBatch(null);
      setNotice({ kind: "ok", text: `${t("queuedOk")} (${result.queued})` });
    } catch (error) { fail(error); } finally { setBusy(false); }
  }

  async function optOut(row: RecipientRow) {
    setBusy(true); setNotice(null);
    try {
      await client.recordOptOut(row.supporterId, "all");
      setPage(await client.listRecipients(browseSelection, channel, template, PAGE_SIZE, offset));
    } catch (error) { fail(error); } finally { setBusy(false); }
  }

  async function retry(item: HistoryItem) {
    setBusy(true); setNotice(null);
    try {
      const result = await client.retry(item.id);
      setNotice({ kind: result.retried ? "ok" : "error", text: result.message ?? t("notSent") });
      setHistory(await client.history());
    } catch (error) { fail(error); } finally { setBusy(false); }
  }

  const availability = preview?.channelAvailability[channel];
  const channelReady = Boolean(availability?.enabled && availability.providerReady && availability.policyApproved);
  const counts = preview?.counts;
  const body = preview?.previews[previewLanguage]?.body;

  const summaryItems: Array<[CopyKey, number | undefined]> = [
    ["selectedTotal", counts?.selected], ["eligible", counts?.eligible], ["missing_contact", counts?.missingContact],
    ["consent_unavailable", counts?.consentUnavailable], ["suppressed", counts?.suppressed],
    ["already_notified", counts?.alreadyNotified], ["provider_unavailable", counts?.providerUnavailable]
  ];

  const textInput = (key: keyof FilterForm, label: CopyKey, type = "text") => (
    <label className="pnc-field">
      <span>{t(label)}</span>
      <input type={type} value={form[key]} onChange={(event) => setForm((f) => ({ ...f, [key]: event.target.value }))} />
    </label>
  );

  const triState = (key: "phone" | "email", label: CopyKey) => (
    <label className="pnc-field">
      <span>{t(label)}</span>
      <select value={form[key]} onChange={(event) => setForm((f) => ({ ...f, [key]: event.target.value as FilterForm["phone"] }))}>
        <option value="any">{t("any")}</option>
        <option value="yes">{t("has")}</option>
        <option value="no">{t("missing")}</option>
      </select>
    </label>
  );

  return (
    <section className="pnc" aria-labelledby="pnc-title">
      <header className="pnc-head">
        <h2 id="pnc-title">{t("title")}</h2>
        <p>{t("intro")}</p>
      </header>

      <div className="pnc-tabs" role="group" aria-label={t("title")}>
        <button type="button" aria-pressed={tab === "recipients"} onClick={() => setTab("recipients")}>{t("colParticipant")}</button>
        <button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}>{t("history")}</button>
      </div>

      {notice && <p className={`pnc-notice pnc-${notice.kind}`} role={notice.kind === "error" ? "alert" : "status"}>{notice.text}</p>}

      {tab === "recipients" && (
        <>
          <div className="pnc-card">
            <div className="pnc-row">
              <label className="pnc-field">
                <span>{t("channel")}</span>
                <select value={channel} onChange={(event) => { setChannel(event.target.value as ParticipantChannel); setOffset(0); clearSelection(); }}>
                  {CHANNELS.map((c) => <option key={c} value={c}>{t(c)}</option>)}
                </select>
              </label>
              <label className="pnc-field">
                <span>{t("template")}</span>
                <select value={template} onChange={(event) => { setTemplate(event.target.value as ParticipantTemplate); setOffset(0); clearSelection(); }}>
                  <option value="participant_services_invite">{t("invite")}</option>
                  <option value="participant_services_reminder">{t("reminder")}</option>
                </select>
              </label>
            </div>
            <p className={`pnc-chip ${channelReady ? "pnc-ok" : "pnc-warn"}`}>
              {t(channel)}: {channelReady ? t("ready") : t("notReady")}
            </p>
          </div>

          <details className="pnc-card pnc-filters">
            <summary>{t("filters")}{hasActiveFilters(applied) ? " •" : ""}</summary>
            <div className="pnc-grid">
              {GEO_FIELDS.map((key) => <div key={key}>{textInput(key, key)}</div>)}
              {textInput("from", "from", "date")}
              {textInput("to", "to", "date")}
              {textInput("collector", "collector")}
              {triState("phone", "mobile")}
              {triState("email", "emailField")}
              <label className="pnc-field">
                <span>{t("activation")}</span>
                <select value={form.activation} onChange={(event) => setForm((f) => ({ ...f, activation: event.target.value }))}>
                  <option value="">{t("any")}</option>
                  {ACTIVATION.map((value) => <option key={value} value={value}>{t(value)}</option>)}
                </select>
              </label>
              <label className="pnc-field">
                <span>{t("previous")}</span>
                <select value={form.previous} onChange={(event) => setForm((f) => ({ ...f, previous: event.target.value }))}>
                  <option value="">{t("any")}</option>
                  {PREVIOUS.map((value) => <option key={value} value={value}>{t(value === "suppressed" ? "suppressedShort" : value)}</option>)}
                </select>
              </label>
            </div>
            <button type="button" className="pnc-primary" onClick={applyFilters}>{t("apply")}</button>
            {preview && preview.unsupportedFilters.length > 0 && (
              <p className="pnc-warn pnc-chip">{t("unsupported")} {preview.unsupportedFilters.join(", ")}</p>
            )}
          </details>

          <div className="pnc-card">
            <h3>{t("summary")}</h3>
            <dl className="pnc-summary">
              {summaryItems.map(([key, value]) => (
                <div key={key}><dt>{t(key)}</dt><dd>{value ?? "–"}</dd></div>
              ))}
            </dl>
          </div>

          <div className="pnc-card">
            <div className="pnc-toolbar">
              <button type="button" onClick={selectPage} disabled={rows.length === 0}>{t("selectPage")}</button>
              <button type="button" onClick={selectAllMatching} disabled={total === 0}>{t("selectAllMatching", total)}</button>
              <button type="button" onClick={clearSelection} disabled={selectedCount === 0 && !allMatching}>{t("clear")}</button>
            </div>
            {loading && <p role="status">{t("loading")}</p>}
            {!loading && rows.length === 0 && <p>{t("noResults")}</p>}
            <ul className="pnc-list">
              {rows.map((row) => (
                <li key={row.supporterId} className={isChecked(row.supporterId) ? "is-checked" : ""}>
                  <label className="pnc-check">
                    <input type="checkbox" checked={isChecked(row.supporterId)} onChange={() => toggleRow(row.supporterId)} />
                    <span className="pnc-name">{row.displayName}</span>
                  </label>
                  <span className="pnc-contact" aria-label={t("colContact")}>{row.destinationMasked}</span>
                  <span className={`pnc-chip ${statusClass(row.status)}`}>{t(row.status)}</span>
                  <span className="pnc-last">{t("colLast")}: {row.lastStatus === "never" ? t("never") : t(row.lastStatus === "suppressed" ? "suppressedShort" : (row.lastStatus as CopyKey))}</span>
                  <button type="button" className="pnc-link" onClick={() => void optOut(row)} disabled={busy}>{t("optOut")}</button>
                </li>
              ))}
            </ul>
            <div className="pnc-pager">
              <button type="button" onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))} disabled={offset === 0 || loading}>{t("prev")}</button>
              <span>{total === 0 ? 0 : offset + 1}–{Math.min(offset + PAGE_SIZE, total)} / {total}</span>
              <button type="button" onClick={() => setOffset(offset + PAGE_SIZE)} disabled={offset + PAGE_SIZE >= total || loading}>{t("next")}</button>
            </div>
          </div>

          <div className="pnc-card">
            <h3>{t("preview")}</h3>
            <label className="pnc-field">
              <span>{t("previewLanguage")}</span>
              <select value={previewLanguage} onChange={(event) => setPreviewLanguage(event.target.value as ParticipantLanguage)}>
                <option value="en">English</option><option value="hi">हिन्दी</option><option value="or">ଓଡ଼ିଆ</option>
              </select>
            </label>
            <blockquote className="pnc-preview" lang={previewLanguage}>{body ?? t("loading")}</blockquote>
            <p className="pnc-hint">{t("previewNote")}</p>
          </div>

          <div className="pnc-actionbar">
            <span className="pnc-count" aria-live="polite">{t("selectedCount", selectedCount)}</span>
            <button type="button" onClick={() => void sendTest()} disabled={busy}>{t("sendTest")}</button>
            <button type="button" className="pnc-primary" disabled={busy || isSelectionEmpty(actionSelection) || selectedCount === 0 || !channelReady || !counts?.eligible || preview?.canQueue === false}
              onClick={() => setConfirming(true)}>{t("queue")}</button>
            {resumeBatch && (
              <button type="button" onClick={() => void resumeNow()} disabled={busy}>{t("resume")}</button>
            )}
          </div>

          {confirming && (
            <div className="pnc-confirm" role="alertdialog" aria-modal="true" aria-label={t("queue")}>
              <p>{t("confirmQueue", counts?.eligible ?? 0)}</p>
              <button type="button" onClick={() => setConfirming(false)}>{t("cancel")}</button>
              <button type="button" className="pnc-primary" onClick={() => void queueNow()} disabled={busy}>{t("confirm")}</button>
            </div>
          )}
        </>
      )}

      {tab === "history" && (
        <div className="pnc-card">
          {history === null && <p role="status">{t("loading")}</p>}
          {history !== null && history.length === 0 && <p>{t("noResults")}</p>}
          <ul className="pnc-list">
            {(history ?? []).map((item) => (
              <li key={item.id}>
                <span className="pnc-name">{t(item.channel)}</span>
                <span className="pnc-contact">{item.destinationMasked}</span>
                <span className={`pnc-chip ${statusClass(item.status)}`}>{item.status}</span>
                <span className="pnc-last">{item.attemptCount}/{item.maxAttempts}</span>
                {item.lastErrorCode === "unknown_outcome_not_resent" && (
                  <span className="pnc-warn pnc-chip" role="note">{t("unknownOutcome")}</span>
                )}
                {(item.status === "failed" || item.status === "blocked_provider_disabled") && item.attemptCount < item.maxAttempts && (
                  <button type="button" className="pnc-link" onClick={() => void retry(item)} disabled={busy}>
                    {item.lastErrorCode === "unknown_outcome_not_resent" ? t("retryAnyway") : t("retry")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
