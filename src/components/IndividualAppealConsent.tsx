import { useEffect, useRef, useState } from "react";
import { subscribeWorkspaceEditingContextInvalidation } from "../backend";
import { useTranslation } from "../i18n/useTranslation";
import { buildIndividualAppealLetter } from "../businessOs/individualAppeal.ts";
import {
  manageIndividualAppeal, type IndividualAppealRecord, type IndividualAppealReview, type IndividualAppealScope
} from "../businessOs/individualAppealConsent.ts";

export function IndividualAppealConsent({ scope, review, readOnly = false }: {
  scope: IndividualAppealScope;
  review: IndividualAppealReview;
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const tr = (key: string) => t("individualAppeal." + key);
  const [records, setRecords] = useState<IndividualAppealRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [accepted, setAccepted] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const currentWork = useRef<object | null>(null);
  const pending = useRef<{ fingerprint: string; id: string } | null>(null);
  const fingerprint = JSON.stringify(review);
  const active = records.find(record => !record.withdrawnAt);

  useEffect(() => {
    const unsubscribe = subscribeWorkspaceEditingContextInvalidation(reason => {
      if (reason !== "authentication_changed" && reason !== "logout") return;
      currentWork.current = null;
      pending.current = null;
      setRecords([]);
      setLoaded(false);
      setHasMore(false);
      setAccepted("");
      setMessage("");
      setBusy(false);
    });
    return () => { currentWork.current = null; unsubscribe(); };
  }, []);

  async function run(operation: (isCurrent: () => boolean) => Promise<void>) {
    if (currentWork.current) return;
    const work = {};
    currentWork.current = work;
    const isCurrent = () => currentWork.current === work;
    setBusy(true);
    setMessage("");
    try {
      await operation(isCurrent);
    } catch {
      if (isCurrent()) {
        setRecords([]);
        setLoaded(false);
        setHasMore(false);
        setAccepted("");
        setMessage("historyUnavailable");
      }
    } finally {
      if (isCurrent()) {
        currentWork.current = null;
        setBusy(false);
      }
    }
  }

  function loadHistory(recordId?: string) {
    void run(async current => {
      const history = await manageIndividualAppeal(scope, { action: "list", recordId });
      if (!current()) return;
      setRecords(previous => recordId ? [...previous, ...history.filter(item => !previous.some(old => old.id === item.id))] : history);
      setHasMore(history.length === 20);
      setLoaded(true);
    });
  }

  function consent() {
    if (!loaded || active || accepted !== fingerprint || !review.appeal.trim()) return;
    void run(async current => {
      if (pending.current?.fingerprint !== fingerprint) pending.current = { fingerprint, id: crypto.randomUUID() };
      const record = await manageIndividualAppeal(scope, { action: "consent", review, requestId: pending.current.id });
      if (!current()) return;
      pending.current = null;
      setAccepted("");
      setRecords(previous => [record, ...previous.filter(item => item.id !== record.id)]);
    });
  }

  function change(recordId: string, action: "withdraw" | "report_submission") {
    void run(async current => {
      const record = await manageIndividualAppeal(scope, { action, recordId });
      if (!current()) return;
      setRecords(previous => previous.map(item => item.id === record.id ? record : item));
    });
  }

  return <div className="form-stack" aria-busy={busy}>
    <button type="button" className="secondary-button" onClick={() => loadHistory()} disabled={busy}>{tr("loadHistory")}</button>
    {message && <p role="alert">{tr(message)}</p>}
    {!readOnly && loaded && !active && <>
      <label className="check-row">
        <input type="checkbox" checked={accepted === fingerprint} disabled={busy} onChange={event => setAccepted(event.target.checked ? fingerprint : "")} />
        {tr("consentV1")}
      </label>
      <button type="button" className="secondary-button" disabled={busy || accepted !== fingerprint || !review.appeal.trim()} onClick={consent}>{tr("saveConsent")}</button>
    </>}
    {records.map(record => <details key={record.id}>
      <summary>
        <bdi>{record.recipient.name}</bdi> · {tr(record.withdrawnAt ? "withdrawn" : "consented")} ·{" "}
        <time dateTime={record.consentedAt}>{record.consentedAt.slice(0, 10)}</time>
      </summary>
      <label className="field"><span>{tr("preview")}</span>
        <textarea readOnly value={buildIndividualAppealLetter({ ...record, includedName: record.includedName ?? undefined })} rows={6} />
      </label>
      {record.selfReportedSubmittedAt && <p>{tr("submittedBySupporter")} · <time dateTime={record.selfReportedSubmittedAt}>{record.selfReportedSubmittedAt.slice(0, 10)}</time></p>}
      {!record.withdrawnAt && <div className="button-row">
        {!record.selfReportedSubmittedAt && <button className="secondary-button" type="button" disabled={busy} onClick={() => change(record.id, "report_submission")}>{tr("reportSubmission")}</button>}
        <button className="secondary-button" type="button" disabled={busy} onClick={() => change(record.id, "withdraw")}>{tr("withdraw")}</button>
      </div>}
    </details>)}
    {hasMore && records.length > 0 && <button type="button" className="secondary-button" disabled={busy}
      onClick={() => loadHistory(records[records.length - 1].id)}>{tr("olderHistory")}</button>}
  </div>;
}
