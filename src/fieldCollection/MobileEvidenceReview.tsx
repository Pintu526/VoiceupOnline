import { here } from "../i18n/phrases";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CopyCheck,
  Maximize2,
  RotateCcw,
  RotateCw,
  ShieldAlert,
  Sparkles,
  ZoomIn,
  ZoomOut
} from "lucide-react";
import type { DocumentFieldName, DocumentFields } from "../documentIntelligence/index.ts";
import type { DuplicateSuggestion } from "./duplicateIntelligence.ts";
import { prioritizeReviewQueueWithCopilot } from "./exceptionCopilot.ts";
import type { FcTranslationPack } from "./i18n.ts";
import { getFcTranslations } from "./i18n.ts";
import { filterExceptionReviewRows, type ExceptionFilterMode } from "./reviewTriage.ts";
import type { PaperChannelConsent, ServerReviewRowItem } from "./types.ts";
import type { RowAttestation } from "./portalClient.ts";
import { PARK_REASONS, type ParkReason } from "./fcOpsClient.ts";

export { filterExceptionReviewRows, type ExceptionFilterMode };

export type ExtendedReviewFilterMode = ExceptionFilterMode | "copilot_urgent" | "rejected";

export interface MobileEvidenceReviewProps {
  sourceReview?: (row:ServerReviewRowItem)=>import("react").ReactNode;
  rows: ServerReviewRowItem[];
  canApprove: boolean;
  busy?: boolean;
  duplicatesByRowId?: ReadonlyMap<string, DuplicateSuggestion[]>;
  translations?: FcTranslationPack;
  /** Collector attestations by row id. Advisory: the reviewer's own confirmation below remains authoritative. */
  attestationsByRowId?: ReadonlyMap<string, RowAttestation>;
  focusRowId?: string;
  initialFilter?: ExtendedReviewFilterMode;
  onUpdateRowFields: (rowId: string, nextFields: DocumentFields) => void;
  onApproveRow?: (row: ServerReviewRowItem, paperConsentRecorded: boolean, channels?: PaperChannelConsent) => Promise<void> | void;
  onBulkApproveRows?: (rows: ServerReviewRowItem[], paperConsentRecorded: boolean, channels?: PaperChannelConsent) => Promise<void> | void;
  onRejectRow?: (row: ServerReviewRowItem, reason: string) => Promise<void> | void;
  /** Park an incomplete record for follow-up. The row and its evidence are kept; it leaves the active queue. */
  onParkRow?: (row: ServerReviewRowItem, reasons: ParkReason[]) => Promise<void> | void;
  /** Incomplete view only: return a parked record to the active queue. */
  onResumeRow?: (row: ServerReviewRowItem) => Promise<void> | void;
  onCorrectAndRequeueRow?: (row: ServerReviewRowItem) => Promise<void> | void;
  onLoadMore?: () => void;
  hasMore?: boolean;
}

const EDITABLE_FIELDS: Array<{ key: DocumentFieldName; label: string; type?: string }> = [
  { key: "name", label: "Full Name" },
  { key: "mobile", label: "Mobile Number (+91 / 10-digit)", type: "tel" },
  { key: "village", label: "Village / Ward / GP" },
  { key: "district", label: "District" },
  { key: "state", label: "State" }
];

const PLACE_FIELDS = ["block", "panchayat", "languagePreference"] as const;
const placeLabels = {
  block: ["Block (if written)", "ब्लॉक (यदि लिखा है)", "ବ୍ଲକ (ଯଦି ଲେଖାଅଛି)"], panchayat: ["Gram Panchayat (if written)", "ग्राम पंचायत (यदि लिखी है)", "ଗ୍ରାମ ପଞ୍ଚାୟତ (ଯଦି ଲେଖାଅଛି)"],
  languagePreference: ["Language for messages (if written)", "संदेशों की भाषा (यदि लिखी है)", "ବାର୍ତ୍ତାର ଭାଷା (ଯଦି ଲେଖାଅଛି)"]
} as const;
const placeLabel = (field: keyof typeof placeLabels) => { const lang = typeof document === "undefined" ? "en" : document.documentElement.lang; return placeLabels[field][lang === "hi" ? 1 : lang === "or" ? 2 : 0]; };
/** An empty value is no value: the field is left out, as on a sheet that never had it. */
function withPlace(fields: DocumentFields, field: typeof PLACE_FIELDS[number], value: string): DocumentFields {
  const { [field]: _old, ...rest } = fields;
  return (value.trim() ? { ...rest, [field]: value } : rest) as DocumentFields;
}

function parkReasonText(r: ParkReason, copy: FcTranslationPack): string {
  switch (r) {
    case "missing_name": return copy.reasonMissingName;
    case "missing_mobile": return copy.reasonMissingMobile;
    case "invalid_mobile": return copy.reasonInvalidMobile;
    case "illegible": return copy.reasonIllegible;
    case "missing_geography": return copy.reasonMissingGeography;
    default: return copy.reasonOther;
  }
}

export function MobileEvidenceReview({
  sourceReview,
  rows,
  canApprove,
  busy = false,
  duplicatesByRowId,
  translations,
  attestationsByRowId,
  focusRowId,
  initialFilter,
  onUpdateRowFields,
  onApproveRow,
  onBulkApproveRows,
  onRejectRow,
  onParkRow,
  onResumeRow,
  onCorrectAndRequeueRow,
  onLoadMore,
  hasMore = false
}: MobileEvidenceReviewProps) {
  const copy = translations ?? getFcTranslations("en");
  const [filterMode, setFilterMode] = useState<ExtendedReviewFilterMode>(initialFilter ?? "all");
  const [activeIndex, setActiveIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [rotationDeg, setRotationDeg] = useState(0);
  const [rejectReason, setRejectReason] = useState("");
  // Consent is never assumed: the reviewer must affirmatively confirm it against the original sheet.
  const [paperConsentConfirmed, setPaperConsentConfirmed] = useState(false);
  const [parkReason, setParkReason] = useState<ParkReason>("missing_mobile");
  const [smsConsent, setSmsConsent] = useState(false);
  const [whatsappConsent, setWhatsappConsent] = useState(false);
  const [noOngoing, setNoOngoing] = useState(false);
  const channels: PaperChannelConsent = {
    smsConsent: !noOngoing && smsConsent,
    whatsappConsent: !noOngoing && whatsappConsent,
    noOngoingCommunications: noOngoing
  };
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(new Set());

  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1);
  const rejectInputRef = useRef<HTMLInputElement>(null);

  const copilotQueue = useMemo(
    () => prioritizeReviewQueueWithCopilot(rows, duplicatesByRowId),
    [duplicatesByRowId, rows]
  );

  const copilotByRowId = useMemo(
    () => new Map(copilotQueue.map((item) => [item.row.rowId, item])),
    [copilotQueue]
  );

  const filteredRows = useMemo(() => {
    if (filterMode === "copilot_urgent") {
      return copilotQueue
        .filter((item) => item.tier === "urgent" || item.tier === "high")
        .map((item) => item.row);
    }
    if (filterMode === "rejected") {
      return rows.filter((r) => r.reviewStatus === "rejected" || r.reviewStatus === "failed");
    }
    return filterExceptionReviewRows(rows, filterMode);
  }, [copilotQueue, filterMode, rows]);

  useEffect(() => {
    if (initialFilter) setFilterMode(initialFilter);
  }, [initialFilter]);

  useEffect(() => {
    if (!focusRowId) return;
    const idx = filteredRows.findIndex((r) => r.rowId === focusRowId);
    if (idx >= 0) setActiveIndex(idx);
  }, [filteredRows, focusRowId]);

  const clampedIndex = Math.min(activeIndex, Math.max(0, filteredRows.length - 1));
  const current = filteredRows[clampedIndex];
  const currentCopilot = current ? copilotByRowId.get(current.rowId) : undefined;

  // Desktop keyboard shortcuts (Prev/Next, Zoom, Reset, Reject focus, Approve)
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!current) return;
      const target = event.target as HTMLElement | null;
      const isTyping = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");

      if (event.altKey && event.key === "ArrowLeft") {
        event.preventDefault();
        setActiveIndex((i) => Math.max(0, i - 1));
      } else if (event.altKey && event.key === "ArrowRight") {
        event.preventDefault();
        setActiveIndex((i) => Math.min(filteredRows.length - 1, i + 1));
      } else if (event.ctrlKey && event.key === "Enter" && canApprove && paperConsentConfirmed && !busy) {
        event.preventDefault();
        void onApproveRow?.(current, paperConsentConfirmed, channels);
      } else if (!isTyping) {
        if (event.key === "j" || event.key === "J") {
          setActiveIndex((i) => Math.min(filteredRows.length - 1, i + 1));
        } else if (event.key === "k" || event.key === "K") {
          setActiveIndex((i) => Math.max(0, i - 1));
        } else if (event.key === "+" || event.key === "=") {
          setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))));
        } else if (event.key === "-") {
          setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))));
        } else if (event.key === "0") {
          setZoom(1);
          setPan({ x: 0, y: 0 });
          setRotationDeg(0);
        } else if ((event.key === "r" || event.key === "R") && canApprove) {
          event.preventDefault();
          rejectInputRef.current?.focus();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, canApprove, current, filteredRows.length, onApproveRow, paperConsentConfirmed]);

  if (!rows.length) {
    return (
      <div className="panel" role="status">
        <strong>{copy.noRowsLoaded}</strong>
        <p className="field-hint">{here("Capture or upload sheets, or load the next review batch from the server queue.")}</p>
      </div>
    );
  }

  function toggleRowSelected(rowId: string) {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }

  function selectSafeRows() {
    const safeIds = filteredRows
      .filter((r) => {
        const cp = copilotByRowId.get(r.rowId);
        const hasBlockingDupe = cp?.duplicateSuggestions.some((d) => d.severity === "blocking_exact_contact");
        return (
          r.reviewStatus === "needs_review"
          && r.conflictingFields.length === 0
          && !r.missingBeforeRow
          && !hasBlockingDupe
          && Boolean(r.extractedFields.name?.trim())
        );
      })
      .map((r) => r.rowId);
    setSelectedRowIds(new Set(safeIds));
  }

  return (
    <div className="fc-portal-review" aria-label={here("Mobile-first split evidence review")}>
      <div className="button-row fc-portal-filter-bar" role="tablist" aria-label={here("Exception triage filter")} style={{ flexWrap: "wrap", gap: "0.4rem" }}>
        {(
          [
            { id: "all", label: `All (${rows.length})` },
            { id: "copilot_urgent", label: `AI Copilot Urgent (${copilotQueue.filter((i) => i.tier === "urgent" || i.tier === "high").length})` },
            { id: "needs_review", label: `Needs Review (${filterExceptionReviewRows(rows, "needs_review").length})` },
            { id: "conflicts", label: `Conflicts (${filterExceptionReviewRows(rows, "conflicts").length})` },
            { id: "missing_serial", label: `Gaps / Missing (${filterExceptionReviewRows(rows, "missing_serial").length})` },
            { id: "rejected", label: `Rejected (${rows.filter((r) => r.reviewStatus === "rejected" || r.reviewStatus === "failed").length})` }
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={filterMode === tab.id}
            className={filterMode === tab.id ? "primary-button" : "secondary-button"}
            style={{ minHeight: "44px" }}
            onClick={() => {
              setFilterMode(tab.id);
              setActiveIndex(0);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {canApprove && onBulkApproveRows && (
        <div className="panel button-row" style={{ justifyContent: "space-between", alignItems: "center", marginTop: "0.5rem", flexWrap: "wrap", gap: "0.5rem" }}>
          <div className="button-row" style={{ alignItems: "center" }}>
            <button type="button" className="secondary-button" style={{ minHeight: "44px" }} onClick={selectSafeRows}>
              <CopyCheck size={16} />{" "}{here("Select Clean Rows")}
            </button>
            <span>{here("Selected:")}{" "}<strong>{selectedRowIds.size}</strong></span>
          </div>
          <button
            type="button"
            className="primary-button"
            style={{ minHeight: "44px" }}
            disabled={busy || selectedRowIds.size === 0 || !paperConsentConfirmed}
            onClick={() => {
              const chosen = rows.filter((r) => selectedRowIds.has(r.rowId));
              void onBulkApproveRows(chosen, paperConsentConfirmed, channels);
            }}
          >
            <CheckCircle2 size={16} /> {copy.bulkApproveAction} ({selectedRowIds.size})
          </button>
        </div>
      )}

      {!current ? (
        <div className="panel" style={{ marginTop: "0.5rem" }}>
          <p>{here("No rows match the selected exception filter.")}</p>
        </div>
      ) : (
        <div className="fc-portal-split" style={{ marginTop: "0.6rem" }}>
          <section className="panel fc-portal-evidence-pane" aria-label={here("Original sheet evidence")}>
            {sourceReview?.(current)}
            <div className="button-row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
              <strong>
                {current.sourceFilename} · P.{current.sourcePageNumber}{" "}{here("· Row #")}{current.sheetRowIndex}
              </strong>
              <div className="button-row" style={{ alignItems: "center" }}>
                <button
                  type="button"
                  className="secondary-button"
                  style={{ minHeight: "44px", minWidth: "44px" }}
                  aria-label={here("Zoom out evidence")}
                  onClick={() => setZoom((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
                >
                  <ZoomOut size={16} />
                </button>
                <span aria-label={here("Current zoom level")}>{zoom.toFixed(1)}×</span>
                <button
                  type="button"
                  className="secondary-button"
                  style={{ minHeight: "44px", minWidth: "44px" }}
                  aria-label={here("Zoom in evidence")}
                  onClick={() => setZoom((z) => Math.min(4, Number((z + 0.5).toFixed(1))))}
                >
                  <ZoomIn size={16} />
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  style={{ minHeight: "44px", minWidth: "44px" }}
                  aria-label={here("Rotate evidence 90 degrees")}
                  onClick={() => setRotationDeg((r) => (r + 90) % 360)}
                >
                  <RotateCw size={16} />
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  style={{ minHeight: "44px", minWidth: "44px" }}
                  aria-label={here("Reset zoom and pan")}
                  onClick={() => {
                    setZoom(1);
                    setPan({ x: 0, y: 0 });
                    setRotationDeg(0);
                  }}
                >
                  <Maximize2 size={16} />
                </button>
              </div>
            </div>

            <div
              className="fc-portal-canvas-frame"
              style={{
                overflow: "hidden",
                maxHeight: "460px",
                minHeight: "240px",
                position: "relative",
                border: "1px solid var(--vu-divider, #cbd5e1)",
                borderRadius: "8px",
                background: "#0f172a",
                touchAction: "none",
                cursor: zoom > 1 ? "grab" : "default"
              }}
              onPointerDown={(e) => {
                if (zoom <= 1) return;
                dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
              }}
              onPointerMove={(e) => {
                if (!dragStartRef.current) return;
                setPan({
                  x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
                  y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y)
                });
              }}
              onPointerUp={() => {
                dragStartRef.current = null;
              }}
              onTouchStart={(e) => {
                if (e.touches.length === 2) {
                  const dx = e.touches[0].clientX - e.touches[1].clientX;
                  const dy = e.touches[0].clientY - e.touches[1].clientY;
                  pinchStartDistRef.current = Math.hypot(dx, dy);
                  pinchStartZoomRef.current = zoom;
                }
              }}
              onTouchMove={(e) => {
                if (e.touches.length === 2 && pinchStartDistRef.current) {
                  const dx = e.touches[0].clientX - e.touches[1].clientX;
                  const dy = e.touches[0].clientY - e.touches[1].clientY;
                  const ratio = Math.hypot(dx, dy) / pinchStartDistRef.current;
                  setZoom(Math.max(1, Math.min(4, Number((pinchStartZoomRef.current * ratio).toFixed(2)))));
                }
              }}
              onTouchEnd={() => {
                pinchStartDistRef.current = null;
              }}
            >
              {current.signedEvidenceUrl ? (
                <div
                  style={{
                    transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rotationDeg}deg)`,
                    transformOrigin: "center center",
                    position: "relative",
                    display: "inline-block"
                  }}
                >
                  <img
                    src={current.signedEvidenceUrl}
                    alt={`Evidence sheet ${current.sourceFilename} row ${current.sheetRowIndex}`}
                    style={{ maxWidth: "100%", display: "block", userSelect: "none" }}
                    draggable={false}
                  />
                  {current.evidenceBbox && (
                    <div
                      aria-label={here("Highlighted source row region")}
                      style={{
                        position: "absolute",
                        left: `${current.evidenceBbox.x * 100}%`,
                        top: `${current.evidenceBbox.y * 100}%`,
                        width: `${current.evidenceBbox.width * 100}%`,
                        height: `${current.evidenceBbox.height * 100}%`,
                        border: "2px solid #f59e0b",
                        background: "rgba(245, 158, 11, 0.16)",
                        pointerEvents: "none"
                      }}
                    />
                  )}
                </div>
              ) : (
                <p style={{ color: "#e2e8f0", padding: "1.5rem" }}>
                  {here("Private evidence reference:")}{" "}<code>{current.privateStoragePath}</code>{" "}{here("(short-lived signed URL requested when connected).")}
                </p>
              )}
            </div>
            <small className="field-hint">
              {here("Shortcuts: J/K or Alt+Arrows (Prev/Next) · +/-/0 (Zoom/Reset) · Ctrl+Enter (Approve) · R (Reject)")}
            </small>
          </section>

          <section className="panel fc-portal-editor-pane" aria-label={here("Extracted fields and consensus triage")}>
            <div className="button-row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: "0.45rem", minHeight: "44px" }}>
                {canApprove && (
                  <input
                    type="checkbox"
                    aria-label={`Select row ${current.sheetRowIndex} for batch approval`}
                    checked={selectedRowIds.has(current.rowId)}
                    onChange={() => toggleRowSelected(current.rowId)}
                  />
                )}
                <strong>
                  {here("Row")}{" "}{clampedIndex + 1}/{filteredRows.length}
                  {current.reportedSerialNumber !== null ? ` · Serial #${current.reportedSerialNumber}` : ""}
                </strong>
              </label>
              <span>
                {here("Consensus:")}{" "}<strong>{Math.round(current.consensusConfidence * 100)}%</strong> · <code>{current.reviewStatus}</code>
              </span>
            </div>

            {currentCopilot && currentCopilot.reasons.length > 0 && (
              <div
                className="warning-message"
                role="status"
                style={{ marginTop: "0.5rem", padding: "0.5rem 0.65rem", borderRadius: "6px" }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: "0.35rem", fontWeight: 700 }}>
                  <Sparkles size={15} />{" "}{here("AI Exception Copilot (")}{currentCopilot.tier.replace(/_/g, " ")})
                </div>
                <ul style={{ margin: "0.25rem 0 0 1.1rem", padding: 0 }}>
                  {currentCopilot.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}

            {currentCopilot && currentCopilot.duplicateSuggestions.length > 0 && (
              <div className="error-message" role="alert" style={{ marginTop: "0.5rem", padding: "0.5rem 0.65rem", borderRadius: "6px" }}>
                <strong>{here("Smart Duplicate Intelligence (No Auto-Merge)")}</strong>
                <ul style={{ margin: "0.25rem 0 0 1.1rem", padding: 0 }}>
                  {currentCopilot.duplicateSuggestions.map((d) => (
                    <li key={`${d.matchedSupporterId}-${d.matchKind}`}>
                      [{d.severity === "blocking_exact_contact" ? here("BLOCKING") : here("ADVISORY")}] {d.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {current.missingBeforeRow && (
              <div className="warning-message" role="alert" style={{ marginTop: "0.5rem" }}>
                <AlertTriangle size={16} />{" "}{here("Serial gap detected prior to this row — inspect physical evidence for missed signature(s).")}
              </div>
            )}

            {current.conflictingFields.length > 0 && (
              <div className="warning-message" role="alert" style={{ marginTop: "0.5rem" }}>
                <ShieldAlert size={16} />{" "}{here("OCR engines disagreed on:")}{" "}<strong>{current.conflictingFields.join(", ")}</strong>{here(". Select the verified value below:")}
              </div>
            )}

            <div className="page-stack" style={{ marginTop: "0.75rem" }}>
              {EDITABLE_FIELDS.map(({ key, label, type }) => {
                const currentVal = current.extractedFields[key] ?? "";
                const candidates = current.candidateValues[key] ?? [];
                const conf = Math.round((current.fieldConfidences[key] ?? 0) * 100);
                const isConflict = current.conflictingFields.includes(key);
                const isMissing = current.missingFields.includes(key);

                return (
                  <div
                    key={key}
                    style={{
                      padding: "0.5rem",
                      borderRadius: "6px",
                      border: isConflict
                        ? "1px solid var(--vu-warning, #f59e0b)"
                        : isMissing
                          ? "1px dashed var(--vu-control, #94a3b8)"
                          : "1px solid var(--vu-divider, #e2e8f0)"
                    }}
                  >
                    <label style={{ display: "block", fontWeight: 600 }}>
                      {label} <small>({conf}{here("% conf)")}</small>
                      <input
                        type={type ?? "text"}
                        value={currentVal}
                        style={{ width: "100%", marginTop: "0.25rem", minHeight: "44px" }}
                        onChange={(event) => {
                          onUpdateRowFields(current.rowId, {
                            ...current.extractedFields,
                            [key]: event.target.value
                          });
                        }}
                      />
                    </label>
                    {candidates.length > 1 && (
                      <div className="button-row" style={{ marginTop: "0.35rem", flexWrap: "wrap" }}>
                        {candidates.map((cand) => (
                          <button
                            key={cand}
                            type="button"
                            className="secondary-button"
                            style={{ minHeight: "44px" }}
                            onClick={() => {
                              onUpdateRowFields(current.rowId, {
                                ...current.extractedFields,
                                [key]: cand
                              });
                            }}
                          >
                            {here("Use “")}{cand}”
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
              {/* A sheet may leave these out. They place the signature with the right representative. */}
              {PLACE_FIELDS.map((field) => <div key={field} style={{ padding: "0.5rem", borderRadius: "6px", border: "1px solid var(--vu-divider, #e2e8f0)" }}>
                <label style={{ display: "block", fontWeight: 600 }}>{placeLabel(field)}
                  {field === "languagePreference" ? <select value={current.extractedFields.languagePreference ?? ""} style={{ width: "100%", marginTop: "0.25rem", minHeight: "44px" }}
                    onChange={(event) => onUpdateRowFields(current.rowId, withPlace(current.extractedFields, field, event.target.value))}>
                    <option value="">–</option><option value="en">English</option><option value="hi" lang="hi">हिन्दी</option><option value="or" lang="or">ଓଡ଼ିଆ</option></select>
                    : <input value={current.extractedFields[field] ?? ""} maxLength={160} style={{ width: "100%", marginTop: "0.25rem", minHeight: "44px" }}
                      onChange={(event) => onUpdateRowFields(current.rowId, withPlace(current.extractedFields, field, event.target.value))} />}</label></div>)}
            </div>

            {canApprove && attestationsByRowId?.get(current.rowId) && (() => {
              const a = attestationsByRowId.get(current.rowId)!;
              return (
                <div role="note" className="field-hint" style={{ marginTop: "0.65rem", padding: "0.5rem 0.65rem", border: "1px solid currentColor", borderRadius: 8 }}>
                  <strong>{copy.collectorAttestedTitle}</strong>{" "}
                  {copy.collectorAttestedSummary
                    .replace("{paper}", a.paperConsentRecorded ? copy.yes : copy.no)
                    .replace("{sms}", a.smsConsent ? copy.yes : copy.no)
                    .replace("{whatsapp}", a.whatsappConsent ? copy.yes : copy.no)
                    .replace("{none}", a.noOngoingCommunications ? copy.yes : copy.no)}
                  {a.collectorNote ? <p style={{ margin: "0.25rem 0 0" }}>{copy.collectorNoteLabel}: {a.collectorNote}</p> : null}
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ minHeight: "44px", marginTop: "0.4rem" }}
                    onClick={() => {
                      setSmsConsent(a.smsConsent);
                      setWhatsappConsent(a.whatsappConsent);
                      setNoOngoing(a.noOngoingCommunications);
                    }}
                  >
                    {copy.applyCollectorAttestation}
                  </button>
                  <small style={{ display: "block" }}>{copy.attestationNotAuthoritative}</small>
                </div>
              );
            })()}
            {canApprove && (
              <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", minHeight: "44px", marginTop: "0.65rem" }}>
                <input
                  type="checkbox"
                  checked={paperConsentConfirmed}
                  onChange={(e) => setPaperConsentConfirmed(e.target.checked)}
                />
                <span>{copy.consentLabel}</span>
              </label>
            )}
            {canApprove && paperConsentConfirmed && (
              <fieldset style={{ border: 0, padding: 0, margin: "0.25rem 0 0" }}>
                <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", minHeight: "44px" }}>
                  <input type="checkbox" checked={smsConsent && !noOngoing} disabled={noOngoing} onChange={(e) => setSmsConsent(e.target.checked)} />
                  <span>{copy.smsConsentLabel}</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", minHeight: "44px" }}>
                  <input type="checkbox" checked={whatsappConsent && !noOngoing} disabled={noOngoing} onChange={(e) => setWhatsappConsent(e.target.checked)} />
                  <span>{copy.whatsappConsentLabel}</span>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", minHeight: "44px" }}>
                  <input type="checkbox" checked={noOngoing} onChange={(e) => setNoOngoing(e.target.checked)} />
                  <span>{copy.noCommunicationsLabel}</span>
                </label>
              </fieldset>
            )}

            <div className="button-row fc-portal-sticky-actions" style={{ marginTop: "0.75rem", justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
              <div className="button-row">
                <button
                  type="button"
                  className="secondary-button"
                  style={{ minHeight: "44px" }}
                  disabled={clampedIndex === 0}
                  onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                >
                  <ChevronLeft size={16} />{" "}{here("Prev")}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  style={{ minHeight: "44px" }}
                  disabled={clampedIndex >= filteredRows.length - 1}
                  onClick={() => setActiveIndex((i) => Math.min(filteredRows.length - 1, i + 1))}
                >
                  {here("Next")}{" "}<ChevronRight size={16} />
                </button>
              </div>

              {canApprove ? (
                <div className="button-row" style={{ flexWrap: "wrap", gap: "0.45rem" }}>
                  <input
                    ref={rejectInputRef}
                    aria-label={here("Rejection reason")}
                    placeholder={here("Reject reason (if invalid)")}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    style={{ minHeight: "44px" }}
                  />
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ minHeight: "44px" }}
                    disabled={busy || !rejectReason.trim()}
                    onClick={() => onRejectRow?.(current, rejectReason.trim())}
                  >
                    {copy.rejectAction}
                  </button>
                  {onResumeRow && current.followup && (
                    <p role="status" className="field-hint">
                      {current.followup.reasons.map((r) => parkReasonText(r as ParkReason, copy)).join(", ")}
                      {current.followup.note ? ` — ${current.followup.note}` : ""}
                    </p>
                  )}
                  {onResumeRow && (
                    <button type="button" className="secondary-button" style={{ minHeight: "44px" }} disabled={busy}
                      onClick={() => void onResumeRow(current)}>
                      {copy.resumeAction}
                    </button>
                  )}
                  {onParkRow && !onResumeRow && (
                    <>
                      <label className="sr-only" htmlFor="fc-park-reason">{copy.parkReasonLabel}</label>
                      <select id="fc-park-reason" value={parkReason} onChange={(e) => setParkReason(e.target.value as ParkReason)} style={{ minHeight: "44px" }}>
                        {PARK_REASONS.map((r) => <option key={r} value={r}>{parkReasonText(r, copy)}</option>)}
                      </select>
                      <button type="button" className="secondary-button" style={{ minHeight: "44px" }} disabled={busy}
                        onClick={() => void onParkRow(current, [parkReason])}>
                        {copy.parkAction}
                      </button>
                    </>
                  )}
                  {(current.reviewStatus === "rejected" || current.reviewStatus === "failed") && onCorrectAndRequeueRow && (
                    <button
                      type="button"
                      className="secondary-button"
                      style={{ minHeight: "44px" }}
                      disabled={busy}
                      onClick={() => void onCorrectAndRequeueRow(current)}
                    >
                      <RotateCcw size={16} /> {copy.requeueAction}
                    </button>
                  )}
                  <button
                    type="button"
                    className="primary-button"
                    style={{ minHeight: "44px" }}
                    disabled={busy || !paperConsentConfirmed}
                    onClick={() => void onApproveRow?.(current, paperConsentConfirmed, channels)}
                  >
                    <CheckCircle2 size={16} /> {copy.approveAction}
                  </button>
                </div>
              ) : (
                <span className="field-hint">{copy.roleBoundaryNotice}</span>
              )}
            </div>
          </section>
        </div>
      )}

      {hasMore && (
        <div className="button-row" style={{ marginTop: "0.75rem", justifyContent: "center" }}>
          <button type="button" className="secondary-button" style={{ minHeight: "44px" }} disabled={busy} onClick={onLoadMore}>
            {here("Load next paginated review slice")}
          </button>
        </div>
      )}
    </div>
  );
}
