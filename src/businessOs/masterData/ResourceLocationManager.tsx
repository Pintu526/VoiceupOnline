import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AlertCircle, MapPin, Plus, RefreshCw, Search, ShieldCheck, Trash2 } from "lucide-react";
import type { Campaign } from "../../types";
import {
  addCampaignLocation,
  beginCampaignLocationLargeImport,
  CampaignLocationApiError,
  commitCampaignLocationImport,
  commitCampaignLocationImportChunk,
  deactivateCampaignLocation,
  getCurrentWorkspaceId,
  readCampaignLocationImportErrors,
  readCampaignLocationLargeImport,
  readCampaignLocationSummary,
  readCampaignLocations,
  validateCampaignLocationImport,
  validateCampaignLocationImportChunk,
  type CampaignLocationImport,
  type CampaignLocationPath,
  type CampaignLocationRecord,
  type CampaignLocationScope,
  type CampaignLocationSummary
} from "../../backend";
import { Field } from "../../ui/Field";
import { here } from "../../i18n/phrases";
import {
  downloadResourceLocationCsv,
  isLegacyImportLimits,
  parseResourceLocationCsvAuto,
  resourceLocationErrorsCsv,
  resourceLocationLargeImportErrorsCsv,
  resourceLocationTemplateCsv,
  toResourceLocationErrorCsvRows,
  type ResourceLocationCsvRow
} from "./resourceLocationCsv";

import type { CampaignLocationLargeImportIssueRow } from "../bulkImport/bridges/campaignLocationLargeImport/contracts";

type LargeImportView = {
  totalRows: number;
  totalChunks: number;
  chunkSize: number;
  importableRows: number;
  skippedDuplicateRows: number;
  skippedProtectedRows: number;
  validationFailedRows: number;
  currentChunk: number;
  processed: number;
  remaining: number;
  imported: number;
  skipped: number;
  failed: number;
  issueRows: CampaignLocationLargeImportIssueRow[];
};

type ImportMode = "legacy" | "large";

type ShadowImportDiagnostic =
  | { status: "shadow_failed" }
  | {
      status: "match" | "mismatch";
      totalRows: number;
      matchedRows: number;
      mismatchedRows: number;
      missingLegacyRows: number;
      missingBusinessOsRows: number;
      notComparedFields: string[];
      mismatchPreview: Array<{ rowNumber: number; mismatchFields: string[] }>;
    };

function createLargeImportApi(scope: CampaignLocationScope) {
  return {
    beginLargeImport: (input: { idempotencyKey: string; contentHash: string; totalRows: number; chunkSize: number; totalChunks: number }) =>
      beginCampaignLocationLargeImport(scope, input.idempotencyKey, input.contentHash, input.totalRows, input.chunkSize, input.totalChunks),
    validateImportChunk: (input: { importId: string; chunkIndex: number; idempotencyKey: string; contentHash: string; rows: Array<ResourceLocationCsvRow & { rowNumber: number }> }) =>
      validateCampaignLocationImportChunk(scope, input.importId, input.chunkIndex, input.idempotencyKey, input.contentHash, input.rows),
    commitImportChunk: (input: { importId: string; chunkIndex: number; idempotencyKey: string; contentHash: string }) =>
      commitCampaignLocationImportChunk(scope, input.importId, input.chunkIndex, input.idempotencyKey, input.contentHash),
    readImportErrors: async (input: { importId: string }) => {
      const result = await readCampaignLocationImportErrors(scope, input.importId);
      return { rows: result.rows.map((row) => ({ ...row })) };
    }
  };
}

type CampaignLocationTextField = Exclude<keyof CampaignLocationPath, "locationReference">;

const fields: CampaignLocationTextField[] = [
  "country", "state", "district", "block", "panchayat", "village", "postalCode"
];

const errorMessages: Record<string, string> = {
  unauthorized: "Your session has expired. Sign in again to continue.",
  forbidden: "You do not have permission to manage locations for this campaign.",
  assignment_mismatch: "Your Campaign Admin assignment could not be verified for this campaign.",
  campaign_not_found: "This assigned campaign could not be found.",
  campaign_archived: "Locations cannot be changed because this campaign is archived.",
  invalid_parent: "Add or reactivate the required parent location before adding this location.",
  validation_failed: "Review the location details and try again.",
  duplicate: "This custom location is already active.",
  master_value_protected: "Verified master geography cannot be added as a campaign custom location.",
  conflict: "This location changed elsewhere. Refresh and try again.",
  idempotency_conflict: "This request was already used with different location details. Refresh and try again.",
  master_catalog_unavailable: "Verified geography is temporarily unavailable. No changes were made.",
  server_error: "Location management is temporarily unavailable. Please try again."
};

function messageFor(error: unknown) {
  const code = error instanceof CampaignLocationApiError ? error.code : "server_error";
  return errorMessages[code] ?? errorMessages.server_error;
}

function pathLabel(path: CampaignLocationPath) {
  return fields.slice(0, -1).map((field) => path[field]).filter(Boolean).join(" → ");
}

function emptyPath(): CampaignLocationPath {
  return { country: "India" };
}

function idempotencyKey() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `location-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isIndiaPinValid(path: CampaignLocationPath) {
  return path.country.trim().toLowerCase() !== "india" || !path.postalCode || /^\d{6}$/.test(path.postalCode);
}

interface ResourceLocationManagerProps {
  campaign: Campaign;
  onLocationsChanged?: () => void;
  /** The list of places cannot be read: the page around says so once, this part waits. */
  unavailable?: boolean;
}

const locationPageSize = 50;

export function ResourceLocationManager({ campaign, onLocationsChanged, unavailable = false }: ResourceLocationManagerProps) {
  const scope = useMemo<CampaignLocationScope>(() => ({
    workspaceId: getCurrentWorkspaceId(),
    campaignId: campaign.id,
    campaignSlug: campaign.slug
  }), [campaign.id, campaign.slug]);
  const [locations, setLocations] = useState<CampaignLocationRecord[]>([]);
  const [locationTotal, setLocationTotal] = useState(0);
  const [pageOffset, setPageOffset] = useState(0);
  const [summary, setSummary] = useState<CampaignLocationSummary | null>(null);
  const [configurationVersion, setConfigurationVersion] = useState(0);
  const [form, setForm] = useState<CampaignLocationPath>(emptyPath);
  const [search, setSearch] = useState("");
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [locationsLoading, setLocationsLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [pendingDeactivate, setPendingDeactivate] = useState<CampaignLocationRecord | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importState, setImportState] = useState<"idle" | "parsing" | "validation errors" | "ready" | "importing" | "completed" | "failed">("idle");
  const [importResult, setImportResult] = useState<CampaignLocationImport | null>(null);
  const [importKey, setImportKey] = useState("");
  const [importHash, setImportHash] = useState("");
  const [importMode, setImportMode] = useState<ImportMode>("legacy");
  const [largeImportView, setLargeImportView] = useState<LargeImportView | null>(null);
  const [largeImportSessionId, setLargeImportSessionId] = useState("");
  const [shadowDiagnostic, setShadowDiagnostic] = useState<ShadowImportDiagnostic | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "manual" | "import" | "active" | "inactive">("overview");
  const summaryRequestSequence = useRef(0);
  const locationsRequestSequence = useRef(0);

  const refreshSummary = async () => {
    const sequence = ++summaryRequestSequence.current;
    setSummaryLoading(true);
    setError("");
    try {
      const result = await readCampaignLocationSummary(scope);
      if (sequence !== summaryRequestSequence.current) return;
      setSummary(result);
      setConfigurationVersion(result.configurationVersion);
    } catch (reason) {
      if (sequence !== summaryRequestSequence.current) return;
      setError(messageFor(reason));
    } finally {
      if (sequence === summaryRequestSequence.current) setSummaryLoading(false);
    }
  };

  const refreshLocationsPage = async (offset = pageOffset) => {
    if (activeTab !== "active" && activeTab !== "inactive") return;
    const sequence = ++locationsRequestSequence.current;
    setLocationsLoading(true);
    setError("");
    try {
      const result = await readCampaignLocations(scope, {
        active: activeTab === "active",
        limit: locationPageSize,
        offset
      });
      if (sequence !== locationsRequestSequence.current) return;
      setLocations(result.locations);
      setLocationTotal(result.total);
      setConfigurationVersion(result.configurationVersion);
      setStatus("");
    } catch (reason) {
      if (sequence !== locationsRequestSequence.current) return;
      setError(messageFor(reason));
      setLocations([]);
      setLocationTotal(0);
    } finally {
      if (sequence === locationsRequestSequence.current) setLocationsLoading(false);
    }
  };

  useEffect(() => {
    setError("");
    void refreshSummary();
    return () => {
      summaryRequestSequence.current += 1;
    };
  }, [scope.workspaceId, scope.campaignId, scope.campaignSlug]);

  useEffect(() => {
    if (activeTab !== "active" && activeTab !== "inactive") return undefined;
    void refreshLocationsPage(pageOffset);
    return () => {
      locationsRequestSequence.current += 1;
    };
  }, [scope.workspaceId, scope.campaignId, scope.campaignSlug, activeTab, pageOffset]);

  const visibleLocations = useMemo(() => {
    const term = search.trim().toLowerCase();
    return locations.filter((location) => !term || pathLabel(location).toLowerCase().includes(term));
  }, [locations, search]);

  const update = (field: CampaignLocationTextField, value: string) => {
    setForm((current) => ({ ...current, [field]: value.slice(0, 120) }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const cleaned = Object.fromEntries(
      Object.entries(form).map(([key, value]) => [key, value?.trim() || undefined])
    ) as CampaignLocationPath;
    const hierarchy = ["country", "state", "district", "block", "panchayat", "village"] as const;
    const firstEmpty = hierarchy.findIndex((key) => !cleaned[key]);
    if (!cleaned.country || (firstEmpty >= 0 && hierarchy.slice(firstEmpty + 1).some((key) => cleaned[key]))) {
      setError("Each location level needs its parent level.");
      return;
    }
    if (!isIndiaPinValid(cleaned)) {
      setError("Enter a six-digit India PIN, or leave it blank.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const result = await addCampaignLocation(scope, cleaned, idempotencyKey());
      setConfigurationVersion(result.configurationVersion);
      setStatus(result.result === "duplicate" ? "The location is already active." : "Custom location saved.");
      setForm(emptyPath());
      await refreshSummary();
      onLocationsChanged?.();
    } catch (reason) {
      setError(messageFor(reason));
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDeactivate = async () => {
    if (!pendingDeactivate) return;
    setSubmitting(true);
    setError("");
    try {
      const result = await deactivateCampaignLocation(scope, pendingDeactivate.id, pendingDeactivate.version);
      setConfigurationVersion(result.configurationVersion);
      setPendingDeactivate(null);
      setStatus("Custom location deactivated.");
      await Promise.all([refreshSummary(), refreshLocationsPage(pageOffset)]);
      onLocationsChanged?.();
    } catch (reason) {
      setError(messageFor(reason));
    } finally {
      setSubmitting(false);
    }
  };

  const validateImport = async () => {
    if (!importFile) return;
    setImportState("parsing");
    setError("");
    setLargeImportView(null);
    setLargeImportSessionId("");
    const csvText = await importFile.text();
    const parsed = parseResourceLocationCsvAuto(csvText, importFile.size);
    if (!parsed.ok) {
      setImportState("failed");
      setError(errorMessages[parsed.code] ?? "The CSV file could not be validated.");
      return;
    }
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parsed.contentHashInput));
    const hash = Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const key = idempotencyKey();
    const useLegacy = isLegacyImportLimits(parsed.rows.length, importFile.size);
    setImportMode(useLegacy ? "legacy" : "large");

    if (!useLegacy) {
      try {
        const largeImportModule = await import(
          "../bulkImport/bridges/campaignLocationLargeImport/index"
        );
        const session = await largeImportModule.validateLargeCampaignLocationImport(
          parsed.rows,
          createLargeImportApi(scope),
          key,
          hash,
          (progress: { currentChunk: number; totalChunks: number; processed: number; remaining: number; imported: number; skipped: number; failed: number }) => {
            setLargeImportView((current) => ({
              totalRows: parsed.rows.length,
              totalChunks: progress.totalChunks,
              chunkSize: largeImportModule.campaignLocationLargeImportChunkSize,
              importableRows: current?.importableRows ?? 0,
              skippedDuplicateRows: current?.skippedDuplicateRows ?? 0,
              skippedProtectedRows: current?.skippedProtectedRows ?? 0,
              validationFailedRows: current?.validationFailedRows ?? 0,
              currentChunk: progress.currentChunk,
              processed: progress.processed,
              remaining: progress.remaining,
              imported: progress.imported,
              skipped: progress.skipped,
              failed: progress.failed,
              issueRows: current?.issueRows ?? []
            }));
          }
        );
        const authoritative = await readCampaignLocationLargeImport(scope, session.importId);
        session.summary.ready = !session.summary.blockingFailure && authoritative.status === "ready" && authoritative.validRows > 0;
        session.summary.importableRows = authoritative.validRows;
        session.summary.validationFailedRows = authoritative.invalidRows;
        session.summary.skippedDuplicateRows = authoritative.duplicateInFileRows + authoritative.existingRows;
        session.summary.skippedProtectedRows = authoritative.masterConflictRows;
        setLargeImportSessionId(session.importId);
        setImportKey(key);
        setImportHash(hash);
        setLargeImportView({
          totalRows: session.summary.totalRows,
          totalChunks: session.summary.totalChunks,
          chunkSize: session.summary.chunkSize,
          importableRows: session.summary.importableRows,
          skippedDuplicateRows: session.summary.skippedDuplicateRows,
          skippedProtectedRows: session.summary.skippedProtectedRows,
          validationFailedRows: session.summary.validationFailedRows,
          currentChunk: session.summary.totalChunks,
          processed: session.progress.processed,
          remaining: session.progress.remaining,
          imported: session.progress.imported,
          skipped: session.progress.skipped,
          failed: session.progress.failed,
          issueRows: session.issueRows
        });
        setImportResult(null);
        setImportState(session.summary.ready ? "ready" : "validation errors");
        try {
          const shadowModule = await import(
            "../bulkImport/bridges/campaignLocationShadow/index"
          );
          const shadowResult = await shadowModule.runCampaignLocationShadow(parsed.rows);
          setShadowDiagnostic(shadowModule.summarizeCampaignLocationShadow(shadowResult));
        } catch {
          setShadowDiagnostic(null);
        }
      } catch (reason) {
        setImportState("failed");
        setError(messageFor(reason));
      }
      return;
    }

    try {
      const result = await validateCampaignLocationImport(scope, parsed.rows, key, hash);
      try {
        const shadowModule = await import(
          "../bulkImport/bridges/campaignLocationShadow/index"
        );
        const shadowResult = await shadowModule.runCampaignLocationShadow(parsed.rows, result.rows.map((row) => ({ ...row, state: row.state ?? "", district: row.district ?? "", block: row.block ?? "", panchayat: row.panchayat ?? "", village: row.village ?? "", postalCode: row.postalCode ?? "" })));
        setShadowDiagnostic(shadowModule.summarizeCampaignLocationShadow(shadowResult));
      } catch {
        setShadowDiagnostic(null);
      }
      setImportResult(result);
      setImportKey(key);
      setImportHash(hash);
      setImportState(result.status === "ready" ? "ready" : "validation errors");
    } catch (reason) {
      setImportState("failed");
      setError(messageFor(reason));
    }
  };

  const commitImport = async () => {
    if (importState !== "ready" || !importKey || !importHash) return;
    if (importMode === "large") {
      if (!importFile || !largeImportSessionId) return;
      setImportState("importing");
      try {
        const parsed = parseResourceLocationCsvAuto(await importFile.text(), importFile.size);
        if (!parsed.ok) throw new CampaignLocationApiError("validation_failed");
        const largeImportModule = await import(
          "../bulkImport/bridges/campaignLocationLargeImport/index"
        );
        const result = await largeImportModule.commitLargeCampaignLocationImport(
          parsed.rows,
          {
            importId: largeImportSessionId,
            contentHash: importHash,
            idempotencyKey: importKey,
            summary: {
              totalRows: largeImportView?.totalRows ?? parsed.rows.length,
              totalChunks: largeImportView?.totalChunks ?? 0,
              chunkSize: largeImportView?.chunkSize ?? largeImportModule.campaignLocationLargeImportChunkSize,
              importableRows: largeImportView?.importableRows ?? 0,
              skippedDuplicateRows: largeImportView?.skippedDuplicateRows ?? 0,
              skippedProtectedRows: largeImportView?.skippedProtectedRows ?? 0,
              validationFailedRows: largeImportView?.validationFailedRows ?? 0,
              persistenceFailedRows: 0,
              ready: importState === "ready",
              blockingFailure: false
            },
            progress: {
              total: parsed.rows.length,
              validated: parsed.rows.length,
              processed: 0,
              imported: 0,
              skipped: largeImportView?.skipped ?? 0,
              failed: largeImportView?.failed ?? 0,
              remaining: parsed.rows.length
            },
            issueRows: largeImportView?.issueRows ?? []
          },
          createLargeImportApi(scope),
          (progress: { currentChunk: number; totalChunks: number; processed: number; remaining: number; imported: number; skipped: number; failed: number }) => {
            setLargeImportView((current) => current ? {
              ...current,
              currentChunk: progress.currentChunk,
              processed: progress.processed,
              remaining: progress.remaining,
              imported: progress.imported,
              skipped: progress.skipped,
              failed: progress.failed
            } : current);
          }
        );
        const authoritative = await readCampaignLocationLargeImport(scope, largeImportSessionId);
        if (authoritative.status !== "completed" || authoritative.completedChunks !== authoritative.totalChunks || authoritative.failedRows !== 0) {
          throw new Error("large_import_not_completed");
        }
        setConfigurationVersion(authoritative.configurationVersion ?? result.configurationVersion);
        setLargeImportView((current) => current ? { ...current, issueRows: result.issueRows, imported: authoritative.importedRows, processed: authoritative.totalRows, remaining: 0, failed: authoritative.failedRows, skipped: authoritative.skippedRows } : current);
        setImportState("completed");
        setStatus("CSV import completed.");
        await refreshSummary();
        onLocationsChanged?.();
      } catch (reason) {
        setImportState("failed");
        setError("Import completion could not be confirmed. Some chunks may already be saved. Review the server state before retrying.");
      }
      return;
    }
    if (!importResult) return;
    setImportState("importing");
    try {
      const result = await commitCampaignLocationImport(scope, importResult.importId, importKey, importHash);
      setConfigurationVersion(result.configurationVersion);
      setImportState("completed");
      setStatus("CSV import completed.");
      await refreshSummary();
      onLocationsChanged?.();
    } catch (reason) {
      setImportState("failed");
      setError(messageFor(reason));
    }
  };

  const selectTab = (tab: typeof activeTab) => {
    if (tab === "active" || tab === "inactive") setPageOffset(0);
    setActiveTab(tab);
  };

  return (
    <section className="wide" hidden={unavailable}><details className="v-how"><summary>{here("Places you add yourself")}</summary>
      <p className="helper-text">{here("A lane or a village that is missing from the official list. It counts for this campaign only.")}</p>

      <div className="button-row" role="tablist" aria-label={here("Location management sections")}>
        {([
          ["overview", "Overview"],
          ["manual", "Manual Add"],
          ["import", "Bulk Import"],
          ["active", "Active Locations"],
          ["inactive", "Inactive Locations"]
        ] as const).map(([tab, label]) => (
          <button
            aria-controls={`location-tab-${tab}`}
            aria-selected={activeTab === tab}
            className={activeTab === tab ? "primary-button" : "secondary-button"}
            id={`location-tab-button-${tab}`}
            key={tab}
            onClick={() => selectTab(tab)}
            role="tab"
            type="button"
          >
            {here(label)}
          </button>
        ))}
      </div>

      {activeTab === "overview" && (
        <section aria-labelledby="location-tab-button-overview" id="location-tab-overview" role="tabpanel">
          <div className="button-row">
            <span className="status-pill"><ShieldCheck size={15} /> {here("Version")} {configurationVersion}</span>
            <button className="secondary-button" type="button" onClick={() => void refreshSummary()} disabled={summaryLoading}>
              <RefreshCw size={16} /> {here("Refresh")}
            </button>
          </div>
          {summaryLoading && <p className="helper-text" role="status">{here("Loading summary…")}</p>}
          <div className="metric-grid" aria-label={here("Location configuration summary")}>
            <div className="metric-card"><span>{here("Active custom")}</span><strong>{summary?.active ?? 0}</strong></div>
            <div className="metric-card"><span>{here("Inactive custom")}</span><strong>{summary?.inactive ?? 0}</strong></div>
            <div className="metric-card"><span>{here("Levels represented")}</span><strong>{summary?.levelsRepresented ?? 0}</strong></div>
          </div>
          <section className="wide authority-picker-panel" aria-label={here("Campaign Locations")}>
            <span className="eyebrow">{here("Campaign Locations")}</span>
            <div className="metric-grid">
              <div className="metric-card"><span>{here("States")}</span><strong>{summary?.coverage.states ?? 0}</strong></div>
              <div className="metric-card"><span>{here("Districts")}</span><strong>{summary?.coverage.districts ?? 0}</strong></div>
              <div className="metric-card"><span>{here("Blocks")}</span><strong>{summary?.coverage.blocks ?? 0}</strong></div>
              <div className="metric-card"><span>{here("Panchayats")}</span><strong>{summary?.coverage.panchayats ?? 0}</strong></div>
              <div className="metric-card"><span>{here("Villages")}</span><strong>{summary?.coverage.villages ?? 0}</strong></div>
              <div className="metric-card"><span>{here("PINs")}</span><strong>{summary?.coverage.pins ?? 0}</strong></div>
            </div>
          </section>
        </section>
      )}

      <p className="helper-text" aria-live="polite">{here(status)}</p>
      {error && <p className="error-message" role="alert"><AlertCircle size={16} /> {here(error)}</p>}

      {activeTab === "import" && (
        <section aria-labelledby="location-tab-button-import" id="location-tab-import" role="tabpanel">
          <div className="wide authority-picker-panel">
            <div className="authority-intelligence-header">
              <div><span className="eyebrow">{here("Bulk import")}</span><h4>{here("Campaign location CSV")}</h4><p className="helper-text">{here("Validate before import. Existing active locations are not changed.")}</p></div>
              <button className="secondary-button" type="button" onClick={() => downloadResourceLocationCsv("campaign-location-template-v1.csv", resourceLocationTemplateCsv())}>{here("Download Template")}</button>
            </div>
            <div className="button-row">
              <input aria-label={here("Campaign location CSV file")} type="file" disabled={importState === "parsing" || importState === "importing"} accept=".csv,text/csv" onChange={(event) => { setImportFile(event.target.files?.[0] ?? null); setImportResult(null); setLargeImportView(null); setLargeImportSessionId(""); setImportMode("legacy"); setShadowDiagnostic(null); setImportState("idle"); }} />
              <button className="secondary-button" type="button" disabled={!importFile || importState === "parsing" || importState === "importing"} onClick={() => void validateImport()}>
                {importState === "parsing" ? here("Validating…") : here("Validate CSV")}
              </button>
              {importFile && <span className="helper-text">{importFile.name} · {(importFile.size / 1024).toFixed(1)} KB</span>}
            </div>
            {(importResult || largeImportView) && <>
              <div className="metric-grid">
                {importMode === "large" && largeImportView ? <>
                  <div className="metric-card"><span>{here("Rows")}</span><strong>{largeImportView.totalRows}</strong></div>
                  <div className="metric-card"><span>{here("Ready")}</span><strong>{largeImportView.importableRows}</strong></div>
                  <div className="metric-card"><span>{here("Skipped")}</span><strong>{largeImportView.skippedDuplicateRows + largeImportView.skippedProtectedRows}</strong></div>
                  <div className="metric-card"><span>{here("Errors")}</span><strong>{largeImportView.validationFailedRows}</strong></div>
                  <div className="metric-card"><span>{here("Chunk")}</span><strong>{largeImportView.currentChunk}/{largeImportView.totalChunks}</strong></div>
                </> : importResult ? <>
                  <div className="metric-card"><span>{here("Rows")}</span><strong>{importResult.totalRows}</strong></div>
                  <div className="metric-card"><span>{here("Ready")}</span><strong>{importResult.validRows}</strong></div>
                  <div className="metric-card"><span>{here("Errors")}</span><strong>{importResult.invalidRows}</strong></div>
                </> : null}
              </div>
              {importMode === "large" && largeImportView && (
                <p className="helper-text">
                  {here("Processed")} {largeImportView.processed} · {here("Remaining")} {largeImportView.remaining} · {here("Imported")} {largeImportView.imported} · {here("Failed")} {largeImportView.failed}
                </p>
              )}
              {importMode === "legacy" && importResult && importResult.invalidRows > 0 && (
                <button className="secondary-button" type="button" onClick={() => downloadResourceLocationCsv("campaign-location-import-errors.csv", resourceLocationErrorsCsv(toResourceLocationErrorCsvRows(importResult.rows.filter((row) => row.errorCode))))}>{here("Download Errors CSV")}</button>
              )}
              {importMode === "large" && largeImportView && largeImportView.issueRows.length > 0 && (
                <button className="secondary-button" type="button" onClick={() => downloadResourceLocationCsv("campaign-location-import-errors.csv", resourceLocationLargeImportErrorsCsv(largeImportView.issueRows))}>{here("Download Errors CSV")}</button>
              )}
              {importState === "ready" && <button className="primary-button" type="button" onClick={() => void commitImport()} disabled={submitting}>{here("Confirm Import")}</button>}
              {import.meta.env.DEV && shadowDiagnostic && (
                shadowDiagnostic.status === "shadow_failed" ? (
                  <details className="helper-text">
                    <summary>Shadow import comparison (dev only): unavailable</summary>
                    <p>Shadow comparison failed open. Legacy validation remains authoritative.</p>
                  </details>
                ) : (
                  <details className="helper-text">
                    <summary>Shadow import comparison (dev only): {shadowDiagnostic.status}</summary>
                    <p>
                      Total {shadowDiagnostic.totalRows} · Matched {shadowDiagnostic.matchedRows} · Mismatched {shadowDiagnostic.mismatchedRows}
                      · Missing legacy {shadowDiagnostic.missingLegacyRows} · Missing Business OS {shadowDiagnostic.missingBusinessOsRows}
                    </p>
                    <p>Not compared: {shadowDiagnostic.notComparedFields.join(", ")}</p>
                    {shadowDiagnostic.mismatchPreview.length > 0 && (
                      <ul>
                        {shadowDiagnostic.mismatchPreview.map((entry) => (
                          <li key={entry.rowNumber}>
                            Row {entry.rowNumber}: {entry.mismatchFields.join(", ")}
                          </li>
                        ))}
                      </ul>
                    )}
                  </details>
                )
              )}
              <p className="helper-text" aria-live="polite">{here("Import status:")} {here(importState)}</p>
            </>}
          </div>
        </section>
      )}

      {activeTab === "manual" && (
        <section aria-labelledby="location-tab-button-manual" id="location-tab-manual" role="tabpanel">
          <form className="wide" onSubmit={submit}>
            <div className="authority-intelligence-header">
              <div><span className="eyebrow">{here("Manual custom location")}</span><h4>{here("Add a campaign location")}</h4></div>
              <button className="primary-button" type="submit" disabled={submitting}>
                <Plus size={16} /> {submitting ? here("Saving…") : here("Add custom location")}
              </button>
            </div>
            <div className="form-grid">
              <Field label={here("Country")}><input aria-label={here("Country")} value={form.country} onChange={(event) => update("country", event.target.value)} required /></Field>
              <Field label={here("State")}><input aria-label={here("State")} value={form.state ?? ""} onChange={(event) => update("state", event.target.value)} /></Field>
              <Field label={here("District")}><input aria-label={here("District")} value={form.district ?? ""} onChange={(event) => update("district", event.target.value)} /></Field>
              <Field label={here("Block / ULB")}><input aria-label={here("Block or ULB")} value={form.block ?? ""} onChange={(event) => update("block", event.target.value)} /></Field>
              <Field label={here("Panchayat / Ward")}><input aria-label={here("Panchayat or Ward")} value={form.panchayat ?? ""} onChange={(event) => update("panchayat", event.target.value)} /></Field>
              <Field label={here("Village / Locality")}><input aria-label={here("Village or Locality")} value={form.village ?? ""} onChange={(event) => update("village", event.target.value)} /></Field>
              <Field label={here("Postal / PIN")}><input aria-label={here("Postal or PIN")} inputMode="numeric" value={form.postalCode ?? ""} onChange={(event) => update("postalCode", event.target.value)} /></Field>
            </div>
            <p className="helper-text"><MapPin size={15} /> {here("Path preview:")} {pathLabel(form) || here("Choose a country")}</p>
          </form>
        </section>
      )}

      {(activeTab === "active" || activeTab === "inactive") && (
        <section aria-labelledby={`location-tab-button-${activeTab}`} id={`location-tab-${activeTab}`} role="tabpanel">
          <div className="wide authority-picker-panel">
            <div className="authority-picker-toolbar">
              <Field label={here("Search this page")}>
                <div className="input-with-icon"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={here("Search custom locations")} /></div>
              </Field>
            </div>
            {locationsLoading ? <p className="helper-text" role="status">{here("Loading locations…")}</p> : visibleLocations.length === 0 ? (
              <p className="helper-text">{here("No {activeTab} custom locations match this page.").replace("{activeTab}", here(activeTab))}</p>
            ) : (
              <div className="campaign-link-list">
                {visibleLocations.map((location) => (
                  <article className="campaign-link-row" key={location.id}>
                    <div>
                      <strong>{pathLabel(location)}</strong>
                      <small>{location.postalCode ? `PIN ${location.postalCode} · ` : ""}{location.leafLevel} · {location.source === "campaign_import" ? here("Imported custom") : here("Campaign custom")}</small>
                    </div>
                    <div className="button-row">
                      <span className="status-pill">{location.active ? here("Active") : here("Inactive")}</span>
                      {location.active && <button className="secondary-button" type="button" onClick={() => setPendingDeactivate(location)}><Trash2 size={15} /> {here("Deactivate")}</button>}
                    </div>
                  </article>
                ))}
              </div>
            )}
            <div className="button-row" aria-label={`${activeTab} location pages`}>
              <button
                className="secondary-button"
                type="button"
                disabled={locationsLoading || pageOffset === 0}
                onClick={() => setPageOffset((offset) => Math.max(0, offset - locationPageSize))}
              >
                {here("Previous")}
              </button>
              <span className="helper-text">
                {locationTotal === 0 ? `0` : `${pageOffset + 1}–${Math.min(pageOffset + locations.length, locationTotal)} of ${locationTotal}`}
              </span>
              <button
                className="secondary-button"
                type="button"
                disabled={locationsLoading || pageOffset + locations.length >= locationTotal}
                onClick={() => setPageOffset((offset) => offset + locationPageSize)}
              >
                {here("Next")}
              </button>
              <button className="secondary-button" type="button" disabled={locationsLoading} onClick={() => void refreshLocationsPage(pageOffset)}>
                <RefreshCw size={15} /> {here("Refresh page")}
              </button>
            </div>
          </div>
        </section>
      )}

      {pendingDeactivate && (
        <div className="modal-backdrop" role="presentation">
          <section className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="deactivate-location-title">
            <h3 id="deactivate-location-title">{here("Deactivate custom location?")}</h3>
            <p>{pathLabel(pendingDeactivate)}</p>
            <p className="helper-text">{here("Existing supporter records are unchanged. Active custom children must be deactivated first.")}</p>
            <div className="button-row">
              <button className="secondary-button" type="button" onClick={() => setPendingDeactivate(null)} disabled={submitting}>{here("Cancel")}</button>
              <button className="primary-button" type="button" onClick={() => void confirmDeactivate()} disabled={submitting}>
                {submitting ? here("Deactivating…") : here("Deactivate")}
              </button>
            </div>
          </section>
        </div>
      )}
    </details></section>
  );
}
