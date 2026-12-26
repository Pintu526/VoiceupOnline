import { here } from "../i18n/phrases";
import { assessHeaderSignature } from "./formTemplateRecognition.ts";
import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Download,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Square,
  Users
} from "lucide-react";
import { BarList } from "../ui/BarList.tsx";
import { MetricCard } from "../ui/MetricCard.tsx";
import { Panel } from "../ui/Panel.tsx";
import type { FcLanguage, FcTranslationPack } from "./i18n.ts";
import { answerOperationalQuestion } from "./nlOperationsAssistant.ts";
import { buildOperationsAdvisorReport } from "./operationsAdvisor.ts";
import { runBatchQualitySupervisor, type BatchQualityAlert } from "./qualitySupervisor.ts";
import type { QueueWorkerProgress } from "./queueWorker.ts";
import type { CapacityEstimateReport, FieldCollectionActorAuthorization, OperationalSummarySnapshot, ServerFieldCollectionBatch, ServerReviewRowItem, SheetLayoutTemplate, AdaptiveCorrectionRule, StagedIngestSheet } from "./types.ts";
import { recommendWorkAllocation, type OperatorCapacityProfile } from "./workAllocation.ts";

export interface OperationsCommandCenterProps {
  authorization: FieldCollectionActorAuthorization | null;
  batches: readonly ServerFieldCollectionBatch[];
  reviewRows: readonly ServerReviewRowItem[];
  stagedSheets: readonly StagedIngestSheet[];
  operationalSummary?: OperationalSummarySnapshot | null;
  activeQueueDepth: number;
  failedJobsCount: number;
  layoutTemplates: readonly SheetLayoutTemplate[];
  correctionRules: readonly AdaptiveCorrectionRule[];
  capacityReport: CapacityEstimateReport;
  workerProgress: QueueWorkerProgress | null;
  language: FcLanguage;
  translations: FcTranslationPack;
  busy?: boolean;
  onRetryFailedJobs: () => void;
  onRunQueueWorker: () => void;
  onRunServerWorkerTick?: () => void;
  onPauseQueueWorker?: () => void;
  onInterruptQueueWorker?: () => void;
  onNavigateAlert: (alert: BatchQualityAlert) => void;
  onConfirmAllocation: (batchId: string, assignedReviewerUserId: string) => Promise<void> | void;
  onSaveLayoutTemplate: (name: string, columnOrder: string[], headerText?: string) => Promise<void> | void;
  /** OCR the printed header of a blank form. Optional: the header can also be typed. */
  onScanBlankFormHeader?: (file: File) => Promise<string>;
  onSaveCorrectionRule?: (rule: {
    fieldName: "village" | "district" | "state" | "header_label";
    sourcePattern: string;
    replacementValue: string;
  }) => Promise<void> | void;
}

export function OperationsCommandCenter({
  authorization,
  batches,
  reviewRows,
  stagedSheets,
  operationalSummary,
  activeQueueDepth,
  failedJobsCount,
  layoutTemplates,
  correctionRules,
  capacityReport,
  workerProgress,
  language,
  translations,
  busy = false,
  onRetryFailedJobs,
  onRunQueueWorker,
  onRunServerWorkerTick,
  onPauseQueueWorker,
  onInterruptQueueWorker,
  onNavigateAlert,
  onConfirmAllocation,
  onSaveLayoutTemplate,
  onScanBlankFormHeader,
  onSaveCorrectionRule
}: OperationsCommandCenterProps) {
  const [nlQuery, setNlQuery] = useState("");
  const [nlReply, setNlReply] = useState<ReturnType<typeof answerOperationalQuestion> | null>(null);
  const [templateName, setTemplateName] = useState("Odisha Standard 20-Row Sheet");
  const [columnOrderText, setColumnOrderText] = useState("serial, name, mobile, village, district, state");
  const [headerText, setHeaderText] = useState("");
  const [ruleField, setRuleField] = useState<"village" | "district" | "state" | "header_label">("district");
  const [ruleSource, setRuleSource] = useState("");
  const [ruleReplacement, setRuleReplacement] = useState("");

  const advisor = useMemo(
    () =>
      buildOperationsAdvisorReport({
        batches,
        reviewRows,
        stagedSheets,
        operationalSummary,
        activeQueueDepth,
        failedJobsCount
      }),
    [activeQueueDepth, batches, failedJobsCount, operationalSummary, reviewRows, stagedSheets]
  );

  const supervisorAlerts = useMemo(
    () =>
      runBatchQualitySupervisor({
        stagedSheets,
        batches,
        reviewRows
      }),
    [batches, reviewRows, stagedSheets]
  );

  const allocationRecommendations = useMemo(() => {
    if (!authorization?.canAssign) return [];
    const currentActorId = authorization.actorUserId ?? "coordinator-self";
    const sampleOperators: OperatorCapacityProfile[] = [
      {
        userId: currentActorId,
        displayName: `Active ${authorization.operationalRole}`,
        role: authorization.operationalRole === "coordinator" ? "coordinator" : "reviewer",
        authorizedJurisdictions: authorization.jurisdictionPath,
        available: true,
        currentPendingRows: advisor.measured.pendingReviewRows,
        observedRowsPerHour: advisor.calculatedEstimates.observedRowsPerHour ?? 60
      }
    ];
    return recommendWorkAllocation(batches, sampleOperators);
  }, [advisor.calculatedEstimates.observedRowsPerHour, advisor.measured.pendingReviewRows, authorization, batches]);

  function handleAskAssistant(event: React.FormEvent) {
    event.preventDefault();
    if (!nlQuery.trim()) return;
    setNlReply(answerOperationalQuestion(nlQuery, authorization, advisor, language));
  }

  function exportOperationalReportCsv() {
    const headers = ["batch_id", "capture_source", "status", "total_sheets", "processed_sheets", "total_rows", "approved_rows", "failed_rows", "updated_at"];
    const lines = [
      headers.join(","),
      ...batches.map((b) =>
        [
          b.batch_id,
          b.capture_source,
          b.status,
          b.total_sheets,
          b.processed_sheets,
          b.total_rows,
          b.approved_rows,
          b.failed_rows,
          b.updated_at
        ].join(",")
      )
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `field-collection-operations-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="page-stack" aria-label={translations.commandHeading}>
      <div className="fc-metrics-grid">
        <MetricCard
          icon={<Activity size={18} />}
          label={here("Measured: Rows Detected")}
          value={advisor.measured.totalRowsDetected}
          detail={`${advisor.measured.processedSheets}/${advisor.measured.totalSheetsReceived} sheets processed`}
        />
        <MetricCard
          icon={<CheckCircle2 size={18} />}
          label={here("Measured: Approved Participation")}
          value={advisor.measured.approvedParticipation}
          detail={`Today processed: ${advisor.measured.todayProcessedRows}`}
        />
        <MetricCard
          icon={<AlertTriangle size={18} />}
          label={here("Measured: Pending Review")}
          value={advisor.measured.pendingReviewRows}
          detail={`Duplicates blocked: ${advisor.measured.duplicateBlockedCount}`}
        />
        <MetricCard
          icon={<RefreshCw size={18} />}
          label={here("Measured: Active / Failed Jobs")}
          value={advisor.measured.activeQueueDepth + advisor.measured.failedJobsCount}
          detail={`${advisor.measured.failedJobsCount} failed · ${advisor.measured.rejectedRows} rejected`}
        />
      </div>

      <Panel title={here("AI Operations Advisor & Processing Queue Worker")} icon={<Sparkles size={18} />}>
        <div className="page-stack">
          <p>
            <strong>{here("Calculated Estimate (ETA):")}</strong> {advisor.calculatedEstimates.etaStatusLabel}{" "}{here("· Bottleneck:")}{" "}
            <code>{advisor.calculatedEstimates.bottleneckStage}</code>
          </p>
          <ul>
            {advisor.recommendations.map((rec) => (
              <li key={rec}>{rec}</li>
            ))}
          </ul>
          <div className="button-row" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
            <button type="button" className="primary-button" style={{ minHeight: "44px" }} disabled={busy || workerProgress?.running} onClick={onRunQueueWorker}>
              <Play size={16} />{" "}{here("Run Bounded OCR Worker (")}{activeQueueDepth}{" "}{here("queued)")}
            </button>
            {onRunServerWorkerTick && (
              <button type="button" className="secondary-button" style={{ minHeight: "44px" }} disabled={busy} onClick={onRunServerWorkerTick}>
                <RefreshCw size={16} />{" "}{here("Reclaim Leases & Server Tick")}
              </button>
            )}
            {workerProgress?.running && onPauseQueueWorker && (
              <button type="button" className="secondary-button" style={{ minHeight: "44px" }} onClick={onPauseQueueWorker}>
                <Pause size={16} />{" "}{here("Pause Worker")}
              </button>
            )}
            {workerProgress?.running && onInterruptQueueWorker && (
              <button type="button" className="secondary-button" style={{ minHeight: "44px" }} onClick={onInterruptQueueWorker}>
                <Square size={16} />{" "}{here("Interrupt & Release Leases")}
              </button>
            )}
            <button type="button" className="secondary-button" style={{ minHeight: "44px" }} disabled={busy} onClick={onRetryFailedJobs}>
              <RefreshCw size={16} />{" "}{here("Retry Failed Jobs (")}{failedJobsCount})
            </button>
            <button type="button" className="secondary-button" style={{ minHeight: "44px" }} onClick={exportOperationalReportCsv}>
              <Download size={16} />{" "}{here("Export Operations CSV")}
            </button>
          </div>
          {workerProgress && (
            <p className="field-hint" role="status">
              {here("Worker")}{" "}<code>{workerProgress.workerId}</code>: {workerProgress.running ? here("Running") : workerProgress.interrupted ? here("Interrupted (recoverable)") : here("Idle")}{" "}{here("· Claimed")}{" "}
              {workerProgress.claimedCount}{" "}{here("· Succeeded")}{" "}{workerProgress.succeededCount}{" "}{here("· Retried")}{" "}{workerProgress.retriedCount}{" "}{here("· Dead-letter")}{" "}
              {workerProgress.deadLetterCount}
            </p>
          )}
        </div>
      </Panel>

      <Panel title="Natural Language Operations Assistant (EN / हिन्दी / ଓଡ଼ିଆ)" icon={<Bot size={18} />}>
        <form className="page-stack" onSubmit={handleAskAssistant}>
          <div className="button-row" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
            <input
              type="text"
              aria-label={here("Operational question")}
              placeholder={translations.askAiPlaceholder}
              value={nlQuery}
              onChange={(e) => setNlQuery(e.target.value)}
              style={{ flex: "1 1 280px", minHeight: "44px" }}
            />
            <button type="submit" className="primary-button" style={{ minHeight: "44px" }}>
              {translations.askAiButton}
            </button>
          </div>
          <div className="button-row" style={{ flexWrap: "wrap", gap: "0.35rem" }}>
            {[
              "How many signatures were processed today?",
              "Which district has the largest pending backlog?",
              "Which batches require urgent review?",
              "How long will the remaining processing take?",
              "आज कितने हस्ताक्षर प्रोसेस हुए?",
              "ଆଜି କେତେ ଦସ୍ତଖତ ପ୍ରକ୍ରିୟାକରଣ ହୋଇଛି?"
            ].map((sample) => (
              <button
                key={sample}
                type="button"
                className="secondary-button"
                style={{ minHeight: "36px", fontSize: "0.85rem" }}
                onClick={() => {
                  setNlQuery(sample);
                  setNlReply(answerOperationalQuestion(sample, authorization, advisor, language));
                }}
              >
                {sample}
              </button>
            ))}
          </div>
          {nlReply && (
            <div className="panel" role="status">
              <strong>{here("Answer (")}{nlReply.dataProvenance.replace(/_/g, " ")}):</strong>
              <p style={{ margin: "0.35rem 0 0" }}>{nlReply.answer}</p>
            </div>
          )}
        </form>
      </Panel>

      <div className="fc-portal-split">
        <Panel title={`AI Quality Supervisor (${supervisorAlerts.length})`} icon={<ShieldCheck size={18} />}>
          {supervisorAlerts.length === 0 ? (
            <p className="field-hint">{here("No batch quality anomalies detected in loaded sheets and review slices.")}</p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
              {supervisorAlerts.map((alert) => (
                <li key={alert.id} style={{ marginBottom: "0.65rem" }}>
                  <strong>[{alert.severity.toUpperCase()}] {alert.title}</strong>
                  <div>{alert.detail}</div>
                  <small className="field-hint">{alert.recommendation}</small>{" "}
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ marginTop: "0.25rem", minHeight: "36px" }}
                    onClick={() => onNavigateAlert(alert)}
                  >
                    {here("Inspect Affected Records")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title={here("Pending District Backlog")} icon={<Users size={18} />}>
          <BarList
            data={Object.fromEntries(
              advisor.districtBacklog.slice(0, 8).map((d) => [d.district, d.pendingCount])
            )}
            emptyLabel="No pending district backlog in loaded review slice."
          />
        </Panel>
      </div>

      {authorization?.canAssign && (
        <Panel title={here("Coordinator Work Allocation & Sheet Layout Governance")} icon={<Users size={18} />}>
          <div className="page-stack">
            <h4>{here("Intelligent Work Allocation Recommendations (Human Confirmation Required)")}</h4>
            {allocationRecommendations.length === 0 ? (
              <p className="field-hint">{here("No pending batches require allocation.")}</p>
            ) : (
              <ul>
                {allocationRecommendations.map((rec) => (
                  <li key={rec.batchId} style={{ marginBottom: "0.45rem" }}>
                    {here("Batch")}{" "}<code>{rec.batchLabel}</code> → <strong>{rec.recommendedOperatorName}</strong> ({rec.rationale}){" "}
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy}
                      onClick={() => void onConfirmAllocation(rec.batchId, rec.recommendedOperatorUserId)}
                    >
                      {here("Confirm Assignment")}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <hr />
            <h4>{here("Approved Sheet Layout Templates (")}{layoutTemplates.length}{here(") & Adaptive Rules (")}{correctionRules.length})</h4>
            <p className="field-hint">
              {here("Adaptive learning uses deterministic correction rules & versioned column maps only (zero supporter PII exported, zero external training).")}
            </p>
            <label style={{ display: "block", marginBottom: "0.45rem" }}>
              {here("Printed header of the blank form (teaches recognition; no signer data)")}
              <textarea
                aria-label={here("Printed header text of the blank form")}
                rows={3}
                value={headerText}
                onChange={(e) => setHeaderText(e.target.value)}
                style={{ width: "100%" }}
              />
            </label>
            {onScanBlankFormHeader && (
              <label style={{ display: "block", marginBottom: "0.45rem" }}>
                {here("Scan the blank form header")}
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  aria-label={here("Scan blank form header")}
                  disabled={busy}
                  style={{ minHeight: "44px" }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) setHeaderText(await onScanBlankFormHeader(file));
                    e.target.value = "";
                  }}
                />
              </label>
            )}
            {headerText.trim() && (() => {
              const a = assessHeaderSignature(headerText, templateName, layoutTemplates);
              return (
                <div role="status" className="field-hint">
                  <strong>{here("Recognition words that will be saved (")}{a.signature.length}):</strong> {a.signature.slice(0, 30).join(" · ") || "—"}
                  {a.problems.includes("too_few_tokens") && <p>{here("Too few printed words. Re-scan the top of the blank form so its title and column headings are visible.")}</p>}
                  {a.problems.includes("contains_personal_data") && <p>{here("This text contains a phone number or e-mail address. Use a blank form, never a filled sheet.")}</p>}
                  {a.collidesWith && <p>{here("Too similar to the existing template \"")}{a.collidesWith.templateName}" ({Math.round(a.collidesWith.score * 100)}{here("% of its words). Use that name to save a new version, or scan a more distinctive area.")}</p>}
                </div>
              );
            })()}
            <div className="button-row" style={{ flexWrap: "wrap", gap: "0.45rem" }}>
              <input
                aria-label={here("Template name")}
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                style={{ minHeight: "44px" }}
              />
              <input
                aria-label={here("Column order")}
                value={columnOrderText}
                onChange={(e) => setColumnOrderText(e.target.value)}
                style={{ flex: "1 1 240px", minHeight: "44px" }}
              />
              <button
                type="button"
                className="secondary-button"
                disabled={busy || !templateName.trim() || (headerText.trim().length > 0 && !assessHeaderSignature(headerText, templateName, layoutTemplates).ok)}
                onClick={() =>
                  void onSaveLayoutTemplate(
                    templateName.trim(),
                    columnOrderText.split(",").map((s) => s.trim()).filter(Boolean),
                    headerText.trim() || undefined
                  )
                }
              >
                {here("Save Versioned Template")}
              </button>
            </div>
            {stagedSheets.some((s) => s.detectedLayout) && (
              <div>
                <strong>{here("Detected Sheet Layouts in Session:")}</strong>
                <ul>
                  {stagedSheets
                    .filter((s) => s.detectedLayout)
                    .slice(0, 5)
                    .map((s) => (
                      <li key={s.localSheetId}>
                        {s.sourceFilename}: <code>{s.detectedLayout!.layoutKind}</code>{" "}{here("· Scripts:")}{" "}
                        {s.detectedLayout!.detectedScripts.join(", ")}{" "}{here("· Columns:")}{" "}
                        <code>{s.detectedLayout!.columnOrder.join(" | ")}</code>{" "}
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => {
                            setTemplateName(`${s.sourceFilename.replace(/\.[^.]+$/, "")} Layout`);
                            setColumnOrderText(s.detectedLayout!.columnOrder.join(", "));
                          }}
                        >
                          {here("Load into Template Editor")}
                        </button>
                      </li>
                    ))}
                </ul>
              </div>
            )}
          </div>
        </Panel>
      )}

      {(authorization?.canReview || authorization?.canAssign) && (
        <Panel title={`Adaptive Document Learning Rules (${correctionRules.length})`} icon={<Sparkles size={18} />}>
          <div className="page-stack">
            <p className="field-hint">
              {here("Deterministic non-PII correction rules (village/district/state/header spellings only; supporter names and phone numbers are excluded).")}
            </p>
            {onSaveCorrectionRule && (
              <div className="button-row" style={{ flexWrap: "wrap", gap: "0.45rem" }}>
                <select
                  aria-label={here("Correction rule field")}
                  value={ruleField}
                  onChange={(e) => setRuleField(e.target.value as typeof ruleField)}
                  style={{ minHeight: "44px" }}
                >
                  <option value="district">{here("District")}</option>
                  <option value="village">{here("Village")}</option>
                  <option value="state">{here("State")}</option>
                  <option value="header_label">{here("Header Label")}</option>
                </select>
                <input
                  aria-label={here("OCR misread pattern")}
                  placeholder={here("Observed OCR text (e.g. Khurda)")}
                  value={ruleSource}
                  onChange={(e) => setRuleSource(e.target.value)}
                  style={{ minHeight: "44px" }}
                />
                <input
                  aria-label={here("Canonical replacement")}
                  placeholder={here("Approved replacement (e.g. Khordha)")}
                  value={ruleReplacement}
                  onChange={(e) => setRuleReplacement(e.target.value)}
                  style={{ minHeight: "44px" }}
                />
                <button
                  type="button"
                  className="secondary-button"
                  style={{ minHeight: "44px" }}
                  disabled={busy || !ruleSource.trim() || !ruleReplacement.trim()}
                  onClick={async () => {
                    await onSaveCorrectionRule({
                      fieldName: ruleField,
                      sourcePattern: ruleSource.trim(),
                      replacementValue: ruleReplacement.trim()
                    });
                    setRuleSource("");
                    setRuleReplacement("");
                  }}
                >
                  {here("Add Deterministic Rule")}
                </button>
              </div>
            )}
            {correctionRules.length === 0 ? (
              <p className="field-hint">{here("No correction rules saved yet; reviewer location edits automatically suggest rules.")}</p>
            ) : (
              <ul>
                {correctionRules.slice(0, 15).map((r) => (
                  <li key={r.rule_id}>
                    <code>{r.field_name}</code>: “{r.source_pattern}” → <strong>“{r.replacement_value}”</strong> (v{r.version})
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>
      )}

      <Panel title={here("100M Physical Signature Capacity Model (Explicit Parameterized Estimate)")} icon={<Activity size={18} />}>
        <ul>
          <li>{here("Target records:")}{" "}<strong>{capacityReport.targetSignatures.toLocaleString("en-IN")}</strong>{" "}{here("across ~")}<strong>{capacityReport.estimatedSheets.toLocaleString("en-IN")}</strong>{" "}{here("physical sheets")}</li>
          <li>{here("Private bucket evidence storage: ~")}<strong>{capacityReport.estimatedEvidenceStorageGb}{" "}GB</strong>{" "}{here("(immutable originals excluded from workspace JSON)")}</li>
          <li>{here("Indexed relational DB footprint: ~")}<strong>{capacityReport.estimatedRowIndexStorageGb}{" "}GB</strong>{" "}{here("(saves ~")}{capacityReport.workspaceJsonAntiBloatBytesSavedPerMillionRowsMb}{" "}{here("MB JSON bloat per 1M rows)")}</li>
          <li>{here("Estimated human exception queue (~18%):")}{" "}<strong>{capacityReport.estimatedExceptionRows.toLocaleString("en-IN")}</strong>{" "}{here("rows (")}{capacityReport.daysToClearHumanReview}{" "}{here("days at")}{" "}{capacityReport.dailyReviewCapacityRows.toLocaleString("en-IN")}{" "}{here("reviews/day)")}</li>
          <li>{here("OCR worker capacity (64 concurrent free local workers @ 3.5s/sheet): ~")}<strong>{capacityReport.distributedOcrWallHours}{" "}{here("wall hours")}</strong> ({capacityReport.singleWorkerOcrHours}{" "}{here("worker hours)")}</li>
        </ul>
      </Panel>
    </div>
  );
}
