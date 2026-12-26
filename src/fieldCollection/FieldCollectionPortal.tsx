import { here, tell } from "../i18n/phrases";
import { BatchLocationSave } from "./BatchLocationSave";
import { batchManifest, writeSnapshot } from "./profileRecovery";
import { SourceReview } from "./SourceReview";
import { ManualRecovery, manualSlot } from "./ManualRecovery";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Camera,
  CheckCircle2,
  ClipboardEdit,
  FileCheck2,
  FolderKanban,
  Globe2,
  Moon,
  RefreshCw,
  Send,
  ShieldAlert,
  Sun,
  Upload
} from "lucide-react";
import { DocumentCamera } from "../documentCamera/DocumentCamera.tsx";
import { SessionCollectionGeography } from "./SessionCollectionGeography";
import { PreparedDocumentsPanel } from "./PreparedDocumentsPanel";
import { DocumentArchivePanel } from "./DocumentArchivePanel";
import { geographyBatchKey, type CollectionGeography } from "./collectionGeography";
import {
  analyzeDocumentImageQuality,
  generateOcrImageVariants,
  resolveConfiguredOcrProviderChain,
  reconcileOcrRowCandidates,
  type OcrPassResultInput
} from "../documentIntelligence/index.ts";
import {
  buildOfflineReviewDraft,
  computeFileSha256,
  buildStagedUploadKey,
  loadStagedBatchFileBinary,
  readOfflineReviewDrafts,
  readResumableBatch,
  stageBatchFileBinary,
  persistReviewEdit,
  type OfflineReviewDraft,
  type ResumableFieldCollectionBatch
} from "../fieldCollectionRecovery.ts";
import { calculateFieldCollectionCapacity } from "./capacityModel.ts";
import { extractSafeCorrectionRuleCandidates } from "./adaptiveLearning.ts";
import {
  detectDuplicateSuggestions,
  type DuplicateSuggestion,
  type ExistingCampaignSupporterRecord
} from "./duplicateIntelligence.ts";
import { getFcTranslations, type FcLanguage } from "./i18n.ts";
import { verifyEvidenceBlobIntegrity } from "./evidenceIntegrity.ts";
import {
  createIngestTracker,
  createBoundedTaskPool,
  resolveOcrConcurrency,
  ingestChunksToRun,
  markIngestChunk,
  summarizeIngestProgress,
  type IngestChunk,
  collectIngestableFiles,
  loadPdfIngestCheckpoint,
  prepareDocumentBundleForIngestion,
  prepareSheetsForIngestion,
  savePdfIngestCheckpoint,
  type SkippedIngestFile
} from "./ingest.ts";
import { persistOcrConsensusWithZeroRowProtection } from "./ocrOutcome.ts";
import { MobileEvidenceReview, type ExtendedReviewFilterMode } from "./MobileEvidenceReview.tsx";
import { OperationsCommandCenter } from "./OperationsCommandCenter.tsx";
import { PipelineDashboard } from "./PipelineDashboard.tsx";
import { learnHeaderSignature, recognizeTemplate, type TemplateMatchStatus } from "./formTemplateRecognition.ts";
import { createFcOpsClient, type ParkReason } from "./fcOpsClient.ts";
import { ParticipantNotificationTab, supabaseRpc } from "./ParticipantNotificationTab.tsx";
import "./participantNotificationCentre.css";
import {
  allocateFieldCollectionWork,
  approveServerReviewBatch,
  approveServerReviewRow,
  checkServerDuplicateSupporters,
  claimProcessingJobs,
  completeProcessingJob,
  createOrResumeFieldCollectionBatch,
  joinAsFieldUploader,
  failProcessingJob,
  getFieldCollectionPortalContext,
  heartbeatProcessingJob,
  listOperationalFieldCampaigns,
  listPaginatedReviewRows,
  recordRowAttestation,
  getRowAttestations,
  rejectOrCorrectServerReviewRow,
  retryFailedFieldCollectionJobs,
  runDurableServerWorkerTick,
  saveAdaptiveCorrectionRule,
  saveReconciledSheetRows,
  saveSheetLayoutTemplate,
  uploadOriginalPdfToPrivateStorage,
  uploadSheetToPrivateStorage,
  type RowAttestation
} from "./portalClient.ts";
import type { BatchQualityAlert } from "./qualitySupervisor.ts";
import { DurableQueueWorker, type QueueWorkerProgress } from "./queueWorker.ts";
import type {
  AdaptiveCorrectionRule,
  PaperChannelConsent,
  FieldCollectionActorAuthorization,
  OperationalCampaignScope,
  OperationalSummarySnapshot,
  ServerFieldCollectionBatch,
  ServerReviewRowItem,
  SheetLayoutTemplate,
  StagedIngestSheet,
  StagedOriginalPdfEvidence
} from "./types.ts";

export type FieldCollectionPortalTab =
  | "capture"
  | "upload"
  | "manual"
  | "batches"
  | "review"
  | "communicate"
  | "pipeline"
  | "progress";

export interface FieldCollectionPortalProps {
  initialWorkspaceId?: string;
  initialCampaignId?: string;
  /** Public campaign slug (label only; scope authority stays server-side). */
  initialCampaignSlug?: string;
  initialTab?: FieldCollectionPortalTab;
  initialThemeMode?: "light" | "dark";
  initialLanguage?: FcLanguage;
  injectedAuthorization?: FieldCollectionActorAuthorization;
  injectedCampaigns?: OperationalCampaignScope[];
  injectedBatches?: ServerFieldCollectionBatch[];
  injectedStagedSheets?: StagedIngestSheet[];
  injectedOperationalSummary?: OperationalSummarySnapshot;
  injectedLayoutTemplates?: SheetLayoutTemplate[];
  injectedCorrectionRules?: AdaptiveCorrectionRule[];
  injectedReviewRows?: ServerReviewRowItem[];
  injectedExistingSupporters?: ExistingCampaignSupporterRecord[];
  onApproveServerRow?: (row: ServerReviewRowItem) => Promise<void> | void;
  onRejectServerRow?: (row: ServerReviewRowItem, reason: string) => Promise<void> | void;
  onSignOut?: () => void;
}

const PORTAL_SCOPED_STYLES = `
.fc-portal-root { max-width: 1220px; margin: 0 auto; padding: 1rem; display: flex; flex-direction: column; gap: 0.9rem; border-radius: 14px; }
.fc-portal-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0.75rem; padding: 0.9rem 1rem; border-radius: 12px; border: 1px solid var(--vu-divider, #cbd5e1); background: var(--vu-surface, #ffffff); }
.fc-portal-hero { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0.85rem; padding: 0.9rem 1rem; border-radius: 12px; border: 1px solid var(--vu-divider, #cbd5e1); background: var(--vu-raised, #f1f5f9); }
.fc-portal-tabs { display: flex; flex-wrap: wrap; gap: 0.4rem; }
.fc-portal-tabs button { min-height: 44px; padding: 0.5rem 0.85rem; }
.fc-portal-split { display: grid; grid-template-columns: minmax(280px, 1.1fr) minmax(280px, 1fr); gap: 1rem; align-items: start; }
.fc-metrics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 0.75rem; }
.fc-portal-root input[type="checkbox"] { width: 20px; height: 20px; min-width: 20px; flex: none; margin: 0; }
.fc-portal-root[data-mode="dark"] .panel,
.fc-portal-root[data-mode="dark"] .metric-card,
.fc-portal-root[data-mode="dark"] .fc-portal-header,
.fc-portal-root[data-mode="dark"] .fc-portal-hero {
  background: var(--vu-surface);
  color: var(--vu-text);
  border-color: var(--vu-divider);
}
.fc-portal-root[data-mode="dark"] :is(input:not([type="checkbox"]), select, textarea) {
  background: var(--vu-raised);
  color: var(--vu-text);
  border: 1px solid var(--vu-divider);
}
.fc-portal-root[data-mode="dark"] .secondary-button {
  background: var(--vu-raised);
  color: var(--vu-text);
  border: 1px solid var(--vu-divider);
}
.fc-portal-root[data-mode="dark"] .metric-card strong,
.fc-portal-root[data-mode="dark"] .panel h2,
.fc-portal-root[data-mode="dark"] .panel h3,
.fc-portal-root[data-mode="dark"] .panel h4,
.fc-portal-root[data-mode="dark"] .panel p,
.fc-portal-root[data-mode="dark"] .panel li {
  color: var(--vu-text);
}
.fc-portal-root[data-mode="dark"] .field-hint,
.fc-portal-root[data-mode="dark"] .metric-card small {
  color: var(--vu-muted);
}
@media (max-width: 860px) {
  .fc-portal-split { grid-template-columns: 1fr; }
  .fc-portal-root { padding: 0.65rem; }
}
`;

export function FieldCollectionPortal({
  initialWorkspaceId,
  initialCampaignId,
  initialCampaignSlug,
  initialTab,
  initialThemeMode = "light",
  initialLanguage,
  injectedAuthorization,
  injectedCampaigns,
  injectedBatches,
  injectedStagedSheets,
  injectedOperationalSummary,
  injectedLayoutTemplates,
  injectedCorrectionRules,
  injectedReviewRows,
  injectedExistingSupporters,
  onApproveServerRow,
  onRejectServerRow,
  onSignOut
}: FieldCollectionPortalProps) {
  const [activeTab, setActiveTab] = useState<FieldCollectionPortalTab>(() => {
    if (initialTab) return initialTab;
    if (typeof window !== "undefined") {
      const requested = new URLSearchParams(window.location.search).get("tab");
      if (requested === "capture" || requested === "upload" || requested === "manual" || requested === "batches" || requested === "review" || requested === "communicate" || requested === "pipeline" || requested === "progress") {
        return requested;
      }
    }
    return "capture";
  });
  const [language, setLanguage] = useState<FcLanguage>(() => {
    if (initialLanguage) return initialLanguage;
    try {
      const stored = typeof window !== "undefined" ? window.localStorage.getItem("voiceup-language") : null;
      return stored === "hi" || stored === "or" ? stored : "en";
    } catch {
      return "en";
    }
  });
  const [themeMode, setThemeMode] = useState<"light" | "dark">(initialThemeMode);
  const copy = useMemo(() => getFcTranslations(language), [language]);

  const [campaigns, setCampaigns] = useState<OperationalCampaignScope[]>(injectedCampaigns ?? []);
  const [selectedScope, setSelectedScope] = useState<{ workspaceId: string; campaignId: string } | null>(
    initialWorkspaceId && initialCampaignId
      ? { workspaceId: initialWorkspaceId, campaignId: initialCampaignId }
      : injectedCampaigns?.[0]
        ? { workspaceId: injectedCampaigns[0].workspaceId, campaignId: injectedCampaigns[0].campaignId }
        : null
  );

  const [authorization, setAuthorization] = useState<FieldCollectionActorAuthorization | null>(
    injectedAuthorization ?? null
  );
  const [batches, setBatches] = useState<ServerFieldCollectionBatch[]>(injectedBatches ?? []);
  const [activeBatchId, setActiveBatchId] = useState<string>("");
  const [activeQueueDepth, setActiveQueueDepth] = useState(0);
  const [failedJobsCount, setFailedJobsCount] = useState(0);
  const [operationalSummary, setOperationalSummary] = useState<OperationalSummarySnapshot | null>(
    injectedOperationalSummary ?? null
  );
  const [layoutTemplates, setLayoutTemplates] = useState<SheetLayoutTemplate[]>(injectedLayoutTemplates ?? []);
  const [correctionRules, setCorrectionRules] = useState<AdaptiveCorrectionRule[]>(injectedCorrectionRules ?? []);
  const [stagedSheets, setStagedSheets] = useState<StagedIngestSheet[]>(injectedStagedSheets ?? []);
  const [reviewRows, setReviewRows] = useState<ServerReviewRowItem[]>(injectedReviewRows ?? []);
  const [originalFieldsByRowId, setOriginalFieldsByRowId] = useState<Record<string, ServerReviewRowItem["extractedFields"]>>({});
  const [serverDuplicates, setServerDuplicates] = useState<ExistingCampaignSupporterRecord[]>(
    injectedExistingSupporters ?? []
  );
  const [hasMoreReviewRows, setHasMoreReviewRows] = useState(false);
  const [reviewFilterOverride, setReviewFilterOverride] = useState<ExtendedReviewFilterMode | undefined>(undefined);
  const [reviewFocusRowId, setReviewFocusRowId] = useState<string | undefined>(undefined);

  const [cameraOpen, setCameraOpen] = useState(false);
  const [continuousCapture, setContinuousCapture] = useState(true);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [recoverableDrafts, setRecoverableDrafts] = useState<OfflineReviewDraft[]>([]);
  const [resumableBatch, setResumableBatch] = useState<ResumableFieldCollectionBatch | null>(null);
  const [workerProgress, setWorkerProgress] = useState<QueueWorkerProgress | null>(null);

  // Manual transcription fallback state (can target a failed sheet or create standalone manual sheet)
  const [manualFallbackSheetId, setManualFallbackSheetId] = useState("");
  const [manualRequestId,setManualRequestId] = useState<string>(()=>crypto.randomUUID());
  const [manualName, setManualName] = useState("");
  const [manualMobile, setManualMobile] = useState("");
  const [manualVillage, setManualVillage] = useState("");
  const [manualDistrict, setManualDistrict] = useState("");
  const [manualState, setManualState] = useState("Odisha");
  const [manualConsentConfirmed, setManualConsentConfirmed] = useState(false);
  const [manualCollectorNote, setManualCollectorNote] = useState("");
  const [attestationsByRowId, setAttestationsByRowId] = useState<ReadonlyMap<string, RowAttestation>>(new Map());
  const [claimMode, setClaimMode] = useState(false);
  const [parkedMode, setParkedMode] = useState(false);
  const [skippedIngestFiles, setSkippedIngestFiles] = useState<SkippedIngestFile[]>([]);
  const [manualSms, setManualSms] = useState(false);
  const [manualWhatsapp, setManualWhatsapp] = useState(false);
  const [manualNoOngoing, setManualNoOngoing] = useState(false);

  const activeWorkerRef = useRef<DurableQueueWorker | null>(null);
  const activeWorkerAbortRef = useRef<AbortController | null>(null);
  const stagedOriginalPdfsRef = useRef<Map<string, StagedOriginalPdfEvidence>>(new Map());
  // Server sheet id -> the batch it was registered in. Manual transcription must save into that same batch.
  const sheetBatchRef = useRef<Map<string, string>>(new Map());
  const capacityReport = useMemo(() => calculateFieldCollectionCapacity(), []);

  const knownShaSet = useMemo(() => {
    const set = new Set<string>();
    for (const sheet of stagedSheets) {
      if (sheet.fileSha256) set.add(sheet.fileSha256);
    }
    return set;
  }, [stagedSheets]);

  const duplicatesByRowId: Map<string, DuplicateSuggestion[]> = useMemo(
    () => detectDuplicateSuggestions(reviewRows, serverDuplicates),
    [reviewRows, serverDuplicates]
  );

  const loadAuthorizedPortal = useCallback(async () => {
    if (injectedAuthorization) return;
    setBusy(true);
    setErrorMessage("");
    try {
      let available = campaigns;
      if (!available.length) {
        const listRes = await listOperationalFieldCampaigns();
        available = listRes.campaigns;
        setCampaigns(available);
      }
      const target = selectedScope ?? (available[0] ? { workspaceId: available[0].workspaceId, campaignId: available[0].campaignId } : null);
      if (!target) {
        setAuthorization({
          authorized: false,
          reason: "operational_role_required",
          workspaceId: "",
          campaignId: "",
          operationalRole: "none",
          canCapture: false,
          canReview: false,
          canApprove: false,
          jurisdictionScoped: true,
          jurisdictionPath: []
        });
        return;
      }
      if (!selectedScope) setSelectedScope(target);

      let ctx = await getFieldCollectionPortalContext(target.workspaceId, target.campaignId);
      if (!ctx.authorization.authorized && ctx.authorization.reason === "operational_role_required" && initialWorkspaceId && initialCampaignId) {
        // Not an operator of this campaign: try restricted self-registration (server-gated per campaign + verified email).
        try {
          await joinAsFieldUploader(target.workspaceId, target.campaignId);
          ctx = await getFieldCollectionPortalContext(target.workspaceId, target.campaignId);
        } catch { /* keep the original denial */ }
      }
      setAuthorization(ctx.authorization);
      setBatches(ctx.recentBatches);
      setActiveQueueDepth(ctx.activeQueueDepth);
      setFailedJobsCount(ctx.failedJobsCount ?? 0);
      setOperationalSummary(ctx.operationalSummary ?? null);
      setLayoutTemplates(ctx.layoutTemplates ?? []);
      setCorrectionRules(ctx.correctionRules ?? []);
      if (ctx.recentBatches[0] && !activeBatchId) {
        setActiveBatchId(ctx.recentBatches[0].batch_id);
      }

      if (ctx.authorization.accountId) {
        const recoveryScope = {
          accountKey: ctx.authorization.accountId,
          workspaceId: target.workspaceId,
          campaignId: target.campaignId
        };
        const [draftCheck, savedBatch] = await Promise.all([
          readOfflineReviewDrafts(recoveryScope),
          batchManifest(recoveryScope,readResumableBatch(recoveryScope)).catch(()=>readResumableBatch(recoveryScope))
        ]);
        setRecoverableDrafts(ctx.authorization.canReview ? draftCheck.drafts : []);
        if(!draftCheck.ok && ctx.authorization.canReview) setErrorMessage(copy.storageFailed);
        setResumableBatch(savedBatch);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to load Field Collection portal.");
    } finally {
      setBusy(false);
    }
  }, [activeBatchId, campaigns, injectedAuthorization, selectedScope]);

  useEffect(() => {
    void loadAuthorizedPortal();
  }, [loadAuthorizedPortal]);

  /** Reads the printed header of a BLANK form so a template can be taught. Only the header words are kept, never a signer. */
  async function scanBlankFormHeader(file: File): Promise<string> {
    const chain = resolveConfiguredOcrProviderChain({ preferredLanguages: ["en", "hi", "or"], enableBrowserTextDetector: true, enableEnglishFallback: true });
    for (const provider of chain) {
      try {
        const res = await provider.recognize({ image: file, languages: ["eng", "hin", "ori"] });
        if (res.rawText.trim()) return res.rawText;
      } catch {
        // next provider
      }
    }
    return "";
  }

  // Collection geography: captured once per session with the canonical location components, bound to uploader +
  // workspace + campaign. A different geography selects/creates a different batch (see ensureBatchId).
  const [scopedGeo, setScopedGeo] = useState<{key:string;value:CollectionGeography|null}>();
  const activeBatchKeyRef = useRef<string | null>(null);
  const isRestrictedUploader = authorization?.authorized === true && (authorization.operationalRole === "collector" || authorization.operationalRole === "volunteer");
  const uploaderKey = authorization?.actorUserId ?? authorization?.accountId ?? "unknown";
  // Never capture a file in the render before its recovery scope is known.
  const canSelectFiles = !busy && !!selectedScope && authorization?.authorized === true &&
    authorization.canCapture && authorization.workspaceId === selectedScope.workspaceId &&
    authorization.campaignId === selectedScope.campaignId;
  const geoScope=JSON.stringify([uploaderKey,selectedScope?.workspaceId,selectedScope?.campaignId]);
  const sessionGeo=authorization?.authorized && scopedGeo?.key===geoScope ? scopedGeo.value : null;
  const liveScope=useRef(geoScope);
  liveScope.current=geoScope;
  const geoLabel = sessionGeo ? (sessionGeo.locationClass === "unknown_historical" ? "historical location unknown" : `${sessionGeo.block}, ${sessionGeo.district}, ${sessionGeo.state}`) : "";

  async function ensureBatchId(captureSource: "camera" | "upload" | "pdf" | "manual" | "mixed"): Promise<string> {
    if (!selectedScope) throw new Error("Select a campaign first.");
    if (isRestrictedUploader && !sessionGeo) throw new Error("Complete the collection location first.");
    // Administrators/coordinators without a session geography keep the existing single-active-batch behaviour.
    const batchKey = sessionGeo ? geographyBatchKey(uploaderKey, sessionGeo) : null;
    if (activeBatchId && (batchKey === null || activeBatchKeyRef.current === batchKey)) return activeBatchId;
    const { batch } = await createOrResumeFieldCollectionBatch(selectedScope.workspaceId, selectedScope.campaignId, {
      captureSource,
      clientBatchKey: batchKey ?? undefined,
      locationReference: sessionGeo ? { ...sessionGeo } : null
    });
    if(liveScope.current!==geoScope || !batch?.batch_id || (batchKey && batch.client_batch_key!==batchKey)) {
      throw new Error("Batch scope changed or the saved location could not be verified.");
    }
    activeBatchKeyRef.current = batchKey;
    setActiveBatchId(batch.batch_id);
    setBatches((prev) => [batch, ...prev.filter((b) => b.batch_id !== batch.batch_id)]);
    return batch.batch_id;
  }

  async function runConsensusOcrOnSheet(blob: Blob, quality?: StagedIngestSheet["quality"], pdfTextHint?: string) {
    const chain = resolveConfiguredOcrProviderChain({
      preferredLanguages: ["en", "hi", "or"],
      enableBrowserTextDetector: true,
      enableEnglishFallback: true
    });

    const resolvedQuality = quality ?? (await analyzeDocumentImageQuality(blob));
    const variants = await generateOcrImageVariants(blob, resolvedQuality).catch(() => [{ id: "original" as const, image: blob }]);
    const passes: OcrPassResultInput[] = [];

    if (pdfTextHint?.trim()) {
      passes.push({
        providerId: "pdf-text-layer",
        variantId: "vector-text",
        rawText: pdfTextHint,
        engineConfidence: 0.94
      });
    }

    for (const provider of chain) {
      for (const variant of variants.slice(0, 2)) {
        try {
          const res = await provider.recognize({
            image: variant.image,
            languages: ["eng", "hin", "ori"]
          });
          if (res.rawText.trim()) {
            passes.push({
              providerId: provider.id,
              variantId: variant.id,
              rawText: res.rawText,
              engineConfidence: res.confidence ?? 0.55
            });
          }
        } catch {
          // Fallback chain continues cleanly across remaining configured providers/variants
        }
      }
      if (passes.length >= 2) break;
    }

    // Recognise the blank form from the printed header of this sheet. With signed templates we never guess: an unknown or
    // ambiguous header means the default parser runs and the rows go to review. Legacy unsigned templates keep the old behaviour.
    const match = recognizeTemplate(passes.map((p) => p.rawText), layoutTemplates);
    const activeTemplate = match.status === "no_signatures" ? layoutTemplates[0] : match.template ?? undefined;
    if (match.status === "unknown" || match.status === "ambiguous") {
      setStatusMessage(`Form layout not recognised (${match.status}); default parsing used and rows go to review. Teach this blank form in the Command tab.`);
    }
    const layoutOverride = activeTemplate
      ? {
          templateId: activeTemplate.template_id,
          templateName: activeTemplate.template_name,
          version: activeTemplate.version,
          columnOrder: Object.values(activeTemplate.column_map) as Array<"serial" | "name" | "mobile" | "village" | "district" | "state" | "unknown">,
          headerDefaults: activeTemplate.header_defaults
        }
      : undefined;

    const reconciled = reconcileOcrRowCandidates(passes, {
      layoutOverride,
      correctionRules
    });
    const layoutMatch: NonNullable<StagedIngestSheet["layoutMatch"]> = {
      status: match.status as TemplateMatchStatus,
      templateName: match.template?.template_name ?? (match.status === "no_signatures" ? activeTemplate?.template_name : undefined),
      version: match.template?.version ?? (match.status === "no_signatures" ? activeTemplate?.version : undefined),
      score: Number(match.score.toFixed(2))
    };
    return { ...reconciled, layoutMatch };
  }

  const stagedSheetsRef = useRef<typeof stagedSheets>(stagedSheets);
  useEffect(() => { stagedSheetsRef.current = stagedSheets; }, [stagedSheets]);
  const [ingestTracker, setIngestTracker] = useState<IngestChunk<File>[]>([]);
  const ingestTrackerRef = useRef<IngestChunk<File>[]>([]);
  const applyIngestTracker = (next: IngestChunk<File>[]) => {
    ingestTrackerRef.current = next;
    setIngestTracker(next);
  };

  async function runIngestChunks(chunks: IngestChunk<File>[]) {
    for (const chunk of chunks) {
      const total = ingestTrackerRef.current.length;
      setStatusMessage(`Bulk ingest: chunk ${chunk.index + 1} of ${total} (${chunk.items.length} files, physical order)...`);
      const outcome = await handleIngestFiles(chunk.items.map((file) => ({ file, sourceKind: "upload" as const })));
      applyIngestTracker(markIngestChunk(ingestTrackerRef.current, chunk.index, outcome));
    }
    const progress = summarizeIngestProgress(ingestTrackerRef.current);
    setStatusMessage(
      progress.failed
        ? `Bulk ingest: ${progress.itemsDone} of ${progress.totalItems} file(s) staged; ${progress.itemsFailed} file(s) in ${progress.failed} chunk(s) failed. Use "Retry failed chunks".`
        : `Bulk ingest finished: ${progress.itemsDone} file(s) staged. Start the resumable upload when ready.`
    );
  }

  async function handleBulkIngest(files: File[]) {
    if (!files.length) return;
    applyIngestTracker(createIngestTracker(files));
    await runIngestChunks(ingestTrackerRef.current);
  }

  async function handleRetryFailedIngest() {
    await runIngestChunks(ingestChunksToRun(ingestTrackerRef.current));
  }

  async function handleIngestFiles(files: Array<{ file: File; sourceKind: "camera" | "upload" }>): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!files.length) return { ok: true };
    setBusy(true);
    setErrorMessage("");
    setStatusMessage(`Analyzing ${files.length} captured item(s) for quality, PDF pages & SHA-256 duplicate hashes...`);
    try {
      const { sheets: prepared, originalPdfs } = await prepareDocumentBundleForIngestion(files, new Set([...knownShaSet, ...stagedSheetsRef.current.map((x) => x.fileSha256)]), {
        resumableScope: selectedScope ?? undefined
      });
      for (const [sha, pdfDoc] of originalPdfs.entries()) {
        stagedOriginalPdfsRef.current.set(sha, pdfDoc);
      }
      const updated = [...prepared, ...stagedSheetsRef.current];
      stagedSheetsRef.current = updated;
      setStagedSheets(updated);

      if (authorization?.accountId && selectedScope) {
        const scope = {
          accountKey: authorization.accountId,
          workspaceId: selectedScope.workspaceId,
          campaignId: selectedScope.campaignId
        };
        // Re-ingestion must retain the source PDF, not turn rasterized pages
        // into unrelated images. Content keys also separate identical filenames.
        const originals = new Map<string,Blob>();
        for (const sheet of prepared) {
          if (sheet.status!=="queued") continue;
          const hash = sheet.sourcePdfSha256 ?? sheet.fileSha256;
          const source = sheet.sourcePdfSha256 ? originalPdfs.get(hash)?.file : sheet.blob;
          if(source) originals.set(hash,source);
        }
        const durable = new Set<string>();
        for(const [hash,file] of originals) {
          if(await stageBatchFileBinary(buildStagedUploadKey(scope,"portal",0,hash),file)) durable.add(hash);
        }
        const pending:ResumableFieldCollectionBatch["files"]=[];
        for(const sheet of prepared) {
          if(sheet.status!=="queued") continue;
          const hash=sheet.sourcePdfSha256 ?? sheet.fileSha256;
          const persisted=durable.has(hash);
          pending.push({
            fileName:sheet.sourceFilename,size:sheet.byteSize,mimeType:sheet.blob.type,
            sha256:sheet.fileSha256,originalSha:hash,
            stagedKey:buildStagedUploadKey(scope,"portal",0,hash),
            stagedInIndexedDb:persisted,recoveryMode:persisted?"staged_binary":"reselect_required",
            status:"pending"
          });
        }
        const batchSnapshot: ResumableFieldCollectionBatch = {
          accountKey: scope.accountKey,
          workspaceId: scope.workspaceId,
          campaignId: scope.campaignId,
          sourceBatchId: activeBatchId || "pending-portal-batch",
          paused: false,
          updatedAt: new Date().toISOString(),
          files: pending
        };
        const saved=await batchManifest(scope,readResumableBatch(scope),batchSnapshot);
        if(durable.size!==originals.size) setErrorMessage(copy.storageFailed);
        setResumableBatch(saved);
      }

      const dupCount = prepared.filter((s) => s.status === "duplicate_blocked").length;
      const failedCount = prepared.filter((s) => s.status === "failed").length;
      const queuedCount = prepared.filter((s) => s.status === "queued").length;
      setStatusMessage(
        `Staged ${queuedCount} unique sheet(s)${dupCount ? ` · Blocked ${dupCount} duplicate(s)` : ""}${failedCount ? ` · ${failedCount} failed (use Manual Fallback)` : ""}.`
      );
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : "Failed to prepare sheets for ingestion.";
      setErrorMessage(error);
      return { ok: false, error };
    } finally {
      setBusy(false);
    }
  }

  async function resumeStagedFiles() {
    if (!selectedScope || !authorization?.authorized || !authorization.canCapture ||
        !authorization.accountId || !resumableBatch || busy) return;
    const scope = {accountKey:authorization.accountId,...selectedScope};
    if (resumableBatch.accountKey!==scope.accountKey || resumableBatch.workspaceId!==scope.workspaceId ||
        resumableBatch.campaignId!==scope.campaignId) return;
    setBusy(true);
    try {
      const recovered = new Map<string,File>();
      for (const item of resumableBatch.files) {
        if (stagedSheetsRef.current.some(sheet=>sheet.fileSha256===item.sha256)) continue;
        const hash=item.originalSha ?? item.sha256;
        if (!hash || recovered.has(hash)) continue;
        const key=buildStagedUploadKey(scope,"portal",0,hash);
        // Legacy keys contain filenames. Never follow a key from another scope.
        const legacy=buildStagedUploadKey(scope,"portal",1,item.fileName);
        const file=await loadStagedBatchFileBinary(item.stagedKey===legacy ? legacy : key);
        if(!file || await computeFileSha256(file)!==hash) throw Error(copy.storageFailed);
        recovered.set(hash,file);
      }
      if (liveScope.current!==geoScope) return;
      if(recovered.size) {
        const result=await handleIngestFiles(Array.from(recovered.values(),file=>({file,sourceKind:"upload"})));
        if(!result.ok) return;
      }
      setActiveTab("upload");
    } catch { setErrorMessage(copy.storageFailed); }
    finally { setBusy(false); }
  }

  async function processAndUploadQueuedSheets(requestOcr = true) {
    if (!selectedScope) return;
    const queued = stagedSheets.filter((s) => s.status === "queued" || s.status === "failed");
    if (!queued.length) {
      setStatusMessage("No queued or failed sheets to upload.");
      return;
    }

    setBusy(true);
    setErrorMessage("");
    try {
      const batchId = await ensureBatchId("mixed");
      let uploaded = 0;
      let serverDup = 0;
      let failures = 0;
      let persistedRowsTotal = 0;
      let deferred = 0;
      let retryAfter = 0;
      const uploadedPdfMeta = new Map<string, { documentId: string; privateStoragePath: string }>();

      const ocrPool = createBoundedTaskPool(resolveOcrConcurrency(typeof window !== "undefined" ? window.localStorage : null));
      for (const sheet of queued) {
        try {
          let resolvedOriginalDocId = sheet.originalDocumentId;
          let resolvedOriginalPath = sheet.originalDocumentStoragePath;

          if (sheet.sourceKind === "pdf_page" && sheet.sourcePdfSha256) {
            const cachedDoc = uploadedPdfMeta.get(sheet.sourcePdfSha256);
            if (cachedDoc) {
              resolvedOriginalDocId = cachedDoc.documentId;
              resolvedOriginalPath = cachedDoc.privateStoragePath;
            } else if (!resolvedOriginalDocId) {
              const originalPdf = stagedOriginalPdfsRef.current.get(sheet.sourcePdfSha256);
              if (!originalPdf) {
                throw new Error(
                  `Original PDF binary for "${sheet.sourceFilename}" is missing; re-select PDF to preserve immutable evidence.`
                );
              }
              const uploadedDoc = await uploadOriginalPdfToPrivateStorage(
                selectedScope.workspaceId,
                selectedScope.campaignId,
                batchId,
                originalPdf
              );
              resolvedOriginalDocId = uploadedDoc.documentId;
              resolvedOriginalPath = uploadedDoc.privateStoragePath;
              uploadedPdfMeta.set(sheet.sourcePdfSha256, {
                documentId: uploadedDoc.documentId,
                privateStoragePath: uploadedDoc.privateStoragePath
              });
              const existingCp = loadPdfIngestCheckpoint(
                selectedScope.workspaceId,
                selectedScope.campaignId,
                sheet.sourcePdfSha256
              );
              savePdfIngestCheckpoint(selectedScope.workspaceId, selectedScope.campaignId, {
                sourcePdfSha256: sheet.sourcePdfSha256,
                sourceFilename: originalPdf.file.name,
                totalPages: originalPdf.pageCount,
                serverDocumentId: uploadedDoc.documentId,
                privateStoragePath: uploadedDoc.privateStoragePath,
                uploadedPageNumbers: existingCp?.uploadedPageNumbers ?? [],
                updatedAt: new Date().toISOString()
              });
            }
          }

          let blobToUpload = sheet.blob;
          if (blobToUpload.size === 0 && authorization?.accountId) {
            const recovered = await loadStagedBatchFileBinary(
              buildStagedUploadKey(
                {
                  accountKey: authorization.accountId,
                  workspaceId: selectedScope.workspaceId,
                  campaignId: selectedScope.campaignId
                },
                "portal",
                sheet.sourcePageNumber,
                sheet.sourceFilename
              )
            );
            if (recovered) blobToUpload = recovered;
          }

          const reg = await uploadSheetToPrivateStorage(selectedScope.workspaceId, selectedScope.campaignId, batchId, {
            ...sheet,
            originalDocumentId: resolvedOriginalDocId,
            blob: blobToUpload
          }, fetch, requestOcr);

          if (!reg.accepted) {
            failures += 1;
            serverDup += reg.duplicateImage ? 1 : 0;
            setStagedSheets((prev) =>
              prev.map((item) =>
                item.localSheetId === sheet.localSheetId
                  ? {
                      ...item,
                      status: reg.duplicateImage ? "duplicate_blocked" : "failed",
                      error: reg.reason ?? "Rejected by server backpressure/duplicate guard."
                    }
                  : item
              )
            );
            continue;
          }

          uploaded += 1;
          if(authorization?.accountId && reg.sheet?.sheet_id){
            const scope={accountKey:authorization.accountId,...selectedScope};
            await batchManifest(scope,readResumableBatch(scope),undefined,sheet.fileSha256)
              .catch(()=>setErrorMessage(copy.storageFailed));
          }
          if (sheet.sourceKind === "pdf_page" && sheet.sourcePdfSha256) {
            const cp = loadPdfIngestCheckpoint(selectedScope.workspaceId, selectedScope.campaignId, sheet.sourcePdfSha256);
            if (cp) {
              const pageSet = new Set(cp.uploadedPageNumbers);
              pageSet.add(sheet.sourcePageNumber);
              savePdfIngestCheckpoint(selectedScope.workspaceId, selectedScope.campaignId, {
                ...cp,
                uploadedPageNumbers: Array.from(pageSet).sort((a, b) => a - b),
                updatedAt: new Date().toISOString()
              });
            }
          }

          if (!requestOcr || reg.confirmation?.ocrScheduled !== true) {
            if (requestOcr) { deferred += 1; retryAfter = Math.max(retryAfter, reg.confirmation?.retryAfterSeconds ?? 30); }
            const serverSheetId = reg.sheet?.sheet_id;

            if (serverSheetId) {
              sheetBatchRef.current.set(serverSheetId, batchId);
            }

            setStagedSheets((prev) =>
              prev.map((item) =>
                item.localSheetId === sheet.localSheetId
                  ? {
                      ...item,
                      status: "uploaded",
                      error: requestOcr ? copy.extractionDeferred.replace("{seconds}", String(reg.confirmation?.retryAfterSeconds ?? 30)) : undefined,
                      originalDocumentId: resolvedOriginalDocId,
                      originalDocumentStoragePath: resolvedOriginalPath,
                      serverSheetId
                    }
                  : item
              )
            );

            continue;
          }

          const ocrBlob = blobToUpload;
          const ocrDocId = resolvedOriginalDocId;
          const ocrDocPath = resolvedOriginalPath;
          await ocrPool.run(async () => {
            try {
              const consensus = await runConsensusOcrOnSheet(ocrBlob, sheet.quality, sheet.pdfTextHint);
              const serverSheetId = reg.sheet?.sheet_id;
              if (serverSheetId) sheetBatchRef.current.set(serverSheetId, batchId);
              let outcomeStatus: "ocr_ready" | "needs_manual_transcription" = consensus.rows.length > 0 ? "ocr_ready" : "needs_manual_transcription";
              let outcomeError: string | undefined = consensus.rows.length === 0
                ? "OCR extracted 0 rows; original evidence preserved for manual transcription or retry."
                : undefined;

              if (serverSheetId) {
                const persisted = await persistOcrConsensusWithZeroRowProtection(consensus, (rowsPayload) =>
                  saveReconciledSheetRows(selectedScope.workspaceId, selectedScope.campaignId, batchId, serverSheetId, rowsPayload)
                );
                outcomeStatus = persisted.status;
                outcomeError = persisted.error;
                persistedRowsTotal += persisted.extractedRows;
              }

              setStagedSheets((prev) =>
                prev.map((item) =>
                  item.localSheetId === sheet.localSheetId
                    ? {
                        ...item,
                        status: outcomeStatus,
                        manualRecoveryRequired: outcomeStatus === "needs_manual_transcription",
                        error: outcomeError,
                        originalDocumentId: ocrDocId,
                        originalDocumentStoragePath: ocrDocPath,
                        serverSheetId,
                        reconciledRows: consensus.rows,
                        missingSerialNumbers: consensus.missingSerialNumbers,
                        detectedLayout: consensus.layout,
                        layoutMatch: consensus.layoutMatch
                      }
                    : item
                )
              );
            } catch (sheetErr) {
          failures += 1;
          setStagedSheets((prev) =>
              prev.map((item) =>
                item.localSheetId === sheet.localSheetId
                  ? { ...item, serverSheetId: reg.sheet?.sheet_id, status: "failed", error: sheetErr instanceof Error && sheetErr.message === "fc_storage_confirmation_failed" ? copy.storageFailed : sheetErr instanceof Error ? sheetErr.message : copy.storageFailed }
                  : item
              )
            );
            }
          });
        } catch (sheetErr) {
          failures += 1;
          setStagedSheets((prev) =>
            prev.map((item) =>
              item.localSheetId === sheet.localSheetId
                ? { ...item, status: "failed", error: sheetErr instanceof Error && sheetErr.message === "fc_storage_confirmation_failed" ? copy.storageFailed : sheetErr instanceof Error ? sheetErr.message : copy.storageFailed }
                : item
            )
          );
        }
      }

      await ocrPool.drain();
      if (failures) {
        // Refresh clears errors on entry. Report partial outcomes after it finishes.
        setStatusMessage("");
        await loadAuthorizedPortal();
        const summary = copy.incompleteUpload
          .replace("{uploaded}", String(uploaded)).replace("{total}", String(queued.length))
          .replace("{failed}", String(failures)).replace("{duplicates}", String(serverDup));
        setErrorMessage(previous => previous ? previous + " " + summary : summary);
        return;
      }
      setStatusMessage(
        uploaded === 0 ? "" : requestOcr && deferred > 0
          ? copy.extractionDeferred.replace("{seconds}", String(retryAfter))
          : requestOcr
          ? `Uploaded ${uploaded} sheet(s), extracted ${persistedRowsTotal} row(s)${serverDup ? `, blocked ${serverDup} duplicate(s)` : ""}.`
          : copy.savedWithoutOcr
      );
      await loadAuthorizedPortal();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Batch upload interrupted.");
    } finally {
      setBusy(false);
    }
  }

  async function loadServerReviewPage(append = false) {
    if (!selectedScope) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const last = append && reviewRows.length ? reviewRows[reviewRows.length - 1] : null;
      const res = await listPaginatedReviewRows(selectedScope.workspaceId, selectedScope.campaignId, {
        status: null,
        cursorCreatedAt: last?.createdAt ?? null,
        cursorRowId: last?.rowId ?? null,
        limit: 25
      });
      const nextRows = append ? [...reviewRows, ...res.items] : res.items;
      setReviewRows(nextRows);
      setHasMoreReviewRows(res.items.length === 25);

      setOriginalFieldsByRowId((prev) => {
        const next = { ...prev };
        for (const item of res.items) {
          if (!next[item.rowId]) next[item.rowId] = { ...item.extractedFields };
        }
        return next;
      });

      // Collector attestations prefill the reviewer's view only; they never replace the reviewer's own confirmation.
      try {
        const att = await getRowAttestations(selectedScope.workspaceId, selectedScope.campaignId, res.items.map((i) => i.rowId));
        setAttestationsByRowId((prev) => {
          const next = new Map(prev);
          for (const a of att.attestations ?? []) next.set(a.rowId, a);
          return next;
        });
      } catch {
        /* attestations are advisory; the review queue works without them */
      }

      const phones = Array.from(
        new Set(
          nextRows
            .map((r) => (r.extractedFields.mobile ?? "").replace(/\D/g, "").slice(-10))
            .filter((p) => /^[6-9]\d{9}$/.test(p))
        )
      );
      if (phones.length) {
        const dupRes = await checkServerDuplicateSupporters(selectedScope.workspaceId, selectedScope.campaignId, phones).catch(() => ({ matches: [] }));
        setServerDuplicates(
          dupRes.matches.map((m) => ({
            supporterId: m.supporterId,
            name: m.name,
            phone: m.phone,
            source: m.source
          }))
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to load paginated review queue.");
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveRowDefault(row: ServerReviewRowItem, paperConsentRecorded: boolean, channels?: PaperChannelConsent) {
    if (onApproveServerRow) {
      await onApproveServerRow(row);
      return;
    }
    if (!selectedScope) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const outcome = await approveServerReviewRow(selectedScope.workspaceId, selectedScope.campaignId, {
        rowId: row.rowId,
        expectedVersion: row.rowVersion,
        fields: row.extractedFields,
        consent: {
          paperConsentRecorded,
          consentSource: "paper_field_collection",
          ...(channels ?? {})
        }
      });

      if (outcome.blocking) {
        setErrorMessage(outcome.message);
        return;
      }

      // Capture non-PII adaptive location correction rules when reviewer fixed village/district/state
      const orig = originalFieldsByRowId[row.rowId];
      if (orig) {
        const candidates = extractSafeCorrectionRuleCandidates(orig, row.extractedFields);
        for (const c of candidates.slice(0, 2)) {
          await saveAdaptiveCorrectionRule(selectedScope.workspaceId, selectedScope.campaignId, c).catch(() => undefined);
        }
      }

      setReviewRows((prev) =>
        prev.map((item) =>
          item.rowId === row.rowId
            ? {
                ...item,
                reviewStatus: "approved",
                supporterId: outcome.supporterId ?? item.supporterId,
                rowVersion: outcome.rowVersion ?? item.rowVersion + 1
              }
            : item
        )
      );
      setStatusMessage(outcome.message);
      await loadAuthorizedPortal();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Approval failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleBulkApproveDefault(rowsToApprove: ServerReviewRowItem[], paperConsentRecorded: boolean, channels?: PaperChannelConsent) {
    if (!selectedScope || !rowsToApprove.length) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const result = await approveServerReviewBatch(
        selectedScope.workspaceId,
        selectedScope.campaignId,
        rowsToApprove.map((r) => ({
          rowId: r.rowId,
          expectedVersion: r.rowVersion,
          fields: r.extractedFields,
          consent: {
            paperConsentRecorded,
            consentSource: "paper_field_collection",
            ...(channels ?? {})
          }
        }))
      );
      const outcomeMap = new Map(result.outcomes.map((o) => [o.rowId, o]));
      setReviewRows((prev) =>
        prev.map((item) => {
          const out = outcomeMap.get(item.rowId);
          if (!out) return item;
          if (out.code === "approval_completed" || out.code === "approval_already_completed") {
            return {
              ...item,
              reviewStatus: "approved",
              supporterId: out.supporterId ?? item.supporterId,
              rowVersion: out.rowVersion ?? item.rowVersion + 1
            };
          }
          if (out.code.includes("duplicate_blocked")) {
            return { ...item, reviewStatus: "duplicate_blocked", failureReason: out.message };
          }
          return item;
        })
      );
      setStatusMessage(
        `Batch approval summary: ${result.approved} approved, ${result.alreadyApproved} already approved, ${result.duplicateBlocked} duplicates blocked, ${result.failed} failed.`
      );
      await loadAuthorizedPortal();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Bulk approval interrupted.");
    } finally {
      setBusy(false);
    }
  }

  const fcOps = useMemo(
    () => (selectedScope ? createFcOpsClient(supabaseRpc, selectedScope.workspaceId, selectedScope.campaignId) : null),
    [selectedScope]
  );

  async function loadClaimedRows() {
    if (!selectedScope) return;
    const res = await listPaginatedReviewRows(selectedScope.workspaceId, selectedScope.campaignId, { claimed: true, limit: 100 });
    setReviewRows(res.items);
    setHasMoreReviewRows(false);
    setOriginalFieldsByRowId((prev) => {
      const next = { ...prev };
      for (const item of res.items) if (!next[item.rowId]) next[item.rowId] = { ...item.extractedFields };
      return next;
    });
    try {
      const att = await getRowAttestations(selectedScope.workspaceId, selectedScope.campaignId, res.items.map((i) => i.rowId));
      setAttestationsByRowId((prev) => {
        const next = new Map(prev);
        for (const a of att.attestations ?? []) next.set(a.rowId, a);
        return next;
      });
    } catch {
      /* advisory only */
    }
  }

  async function handleClaimNext() {
    if (!fcOps) return;
    setBusy(true);
    setErrorMessage("");
    try {
      setParkedMode(false);
      const claim = await fcOps.claim({ limit: 25 });
      await loadClaimedRows();
      setClaimMode(true);
      setStatusMessage(claim.items.length ? copy.claimedHint : "No unclaimed work is available in your area right now.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to claim work.");
    } finally {
      setBusy(false);
    }
  }

  async function handleShowParked() {
    if (!selectedScope) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const res = await listPaginatedReviewRows(selectedScope.workspaceId, selectedScope.campaignId, { parked: true, limit: 100 });
      setReviewRows(res.items);
      setHasMoreReviewRows(false);
      setClaimMode(false);
      setParkedMode(true);
      setOriginalFieldsByRowId((prev) => {
        const next = { ...prev };
        for (const item of res.items) if (!next[item.rowId]) next[item.rowId] = { ...item.extractedFields };
        return next;
      });
      setStatusMessage(res.items.length ? `${res.items.length} incomplete record(s). Evidence is kept; resume a record once the missing detail is available.` : "No incomplete records in your area.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to load incomplete records.");
    } finally {
      setBusy(false);
    }
  }

  async function handleResumeRow(row: ServerReviewRowItem) {
    if (!fcOps) return;
    setBusy(true);
    setErrorMessage("");
    try {
      await fcOps.resolveFollowup(row.rowId);
      setReviewRows((prev) => prev.filter((item) => item.rowId !== row.rowId));
      setStatusMessage(`Row #${row.sheetRowIndex} is back in the review queue.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to resume the row.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReleaseClaims() {
    if (!fcOps) return;
    setBusy(true);
    try {
      await fcOps.release(reviewRows.filter((r) => r.reviewStatus === "needs_review" || r.reviewStatus === "pending").map((r) => r.rowId));
      setClaimMode(false);
      await loadServerReviewPage(false);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to release claims.");
    } finally {
      setBusy(false);
    }
  }

  async function handleParkRow(row: ServerReviewRowItem, reasons: ParkReason[]) {
    if (!fcOps) return;
    setBusy(true);
    setErrorMessage("");
    try {
      await fcOps.park(row.rowId, reasons);
      setReviewRows((prev) => prev.filter((item) => item.rowId !== row.rowId));
      setStatusMessage(`Row #${row.sheetRowIndex} parked as incomplete. The evidence is kept and it is out of the active queue.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to park the row.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRejectRowDefault(row: ServerReviewRowItem, reason: string) {
    if (onRejectServerRow) {
      await onRejectServerRow(row, reason);
      return;
    }
    if (!selectedScope) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const res = await rejectOrCorrectServerReviewRow(selectedScope.workspaceId, selectedScope.campaignId, {
        rowId: row.rowId,
        expectedVersion: row.rowVersion,
        rowAction: "reject",
        fields: row.extractedFields,
        reason
      });
      if (res.blocking) {
        setErrorMessage(res.message ?? "Rejection failed.");
        return;
      }
      setReviewRows((prev) =>
        prev.map((item) =>
          item.rowId === row.rowId
            ? { ...item, reviewStatus: "rejected", failureReason: reason, rowVersion: res.rowVersion ?? item.rowVersion + 1 }
            : item
        )
      );
      setStatusMessage(`Row #${row.sheetRowIndex} rejected: ${reason}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to reject row.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCorrectAndRequeueRow(row: ServerReviewRowItem) {
    if (!selectedScope) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const res = await rejectOrCorrectServerReviewRow(selectedScope.workspaceId, selectedScope.campaignId, {
        rowId: row.rowId,
        expectedVersion: row.rowVersion,
        rowAction: "correct_and_requeue",
        fields: row.extractedFields
      });
      if (res.blocking) {
        setErrorMessage(res.message ?? "Unable to re-queue corrected row.");
        return;
      }
      setReviewRows((prev) =>
        prev.map((item) =>
          item.rowId === row.rowId
            ? { ...item, reviewStatus: "needs_review", failureReason: null, rowVersion: res.rowVersion ?? item.rowVersion + 1 }
            : item
        )
      );
      setStatusMessage(`Corrected row #${row.sheetRowIndex} re-queued for approval.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to re-queue corrected row.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRunQueueWorker() {
    if (!selectedScope) return;
    setBusy(true);
    setErrorMessage("");
    const workerId = `fc-web-worker-${crypto.randomUUID()}`;
    const abortController = new AbortController();
    activeWorkerAbortRef.current = abortController;
    const worker = new DurableQueueWorker(
      {
        claimJobs: async (limit) => {
          const res = await claimProcessingJobs(selectedScope.workspaceId, selectedScope.campaignId, { workerId, limit });
          return res.jobs;
        },
        heartbeatJob: async (jobId) => {
          const res = await heartbeatProcessingJob(selectedScope.workspaceId, selectedScope.campaignId, jobId, workerId);
          return res.extended;
        },
        completeJob: async (jobId, result) => {
          const res = await completeProcessingJob(selectedScope.workspaceId, selectedScope.campaignId, jobId, workerId, result);
          return res.completed;
        },
        failJob: async (jobId, error, retryDelaySeconds) => {
          const res = await failProcessingJob(selectedScope.workspaceId, selectedScope.campaignId, jobId, workerId, error, retryDelaySeconds);
          return res.status;
        }
      },
      async (job) => {
        if (!job.sheet?.signedEvidenceUrl || !job.batch_id || !job.sheet_id) {
          throw new Error("Missing signed evidence URL for OCR job.");
        }
        const imgRes = await fetch(job.sheet.signedEvidenceUrl);
        if (!imgRes.ok) throw new Error(`Failed to fetch private sheet evidence (${imgRes.status}).`);
        const blob = await imgRes.blob();
        await verifyEvidenceBlobIntegrity(blob, {
          expectedSha256: job.sheet.file_sha256,
          expectedByteSize: job.sheet.byte_size,
          sourceLabel: job.sheet.source_filename
        });
        const consensus = await runConsensusOcrOnSheet(blob);
        const persisted = await persistOcrConsensusWithZeroRowProtection(consensus, (rowsPayload) =>
          saveReconciledSheetRows(selectedScope.workspaceId, selectedScope.campaignId, job.batch_id!, job.sheet_id!, rowsPayload)
        );
        return {
          provider: consensus.providerIdsUsed.join(","),
          outcome: persisted.outcome,
          extractedRows: persisted.extractedRows,
          expectedRowCount: persisted.expectedUniqueRowCount,
          persistenceAttemptId: persisted.persistenceAttemptId,
          zeroRowsRoutedToManual: persisted.zeroRowsRoutedToManual,
          missingSerials: consensus.missingSerialNumbers
        };
      },
      { workerId, concurrency: 2, maxBatches: 10 }
    );
    activeWorkerRef.current = worker;

    try {
      const finalProgress = await worker.drainAvailable({
        maxBatches: 10,
        signal: abortController.signal,
        onProgress: (prog) => setWorkerProgress(prog)
      });
      setStatusMessage(
        finalProgress.interrupted
          ? `Worker paused/interrupted cleanly (${finalProgress.succeededCount} completed, ${finalProgress.retriedCount} re-queued for recovery).`
          : `Worker finished: ${finalProgress.succeededCount} succeeded, ${finalProgress.retriedCount} scheduled for retry, ${finalProgress.deadLetterCount} dead-letter.`
      );
      await loadAuthorizedPortal();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Queue worker failed.");
    } finally {
      activeWorkerRef.current = null;
      activeWorkerAbortRef.current = null;
      setBusy(false);
    }
  }

  async function handleRunServerWorkerTick() {
    if (!selectedScope) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const tick = await runDurableServerWorkerTick(selectedScope.workspaceId, selectedScope.campaignId);
      setStatusMessage(
        tick.backpressureActive
          ? `Backpressure active: reaped ${tick.reaped.reapedTotal} expired lease(s); paused new server claims.`
          : `Server worker reclaimed ${tick.reaped.reapedTotal} expired lease(s), claimed ${tick.claimed}, succeeded ${tick.succeeded}, manual fallback ${tick.routedManual}, requeued ${tick.retried}.`
      );
      await loadAuthorizedPortal();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Server worker tick failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleManualSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!manualName.trim() || !manualConsentConfirmed || !selectedScope) {
      setErrorMessage(
        language === "hi"
          ? "समर्थक का नाम और स्पष्ट भौतिक कागज़ी सहमति की पुष्टि आवश्यक है।"
          : language === "or"
            ? "ସମର୍ଥକଙ୍କ ନାମ ଏବଂ ସ୍ପଷ୍ଟ ଭୌତିକ କାଗଜ ସମ୍ମତି ନିଶ୍ଚିତକରଣ ଆବଶ୍ୟକ।"
            : "Signer name and explicit physical paper consent confirmation are required."
      );
      return;
    }
    const mobileTrimmed = manualMobile.trim();
    if (mobileTrimmed) {
      const mobileDigits = mobileTrimmed.replace(/\D/g, "");
      if (mobileDigits.length < 10 || mobileDigits.length > 15) {
        setErrorMessage(
          language === "hi"
            ? "सही मोबाइल नंबर (10 से 15 अंक) दर्ज करें या इसे खाली छोड़ दें।"
            : language === "or"
              ? "ସଠିକ୍ ମୋବାଇଲ୍ ନମ୍ବର (10 ରୁ 15 ଅଙ୍କ) ଦିଅନ୍ତୁ କିମ୍ବା ଖାଲି ଛାଡନ୍ତୁ।"
              : "Enter a valid mobile number (10 to 15 digits) or leave it blank."
        );
        return;
      }
    }
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      let targetSheetId = manualFallbackSheetId;
      let batchId: string;
      if (targetSheetId) {
        // Never persist against a sheet that belongs to a different batch than the one it was registered in.
        const owningBatchId = sheetBatchRef.current.get(targetSheetId);
        if (!owningBatchId) {
          throw new Error("The batch of this evidence sheet cannot be confirmed in this session. Nothing was saved; re-open the sheet from the Upload list or enter the record as a new manual entry. Your inputs are preserved.");
        }
        batchId = owningBatchId;
      } else {
        batchId = await ensureBatchId("manual");
      }

      if (!targetSheetId) {
        const syntheticBlob = new Blob([`manual:${manualName}:${manualMobile}:${Date.now()}`], { type: "text/plain" });
        const prepared = await prepareSheetsForIngestion(
          [{ file: new File([syntheticBlob], `manual-${Date.now()}.txt`, { type: "text/plain" }), sourceKind: "upload" }],
          new Set(knownShaSet)
        );
        const sheet = prepared[0];
        const reg = await uploadSheetToPrivateStorage(selectedScope.workspaceId, selectedScope.campaignId, batchId, sheet, fetch, false);
        if (reg.accepted && reg.sheet?.sheet_id) {
          targetSheetId = reg.sheet.sheet_id;
        } else {
          throw new Error(reg.reason ?? "The server did not accept the manual entry sheet. Nothing was saved; your inputs are preserved.");
        }
      }

      if (!targetSheetId) {
        throw new Error("No evidence sheet is available for this manual entry. Nothing was saved; your inputs are preserved.");
      }

      const result = await saveReconciledSheetRows(selectedScope.workspaceId, selectedScope.campaignId, batchId, targetSheetId, [
        {
          sheetRowIndex: 0, // Older servers reject this sentinel before writing.
          manualRequestId,
          reportedSerialNumber: null,
          missingBeforeRow: false,
          extractedFields: {
            name: manualName.trim(),
            mobile: manualMobile.trim() || undefined,
            village: manualVillage.trim() || undefined,
            district: manualDistrict.trim() || undefined,
            state: manualState.trim() || undefined
          },
          fieldConfidences: { name: 1, mobile: manualMobile.trim() ? 1 : 0 },
          consensusConfidence: 1
        }
      ]);

      if (!result.manualSlot || result.savedCount !== 1 || result.failedCount || result.conflictCount ||
          result.preservedImmutableCount || result.completeReconciliation === false) {
        throw Error(copy.storageFailed);
      }
      // Collector attestation: what the participant ticked on the paper. Stored apart from the row, stamped server-side,
      // and the reviewer still confirms consent independently at approval. A failure here never hides the saved record.
      let attestationNote = "";
      try {
        await recordRowAttestation(selectedScope.workspaceId, selectedScope.campaignId, {
          sheetId: targetSheetId,
          sheetRowIndex: result.manualSlot,
          consent: {
            paperConsentRecorded: manualConsentConfirmed,
            smsConsent: !manualNoOngoing && manualSms,
            whatsappConsent: !manualNoOngoing && manualWhatsapp,
            noOngoingCommunications: manualNoOngoing
          },
          note: manualCollectorNote.trim() || undefined
        });
        attestationNote = " Collector attestation recorded; the reviewer will confirm consent.";
      } catch (attestErr) {
        attestationNote = ` The record was saved, but the collector attestation could not be stored (${attestErr instanceof Error ? attestErr.message : "unknown error"}). The reviewer must confirm consent from the sheet.`;
      }

      // Only reached when the server accepted the row; inputs are cleared strictly after persistence succeeds.
      if (authorization?.accountId) {
        await writeSnapshot(authorization.accountId,manualSlot(geoScope,manualFallbackSheetId),null)
          .catch(()=>setErrorMessage(copy.storageFailed));
      }
      setManualName("");
      setManualMobile("");
      setManualVillage("");
      setManualDistrict("");
      setManualConsentConfirmed(false);
      setManualCollectorNote("");
      setManualSms(false);
      setManualWhatsapp(false);
      setManualNoOngoing(false);
      setManualRequestId(crypto.randomUUID());
      setStatusMessage(
        `Manual record saved to the review queue (batch ${batchId.slice(0, 8)}, sheet ${targetSheetId.slice(0, 8)}). It is pending review and approval.${attestationNote}`
      );
      await loadAuthorizedPortal();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Manual entry failed. Nothing was saved; your inputs are preserved.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRetryFailed() {
    if (!selectedScope) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const res = await retryFailedFieldCollectionJobs(selectedScope.workspaceId, selectedScope.campaignId, activeBatchId || undefined);
      setStatusMessage(`Re-queued ${res.requeued} failed job(s) safely.`);
      await loadAuthorizedPortal();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Unable to retry failed jobs.");
    } finally {
      setBusy(false);
    }
  }

  function handleRecoverOfflineDrafts() {
    if (!recoverableDrafts.length) return;
    const draftById = new Map(recoverableDrafts.filter(d => reviewRows.some(row=>
      row.rowId===d.reviewItemId && row.rowVersion===d.baseReviewVersion &&
      ["pending","needs_review","failed"].includes(row.reviewStatus)
    )).map((d) => [d.reviewItemId, d]));
    if(!draftById.size) {
      setErrorMessage(language==="hi"?"वर्तमान समीक्षा पंक्तियों से कोई मसौदा मेल नहीं खाता।":language==="or"?
        "ବର୍ତ୍ତମାନର ସମୀକ୍ଷା ଧାଡ଼ି ସହ କୌଣସି ଡ୍ରାଫ୍ଟ ମେଳ ଖାଉନାହିଁ।":"No draft matches the current review rows and versions.");
      return;
    }
    setReviewRows((prev) =>
      prev.map((row) => {
        const draft = draftById.get(row.rowId);
        if (!draft) return row;
        return {
          ...row,
          extractedFields: {
            name: draft.parsedSigner.name ?? row.extractedFields.name ?? "",
            mobile: draft.parsedSigner.phone ?? row.extractedFields.mobile ?? "",
            village: draft.parsedSigner.address ?? row.extractedFields.village ?? "",
            district: draft.parsedSigner.district ?? row.extractedFields.district ?? "",
            state: draft.parsedSigner.state ?? row.extractedFields.state ?? ""
          }
        };
      })
    );
    setStatusMessage(copy.recoverDraftsAction+" · "+draftById.size);
    setRecoverableDrafts(prev=>prev.filter(d=>!draftById.has(d.reviewItemId)));
  }

  function handleNavigateAlert(alert: BatchQualityAlert) {
    if (alert.targetTab) setActiveTab(alert.targetTab);
    if (alert.targetFilter) setReviewFilterOverride(alert.targetFilter);
    if (alert.targetRowId) setReviewFocusRowId(alert.targetRowId);
  }

  // Participant Services communications are limited to campaign administrators and coordinators.
  // This only controls visibility; every RPC re-checks authorisation in the database.
  const canCommunicate =
    authorization?.operationalRole === "campaign_admin" || authorization?.operationalRole === "coordinator";

  if (authorization && !authorization.authorized) {
    return (
      <section className="vu-design fc-portal-root" data-mode={themeMode} lang={language} aria-label={here("Field Collection Access Denied")}>
        <style>{PORTAL_SCOPED_STYLES}</style>
        <div className="panel" role="alert">
          <h2>{here("Field Collection Access Restricted")}</h2>
          <p>
            {here("You do not currently hold an active Collector, Volunteer, Reviewer, Coordinator, or Campaign Admin assignment for this campaign (")}{authorization.reason ?? "operational_role_required"}).
          </p>
          {onSignOut && (
            <button type="button" className="secondary-button" onClick={onSignOut}>
              {here("Return to Login / Account Switcher")}
            </button>
          )}
        </div>
      </section>
    );
  }

  const communicateTabLabel = language === "hi" ? "संचार" : language === "or" ? "ଯୋଗାଯୋଗ" : "Communicate";

  return (
    <section
      className="vu-design fc-portal-root"
      data-mode={themeMode}
      lang={language}
      aria-label={here("VoiceUp Field Collection Operational Workbench")}
    >
      <style>{PORTAL_SCOPED_STYLES}</style>

      <header className="fc-portal-header">
        <div>
          <h1 style={{ margin: 0, fontSize: "1.25rem" }}>{copy.portalTitle}</h1>
          <small>
            {here("Role:")}{" "}<strong>{authorization?.operationalRole ?? "verifying..."}</strong>
            {authorization?.jurisdictionScoped ? ` · ${here("Your area only")}` : ` · ${here("The whole campaign")}`}
            {activeQueueDepth > 0 ? ` · ${here("Sheets waiting to be read:")} ${activeQueueDepth}` : ""}
          </small>
        </div>

        <div className="button-row" style={{ alignItems: "center", flexWrap: "wrap", gap: "0.45rem" }}>
          {campaigns.length > 0 && (
            <label>
              <span className="sr-only">{here("Active Campaign")}</span>
              <select
                aria-label={here("Active Field Collection Campaign")}
                value={selectedScope ? `${selectedScope.workspaceId}:${selectedScope.campaignId}` : ""}
                style={{ minHeight: "44px" }}
                onChange={(e) => {
                  const [ws, camp] = e.target.value.split(":");
                  if (ws && camp) {
                    setScopedGeo(undefined);
                    activeBatchKeyRef.current=null;
                    setSelectedScope({ workspaceId: ws, campaignId: camp });
                    setActiveBatchId("");
                    setReviewRows([]);
                  }
                }}
              >
                {campaigns.map((c) => (
                  <option key={`${c.workspaceId}:${c.campaignId}`} value={`${c.workspaceId}:${c.campaignId}`}>
                    {here("Campaign")}{" "}{c.campaignId} ({c.operationalRole})
                  </option>
                ))}
              </select>
            </label>
          )}

          <label style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}>
            <Globe2 size={16} aria-hidden="true" />
            <select
              aria-label={here("Field Collection Language")}
              value={language}
              style={{ minHeight: "44px" }}
              onChange={(e) => {
                const next = e.target.value as FcLanguage;
                setLanguage(next);
                try {
                  window.localStorage.setItem("voiceup-language", next);
                } catch {
                  // Ignore storage errors
                }
              }}
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी</option>
              <option value="or">ଓଡ଼ିଆ</option>
            </select>
          </label>

          <button
            type="button"
            className="secondary-button"
            style={{ minHeight: "44px" }}
            aria-label={here("Toggle Light/Dark Theme")}
            onClick={() => setThemeMode((m) => (m === "light" ? "dark" : "light"))}
          >
            {themeMode === "light" ? <Moon size={16} /> : <Sun size={16} />}
            {themeMode === "light" ? copy.themeDark : copy.themeLight}
          </button>

          <button type="button" className="secondary-button" style={{ minHeight: "44px" }} disabled={busy} onClick={() => void loadAuthorizedPortal()}>
            <RefreshCw size={16} /> {copy.syncAction}
          </button>

          {onSignOut && (
            <button type="button" className="secondary-button" style={{ minHeight: "44px" }} onClick={onSignOut}>
              {copy.signOutAction}
            </button>
          )}
        </div>
      </header>

      <div className="fc-portal-hero" aria-label={here("Quick field actions")}>
        <div>
          <strong>{here("Live Operational Status")}</strong>
          <div className="field-hint">
            {here("Batches:")}{" "}{batches.length}{" "}{here("· Approved:")}{" "}{operationalSummary?.approvedRows ?? 0}{" "}{here("· Pending Review:")}{" "}
            {operationalSummary?.pendingReviewRows ?? reviewRows.filter((r) => r.reviewStatus === "needs_review").length}
          </div>
        </div>
        <div className="button-row" style={{ flexWrap: "wrap", gap: "0.45rem" }}>
          {authorization?.canCapture && (
            <>
              <button
                type="button"
                className="primary-button"
                style={{ minHeight: "44px" }}
                onClick={() => {
                  setActiveTab("capture");
                  setCameraOpen(true);
                }}
              >
                <Camera size={16} /> {copy.quickCaptureCta}
              </button>
              <button
                type="button"
                className="secondary-button"
                style={{ minHeight: "44px" }}
                onClick={() => setActiveTab("upload")}
              >
                <Upload size={16} /> {copy.bulkUploadCta}
              </button>
            </>
          )}
        </div>
      </div>

      {recoverableDrafts.length > 0 && (
        <div className="panel button-row" role="status" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <span>
            <strong>{recoverableDrafts.length}</strong> {copy.offlineDraftsBanner}
          </span>
          <button type="button" className="secondary-button" style={{ minHeight: "44px" }} onClick={handleRecoverOfflineDrafts}>
            {copy.recoverDraftsAction}
          </button>
        </div>
      )}

      {authorization?.canCapture && resumableBatch && resumableBatch.files.length > 0 && (
        <div className="panel button-row" role="status" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <span>
            <strong>{resumableBatch.files.length}</strong> {copy.uploadTab} · {resumableBatch.updatedAt.slice(0, 16)}
          </span>
          <button
            type="button"
            className="secondary-button"
            style={{ minHeight: "44px" }}
            disabled={busy}
            onClick={()=>void resumeStagedFiles()}
          >
            {language==="hi"?"अपलोड फिर शुरू करें":language==="or"?"ଅପଲୋଡ୍ ପୁଣି ଆରମ୍ଭ କରନ୍ତୁ":"Resume Staged Upload"}
          </button>
        </div>
      )}

      <nav className="fc-portal-tabs" role="tablist" aria-label={here("Field Collection Operations")}>
        {(
          [
            { id: "capture", label: copy.captureTab, icon: <Camera size={16} /> },
            { id: "upload", label: `${copy.uploadTab} (${stagedSheets.length})`, icon: <Upload size={16} /> },
            { id: "manual", label: copy.manualTab, icon: <ClipboardEdit size={16} /> },
            { id: "batches", label: `${copy.batchesTab} (${batches.length})`, icon: <FolderKanban size={16} /> },
            { id: "review", label: `${copy.reviewTab} (${reviewRows.length})`, icon: <FileCheck2 size={16} /> },
            ...(canCommunicate
              ? [{ id: "communicate" as const, label: communicateTabLabel, icon: <Send size={16} /> }]
              : []),
            { id: "pipeline" as const, label: language === "hi" ? "पाइपलाइन" : language === "or" ? "ପାଇପଲାଇନ୍" : "Pipeline", icon: <Activity size={16} /> },
            { id: "progress", label: copy.commandTab, icon: <Activity size={16} /> }
          ] as ReadonlyArray<{ id: FieldCollectionPortalTab; label: string; icon: React.ReactNode }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={activeTab === tab.id ? "primary-button" : "secondary-button"}
            onClick={() => {
              setActiveTab(tab.id);
              if (tab.id === "review" && !reviewRows.length && selectedScope && !injectedReviewRows) {
                void loadServerReviewPage(false);
              }
            }}
          >
            {tab.icon} {tab.label}
          </button>
        ))}
      </nav>

      {busy && <div className="field-hint" role="status">{copy.loadingLabel}</div>}
      {statusMessage && <div className="panel" role="status">{tell(statusMessage)}</div>}
      {errorMessage && (
        <div className="error-message panel" role="alert">
          <ShieldAlert size={16} /> {errorMessage}
        </div>
      )}

      {activeTab === "capture" && (
        <div className="panel page-stack">
          <h2>{copy.captureHeading}</h2>
          {selectedScope && authorization?.authorized && (
            <SessionCollectionGeography key={geoScope} language={language} userKey={uploaderKey} workspaceId={selectedScope.workspaceId} campaignId={selectedScope.campaignId}
              campaignSlug={(campaigns.find((c) => c.campaignId === selectedScope.campaignId) as { slug?: string } | undefined)?.slug ?? initialCampaignSlug ?? selectedScope.campaignId}
              required={isRestrictedUploader} onChange={value=>setScopedGeo({key:geoScope,value})} />
          )}
          {selectedScope && authorization?.authorized && authorization.canCapture && authorization.accountId && uploaderKey!=="unknown" &&
            authorization.workspaceId===selectedScope.workspaceId && authorization.campaignId===selectedScope.campaignId &&
            <BatchLocationSave key={geoScope+authorization.accountId} language={language}
              account={authorization.accountId} scope={geoScope} uploader={uploaderKey} geography={sessionGeo}
              save={()=>ensureBatchId("mixed")} replay={async item=>{
                const {batch}=await createOrResumeFieldCollectionBatch(selectedScope.workspaceId,selectedScope.campaignId,{
                  captureSource:"mixed",clientBatchKey:item.batchKey,locationReference:{...item.geography}
                });
                if(liveScope.current!==geoScope || !batch?.batch_id || batch.client_batch_key!==item.batchKey)
                  throw Error("Unverified replay");
                setBatches(prev=>[batch,...prev.filter(b=>b.batch_id!==batch.batch_id)]);
              }}/>}
          {selectedScope && authorization?.canCapture && (
            <PreparedDocumentsPanel scope={selectedScope} accountLabel={authorization.accountId ?? authorization.actorUserId ?? "this account"}
              destinationLabel={`${initialCampaignSlug ?? selectedScope.campaignId}`} geographyReady={Boolean(sessionGeo) || !isRestrictedUploader}
              geographyLabel={geoLabel} stagedSheets={stagedSheets} busy={busy}
              onStage={(files) => handleIngestFiles(files.map((file) => ({ file, sourceKind: "upload" as const }))).then(() => undefined)} />
          )}
          <p className="field-hint">
            {here("Capture 20–30 physical signature sheets back-to-back with real-time framing, blur, glare, skew, auto-capture, and SHA-256 duplicate checks.")}
          </p>
          <div className="button-row" style={{ alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", minHeight: "44px" }}>
              <input
                type="checkbox"
                checked={continuousCapture}
                onChange={(e) => setContinuousCapture(e.target.checked)}
              />
              {here("Continuous multi-sheet capture session")}
            </label>
            <button
              type="button"
              className="primary-button"
              style={{ minHeight: "44px" }}
              disabled={!authorization?.canCapture}
              onClick={() => setCameraOpen(true)}
            >
              <Camera size={16} /> {copy.quickCaptureCta}
            </button>
                        <button
              type="button"
              className="primary-button"
              style={{ minHeight: "44px" }}
              disabled={busy || !stagedSheets.some((s) => s.status === "queued" || s.status === "failed")}
              onClick={() => void processAndUploadQueuedSheets(false)}
            >
              {copy.saveDocuments}
            </button>
            <button
              type="button"
              className="secondary-button"
              style={{ minHeight: "44px" }}
              disabled={busy || !stagedSheets.some((s) => s.status === "queued" || s.status === "failed")}
              onClick={() => void processAndUploadQueuedSheets(true)}
            >
              {copy.extractSignatures} ({stagedSheets.filter((s) => s.status === "queued" || s.status === "failed").length})
            </button>
          </div>
          {cameraOpen && (
            <DocumentCamera
              continuousMode={continuousCapture}
              autoCaptureDefault={false}
              onCapture={(file) => void handleIngestFiles([{ file, sourceKind: "camera" }])}
              onClose={() => setCameraOpen(false)}
            />
          )}
        </div>
      )}

      {activeTab === "upload" && (
        <div className="panel page-stack">
          <h2>{copy.uploadHeading}</h2>
          <label style={{ display: "block" }}>
            <span>{here("Select physical scan photos or multi-page PDF sheets (up to 50 MB per sheet):")}</span>
            <input
              type="file"
              disabled={!canSelectFiles}
              accept="image/*,.pdf,application/pdf"
              multiple
              style={{ display: "block", marginTop: "0.5rem", minHeight: "44px" }}
              onChange={(e) => {
                if (!canSelectFiles) return;
                const chosen = Array.from(e.target.files ?? []).map((file) => ({ file, sourceKind: "upload" as const }));
                void handleIngestFiles(chosen);
              }}
            />
          </label>
          <label style={{ display: "block" }}>
            <span>{here("Or select a whole folder of scans (images and PDFs, in physical order):")}</span>
            <input
              type="file"
              disabled={!canSelectFiles}
              // Folder selection is a non-standard but widely supported attribute (Chromium, Safari, Firefox).
              {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
              multiple
              aria-label={here("Select a folder of scans")}
              style={{ display: "block", marginTop: "0.5rem", minHeight: "44px" }}
              onChange={(e) => {
                if (!canSelectFiles) return;
                const input = e.currentTarget;
                const { accepted, skipped } = collectIngestableFiles(Array.from(input.files ?? []));
                input.value = "";
                setSkippedIngestFiles(skipped);
                void handleBulkIngest(accepted);
              }}
            />
          </label>
          {selectedScope && authorization?.authorized && (
            <details style={{ marginTop: "0.75rem" }}>
              <summary style={{ cursor: "pointer", fontWeight: 600, padding: "0.75rem 0" }}>
                {language === "hi"
                  ? "अपलोड किए गए दस्तावेज़ देखें"
                  : language === "or"
                    ? "ଅପଲୋଡ୍ ହୋଇଥିବା ଦଲିଲ ଦେଖନ୍ତୁ"
                    : here("See what was uploaded")}
              </summary>
              <DocumentArchivePanel
                workspaceId={selectedScope.workspaceId}
                campaignId={selectedScope.campaignId}
                isAdmin={authorization.operationalRole === "campaign_admin"}
                copy={copy}
                refreshKey={stagedSheets.filter((x) => x.status === "uploaded").length}
              />
            </details>
          )}
          {skippedIngestFiles.length > 0 && (
            <div role="status" className="field-hint">
              <strong>{skippedIngestFiles.length}{" "}{here("file(s) were not ingested")}</strong>{" "}{here("(unsupported, empty, hidden or over 50 MB):")}{" "}
              {skippedIngestFiles.slice(0, 8).map((f) => `${f.name} [${f.reason}]`).join("; ")}
              {skippedIngestFiles.length > 8 ? `; and ${skippedIngestFiles.length - 8} more` : ""}
            </div>
          )}
          {ingestTracker.length > 1 && (() => {
            const p = summarizeIngestProgress(ingestTracker);
            return (
              <div role="status" className="field-hint">
                <progress max={p.totalItems} value={p.itemsDone} aria-label={here("Folder ingestion progress")} /> {p.itemsDone} / {p.totalItems}{" "}{here("files staged")}
                {p.failed > 0 && (
                  <>
                    {" "}· <strong>{p.itemsFailed}{" "}{here("failed")}</strong> ({ingestTracker.filter((c) => c.status === "failed").map((c) => `chunk ${c.index + 1}: ${c.error ?? "error"}`).slice(0, 3).join("; ")}){" "}
                    <button type="button" className="secondary-button" style={{ minHeight: "44px" }} disabled={busy} onClick={() => void handleRetryFailedIngest()}>
                      {here("Retry failed chunks (")}{p.failed})
                    </button>
                  </>
                )}
              </div>
            );
          })()}
          <div className="button-row">
                        <button
              type="button"
              className="primary-button"
              style={{ minHeight: "44px" }}
              disabled={busy || !stagedSheets.some((s) => s.status === "queued" || s.status === "failed")}
              onClick={() => void processAndUploadQueuedSheets(false)}
            >
              {copy.saveDocuments}
            </button>
            <button
              type="button"
              className="secondary-button"
              style={{ minHeight: "44px" }}
              disabled={busy || !stagedSheets.some((s) => s.status === "queued" || s.status === "failed")}
              onClick={() => void processAndUploadQueuedSheets(true)}
            >
              {copy.extractSignatures}
            </button>
          </div>
          {stagedSheets.length > 0 && (
            <ul>
              {stagedSheets.slice(0, 40).map((s) => (
                <li key={s.localSheetId} style={{ marginBottom: "0.35rem" }}>
                  <strong>{s.sourceFilename}</strong> ({s.sourceKind}{here(") · Quality")}{" "}{s.quality.overallScore}% ({s.quality.status}) ·{" "}
                  <code>{s.status}</code>
                  {s.reconciledRows ? ` · ${here("Rows read:")} ${s.reconciledRows.length}` : ""}
                  {s.detectedLayout ? ` · ${here("Layout:")} ${s.detectedLayout.layoutKind} (${s.detectedLayout.detectedScripts.join("/")})` : ""}
                  {s.layoutMatch && (s.layoutMatch.status === "unknown" || s.layoutMatch.status === "ambiguous") && (
                    <strong role="status">{" "}{here("· Form not recognised (")}{s.layoutMatch.status}{here("); default parsing used, every row needs review")}</strong>
                  )}
                  {s.layoutMatch?.status === "recognized" && ` · ${here("Form:")} ${s.layoutMatch.templateName} v${s.layoutMatch.version} (${Math.round(s.layoutMatch.score * 100)}%)`}
                  {s.error ? ` — ${s.error}` : ""}{" "}
                  {(s.status === "failed" || s.status === "needs_manual_transcription") && (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => {
                        setManualFallbackSheetId(s.serverSheetId ?? "");
                        setActiveTab("manual");
                      }}
                    >
                      {here("Transcribe Manually")}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {activeTab === "manual" && (
        <form className="panel page-stack" noValidate onSubmit={(e) => void handleManualSubmit(e)}>
          <h2>{copy.manualHeading}</h2>
          {authorization?.canCapture && authorization.accountId && selectedScope &&
            <ManualRecovery key={geoScope+manualFallbackSheetId} account={authorization.accountId}
              workspace={selectedScope.workspaceId} slot={manualSlot(geoScope,manualFallbackSheetId)}
              language={language} disabled={busy}
              fields={{requestId:manualRequestId,name:manualName,mobile:manualMobile,village:manualVillage,district:manualDistrict,state:manualState,note:manualCollectorNote}}
              restore={fields=>{
                if(liveScope.current!==geoScope) return;
                setManualRequestId(fields.requestId ?? crypto.randomUUID());
                setManualName(fields.name); setManualMobile(fields.mobile); setManualVillage(fields.village);
                setManualDistrict(fields.district); setManualState(fields.state); setManualCollectorNote(fields.note);
                setManualConsentConfirmed(false); setManualSms(false); setManualWhatsapp(false); setManualNoOngoing(false);
              }} />}
          {manualFallbackSheetId && (
            <p className="field-hint">
              {here("Transcribing against preserved evidence sheet")}{" "}<code>{manualFallbackSheetId.slice(0, 8)}</code>.
            </p>
          )}
          <label>
            {here("Supporter Full Name *")}
            <input required value={manualName} onChange={(e) => setManualName(e.target.value)} style={{ width: "100%", minHeight: "44px" }} />
          </label>
          <label>
            {here("Mobile Number")}
            <input type="tel" value={manualMobile} onChange={(e) => setManualMobile(e.target.value)} style={{ width: "100%", minHeight: "44px" }} />
          </label>
          <label>
            {here("Village / GP / Ward")}
            <input value={manualVillage} onChange={(e) => setManualVillage(e.target.value)} style={{ width: "100%", minHeight: "44px" }} />
          </label>
          <label>
            {here("District")}
            <input value={manualDistrict} onChange={(e) => setManualDistrict(e.target.value)} style={{ width: "100%", minHeight: "44px" }} />
          </label>
          <label>
            {here("State")}
            <input value={manualState} onChange={(e) => setManualState(e.target.value)} style={{ width: "100%", minHeight: "44px" }} />
          </label>
          <label>
            {here("Collector Note (saved with your attestation, max 500 characters; the reviewer can read it)")}
            <input maxLength={500} value={manualCollectorNote} onChange={(e) => setManualCollectorNote(e.target.value)} style={{ width: "100%", minHeight: "44px" }} />
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", minHeight: "44px" }}>
            <input
              type="checkbox"
              checked={manualConsentConfirmed}
              onChange={(e) => setManualConsentConfirmed(e.target.checked)}
            />
            {copy.consentLabel}
          </label>
          {manualConsentConfirmed && (
            <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
              <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", minHeight: "44px" }}>
                <input type="checkbox" checked={manualSms && !manualNoOngoing} disabled={manualNoOngoing} onChange={(e) => setManualSms(e.target.checked)} />
                <span>{copy.smsConsentLabel}</span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", minHeight: "44px" }}>
                <input type="checkbox" checked={manualWhatsapp && !manualNoOngoing} disabled={manualNoOngoing} onChange={(e) => setManualWhatsapp(e.target.checked)} />
                <span>{copy.whatsappConsentLabel}</span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "0.5rem", minHeight: "44px" }}>
                <input type="checkbox" checked={manualNoOngoing} onChange={(e) => setManualNoOngoing(e.target.checked)} />
                <span>{copy.noCommunicationsLabel}</span>
              </label>
            </fieldset>
          )}
          <p style={{ margin: 0, fontSize: "0.85rem", opacity: 0.8 }}>
            {here("What you tick here is your attestation of what the participant marked on the paper. The reviewer confirms consent independently at approval, and you are recorded as the collector by the server from your sign-in; it cannot be edited here.")}
          </p>
          <button type="submit" className="primary-button" style={{ minHeight: "44px" }} disabled={busy || !authorization?.canCapture}>
            <CheckCircle2 size={16} />{" "}{here("Submit Manual Record")}
          </button>
        </form>
      )}

      {activeTab === "batches" && (
        <div className="panel page-stack">
          <h2>{copy.batchesHeading}</h2>
          {batches.length === 0 ? (
            <p className="field-hint">{here("No server batches recorded for this campaign yet.")}</p>
          ) : (
            <ul>
              {batches.map((b) => (
                <li key={b.batch_id} style={{ marginBottom: "0.55rem" }}>
                  <strong>{here("Batch")}{" "}{b.batch_id.slice(0, 8)}</strong> ({b.capture_source}) · <code>{b.status}</code>{" "}{here("· Sheets:")}{" "}
                  {b.processed_sheets}/{b.total_sheets}{" "}{here("· Approved:")}{" "}{b.approved_rows}/{b.total_rows}
                  {b.failed_rows > 0 ? ` · ${here("Not read:")} ${b.failed_rows}` : ""}{" "}
                  <button
                    type="button"
                    className="secondary-button"
                    style={{ minHeight: "40px" }}
                    onClick={() => {
                      activeBatchKeyRef.current=b.client_batch_key??null;
                      setActiveBatchId(b.batch_id);
                      setStatusMessage(`Resumed active batch ${b.batch_id.slice(0, 8)}.`);
                    }}
                  >
                    {activeBatchId === b.batch_id ? here("Active Batch") : here("Resume Batch")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {activeTab === "review" && (
        <div className="page-stack">
          {!authorization?.canReview && (authorization?.operationalRole === "collector" || authorization?.operationalRole === "volunteer") ? (
            <div className="panel" role="alert">
              <strong>{here("Review Queue Authorization Boundary")}</strong>
              <p>{copy.roleBoundaryNotice}</p>
            </div>
          ) : (
            <>
              <div className="button-row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <strong>{here("Paginated Server Exception Queue (Keyset Cursor, 25/page)")}</strong>
                {!injectedReviewRows && (
                  <div className="button-row" style={{ flexWrap: "wrap", gap: "0.45rem" }}>
                    {authorization?.canReview && fcOps && (
                      <>
                        <button type="button" className="primary-button" style={{ minHeight: "44px" }} disabled={busy} onClick={() => void handleClaimNext()}>
                          {copy.claimNext}
                        </button>
                        {claimMode && (
                          <>
                            <button type="button" className="secondary-button" style={{ minHeight: "44px" }} disabled={busy} onClick={() => void handleReleaseClaims()}>
                              {copy.releaseClaims}
                            </button>
                            <button type="button" className="secondary-button" style={{ minHeight: "44px" }} disabled={busy} onClick={() => { setClaimMode(false); void loadServerReviewPage(false); }}>
                              {copy.showFullQueue}
                            </button>
                          </>
                        )}
                      </>
                    )}
                    {fcOps && (
                      <button type="button" className="secondary-button" style={{ minHeight: "44px" }} disabled={busy} onClick={() => void handleShowParked()}>
                        {copy.incompleteView}
                      </button>
                    )}
                    <button type="button" className="secondary-button" style={{ minHeight: "44px" }} disabled={busy} onClick={() => { setClaimMode(false); setParkedMode(false); void loadServerReviewPage(false); }}>
                      <RefreshCw size={16} />{" "}{here("Refresh Queue")}
                    </button>
                  </div>
                )}
              </div>
              <MobileEvidenceReview
                sourceReview={authorization?.canApprove && selectedScope && !injectedReviewRows ? current => <SourceReview key={current.sheetId} language={language} rows={reviewRows.filter(r=>r.sheetId===current.sheetId)} scope={selectedScope} add={()=>{
                  sheetBatchRef.current.set(current.sheetId,current.batchId);
                  setManualFallbackSheetId(current.sheetId); setActiveTab("manual");
                }} /> : undefined}
                rows={reviewRows}
                canApprove={Boolean(authorization?.canApprove)}
                busy={busy}
                duplicatesByRowId={duplicatesByRowId}
                attestationsByRowId={attestationsByRowId}
                translations={copy}
                focusRowId={reviewFocusRowId}
                initialFilter={reviewFilterOverride}
                hasMore={hasMoreReviewRows}
                onLoadMore={() => void loadServerReviewPage(true)}
                onUpdateRowFields={(rowId, nextFields) => {
                  const updatedRow = reviewRows.find(row=>row.rowId===rowId);
                  setReviewRows(prev=>prev.map(row=>row.rowId===rowId ? {...row,extractedFields:nextFields} : row));
                  if (updatedRow && authorization?.accountId && selectedScope) {
                    const draftScope = {
                      accountKey: authorization.accountId,
                      workspaceId: selectedScope.workspaceId,
                      campaignId: selectedScope.campaignId
                    };
                    const draft = buildOfflineReviewDraft(
                      {
                        id: rowId,
                        campaignId: selectedScope.campaignId,
                        fileName: updatedRow.sourceFilename,
                        createdAt: updatedRow.createdAt,
                        extractedText: "",
                        status: "Needs review",
                        reviewVersion: updatedRow.rowVersion,
                        parsedSigner: {
                          name: nextFields.name ?? "",
                          email: "",
                          phone: nextFields.mobile ?? "",
                          whatsappNumber: "",
                          telegramHandle: "",
                          otpVerified: false,
                          selectedAuthorityId: "",
                          selectedAuthorityName: "",
                          country: "India",
                          state: nextFields.state ?? "",
                          district: nextFields.district ?? "",
                          block: "",
                          panchayat: "",
                          address: nextFields.village ?? "",
                          postalCode: "",
                          comment: ""
                        }
                      },
                      {
                        accountKey: authorization.accountId,
                        workspaceId: selectedScope.workspaceId
                      }
                    );
                    void persistReviewEdit(draftScope,draft).catch(()=>false).then(saved=>{
                      if(!saved && liveScope.current===geoScope) setErrorMessage(copy.storageFailed);
                    });
                  }
                }}
                onApproveRow={handleApproveRowDefault}
                onBulkApproveRows={handleBulkApproveDefault}
                onRejectRow={handleRejectRowDefault}
                onParkRow={fcOps ? handleParkRow : undefined}
                onResumeRow={fcOps && parkedMode ? handleResumeRow : undefined}
                onCorrectAndRequeueRow={handleCorrectAndRequeueRow}
              />
            </>
          )}
        </div>
      )}

      {activeTab === "communicate" && (
        canCommunicate && selectedScope ? (
          <ParticipantNotificationTab
            key={`${selectedScope.workspaceId}:${selectedScope.campaignId}`}
            workspaceId={selectedScope.workspaceId}
            campaignId={selectedScope.campaignId}
            language={language}
          />
        ) : (
          <div className="panel" role="alert">
            <strong>{here("Participant communications")}</strong>
            <p>{here("Only a Campaign Admin or Coordinator can contact participants.")}</p>
          </div>
        )
      )}

      {activeTab === "pipeline" && selectedScope && (
        <PipelineDashboard
          key={`${selectedScope.workspaceId}:${selectedScope.campaignId}`}
          workspaceId={selectedScope.workspaceId}
          campaignId={selectedScope.campaignId}
          language={language}
          rpc={supabaseRpc}
          canManageTeams={Boolean(authorization?.canAssign)}
          canResolveGeography={authorization?.campaignWide === true && Boolean(authorization?.canAssign)}
        />
      )}

      {activeTab === "progress" && (
        <OperationsCommandCenter
          authorization={authorization}
          batches={batches}
          reviewRows={reviewRows}
          stagedSheets={stagedSheets}
          operationalSummary={operationalSummary}
          activeQueueDepth={activeQueueDepth}
          failedJobsCount={failedJobsCount}
          layoutTemplates={layoutTemplates}
          correctionRules={correctionRules}
          capacityReport={capacityReport}
          workerProgress={workerProgress}
          language={language}
          translations={copy}
          busy={busy}
          onRetryFailedJobs={() => void handleRetryFailed()}
          onRunQueueWorker={() => void handleRunQueueWorker()}
          onRunServerWorkerTick={authorization?.campaignWide === true && (authorization?.canReview || authorization?.canAssign) ? () => void handleRunServerWorkerTick() : undefined}
          onPauseQueueWorker={() => activeWorkerRef.current?.pause()}
          onInterruptQueueWorker={() => activeWorkerAbortRef.current?.abort()}
          onNavigateAlert={handleNavigateAlert}
          onSaveCorrectionRule={async (rule) => {
            if (!selectedScope) return;
            setBusy(true);
            try {
              const res = await saveAdaptiveCorrectionRule(selectedScope.workspaceId, selectedScope.campaignId, rule);
              setCorrectionRules((prev) => [res.rule, ...prev]);
              setStatusMessage(`Saved non-PII correction rule: "${rule.sourcePattern}" → "${rule.replacementValue}".`);
            } catch (err) {
              setErrorMessage(err instanceof Error ? err.message : "Unable to save correction rule.");
            } finally {
              setBusy(false);
            }
          }}
          onConfirmAllocation={async (batchId, assignedReviewerUserId) => {
            if (!selectedScope) return;
            setBusy(true);
            try {
              await allocateFieldCollectionWork(selectedScope.workspaceId, selectedScope.campaignId, {
                batchId,
                assignedReviewerUserId
              });
              setStatusMessage(`Assigned batch ${batchId.slice(0, 8)} with human confirmation.`);
              await loadAuthorizedPortal();
            } catch (err) {
              setErrorMessage(err instanceof Error ? err.message : "Work allocation failed.");
            } finally {
              setBusy(false);
            }
          }}
          onScanBlankFormHeader={scanBlankFormHeader}
          onSaveLayoutTemplate={async (name, columnOrder, headerText) => {
            if (!selectedScope) return;
            setBusy(true);
            try {
              const columnMap = Object.fromEntries(columnOrder.map((col, idx) => [String(idx), col]));
              await saveSheetLayoutTemplate(selectedScope.workspaceId, selectedScope.campaignId, {
                templateName: name,
                columnMap,
                headerDefaults: {},
                headerSignature: headerText ? learnHeaderSignature(headerText) : []
              });
              setStatusMessage(`Saved versioned layout template "${name}".`);
              await loadAuthorizedPortal();
            } catch (err) {
              setErrorMessage(err instanceof Error ? err.message : "Unable to save layout template.");
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </section>
  );
}
