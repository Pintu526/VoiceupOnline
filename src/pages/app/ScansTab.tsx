import { DeskNotice, FieldDeskTask, FieldQueue } from "./FieldDesk";
import { deskAccess, inMyArea } from "../../fieldCollection/deskAccess";
import { phrase, here, tell } from "../../i18n/phrases";
import { PaperLocation } from "../../fieldCollection/PaperLocation";
import { paperTargets } from "../../businessOs/location/smart/model";
import { assignDocumentedResidence } from "../../businessOs/location/persistence/paperLocation";
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileSpreadsheet,
  FileScan,
  FileText,
  Plus,
  QrCode,
  RotateCw,
  SearchCheck,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  UsersRound
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { AuditLogEntry, Campaign, ConfirmationQueueItem, ScanCaptureMetadata, ScanReviewItem, Signer } from "../../types";
import {
  approvePaperBatchWithRecovery,
  createPaperBatchRowOutcome,
  createScanApprovalCounts,
  createScanApprovalLock,
  retryFailedPaperBatch,
  selectRetryableBatchRows,
  type PaperBatchProgress,
  type PaperBatchRowOutcome,
  type PaperScanApprovalRunOptions,
  type ScanApprovalCounts,
  type ScanApprovalLock
} from "../../scanApproval";
import {
  confirmationTemplatePreviews,
  createEnvironmentActivationUrl,
  emailConfirmationAdapter,
  renderFieldCollectionNotificationMessage,
  resolveCampaignCommunicationPolicy,
  smsConfirmationAdapter,
  whatsappConfirmationAdapter
} from "../../confirmationQueue";
import {
  getCurrentAuthUser,
  getCurrentWorkspaceId,
  getFieldCollectionRoleDashboard,
  isBackendConfigured,
  listFieldCollectionCommunications,
  retryFieldCollectionNotification,
  type FieldCollectionServerDashboardPayload
} from "../../backend";
import {
  buildPaperCaptureMetadata,
  hasCompletePaperConsent,
  paperReviewCopy,
  resolveCampaignPaperConsentPolicy,
  updatePaperScanDraft
} from "../../paperScanCapture";
import { compressScanImage, validateScanImageFile } from "../../mobileScanCapture";
import { parseSignerFromText } from "../../lib";
import { Panel } from "../../ui/Panel";
import { Field } from "../../ui/Field";
import { NoCampaignPanel } from "../../ui/NoCampaignPanel";
import { useTranslation } from "../../i18n/useTranslation";
import { getPublicCampaignUrlForOrigin } from "../../utils/links";
import {
  createDocumentDiagnosticId,
  DOCUMENT_CAMERA_RECOMMENDATION_MESSAGE,
  logDocumentIntelligenceStage,
  logFieldCollectionTrace
} from "../../documentIntelligence";
import {
  manualAiBatchExtractionPrompt,
  manualAiExtractionPrompt,
  parseManualAiBatchImport,
  parseManualAiImport,
  shouldApplyAiField
} from "../../documentIntelligence/manualAiImport";
import {
  buildFieldCollectionRoleDashboard,
  paginateFieldCollectionList,
  type FieldCollectionRoleDashboard,
  type FieldCollectionRoleView,
  type FieldCollectionViewerContext
} from "../../fieldCollectionDashboards";
import {
  buildOfflineReviewDraft,
  buildStagedUploadKey,
  computeFileSha256,
  deleteStagedBatchFileBinary,
  loadStagedBatchFileBinary,
  readOfflineReviewDrafts,
  readResumableBatch,
  reconcileOfflineDraftsWithServer,
  stageBatchFileBinary,
  verifyReselectedBatchFile,
  writeOfflineReviewDrafts,
  writeResumableBatch,
  type FieldCollectionRecoveryScope,
  type OfflineDraftReconciliationResult,
  type ResumableBatchFileState,
  type ResumableFieldCollectionBatch
} from "../../fieldCollectionRecovery";
import { canonicalPublicSigningPhone } from "../../publicSigningJourney";
import { normalizeEmailIdentifier } from "../../universalIdentity";
import { DocumentCamera } from "../../documentCamera";
import {
  fetchCampaignDailyTarget,
  saveCampaignDailyTarget,
  type CampaignDailyTargetState
} from "../../fieldCollection/campaignTargetClient";
import {
  buildScanReviewItemsFromCsv,
  previewSupporterCsvImport,
  type CsvSupporterImportPreview
} from "../../fieldCollection/csvSupporterImport";

interface ScansTabProps {
  organizationLock?: string;
  activeCampaign: Campaign | undefined;
  scanItems: ScanReviewItem[];
  campaignSigners: Signer[];
  setScanItems: React.Dispatch<React.SetStateAction<ScanReviewItem[]>>;
  confirmationQueue: ConfirmationQueueItem[];
  auditLogs?: AuditLogEntry[];
  scanText: string;
  setScanText: React.Dispatch<React.SetStateAction<string>>;
  isScanning: boolean;
  scanMessage: string;
  secureFieldUploadAvailable: boolean;
  secureFieldUploadMessage: string;
  /** Why uploading is not available, as the access check found it. */
  secureFieldUploadReason?: string;
  onUploadScan: (file: File, metadata?: ScanCaptureMetadata) => Promise<boolean>;
  onOpenPrivateScan: (scan: ScanReviewItem) => Promise<string>;
  onCreateManualScanItem: () => void;
  onUpdateScanParsedSigner: (
    scanId: string,
    field: keyof ScanReviewItem["parsedSigner"],
    value: string
  ) => void;
  onApproveScan: (scan: ScanReviewItem | ScanReviewItem[], options?: PaperScanApprovalRunOptions) => Promise<ScanApprovalCounts>;
}

const guidedReviewFields = [
  ["name", "name"],
  ["phone", "mobile"],
  ["address", "village"],
  ["district", "district"],
  ["state", "state"]
] as const;

type GuidedReviewField = (typeof guidedReviewFields)[number][0];

function getFieldConfidence(field: GuidedReviewField, value: string) {
  const trimmedValue = value.trim();
  if (!trimmedValue) return { level: "missing", score: 0 } as const;
  if (field === "phone") {
    const digits = trimmedValue.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
    return /^\d{10}$/.test(digits)
      ? { level: "high", score: 94 } as const
      : { level: "low", score: 42 } as const;
  }
  if (field === "name" && trimmedValue.length < 3) {
    return { level: "low", score: 48 } as const;
  }
  return { level: "high", score: field === "name" ? 92 : 88 } as const;
}

export function ScansTab({
  organizationLock,
  activeCampaign,
  scanItems,
  campaignSigners,
  setScanItems,
  confirmationQueue,
  auditLogs,
  scanText,
  setScanText,
  isScanning,
  scanMessage,
  secureFieldUploadAvailable,
  secureFieldUploadMessage,
  secureFieldUploadReason = "",
  onUploadScan,
  onOpenPrivateScan,
  onCreateManualScanItem,
  onUpdateScanParsedSigner,
  onApproveScan
}: ScansTabProps) {
  const { t, language } = useTranslation();
  const say = (english: string) => phrase(language, english);
  const captureUploadInFlight = useRef(false);
  const approvalLockRef = useRef<ScanApprovalLock>(createScanApprovalLock());
  const [approvingScanItemIds, setApprovingScanItemIds] = useState<Set<string>>(new Set());
  const [isBatchApproving, setIsBatchApproving] = useState(false);
  const [approvalMessage, setApprovalMessage] = useState("");
  const [approvalMessageIsError, setApprovalMessageIsError] = useState(false);
  const [serverOutboxItems, setServerOutboxItems] = useState<ConfirmationQueueItem[]>([]);
  const [retryingOutboxId, setRetryingOutboxId] = useState("");
  const [batchProgress, setBatchProgress] = useState<PaperBatchProgress | null>(null);
  const [batchOutcomes, setBatchOutcomes] = useState<PaperBatchRowOutcome[]>([]);
  const [pendingBatchFiles, setPendingBatchFiles] = useState<File[]>([]);
  const [batchPaused, setBatchPaused] = useState(false);
  const [savedBatchSnapshot, setSavedBatchSnapshot] = useState<ResumableFieldCollectionBatch | null>(null);
  const [autoEnhanceContrast, setAutoEnhanceContrast] = useState(true);
  const [evidenceZoom, setEvidenceZoom] = useState(1);
  const [evidenceRotation, setEvidenceRotation] = useState(0);
  const [showBatchTable, setShowBatchTable] = useState(false);
  const [roleView, setRoleView] = useState<FieldCollectionRoleView>("volunteer");
  const [serverDashboard, setServerDashboard] = useState<FieldCollectionServerDashboardPayload | null>(null);
  const [dashboardDenied, setDashboardDenied] = useState(false);
  const [recoveryAccountKey, setRecoveryAccountKey] = useState(() => (isBackendConfigured ? "" : "local-operator"));
  const [recoveryStorageError, setRecoveryStorageError] = useState("");
  const dirtyDraftIdsRef = useRef<Set<string>>(new Set());
  const reconciliationSettledRef = useRef(false);
  const batchReselectInputRef = useRef<HTMLInputElement | null>(null);
  const [collectorDashboardFilter, setCollectorDashboardFilter] = useState("");
  const [importedPage, setImportedPage] = useState(1);
  const [auditPage, setAuditPage] = useState(1);
  const [isOffline, setIsOffline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine === false : false));
  const [draftRecovery, setDraftRecovery] = useState<OfflineDraftReconciliationResult | null>(null);
  const [selectedCaptureFile, setSelectedCaptureFile] = useState<File | null>(null);
  const [capturePreviewUrl, setCapturePreviewUrl] = useState("");
  const [captureRotation, setCaptureRotation] = useState(0);
  const [captureProgress, setCaptureProgress] = useState(0);
  const [captureError, setCaptureError] = useState("");
  const [capturedAt, setCapturedAt] = useState("");
  const [sourceBatchId, setSourceBatchId] = useState(() => `batch-${new Date().toISOString().slice(0, 10)}`);
  const [collectorId, setCollectorId] = useState("");
  const [collectorName, setCollectorName] = useState("");
  const [paperConsentRecorded, setPaperConsentRecorded] = useState(false);
  const [consentAttestedAt, setConsentAttestedAt] = useState<string>();
  const [smsConsent, setSmsConsent] = useState(false);
  const [whatsappConsent, setWhatsappConsent] = useState(false);
  const [noOngoingCommunications, setNoOngoingCommunications] = useState(false);
  const [consentPurpose, setConsentPurpose] = useState("Paper support confirmation");
  const [reviewIndex, setReviewIndex] = useState(0);
  const [privateEvidence, setPrivateEvidence] = useState<{ scanId: string; url?: string; failed?: boolean }>();
  const evidenceRequest = useRef(0);
  const [showCaptureNext, setShowCaptureNext] = useState(false);
  const [chosenStep, setFieldCollectionStep] = useState<1 | 2 | 3 | 4>(1);
  const [wizardApprovalSuccess, setWizardApprovalSuccess] = useState(false);
  const [ocrDiagnosticId, setOcrDiagnosticId] = useState("");
  const [documentCameraOpen, setDocumentCameraOpen] = useState(false);
  const [cameraAutoUploadPending, setCameraAutoUploadPending] = useState(false);
  const lastUploadedDiagnosticIdRef = useRef("");
  const cameraInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => {
    if (capturePreviewUrl) URL.revokeObjectURL(capturePreviewUrl);
  }, [capturePreviewUrl]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  function getActiveRecoveryScope(cId = activeCampaign?.id): FieldCollectionRecoveryScope | null {
    const wsId = getCurrentWorkspaceId();
    const acct = recoveryAccountKey.trim();
    if (!wsId || !cId || !acct) return null;
    return { accountKey: acct, workspaceId: wsId, campaignId: cId };
  }

  useEffect(() => {
    let active = true;
    if (!isBackendConfigured) {
      setRecoveryAccountKey("local-operator");
      return () => { active = false; };
    }
    void getCurrentAuthUser()
      .then((user) => {
        if (active) setRecoveryAccountKey(user?.id ?? "");
      })
      .catch(() => {
        if (active) setRecoveryAccountKey("");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const wsId = getCurrentWorkspaceId();
    const cId = activeCampaign?.id;
    if (!isBackendConfigured || !wsId || !cId) {
      setServerDashboard(null);
      setDashboardDenied(false);
      return;
    }
    let active = true;
    void getFieldCollectionRoleDashboard(wsId, cId)
      .then((payload) => {
        if (!active) return;
        setServerDashboard(payload);
        setDashboardDenied(false);
        setRoleView(payload.authorizedRole);
      })
      .catch(() => {
        if (!active) return;
        setServerDashboard(null);
        setDashboardDenied(true);
      });
    return () => { active = false; };
  }, [activeCampaign?.id, recoveryAccountKey, scanItems.length]);

  useEffect(() => {
    const scope = getActiveRecoveryScope();
    dirtyDraftIdsRef.current.clear();
    reconciliationSettledRef.current = false;
    setRecoveryStorageError("");
    if (!scope) {
      setDraftRecovery(null);
      setSavedBatchSnapshot(null);
      return;
    }
    let active = true;
    setSavedBatchSnapshot(readResumableBatch(scope));
    void readOfflineReviewDrafts(scope).then((res) => {
      if (!active) return;
      if (!res.ok && res.errorCode !== "expired" && res.errorMessage) {
        setRecoveryStorageError(res.errorMessage);
      }
      if (res.drafts.length > 0) {
        const reconciled = reconcileOfflineDraftsWithServer(
          res.drafts,
          scanItems.filter((item) => item.campaignId === scope.campaignId),
          scope
        );
        if (reconciled.applicable.length > 0 || reconciled.staleConflicts.length > 0) {
          setDraftRecovery(reconciled);
        } else {
          setDraftRecovery(null);
        }
      } else {
        setDraftRecovery(null);
      }
      reconciliationSettledRef.current = true;
    });
    return () => { active = false; };
  }, [activeCampaign?.id, recoveryAccountKey]);

  useEffect(() => {
    const scope = getActiveRecoveryScope();
    if (!scope || !reconciliationSettledRef.current) return;
    const needsReviewIds = new Set(
      scanItems
        .filter((item) => item.campaignId === scope.campaignId && item.status === "Needs review")
        .map((item) => item.id)
    );
    for (const id of [...dirtyDraftIdsRef.current]) {
      if (!needsReviewIds.has(id)) {
        dirtyDraftIdsRef.current.delete(id);
      }
    }
    if (dirtyDraftIdsRef.current.size === 0) return;
    const dirtyDrafts = scanItems
      .filter((item) => item.campaignId === scope.campaignId && item.status === "Needs review" && dirtyDraftIdsRef.current.has(item.id))
      .map((item) => buildOfflineReviewDraft(item, { accountKey: scope.accountKey, workspaceId: scope.workspaceId }));
    void writeOfflineReviewDrafts(scope, dirtyDrafts, dirtyDraftIdsRef.current).then((res) => {
      if (!res.ok && res.errorMessage) {
        setRecoveryStorageError(res.errorMessage);
      }
    });
  }, [activeCampaign?.id, recoveryAccountKey, scanItems]);

  useEffect(() => {
    // Clear private signed URLs and batch state when switching campaigns to prevent stale exposure.
    evidenceRequest.current += 1;
    setPrivateEvidence(undefined);
    setBatchOutcomes([]);
    setBatchProgress(null);
    setServerOutboxItems([]);
    const wsId = getCurrentWorkspaceId();
    const cId = activeCampaign?.id;
    if (isBackendConfigured && wsId && cId) {
      let active = true;
      void listFieldCollectionCommunications(wsId, cId)
        .then((items) => { if (active) setServerOutboxItems(items); })
        .catch(() => { if (active) setServerOutboxItems([]); });
      return () => { active = false; };
    }
  }, [activeCampaign?.id, confirmationQueue.length]);

  useEffect(() => {
    if (!cameraAutoUploadPending || !selectedCaptureFile) return;
    setCameraAutoUploadPending(false);
    void uploadSelectedCapture();
  }, [cameraAutoUploadPending, selectedCaptureFile]);
  if (!activeCampaign) {
    return (
      <NoCampaignPanel
        title={t("scans.noCampaign.title")}
        description={t("scans.noCampaign.description")}
      />
    );
  }

  const activeCampaignId = activeCampaign.id;
  const consentPolicy = resolveCampaignPaperConsentPolicy(activeCampaign);
  const commPolicy = resolveCampaignCommunicationPolicy(activeCampaign);
  const confirmationPreviewUrl = createEnvironmentActivationUrl(activeCampaign.slug, "<opaque-one-time-token>", {
    runtimeOrigin: typeof window !== "undefined" ? window.location.origin : undefined
  });
  const voidKeepUrlUtil = getPublicCampaignUrlForOrigin;
  const access = deskAccess({ connected: isBackendConfigured, available: secureFieldUploadAvailable, reason: secureFieldUploadReason, role: serverDashboard?.authorizedRole, areaOnly: serverDashboard?.jurisdictionScoped });
  // Looking only: the rows are shown as they are, without the steps for adding and approving.
  const fieldCollectionStep = access.mayWork ? chosenStep : 3;
  const campaignScanItems = inMyArea(scanItems.filter((item) => item.campaignId === activeCampaign.id), serverDashboard ? { areaOnly: serverDashboard.jurisdictionScoped, ids: serverDashboard.scanItems.map((item) => item.id) } : undefined);
  const reviewQueueItems = campaignScanItems.filter((item) => item.status === "Needs review");
  const importedSupporters = campaignSigners.filter((signer) => signer.source === "scan");
  const duplicateOrRejectedSigners = campaignSigners.filter(
    (signer) => signer.status === "duplicate" || signer.status === "rejected"
  );
  const rejectedScanItems = campaignScanItems.filter((item) => item.status === "Rejected");
  const districtCount = new Set(campaignSigners.map((signer) => signer.district).filter(Boolean)).size;
  const blockCount = new Set(campaignSigners.map((signer) => signer.block).filter(Boolean)).size;
  const panchayatCount = new Set(campaignSigners.map((signer) => signer.panchayat).filter(Boolean)).size;
  const duplicateReviewItems = reviewQueueItems.filter((item) =>
    campaignSigners.some((signer) => {
      if (signer.campaignId !== item.campaignId) return false;
      const reviewPhone = canonicalPublicSigningPhone(item.parsedSigner.phone);
      const samePhone = reviewPhone !== null && reviewPhone === canonicalPublicSigningPhone(signer.phone);
      const sameCanonicalPhone = reviewPhone !== null && reviewPhone === canonicalPublicSigningPhone(signer.canonicalPhone);
      const reviewEmail = normalizeEmailIdentifier(item.parsedSigner.email);
      const sameVerifiedEmail =
        Boolean(reviewEmail) &&
        signer.emailOwnershipVerified === true &&
        reviewEmail === normalizeEmailIdentifier(signer.email);
      const sameNameLocation =
        item.parsedSigner.name &&
        signer.name &&
        item.parsedSigner.name.trim().toLowerCase() === signer.name.trim().toLowerCase() &&
        [item.parsedSigner.state, item.parsedSigner.district, item.parsedSigner.block, item.parsedSigner.panchayat]
          .join("|")
          .toLowerCase() ===
          [signer.state, signer.district, signer.block, signer.panchayat].join("|").toLowerCase();
      return samePhone || sameCanonicalPhone || sameVerifiedEmail || sameNameLocation;
    })
  );
  const missingPhoneReviewItems = reviewQueueItems.filter((item) => !item.parsedSigner.phone.trim());
  const attributedScanCount = campaignScanItems.filter((item) => item.collectorId || item.collectorName).length;
  const approvedScanItems = campaignScanItems.filter((item) => item.status === "Approved");
  const currentReviewItem = reviewQueueItems[Math.min(reviewIndex, Math.max(0, reviewQueueItems.length - 1))];
  const campaignConfirmationQueue = (() => {
    const byKey = new Map<string, ConfirmationQueueItem>();
    const keyOf = (entry: ConfirmationQueueItem) => `${entry.campaignId}:${entry.supporterId}:${entry.channel}:${entry.templateKey}`;
    for (const item of confirmationQueue.filter((entry) => entry.campaignId === activeCampaign.id)) byKey.set(keyOf(item), item);
    for (const item of serverOutboxItems.filter((entry) => entry.campaignId === activeCampaign.id)) byKey.set(keyOf(item), item);
    return [...byKey.values()];
  })();
  const manualReviewSigner = parseSignerFromText(scanText);
  const firstIncompleteField = currentReviewItem
    ? guidedReviewFields.find(([field]) =>
        getFieldConfidence(field, currentReviewItem.parsedSigner[field]).level !== "high"
      )?.[0]
    : undefined;
  const cameraRecommended = scanMessage === DOCUMENT_CAMERA_RECOMMENDATION_MESSAGE;
  const currentDuplicateConflict = currentReviewItem ? duplicateReviewItems.some((entry) => entry.id === currentReviewItem.id) : false;
  const authorizedDashboardViewer: FieldCollectionViewerContext = serverDashboard
    ? {
        authorizedRole: serverDashboard.authorizedRole,
        actorUserId: serverDashboard.actorUserId,
        accountId: serverDashboard.accountId,
        coordinatorId: serverDashboard.coordinatorId
      }
    : {
        authorizedRole: isBackendConfigured ? "collector" : "campaign_admin",
        actorUserId: recoveryAccountKey || undefined
      };
  const [dailyTarget, setDailyTarget] = useState<number>(25);
  const [dailyTargetInput, setDailyTargetInput] = useState<string>("25");
  const [dailyTargetMeta, setDailyTargetMeta] = useState<CampaignDailyTargetState | null>(null);
  const [dailyTargetSaving, setDailyTargetSaving] = useState(false);
  const [dailyTargetNotice, setDailyTargetNotice] = useState<string>("");
  const [dailyTargetError, setDailyTargetError] = useState<string>("");
  const [csvImportFileName, setCsvImportFileName] = useState("");
  const csvScope = JSON.stringify([getCurrentWorkspaceId(), recoveryAccountKey, activeCampaignId]);
  const csvRead = useRef(0);
  const [csvSelection, setCsvImportPreview] = useState<(CsvSupporterImportPreview & { scope: string }) | null>(null);
  const csvImportPreview = csvSelection?.scope === csvScope ? csvSelection : null;
  useEffect(() => {
    setCsvImportPreview(null);
    setCsvImportConsent(false);
    setCsvImportNotice("");
    return () => { csvRead.current++; };
  }, [csvScope]);
  const [csvImportConsent, setCsvImportConsent] = useState(false);
  const [csvIncludeMissingPhone, setCsvIncludeMissingPhone] = useState(false);
  const [csvImportNotice, setCsvImportNotice] = useState("");
  useEffect(() => {
    const wsId = getCurrentWorkspaceId();
    if (!isBackendConfigured || !wsId || !activeCampaign.id) {
      setDailyTargetMeta(null);
      setDailyTarget(25);
      setDailyTargetInput("25");
      return;
    }
    let active = true;
    setDailyTargetError("");
    void fetchCampaignDailyTarget(activeCampaign.id, wsId)
      .then((state) => {
        if (!active) return;
        setDailyTargetMeta(state);
        setDailyTarget(state.dailyTarget);
        setDailyTargetInput(String(state.dailyTarget));
      })
      .catch(() => {
        if (!active) return;
        setDailyTargetMeta(null);
      });
    return () => { active = false; };
  }, [activeCampaign.id, recoveryAccountKey]);
  async function handleSaveDailyTarget() {
    const parsed = Math.round(Number(dailyTargetInput));
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 50000) {
      setDailyTargetError("Enter a target between 1 and 50,000.");
      return;
    }
    if (!activeCampaign) return;
    const campaignId = activeCampaign.id;
    setDailyTargetSaving(true);
    setDailyTargetError("");
    setDailyTargetNotice("");
    try {
      const saved = await saveCampaignDailyTarget({
        campaignId,
        dailyTarget: parsed,
        expectedRevision: dailyTargetMeta?.revision
      });
      setDailyTargetMeta(saved);
      setDailyTarget(saved.dailyTarget);
      setDailyTargetInput(String(saved.dailyTarget));
      setDailyTargetNotice(`Saved r${saved.revision}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unable to save daily target.";
      if (msg.includes("revision_conflict")) {
        setDailyTargetError("Target was updated by another admin. Reloaded latest value.");
        void fetchCampaignDailyTarget(campaignId)
          .then((latest) => {
            setDailyTargetMeta(latest);
            setDailyTarget(latest.dailyTarget);
            setDailyTargetInput(String(latest.dailyTarget));
          })
          .catch(() => undefined);
      } else {
        setDailyTargetError(msg);
      }
    } finally {
      setDailyTargetSaving(false);
    }
  }
  const roleDashboard: FieldCollectionRoleDashboard = buildFieldCollectionRoleDashboard({
    roleView: authorizedDashboardViewer.authorizedRole === "campaign_admin" ? roleView : authorizedDashboardViewer.authorizedRole,
    viewerContext: authorizedDashboardViewer,
    campaignId: activeCampaign.id,
    scanItems: serverDashboard ? serverDashboard.scanItems : campaignScanItems,
    supporters: serverDashboard ? serverDashboard.supporters : campaignSigners,
    outboxItems: serverDashboard ? serverDashboard.outboxItems : campaignConfirmationQueue,
    auditLogs: serverDashboard ? serverDashboard.auditLogs : auditLogs,
    collectorFilter: collectorDashboardFilter || collectorId || collectorName,
    dailyTarget
  });
  const importedSlice = paginateFieldCollectionList(importedSupporters, importedPage, 25);
  const auditSlice = paginateFieldCollectionList(roleDashboard.auditHistory, auditPage, 25);

  function handleReviewKeyboard(event: React.KeyboardEvent) {
    if (!event.altKey) return;
    if (event.key === "ArrowLeft" && reviewQueueItems.length > 1) {
      event.preventDefault();
      setReviewIndex((value) => Math.max(0, value - 1));
    } else if (event.key === "ArrowRight" && reviewQueueItems.length > 1) {
      event.preventDefault();
      setReviewIndex((value) => Math.min(reviewQueueItems.length - 1, value + 1));
    } else if (event.key === "Enter" && currentReviewItem && access.mayWork && !isBatchApproving && !approvingScanItemIds.has(currentReviewItem.id)) {
      event.preventDefault();
      void approveWizardReviewItem(currentReviewItem);
    }
  }

  function updateManualReviewField(label: string, value: string) {
    setScanText((current) => {
      const fieldLine = new RegExp(`^${label}:[ \\t]*[^\\r\\n]*$`, "mi");
      if (fieldLine.test(current)) {
        return current.replace(fieldLine, `${label}: ${value}`);
      }
      return `${current.trimEnd()}\n${label}: ${value}`;
    });
  }

  function selectCaptureFile(file: File) {
    if (!access.mayWork || captureUploadInFlight.current) return false;
    const nextDiagnosticId = createDocumentDiagnosticId(file.name);
    logDocumentIntelligenceStage(nextDiagnosticId, "1. Image received", {
      fileName: file.name,
      fileType: file.type,
      fileSizeBytes: file.size,
      lastModified: file.lastModified
    });
    const validationError = validateScanImageFile(file);
    if (validationError) {
      setCaptureError(
        validationError === "file_too_large"
          ? t("scans.capture.fileTooLarge")
          : t("scans.capture.unsupportedFile")
      );
      return false;
    }
    setCaptureError("");
    setOcrDiagnosticId(nextDiagnosticId);
    setSelectedCaptureFile(file);
    setCapturePreviewUrl(URL.createObjectURL(file));
    setCaptureRotation(0);
    setCaptureProgress(10);
    setCapturedAt(new Date().toISOString());
    setWizardApprovalSuccess(false);
    setFieldCollectionStep(1);
    return true;
  }

  function syncBatchRecoveryState(nextPending: readonly File[], paused = batchPaused) {
    const scope = getActiveRecoveryScope(activeCampaignId);
    if (!scope) return;
    if (!nextPending.length) {
      const prevFiles = savedBatchSnapshot?.files ?? [];
      for (const pf of prevFiles) {
        if (pf.stagedKey) void deleteStagedBatchFileBinary(pf.stagedKey);
      }
      const cleared = writeResumableBatch(scope, null);
      if (!cleared.ok && cleared.errorMessage) setRecoveryStorageError(cleared.errorMessage);
      setSavedBatchSnapshot(null);
      return;
    }
    void (async () => {
      const fileStates: ResumableBatchFileState[] = [];
      for (let idx = 0; idx < nextPending.length; idx += 1) {
        const file = nextPending[idx];
        const sha256 = await computeFileSha256(file).catch(() => "");
        const stagedKey = buildStagedUploadKey(scope, sourceBatchId, idx, file.name);
        const stagedInIndexedDb = await stageBatchFileBinary(stagedKey, file);
        fileStates.push({
          fileName: file.name,
          size: file.size,
          mimeType: file.type,
          sha256,
          stagedKey,
          stagedInIndexedDb,
          recoveryMode: stagedInIndexedDb ? "staged_binary" : "reselect_required",
          status: "pending"
        });
      }
      const snap: ResumableFieldCollectionBatch = {
        accountKey: scope.accountKey,
        workspaceId: scope.workspaceId,
        campaignId: scope.campaignId,
        sourceBatchId,
        paused,
        updatedAt: new Date().toISOString(),
        files: fileStates
      };
      const persisted = writeResumableBatch(scope, snap);
      if (!persisted.ok && persisted.errorMessage) {
        setRecoveryStorageError(persisted.errorMessage);
      }
      setSavedBatchSnapshot(snap);
    })();
  }

  async function resumeStagedBatchFiles() {
    if (!savedBatchSnapshot) return;
    const restored: File[] = [];
    for (const fileMeta of savedBatchSnapshot.files) {
      if (fileMeta.stagedKey) {
        const binary = await loadStagedBatchFileBinary(fileMeta.stagedKey);
        if (binary) restored.push(binary);
      }
    }
    if (!restored.length) {
      setRecoveryStorageError(paperReviewCopy[language].batchReselectionRequiredLabel);
      return;
    }
    setBatchPaused(false);
    const [first, ...rest] = restored;
    if (selectCaptureFile(first)) {
      setPendingBatchFiles(rest);
      syncBatchRecoveryState(rest, false);
    }
  }

  async function handleReselectedBatchFiles(candidates: File[]) {
    if (!savedBatchSnapshot || !candidates.length) return;
    const matchedFiles: File[] = [];
    for (const candidate of candidates) {
      const matchingMeta = savedBatchSnapshot.files.find((f) => f.fileName === candidate.name);
      if (!matchingMeta) continue;
      const verified = await verifyReselectedBatchFile(matchingMeta, candidate);
      if (!verified.matched) {
        setRecoveryStorageError(verified.reason || paperReviewCopy[language].batchReselectMismatchLabel);
        return;
      }
      matchedFiles.push(candidate);
    }
    if (!matchedFiles.length) {
      setRecoveryStorageError(paperReviewCopy[language].batchReselectMismatchLabel);
      return;
    }
    setRecoveryStorageError("");
    setBatchPaused(false);
    const [first, ...rest] = matchedFiles;
    if (selectCaptureFile(first)) {
      setPendingBatchFiles(rest);
      syncBatchRecoveryState(rest, false);
    }
  }

  function selectBatchFiles(files: File[]) {
    if (captureUploadInFlight.current || isScanning || selectedCaptureFile || pendingBatchFiles.length) return;
    if (!files.length) return;
    if (files.length > 30 || files.some((file) => validateScanImageFile(file) || file.size <= 0)) {
      setCaptureError(t("scans.capture.batchInvalid"));
      return;
    }
    setBatchPaused(false);
    const rest = files.slice(1);
    if (selectCaptureFile(files[0])) {
      setPendingBatchFiles(rest);
      syncBatchRecoveryState(files, false);
    }
  }

  function selectNextBatchFile() {
    if (batchPaused || captureUploadInFlight.current || isScanning || selectedCaptureFile || !pendingBatchFiles.length) return;
    const [nextFile, ...rest] = pendingBatchFiles;
    if (selectCaptureFile(nextFile)) {
      setPendingBatchFiles(rest);
      syncBatchRecoveryState(rest, false);
    }
  }

  function acceptDocumentCameraCapture(file: File) {
    const selected = selectCaptureFile(file);
    setDocumentCameraOpen(false);
    if (selected) setCameraAutoUploadPending(true);
  }

  function clearCapture() {
    setSelectedCaptureFile(null);
    setCapturePreviewUrl("");
    setCaptureRotation(0);
    setCaptureProgress(0);
    setCaptureError("");
    setOcrDiagnosticId("");
  }

  async function uploadSelectedCapture() {
    if (!selectedCaptureFile || captureUploadInFlight.current || isScanning) return;
    if (!secureFieldUploadAvailable) {
      setCaptureError(secureFieldUploadMessage);
      return;
    }
    captureUploadInFlight.current = true;
    setCaptureError("");
    setCaptureProgress(25);
    const activeDiagnosticId = ocrDiagnosticId || createDocumentDiagnosticId(selectedCaptureFile.name);
    lastUploadedDiagnosticIdRef.current = activeDiagnosticId;
    let preprocessingCompleted = false;
    try {
      if (isOffline) { setCaptureError(paperReviewCopy[language].offlineBanner); return; }
      const preparedFile = await compressScanImage(selectedCaptureFile, captureRotation, { autoEnhanceContrast });
      preprocessingCompleted = true;
      logDocumentIntelligenceStage(activeDiagnosticId, "2. Image preprocessing completed", {
        succeeded: true,
        inputFileName: selectedCaptureFile.name,
        inputType: selectedCaptureFile.type,
        inputSizeBytes: selectedCaptureFile.size,
        outputFileName: preparedFile.name,
        outputType: preparedFile.type,
        outputSizeBytes: preparedFile.size,
        rotationDegrees: captureRotation,
        transformed: preparedFile !== selectedCaptureFile
      });
      setCaptureProgress(55);
      const uploaded = await onUploadScan(preparedFile, buildPaperCaptureMetadata({
        ocrDiagnosticId: activeDiagnosticId,
        sourceBatchId,
        collectorId,
        collectorName,
        capturedAt: capturedAt || new Date().toISOString(),
        paperConsentRecorded,
        smsConsent,
        whatsappConsent,
        noOngoingCommunications,
        consentPurpose,
        consentCapturedAt: consentAttestedAt
      }));
      if (!uploaded) {
        setCaptureProgress(0);
        setCaptureError(t("scans.capture.uploadFailed"));
        return;
      }
      setCaptureProgress(100);
      clearCapture();
      setPaperConsentRecorded(false);
      setConsentAttestedAt(undefined);
      setSmsConsent(false);
      setWhatsappConsent(false);
      setNoOngoingCommunications(false);
      setReviewIndex(0);
      setFieldCollectionStep(2);
    } catch (preprocessingOrUploadError) {
      if (!preprocessingCompleted) {
        logDocumentIntelligenceStage(activeDiagnosticId, "2. Image preprocessing completed", {
          succeeded: false,
          error: preprocessingOrUploadError instanceof Error
            ? preprocessingOrUploadError.message
            : "Unknown image preprocessing error"
        });
      }
      setCaptureProgress(0);
      setCaptureError(t("scans.capture.uploadFailed"));
    } finally {
      captureUploadInFlight.current = false;
    }
  }

  function renderCaptureMetadata() {
    return (
      <fieldset disabled={isScanning}>
        <div className="form-grid compact mobile-capture-metadata">
          <Field label={t("scans.capture.batchId")}>
            <input value={sourceBatchId} onChange={(event) => setSourceBatchId(event.target.value)} />
          </Field>
          <Field label={t("scans.capture.collectorId")}>
            <input value={collectorId} onChange={(event) => setCollectorId(event.target.value)} />
          </Field>
          <Field label={t("scans.capture.collectorName")}>
            <input value={collectorName} onChange={(event) => setCollectorName(event.target.value)} />
          </Field>
          <Field label={t("scans.capture.consentPurpose")}>
            <input value={consentPurpose} onChange={(event) => setConsentPurpose(event.target.value)} />
          </Field>
        </div>

        <div className="scan-consent-card">
          <strong>{t("scans.capture.consentTitle")}</strong>
          <small className="helper-text">
            {paperReviewCopy[language].consentVersionLabel}: <code>{consentPolicy.consentVersion}</code> · {paperReviewCopy[language].consentSourcePaper}
          </small>
          <label><input type="checkbox" checked={paperConsentRecorded} onChange={(event) => {
            setPaperConsentRecorded(event.target.checked);
            setConsentAttestedAt(event.target.checked ? new Date().toISOString() : undefined);
            if (!event.target.checked) {
              setSmsConsent(false);
              setWhatsappConsent(false);
            }
          }} /> {t("scans.capture.paperConsent")}</label>
          <label><input type="checkbox" checked={smsConsent} disabled={!consentPolicy.allowSmsOptIn || !paperConsentRecorded || noOngoingCommunications} onChange={(event) => setSmsConsent(event.target.checked)} /> {t("scans.capture.smsConsent")}</label>
          <label><input type="checkbox" checked={whatsappConsent} disabled={!consentPolicy.allowWhatsappOptIn || !paperConsentRecorded || noOngoingCommunications} onChange={(event) => setWhatsappConsent(event.target.checked)} /> {t("scans.capture.whatsappConsent")}</label>
          <label><input type="checkbox" checked={noOngoingCommunications} onChange={(event) => {
            setNoOngoingCommunications(event.target.checked);
            if (event.target.checked) { setSmsConsent(false); setWhatsappConsent(false); }
          }} /> {t("scans.capture.noOngoing")}</label>
        </div>
      </fieldset>
    );
  }

  function renderReviewMetadata(item: ScanReviewItem) {
    const scope=getActiveRecoveryScope();
    const locked=(id:string)=>approvalLockRef.current.isScanLocked(id)||approvingScanItemIds.has(id);
    const eligible=reviewQueueItems.filter(row=>row.locationReference?.verificationState!=="canonical_verified" &&
      row.parsedSigner.locationReference?.verificationState!=="canonical_verified");
    const editable=scope && !isBatchApproving && !locked(item.id) && eligible.includes(item) &&
      (organizationLock??"none")==="none" && (activeCampaign?.signerLocationRestrictionLevel??"none")==="none" &&
      activeCampaign?.geographyMode!=="global" && (!activeCampaign?.country || activeCampaign.country==="India");

    return (
      <fieldset disabled={approvingScanItemIds.has(item.id)}>
        {editable && scope && <PaperLocation key={csvScope+item.id} lang={language}
          scope={[scope.workspaceId,scope.accountKey,scope.campaignId]} count={paperTargets(eligible,item,true,locked).length}
          apply={(capture,bulk)=>{
            const ids=new Set(paperTargets(eligible,item,bulk,locked).map(row=>row.id));
            ids.forEach(id=>dirtyDraftIdsRef.current.add(id));
            setScanItems(current=>current.map(row=>ids.has(row.id)&&row.campaignId===item.campaignId&&
              (!bulk||row.sourceBatchId===item.sourceBatchId)&&!locked(row.id)?assignDocumentedResidence(row,capture):row));
          }}/>}

        <div className="form-grid compact mobile-capture-metadata">
          <Field label={t("scans.capture.batchId")}>
            <input value={item.sourceBatchId ?? ""} onChange={(event) => updateScanMetadata(item.id, { sourceBatchId: event.target.value })} />
          </Field>
          <Field label={t("scans.capture.collectorId")}>
            <input value={item.collectorId ?? ""} onChange={(event) => updateScanMetadata(item.id, { collectorId: event.target.value })} />
          </Field>
          <Field label={t("scans.capture.collectorName")}>
            <input value={item.collectorName ?? ""} onChange={(event) => updateScanMetadata(item.id, { collectorName: event.target.value })} />
          </Field>
          <Field label={t("scans.capture.consentPurpose")}>
            <input value={item.consentPurpose ?? ""} onChange={(event) => updateScanMetadata(item.id, { consentPurpose: event.target.value })} />
          </Field>
        </div>
        <div className="scan-consent-card">
          <strong>{t("scans.capture.consentTitle")}</strong>
          <small className="helper-text">
            {paperReviewCopy[language].consentVersionLabel}: <code>{item.consentVersion || consentPolicy.consentVersion}</code> · {paperReviewCopy[language].consentSourcePaper}
          </small>
          <label><input type="checkbox" checked={item.paperConsentRecorded ?? false} onChange={(event) => updateScanMetadata(item.id, {
            paperConsentRecorded: event.target.checked,
            consentCapturedAt: event.target.checked ? new Date().toISOString() : undefined,
            consentCapturedBy: item.collectorName || item.collectorId
          })} /> {t("scans.capture.paperConsent")}</label>
          <label><input type="checkbox" checked={item.smsConsent ?? false} disabled={!consentPolicy.allowSmsOptIn || !item.paperConsentRecorded || item.noOngoingCommunications} onChange={(event) => updateScanMetadata(item.id, {
            smsConsent: event.target.checked
          })} /> {t("scans.capture.smsConsent")}</label>
          <label><input type="checkbox" checked={item.whatsappConsent ?? false} disabled={!consentPolicy.allowWhatsappOptIn || !item.paperConsentRecorded || item.noOngoingCommunications} onChange={(event) => updateScanMetadata(item.id, {
            whatsappConsent: event.target.checked
          })} /> {t("scans.capture.whatsappConsent")}</label>
          <label><input type="checkbox" checked={item.noOngoingCommunications ?? false} onChange={(event) => updateScanMetadata(item.id, {
            noOngoingCommunications: event.target.checked,
            smsConsent: event.target.checked ? false : item.smsConsent,
            whatsappConsent: event.target.checked ? false : item.whatsappConsent
          })} /> {t("scans.capture.noOngoing")}</label>
          <div className="helper-text">
            <span>
              {paperReviewCopy[language].collectorAttributionLabel}:{" "}
              <strong>{item.collectorName || item.collectorId || "—"}</strong>{" "}
              ({item.collectorVerificationStatus === "verified_authenticated_collector" || item.collectorVerificationStatus === "verified_active_assignment"
                ? paperReviewCopy[language].verifiedCollectorBadge
                : item.collectorVerificationStatus === "reviewer_attested_collector_assignment"
                  ? paperReviewCopy[language].reviewerAttestedAssignmentBadge
                  : paperReviewCopy[language].reportedCollectorBadge})
            </span>
            {item.reportedCaptureAt ? ` · ${paperReviewCopy[language].reportedTimeLabel}: ${item.reportedCaptureAt}` : ""}
            {item.serverRecordedAt ? ` · ${paperReviewCopy[language].serverTimeLabel}: ${item.serverRecordedAt}` : ""}
            {item.reviewedByUserId ? ` · ${paperReviewCopy[language].verifiedReviewerLabel}: ${item.reviewedByUserId}` : ""}
          </div>
          {item.consentHistory && item.consentHistory.length > 0 && (
            <details>
              <summary>{paperReviewCopy[language].consentHistoryHeading} ({item.consentHistory.length})</summary>
              <ul className="checklist">
                {item.consentHistory.slice(0, 5).map((entry, idx) => (
                  <li key={`${entry.recordedAt}-${entry.action}-${idx}`}>
                    <strong>{entry.action}</strong> · {entry.consentVersion} ·{" "}
                    {entry.serverRecordedAt || entry.recordedAt}
                    {entry.reportedCaptureAt ? ` (${paperReviewCopy[language].reportedTimeLabel}: ${entry.reportedCaptureAt})` : ""}
                    {entry.collectorName || entry.collectorId ? ` · ${entry.collectorName || entry.collectorId}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </fieldset>
    );
  }

  function updateScanMetadata(scanId: string, updates: Partial<ScanReviewItem>) {
    if (approvalLockRef.current.isScanLocked(scanId)) return;
    dirtyDraftIdsRef.current.add(scanId);
    setScanItems((current) =>
      current.map((item) => item.id === scanId && item.status === "Needs review"
        ? updatePaperScanDraft(item, updates, activeCampaign)
        : item)
    );
  }

  function updateReviewField(scan: ScanReviewItem, field: keyof ScanReviewItem["parsedSigner"], value: string) {
    if (scan.status === "Needs review" && !approvalLockRef.current.isScanLocked(scan.id)) {
      dirtyDraftIdsRef.current.add(scan.id);
      onUpdateScanParsedSigner(scan.id, field, value);
    }
  }

  async function openPrivateEvidence(item: ScanReviewItem) {
    const request = ++evidenceRequest.current;
    setPrivateEvidence({ scanId: item.id });
    try {
      const url = await onOpenPrivateScan(item);
      if (request === evidenceRequest.current) setPrivateEvidence({ scanId: item.id, url });
    } catch {
      if (request === evidenceRequest.current) setPrivateEvidence({ scanId: item.id, failed: true });
    }
  }

  function rejectReviewItems(ids: string[]) {
    if (ids.some((id) => approvalLockRef.current.isScanLocked(id))) return;
    const requested = new Set(ids);
    setScanItems((current) =>
      current.map((item) =>
        item.campaignId === activeCampaignId && requested.has(item.id) && item.status === "Needs review"
          ? { ...item, status: "Rejected" }
          : item
      )
    );
  }

  function formatApprovalCounts(counts: ScanApprovalCounts) {
    return [
      `${t("scans.review.approvedCount")}: ${counts.approved}`,
      `${t("scans.review.alreadyApprovedCount")}: ${counts.skippedAlreadyApproved}`,
      `${t("scans.review.skippedDuplicateCount")}: ${counts.skippedDuplicate}`,
      `${paperReviewCopy[language].validationFailed}: ${counts.validationFailed}`,
      `${paperReviewCopy[language].consentMissing}: ${counts.consentMissing}`,
      `${paperReviewCopy[language].staleConflict}: ${counts.staleConflict}`,
      `${t("scans.review.failedCount")}: ${counts.failed}`
    ].join(" · ");
  }

  async function approveReviewItem(item: ScanReviewItem): Promise<ScanApprovalCounts | null> {
    if (!approvalLockRef.current.startSingle(item.id)) return null;
    setApprovingScanItemIds((current) => new Set(current).add(item.id));
    setApprovalMessageIsError(false);
    setApprovalMessage(t("scans.review.processing"));
    try {
      await Promise.resolve();
      const counts = hasCompletePaperConsent(item, consentPolicy)
        ? await onApproveScan(item)
        : { ...createScanApprovalCounts(), consentMissing: 1 };
      setShowCaptureNext(counts.approved > 0);
      setApprovalMessageIsError(
        counts.failed > 0
          || counts.validationFailed > 0
          || counts.consentMissing > 0
          || counts.staleConflict > 0
          || counts.skippedDuplicate > 0
      );
      setApprovalMessage(
        counts.staleConflict > 0
          ? paperReviewCopy[language].reviewChanged
          : counts.consentMissing > 0
            ? paperReviewCopy[language].recordConsent
            : counts.operatorMessage || formatApprovalCounts(counts)
      );
      return counts;
    } catch {
      setApprovalMessageIsError(true);
      setApprovalMessage(t("scans.review.approvalFailed"));
      return null;
    } finally {
      approvalLockRef.current.finishSingle(item.id);
      setApprovingScanItemIds((current) => {
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
    }
  }

  async function approveWizardReviewItem(item: ScanReviewItem) {
    const counts = await approveReviewItem(item);
    if (!counts || counts.approved !== 1) return;
    setReviewIndex((current) => Math.min(current, Math.max(0, reviewQueueItems.length - 2)));
    setWizardApprovalSuccess(true);
  }

  async function batchApproveReviewItems() {
    const scanItemIds = reviewQueueItems.map((item) => item.id);
    if (!approvalLockRef.current.startBatch(scanItemIds)) return;
    setIsBatchApproving(true);
    setApprovingScanItemIds(new Set(scanItemIds));
    setApprovalMessageIsError(false);
    setApprovalMessage(t("scans.review.batchProcessing"));
    setBatchProgress({ batchId: "pending", completed: 0, total: reviewQueueItems.length });
    setBatchOutcomes([]);
    try {
      await Promise.resolve();
      const eligible = reviewQueueItems.filter((item) => hasCompletePaperConsent(item, consentPolicy));
      const consentMissingOutcomes = reviewQueueItems
        .filter((item) => !hasCompletePaperConsent(item, consentPolicy))
        .map((item) => createPaperBatchRowOutcome(item, {
          code: "consent_missing",
          blocking: true,
          message: paperReviewCopy[language].recordConsent
        }));
      const counts = eligible.length
        ? await approvePaperBatchWithRecovery(
            eligible,
            (target, runOptions) => onApproveScan(target, runOptions),
            { onProgress: setBatchProgress }
          )
        : createScanApprovalCounts();
      counts.consentMissing += consentMissingOutcomes.length;
      const combinedOutcomes = [...(counts.outcomes ?? []), ...consentMissingOutcomes];
      setBatchOutcomes(combinedOutcomes);
      setApprovalMessageIsError(
        counts.failed > 0
          || counts.validationFailed > 0
          || counts.consentMissing > 0
          || counts.staleConflict > 0
          || counts.skippedDuplicate > 0
      );
      setApprovalMessage([
        formatApprovalCounts(counts),
        counts.staleConflict > 0 ? paperReviewCopy[language].reviewChanged : "",
        counts.consentMissing > 0 ? paperReviewCopy[language].recordConsent : ""
      ].filter(Boolean).join(" · "));
    } catch {
      setApprovalMessageIsError(true);
      setApprovalMessage(t("scans.review.approvalFailed"));
    } finally {
      approvalLockRef.current.finishBatch();
      setApprovingScanItemIds(new Set());
      setBatchProgress(null);
      setIsBatchApproving(false);
    }
  }

  async function retryFailedBatchItems() {
    const retryRows = selectRetryableBatchRows(reviewQueueItems, batchOutcomes);
    if (retryRows.length === 0) return;
    const retryIds = retryRows.map((item) => item.id);
    if (!approvalLockRef.current.startBatch(retryIds)) return;
    setIsBatchApproving(true);
    setApprovingScanItemIds(new Set(retryIds));
    setApprovalMessageIsError(false);
    setApprovalMessage(paperReviewCopy[language].retryingFailed);
    setBatchProgress({ batchId: "retry", completed: 0, total: retryRows.length });
    try {
      await Promise.resolve();
      const { counts, mergedOutcomes } = await retryFailedPaperBatch(
        reviewQueueItems,
        batchOutcomes,
        (target, runOptions) => onApproveScan(target, runOptions),
        { onProgress: setBatchProgress }
      );
      setBatchOutcomes(mergedOutcomes);
      setApprovalMessageIsError(
        counts.failed > 0
          || counts.validationFailed > 0
          || counts.consentMissing > 0
          || counts.staleConflict > 0
          || counts.skippedDuplicate > 0
      );
      setApprovalMessage([
        formatApprovalCounts(counts),
        counts.staleConflict > 0 ? paperReviewCopy[language].reviewChanged : ""
      ].filter(Boolean).join(" · "));
    } catch {
      setApprovalMessageIsError(true);
      setApprovalMessage(t("scans.review.approvalFailed"));
    } finally {
      approvalLockRef.current.finishBatch();
      setApprovingScanItemIds(new Set());
      setBatchProgress(null);
      setIsBatchApproving(false);
    }
  }

  const retryableBatchRows = selectRetryableBatchRows(reviewQueueItems, batchOutcomes);

  if (fieldCollectionStep === 3 && currentReviewItem) {
    logFieldCollectionTrace("HUMAN_VERIFY_BEFORE_RENDER", {
      diagnosticId: lastUploadedDiagnosticIdRef.current,
      ocrTextLength: currentReviewItem.extractedText.length,
      extractedName: currentReviewItem.parsedSigner.name,
      extractedMobile: currentReviewItem.parsedSigner.phone,
      reviewItemId: currentReviewItem.id,
      humanVerifyValues: {
        name: currentReviewItem.parsedSigner.name,
        mobile: currentReviewItem.parsedSigner.phone,
        village: currentReviewItem.parsedSigner.address,
        district: currentReviewItem.parsedSigner.district,
        state: currentReviewItem.parsedSigner.state
      }
    });
  }

  return (
    <section className="page-stack fd-page" style={{ minWidth: 0, maxWidth: "100%" }}>
      {access.mayWork
        ? <FieldDeskTask waiting={reviewQueueItems.length} onCheck={() => { setWizardApprovalSuccess(false); setFieldCollectionStep(3); }} onAdd={() => { setWizardApprovalSuccess(false); setFieldCollectionStep(1); }} />
        : <DeskNotice access={access} />}
      {access.areaOnly && <p className="helper-text">{say("You see the sheets of your area only.")}</p>}
      <div className="field-card fd-strip" aria-label={say("Sheets of this campaign")}>
        <dl>
          <div><dt>{t("scans.common.rows")}</dt><dd>{campaignScanItems.length.toLocaleString(`${language}-IN`)}</dd></div>
          <div><dt>{t("scans.review.rowsWaiting")}</dt><dd>{reviewQueueItems.length.toLocaleString(`${language}-IN`)}</dd></div>
          <div><dt>{t("scans.status.approved")}</dt><dd>{approvedScanItems.length.toLocaleString(`${language}-IN`)}</dd></div>
          <div><dt>{t("scans.status.duplicates")}</dt><dd>{duplicateReviewItems.length.toLocaleString(`${language}-IN`)}</dd></div>
          <div><dt>{t("scans.status.missingPhone")}</dt><dd>{missingPhoneReviewItems.length.toLocaleString(`${language}-IN`)}</dd></div>
        </dl>
        {isBackendConfigured && dailyTargetMeta?.canEdit ? (
          <div className="fd-target">
            <label>{t("crm.volunteers.dailyTarget")}
              <input type="number" min={1} max={50000} value={dailyTargetInput}
                onChange={(event) => { setDailyTargetInput(event.target.value); setDailyTargetNotice(""); setDailyTargetError(""); }} />
            </label>
            <button className="secondary-button" type="button" disabled={dailyTargetSaving} onClick={() => void handleSaveDailyTarget()}>{say(dailyTargetSaving ? "Saving…" : "Save")}</button>
          </div>
        ) : <p className="fd-target">{t("crm.volunteers.dailyTarget")}: <strong>{Number(dailyTargetInput || 0).toLocaleString(`${language}-IN`)}</strong></p>}
        {dailyTargetNotice && <small className="success-message" role="status">{say(dailyTargetNotice)}</small>}
        {dailyTargetError && <small className="error-message" role="alert">{say(dailyTargetError)}</small>}
      </div>
      {isOffline && (
        <div className="field-card" role="status" aria-live="polite">
          <strong>{paperReviewCopy[language].offlineBanner}</strong>
        </div>
      )}
      {draftRecovery && (draftRecovery.applicable.length > 0 || draftRecovery.staleConflicts.length > 0) && (
        <div className="field-card" role="status" aria-live="polite">
          <div className="batch-review-toolbar">
            <div>
              <strong>{paperReviewCopy[language].restoreDraftsLabel} ({draftRecovery.applicable.length})</strong>
              {draftRecovery.staleConflicts.length > 0 && (
                <small> · {draftRecovery.staleConflicts.length} {paperReviewCopy[language].staleDraftSkippedLabel}</small>
              )}
            </div>
            <div className="button-row">
              {draftRecovery.applicable.length > 0 && (
                <button className="secondary-button" type="button" onClick={() => {
                  const map = new Map(draftRecovery.applicable.map((d) => [d.reviewItemId, d]));
                  setScanItems((current) => current.map((item) => {
                    const d = map.get(item.id);
                    if (!d || item.status !== "Needs review" || (item.reviewVersion ?? 1) !== d.baseReviewVersion) return item;
                    return updatePaperScanDraft({
                      ...item,
                      parsedSigner: d.parsedSigner,
                      collectorId: d.collectorId,
                      collectorName: d.collectorName,
                      sourceBatchId: d.sourceBatchId,
                      paperConsentRecorded: d.paperConsentRecorded,
                      smsConsent: d.smsConsent,
                      whatsappConsent: d.whatsappConsent,
                      noOngoingCommunications: d.noOngoingCommunications,
                      consentPurpose: d.consentPurpose,
                      consentCapturedAt: d.consentCapturedAt
                    }, {}, activeCampaign);
                  }));
                  setDraftRecovery(null);
                }}>{paperReviewCopy[language].restoreDraftsLabel}</button>
              )}
              <button className="secondary-button" type="button" onClick={() => {
                const scope = getActiveRecoveryScope();
                dirtyDraftIdsRef.current.clear();
                if (scope) void writeOfflineReviewDrafts(scope, [], new Set());
                setDraftRecovery(null);
              }}>{paperReviewCopy[language].discardDraftsLabel}</button>
            </div>
          </div>
        </div>
      )}
      {recoveryStorageError && (
        <div className="field-card" role="alert" data-testid="fc-recovery-storage-error">
          <strong>{paperReviewCopy[language].storageErrorHeading}</strong>
          <p className="error-message">{recoveryStorageError}</p>
        </div>
      )}
      {savedBatchSnapshot && pendingBatchFiles.length === 0 && (
        <div className="field-card" role="status" data-testid="fc-interrupted-batch-recovery">
          <div>
            <strong>{t("scans.capture.batchPending")}: {savedBatchSnapshot.files.length} ({savedBatchSnapshot.sourceBatchId})</strong>
            {savedBatchSnapshot.files.some((f) => f.recoveryMode === "reselect_required") ? (
              <p className="helper-text">{paperReviewCopy[language].batchReselectionRequiredLabel}</p>
            ) : null}
          </div>
          <div className="button-row">
            {savedBatchSnapshot.files.some((f) => f.stagedInIndexedDb) ? (
              <button className="primary-button" type="button" onClick={() => void resumeStagedBatchFiles()}>
                {paperReviewCopy[language].batchStagedResumeLabel}
              </button>
            ) : null}
            {savedBatchSnapshot.files.some((f) => !f.stagedInIndexedDb) ? (
              <>
                <input
                  ref={batchReselectInputRef}
                  type="file"
                  multiple
                  accept="image/*,application/pdf"
                  style={{ display: "none" }}
                  onChange={(event) => {
                    const picked = Array.from(event.target.files ?? []);
                    if (picked.length) void handleReselectedBatchFiles(picked);
                    event.target.value = "";
                  }}
                />
                <button className="primary-button" type="button" onClick={() => batchReselectInputRef.current?.click()}>
                  {paperReviewCopy[language].batchReselectActionLabel}
                </button>
              </>
            ) : null}
            <button className="secondary-button" type="button" onClick={() => {
              const scope = getActiveRecoveryScope();
              for (const pf of savedBatchSnapshot.files) {
                if (pf.stagedKey) void deleteStagedBatchFileBinary(pf.stagedKey);
              }
              if (scope) writeResumableBatch(scope, null);
              setSavedBatchSnapshot(null);
            }}>{paperReviewCopy[language].discardDraftsLabel}</button>
          </div>
        </div>
      )}
      <Panel title={t("scans.workflow.title")} icon={<FileScan />}>
        <div className="fd-desk">
        <FieldQueue items={reviewQueueItems} selectedId={fieldCollectionStep > 1 ? currentReviewItem?.id : undefined} duplicates={new Set(duplicateReviewItems.map((entry) => entry.id))}
          onSelect={(index) => { setWizardApprovalSuccess(false); setReviewIndex(index); setFieldCollectionStep(3); }} />
        <fieldset className="field-collection-wizard fd-lock" disabled={!access.mayWork}>
          {access.mayWork && <><div className="field-collection-stepper" aria-label={t("scans.workflow.progressLabel")}>
            {([
              [1, "captureUpload"],
              [2, "aiReview"],
              [3, "humanVerify"],
              [4, "approve"]
            ] as const).map(([step, label]) => (
              <button
                className={fieldCollectionStep === step ? "is-active" : fieldCollectionStep > step ? "is-complete" : ""}
                type="button"
                key={step}
                disabled={step > 1 && !currentReviewItem && !wizardApprovalSuccess}
                onClick={() => {
                  setWizardApprovalSuccess(false);
                  setFieldCollectionStep(step);
                }}
              >
                <span>{fieldCollectionStep > step ? "✓" : step}</span>
                {t(`scans.workflow.steps.${label}`)}
              </button>
            ))}
          </div>

          <div className="mobile-capture-actions">
            <label className="secondary-button mobile-file-button">
              <FileScan size={20} /> {t("scans.capture.chooseBatch")}
              <input type="file" accept="image/*" multiple
                disabled={isScanning || !!selectedCaptureFile || pendingBatchFiles.length > 0}
                onChange={(event) => {
                  selectBatchFiles(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }} />
            </label>
            {pendingBatchFiles.length > 0 && (
              <>
                <span role="status">{t("scans.capture.batchPending")}: {pendingBatchFiles.length}</span>
                <button type="button" className="secondary-button"
                  disabled={isScanning || !!selectedCaptureFile || batchPaused}
                  onClick={selectNextBatchFile}>{t("scans.capture.batchNext")}</button>
                <button type="button" className="secondary-button" disabled={isScanning}
                  onClick={() => {
                    const nextPaused = !batchPaused;
                    setBatchPaused(nextPaused);
                    syncBatchRecoveryState(pendingBatchFiles, nextPaused);
                  }}>{batchPaused ? paperReviewCopy[language].resumeBatchLabel : paperReviewCopy[language].pauseBatchLabel}</button>
                <button type="button" className="secondary-button" disabled={isScanning}
                  onClick={() => {
                    setPendingBatchFiles([]);
                    setBatchPaused(false);
                    syncBatchRecoveryState([], false);
                  }}>{t("scans.capture.batchClear")}</button>
              </>
            )}
          </div></>}
          {fieldCollectionStep === 1 && (
            <div className="field-collection-step-card">
              <div className="field-collection-step-heading">
                <Camera size={24} />
                <div>
                  <span>{t("scans.workflow.stepLabel")} 1</span>
                  <h3>{t("scans.workflow.steps.captureUpload")}</h3>
                </div>
              </div>
              <div className="mobile-capture-actions">
                <button className="primary-button" type="button" onClick={() => setDocumentCameraOpen(true)}>
                  <Camera size={20} /> {say("Photograph the sheet")}
                </button>
                <label className="secondary-button mobile-file-button">
                  <Camera size={20} /> {say("Use the phone's own camera")}
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) selectCaptureFile(file);
                      event.target.value = "";
                    }}
                  />
                </label>
                <label className="secondary-button mobile-file-button">
                  <FileScan size={20} /> {t("scans.capture.chooseImage")}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (file) selectCaptureFile(file);
                      event.target.value = "";
                    }}
                  />
                </label>
              </div>
              {capturePreviewUrl && (
                <div className="mobile-capture-preview">
                  <img
                    src={capturePreviewUrl}
                    alt={t("scans.capture.previewAlt")}
                    style={{ transform: `rotate(${captureRotation}deg)` }}
                  />
                  <div className="button-row">
                    <button className="secondary-button" type="button" disabled={isScanning} onClick={() => setCaptureRotation((value) => (value + 270) % 360)}>
                      {paperReviewCopy[language].rotateLeftLabel}
                    </button>
                    <button className="secondary-button" type="button" disabled={isScanning} onClick={() => setCaptureRotation((value) => (value + 90) % 360)}>
                      <RotateCw size={18} /> {t("scans.capture.rotate")}
                    </button>
                    <label className="helper-text">
                      <input type="checkbox" checked={autoEnhanceContrast} onChange={(e) => setAutoEnhanceContrast(e.target.checked)} /> {paperReviewCopy[language].autoEnhanceLabel}
                    </label>
                    <button className="secondary-button" type="button" disabled={isScanning} onClick={() => { clearCapture(); cameraInputRef.current?.click(); }}>
                      {t("scans.capture.retake")}
                    </button>
                  </div>
                </div>
              )}
              {renderCaptureMetadata()}
              {selectedCaptureFile && (
                <button className="primary-button mobile-upload-button" type="button" disabled={isScanning || !secureFieldUploadAvailable} onClick={() => void uploadSelectedCapture()}>
                  <ShieldCheck size={19} /> {isScanning ? t("scans.capture.uploading") : t("scans.capture.secureUpload")}
                </button>
              )}
              {(isScanning || captureProgress > 0) && <progress className="scan-upload-progress" max={100} value={isScanning ? Math.max(captureProgress, 60) : captureProgress} />}
              {captureError && <p className="error-message">{captureError}</p>}
              {scanMessage && scanMessage !== secureFieldUploadMessage && <p className="info-message">{tell(scanMessage)}</p>}
            </div>
          )}

          {fieldCollectionStep === 2 && (
            <div className="field-collection-step-card">
              <div className="field-collection-step-heading">
                <Sparkles size={24} />
                <div>
                  <span>{t("scans.workflow.stepLabel")} 2</span>
                  <h3>{t("scans.workflow.steps.aiReview")}</h3>
                </div>
              </div>
              {!currentReviewItem ? (
                <p className="helper-text">{t("scans.review.empty")}</p>
              ) : (
                <>
                  {cameraRecommended && (
                    <div className="document-camera-recommendation" role="alert">
                      <strong>{say("Document quality is too low for reliable automatic extraction.")}</strong>
                      <span>{say("Recommended: Retake using VoiceUp Document Camera.")}</span>
                      <button className="primary-button" type="button" onClick={() => setDocumentCameraOpen(true)}>
                        <Camera size={20} />{language === "en" ? <> Open Camera</> : <> {say("Photograph the sheet")}</>}
                      </button>
                    </div>
                  )}
                  <div className="field-collection-ai-fields">
                    {guidedReviewFields.map(([field, label]) => {
                      const confidence = getFieldConfidence(field, currentReviewItem.parsedSigner[field]);
                      return (
                        <div className="field-collection-ai-field" key={field}>
                          <span>{t(`scans.fields.${label}`)}</span>
                          <strong>{currentReviewItem.parsedSigner[field] || t("scans.workflow.notDetected")}</strong>
                          <small data-confidence={confidence.level}>
                            {t(`scans.workflow.confidence.${confidence.level}`)}
                          </small>
                        </div>
                      );
                    })}
                  </div>
                  <button className="primary-button field-collection-next-button" type="button" onClick={() => setFieldCollectionStep(3)}>
                    {t("scans.workflow.verifyFields")} <ChevronRight size={19} />
                  </button>
                </>
              )}
            </div>
          )}

          {fieldCollectionStep === 3 && (
            <div className="field-collection-step-card">
              <div className="field-collection-step-heading">
                <UserCheck size={24} />
                <div>
                  <span>{t("scans.workflow.stepLabel")} 3</span>
                  <h3>{access.mayWork ? t("scans.workflow.steps.humanVerify") : say("What was read from the sheet")}</h3>
                </div>
              </div>
              {!currentReviewItem ? (
                <p className="helper-text">{t("scans.review.empty")}</p>
              ) : (
                <>
                  {access.mayWork && <details key={`${activeCampaignId}:${currentReviewItem.id}`}>
                    <summary>{language === "hi" ? "AI परिणाम आयात करें" : language === "or" ? "AI ଫଳାଫଳ ଆମଦାନି" : "Import AI extraction"}</summary>
                    <p className="helper-text">{language === "hi" ? "केवल अधिकृत डेटा का JSON चिपकाएँ। मूल दस्तावेज़ से सभी विवरण जाँचें। खाली फ़ील्ड भरे जाएंगे। मौजूदा मान बदलने से पहले पुष्टि करें।" : language === "or" ? "କେବଳ ଅନୁମୋଦିତ ତଥ୍ୟର JSON ପେଷ୍ଟ କରନ୍ତୁ। ମୂଳ ଦଲିଲ ସହ ସବୁ ତଥ୍ୟ ଯାଞ୍ଚ କରନ୍ତୁ। ଖାଲି ଘର ପୂରଣ ହେବ। ପୁରୁଣା ମୂଲ୍ୟ ବଦଳାଇବା ପୂର୍ବରୁ ସମ୍ମତି ଦିଅନ୍ତୁ।" : "Paste only authorized data as JSON. Check every value against the original document. Empty fields are filled; existing values are preserved unless you confirm each replacement."}</p>
                    <details>
                      <summary>{language === "hi" ? "AI निर्देश" : language === "or" ? "AI ନିର୍ଦ୍ଦେଶ" : "AI extraction instructions"}</summary>
                      <p className="helper-text">{language === "hi" ? "केवल अनुमति प्राप्त दस्तावेज़ साझा करें।" : language === "or" ? "କେବଳ ଅନୁମତିପ୍ରାପ୍ତ ଦଲିଲ ସେୟାର କରନ୍ତୁ।" : "Share only documents authorized for external AI processing. Copy the instructions below."}</p>
                      <textarea readOnly aria-label={here("AI extraction prompt")} rows={6} value={manualAiExtractionPrompt} onFocus={(event) => event.currentTarget.select()} />
                    </details>
                    <form onSubmit={(event) => {
                      event.preventDefault();
                      if (approvalLockRef.current.isScanLocked(currentReviewItem.id) || isBatchApproving) return;
                      const form = event.currentTarget;
                      const input = form.elements.namedItem("aiExtraction") as HTMLTextAreaElement;
                      try {
                        const fields = parseManualAiImport(input.value);
                        const mapping = { name: "name", mobile: "phone", village: "address", district: "district", state: "state" } as const;
                        for (const key of Object.keys(mapping) as (keyof typeof mapping)[]) {
                          if (shouldApplyAiField(currentReviewItem.parsedSigner[mapping[key]], fields[key], (current, incoming) => window.confirm(
                            `${t(`scans.fields.${mapping[key]}`)}\n${language === "hi" ? "वर्तमान" : language === "or" ? "ବର୍ତ୍ତମାନ" : "Current"}: ${current}\nAI: ${incoming}\n${language === "hi" ? "मूल दस्तावेज़ जाँचकर बदलें?" : language === "or" ? "ମୂଳ ଦଲିଲ ଯାଞ୍ଚ କରି ବଦଳାଇବେ?" : "Replace after checking the original document? Cancel keeps the current value."}`
                          ))) {
                            updateReviewField(currentReviewItem, mapping[key], fields[key]!);
                          }
                        }
                        input.value = "";
                        input.setCustomValidity("");
                      } catch {
                        input.setCustomValidity(language === "hi" ? "अमान्य JSON" : language === "or" ? "ଅବୈଧ JSON" : "Invalid extraction JSON");
                        input.reportValidity();
                      }
                    }}>
                      <textarea name="aiExtraction" aria-label={here("AI extraction JSON")} maxLength={65536} required placeholder={'{"name":"","mobile":"","village":"","district":"","state":""}'} onChange={(event) => event.currentTarget.setCustomValidity("")} />
                      <button className="secondary-button" type="button" disabled={isBatchApproving || approvingScanItemIds.has(currentReviewItem.id)} onClick={(e) => {
                        const form = e.currentTarget.form;
                        const textarea = form?.elements.namedItem("aiExtraction") as HTMLTextAreaElement | null;
                        if (!textarea) return;
                        try {
                          const rows = parseManualAiBatchImport(textarea.value);
                          const mapping = { name: "name", mobile: "phone", village: "address", district: "district", state: "state" } as const;
                          rows.forEach((fields, offset) => {
                            const targetScan = reviewQueueItems[Math.min(reviewQueueItems.length - 1, Math.max(0, reviewIndex) + offset)];
                            if (!targetScan || approvalLockRef.current.isScanLocked(targetScan.id)) return;
                            for (const key of Object.keys(mapping) as (keyof typeof mapping)[]) {
                              if (shouldApplyAiField(targetScan.parsedSigner[mapping[key]], fields[key], (cur, inc) => window.confirm(`${targetScan.fileName}: ${cur} -> ${inc}`))) {
                                updateReviewField(targetScan, mapping[key], fields[key]!);
                              }
                            }
                          });
                          textarea.value = "";
                          textarea.setCustomValidity("");
                        } catch {
                          textarea.setCustomValidity("Invalid batch extraction JSON");
                          textarea.reportValidity();
                        }
                      }}>{here("Import batch JSON (up to 30 rows)")}</button>
                      <details>
                        <summary>{here("Batch ChatGPT / Gemini prompt (up to 30 documents)")}</summary>
                        <textarea readOnly aria-label={here("Batch AI extraction prompt")} rows={4} value={manualAiBatchExtractionPrompt} onFocus={(e) => e.currentTarget.select()} />
                      </details>
                      <button className="secondary-button" type="submit" disabled={isBatchApproving || approvingScanItemIds.has(currentReviewItem.id)}>{language === "hi" ? "समीक्षा के लिए आयात" : language === "or" ? "ସମୀକ୍ଷା ପାଇଁ ଆମଦାନି" : "Import for review"}</button>
                    </form>
                  </details>}
                  {currentDuplicateConflict && (
                    <div className="error-message" role="alert">
                      {paperReviewCopy[language].conflictAlertLabel}
                    </div>
                  )}
                  {access.mayWork && <div className="helper-text fd-keys">{paperReviewCopy[language].keyboardShortcutsHint}</div>}
                  <div className="field-collection-split-review" onKeyDown={handleReviewKeyboard}>
                    {currentReviewItem.filePath && (
                      <div className="private-evidence-card">
                        <strong>{paperReviewCopy[language].sideBySideHeading}</strong>
                        <div className="button-row">
                          <button className="secondary-button" type="button" disabled={!secureFieldUploadAvailable} onClick={() => void openPrivateEvidence(currentReviewItem)}>
                            <ShieldCheck size={16} /> {t("scans.capture.openPrivateEvidence")}
                          </button>
                          <button className="secondary-button" type="button" onClick={() => setEvidenceRotation((r) => (r + 90) % 360)}>{t("scans.capture.rotate")}</button>
                          <button className="secondary-button" type="button" onClick={() => setEvidenceZoom((z) => z >= 2 ? 1 : Number((z + 0.5).toFixed(1)))}>{evidenceZoom}x</button>
                        </div>
                        {privateEvidence?.scanId === currentReviewItem.id && privateEvidence.url && (
                          <img src={privateEvidence.url} alt={t("scans.capture.privateEvidenceAlt")} style={{ transform: `rotate(${evidenceRotation}deg) scale(${evidenceZoom})` }} />
                        )}
                        {privateEvidence?.scanId === currentReviewItem.id && privateEvidence.failed && (
                          <p className="error-message">{t("scans.capture.privateOpenFailed")}</p>
                        )}
                      </div>
                    )}
                    <div className="form-grid compact field-collection-verify-fields">
                    {guidedReviewFields.map(([field, label]) => {
                      const confidence = getFieldConfidence(field, currentReviewItem.parsedSigner[field]);
                      return (
                        <div className={`field-collection-verify-field ${confidence.level !== "high" ? "needs-attention" : ""}`} key={field}>
                          <Field label={t(`scans.fields.${label}`)}>
                            <input
                              autoFocus={field === firstIncompleteField}
                              disabled={approvingScanItemIds.has(currentReviewItem.id)}
                              value={currentReviewItem.parsedSigner[field]}
                              onChange={(event) => updateReviewField(currentReviewItem, field, event.target.value)}
                            />
                          </Field>
                          <small data-confidence={confidence.level}>
                            {t(`scans.workflow.confidence.${confidence.level}`)}
                          </small>
                        </div>
                      );
                    })}
                    </div>
                  </div>
                  {renderReviewMetadata(currentReviewItem)}
                  {access.mayWork && <div className="field-collection-wizard-actions">
                    <button className="secondary-button" type="button" onClick={() => setFieldCollectionStep(2)}>
                      <ChevronLeft size={19} /> {t("scans.workflow.back")}
                    </button>
                    <button className="primary-button" type="button" onClick={() => setFieldCollectionStep(4)}>
                      {t("scans.workflow.continueToApprove")} <ChevronRight size={19} />
                    </button>
                  </div>}
                </>
              )}
            </div>
          )}

          {fieldCollectionStep === 4 && (
            <div className="field-collection-step-card field-collection-approve-step">
              {wizardApprovalSuccess ? (
                <div className="field-collection-success-card" role="status">
                  <CheckCircle2 size={40} />
                  <strong>{t("scans.workflow.supporterAdded")}</strong>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => {
                      setWizardApprovalSuccess(false);
                      setFieldCollectionStep(currentReviewItem ? 2 : 1);
                    }}
                  >
                    {t("scans.workflow.nextReview")} <ChevronRight size={19} />
                  </button>
                </div>
              ) : !currentReviewItem ? (
                <p className="helper-text">{t("scans.review.empty")}</p>
              ) : (
                <>
                  <div className="field-collection-step-heading">
                    <CheckCircle2 size={24} />
                    <div>
                      <span>{t("scans.workflow.stepLabel")} 4</span>
                      <h3>{t("scans.workflow.steps.approve")}</h3>
                    </div>
                  </div>
                  <button
                    className="field-collection-approve-button"
                    type="button"
                    disabled={isBatchApproving || approvingScanItemIds.has(currentReviewItem.id)}
                    aria-busy={approvingScanItemIds.has(currentReviewItem.id)}
                    onClick={() => void approveWizardReviewItem(currentReviewItem)}
                  >
                    <CheckCircle2 size={26} />
                    {approvingScanItemIds.has(currentReviewItem.id) ? t("scans.review.processing") : t("scans.workflow.approveSupporter")}
                  </button>
                  {approvalMessage && approvalMessageIsError && <p className="error-message">{approvalMessage}</p>}
                  <button className="secondary-button" type="button" onClick={() => setFieldCollectionStep(3)}>
                    <ChevronLeft size={19} /> {t("scans.workflow.back")}
                  </button>
                </>
              )}
            </div>
          )}
        </fieldset>
        </div>
      </Panel>

      {documentCameraOpen && access.mayWork && (
        <DocumentCamera
          onCapture={acceptDocumentCameraCapture}
          onClose={() => setDocumentCameraOpen(false)}
        />
      )}

      <details className="field-collection-advanced">
        <summary>{t("scans.workflow.advanced")}</summary>
        <fieldset className="page-stack fd-lock" disabled={!access.mayWork}>
      {access.mayWork && <Panel title={t("scans.import.title")} icon={<FileScan />}>
        <div className="paper-import-hero">
          <div>
            <h2>{t("scans.import.headline")}</h2>
            <p>{t("scans.import.description")}</p>
          </div>
          <div className="import-summary-card">
            <span>{t("scans.import.summary")}</span>
            <strong>{campaignScanItems.length.toLocaleString()} {t("scans.common.rows")}</strong>
            <small>
              {approvedScanItems.length} {t("scans.status.approved")} - {duplicateReviewItems.length} {t("scans.status.duplicates")} - {rejectedScanItems.length} {t("scans.status.rejected")} - {missingPhoneReviewItems.length} {t("scans.status.missingPhone")}
            </small>
          </div>
        </div>
        <div className="paper-import-grid">
          <label className="paper-import-option real">
            <FileScan size={28} />
            <strong>{t("scans.import.imageUpload")}</strong>
            <span>{t("scans.import.imageHelp")}</span>
            <input
              type="file"
              accept="image/*"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) selectCaptureFile(file);
              }}
            />
          </label>
          <a
            className="paper-import-option real"
            href={getCurrentWorkspaceId() ? `/field-collection?${new URLSearchParams({workspaceId:getCurrentWorkspaceId(),campaignId:activeCampaign.id,campaignSlug:activeCampaign.slug,tab:"upload"})}` : "/field-collection"}
            style={{ textDecoration: "none", color: "inherit" }}
          >
            <FileText size={28} />
            <strong>{t("scans.import.pdfUpload")}</strong>
            <span>{t("scans.import.documentSetup")}</span>
          </a>
          <label className="paper-import-option real">
            <FileSpreadsheet size={28} />
            <strong>{t("scans.import.spreadsheetImport")} <small>CSV</small></strong>
            <span>{t("scans.import.spreadsheetSetup")}</span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                setCsvImportNotice("");
                setCsvImportConsent(false);
                setCsvImportPreview(null);
                const request = ++csvRead.current;
                void file.text().then((text) => {
                  if (request !== csvRead.current) return;
                  const preview = previewSupporterCsvImport({
                    content: text,
                    existingSigners: campaignSigners,
                    existingScans: campaignScanItems
                  });
                  setCsvImportFileName(file.name);
                  setCsvImportPreview({ ...preview, scope: csvScope });
                }).catch(() => {
                  if (request === csvRead.current) setCsvImportNotice("Could not read CSV file.");
                });
              }}
            />
          </label>
        </div>
        {csvImportPreview && (
          <div className="field-card" style={{ marginTop: 10, display: "grid", gap: 8 }}>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
              <strong>{here("CSV Preview:")}{" "}{csvImportFileName}</strong>
              <button className="secondary-button" type="button" style={{ minHeight: 30, padding: "2px 8px" }} onClick={() => { setCsvImportPreview(null); setCsvImportFileName(""); }}>
                {here("Clear")}
              </button>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: "0.86rem" }}>
              <span><strong>{csvImportPreview.totalRows}</strong>{" "}{here("rows")}</span>
              <span><strong>{csvImportPreview.readyCount}</strong>{" "}{here("ready")}</span>
              <span><strong>{csvImportPreview.missingPhoneCount}</strong>{" "}{here("missing/invalid phone")}</span>
              <span><strong>{csvImportPreview.duplicateExistingCount}</strong>{" "}{here("duplicate existing")}</span>
              <span><strong>{csvImportPreview.duplicateInFileCount}</strong>{" "}{here("duplicate in file")}</span>
              <span><strong>{csvImportPreview.skippedEmptyCount}</strong>{" "}{here("empty")}</span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 14, fontSize: "0.86rem" }}>
              <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                <input type="checkbox" checked={csvIncludeMissingPhone} onChange={(e) => setCsvIncludeMissingPhone(e.target.checked)} />
                <span>{here("Include rows with missing/invalid phone in review queue")}</span>
              </label>
              <label style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                <input type="checkbox" checked={csvImportConsent} onChange={(e) => setCsvImportConsent(e.target.checked)} />
                <span>{here("I confirm these rows are authorized source records requiring human review (no OTP fabricated)")}</span>
              </label>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
                <thead>
                  <tr style={{ textAlign: "left", borderBottom: "1px solid var(--border, #d4d4d8)" }}>
                    <th style={{ padding: 4 }}>{here("Line")}</th>
                    <th style={{ padding: 4 }}>{here("Name")}</th>
                    <th style={{ padding: 4 }}>{here("Phone")}</th>
                    <th style={{ padding: 4 }}>{here("District / State")}</th>
                    <th style={{ padding: 4 }}>{here("Status")}</th>
                  </tr>
                </thead>
                <tbody>
                  {csvImportPreview.rows.slice(0, 8).map((row) => (
                    <tr key={row.rowNumber} style={{ borderBottom: "1px solid var(--border-subtle, #eee)" }}>
                      <td style={{ padding: 4 }}>{row.rowNumber}</td>
                      <td style={{ padding: 4 }}>{row.name || "—"}</td>
                      <td style={{ padding: 4 }}>{row.canonicalPhone || row.phone || "—"}</td>
                      <td style={{ padding: 4 }}>{[row.district, row.state].filter(Boolean).join(", ") || "—"}</td>
                      <td style={{ padding: 4 }}>{row.warnings.length > 0 ? row.warnings.join("; ") : here("Ready")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {csvImportPreview.rows.length > 8 && (
                <small className="helper-text">{here("Showing first 8 of")}{" "}{csvImportPreview.rows.length} rows.</small>
              )}
            </div>
            <div className="button-row">
              <button
                className="primary-button"
                type="button"
                disabled={
                  !csvImportConsent ||
                  (csvImportPreview.readyCount === 0 && !(csvIncludeMissingPhone && csvImportPreview.missingPhoneCount > 0))
                }
                onClick={() => {
                  const items = buildScanReviewItemsFromCsv({
                    campaignId: activeCampaign.id,
                    fileName: csvImportFileName,
                    preview: csvImportPreview,
                    includeMissingPhone: csvIncludeMissingPhone,
                    consentPurpose,
                    collectorName
                  });
                  setScanItems((current) => [...items, ...current]);
                  setCsvImportNotice(`Queued ${items.length} CSV row(s) for human review (duplicates skipped, no OTP fabricated).`);
                  setCsvImportPreview(null);
                  setCsvImportFileName("");
                  setCsvImportConsent(false);
                }}
              >
                {here("Import into Review Queue")}
              </button>
            </div>
          </div>
        )}
        {csvImportNotice && <p className="success-message" style={{ marginTop: 6 }}>{tell(csvImportNotice)}</p>}
        <div className="paper-import-fields">
          {[
            t("scans.fields.name"),
            t("scans.fields.phone"),
            t("scans.fields.email"),
            t("scans.fields.state"),
            t("scans.fields.district"),
            t("scans.fields.block"),
            t("scans.fields.panchayatWard"),
            t("scans.fields.village"),
            t("scans.fields.note"),
            t("scans.fields.source"),
            t("scans.fields.volunteer")
          ].map((field) => (
            <span key={field}>{field}</span>
          ))}
        </div>
        <p className="helper-text">{t("scans.import.optionalFields")}</p>
      </Panel>}

      <Panel title={t("scans.operations.title")} icon={<ClipboardList />}>
        <div className="field-ops-grid">
          {[
            [t("scans.operations.uploadQueue"), campaignScanItems.length, t("scans.operations.realReviewItems")],
            [t("scans.operations.manualEntry"), reviewQueueItems.length, t("scans.operations.readyApproval")],
            [t("scans.operations.batchApproval"), reviewQueueItems.length, t("scans.operations.existingQueue")],
            [t("scans.operations.duplicateDetection"), duplicateOrRejectedSigners.length, t("scans.operations.realStatusFlags")],
            [t("scans.operations.volunteerAttribution"), attributedScanCount, t("scans.capture.collectorName")],
            [t("scans.operations.districtTracking"), districtCount, t("scans.operations.realLocationData")],
            [t("scans.operations.blockTracking"), blockCount, t("scans.operations.realLocationData")],
            [t("scans.operations.panchayatTracking"), panchayatCount, t("scans.operations.realLocationData")],
            [t("scans.import.summary"), importedSupporters.length, t("scans.operations.importedSupporters")]
          ].map(([label, value, detail]) => (
            <div className="field-ops-card" key={String(label)}>
              <span>{label}</span>
              <strong>{typeof value === "number" ? value.toLocaleString() : value}</strong>
              <small>{detail}</small>
            </div>
          ))}
        </div>
        <div className="qr-handout-card">
          <QrCode size={42} />
          <div>
            <strong>{t("scans.operations.qrHandout")}</strong>
            <p>{t("scans.operations.qrHelp")}</p>
          </div>
        </div>
      </Panel>

      <Panel title={t("scans.upload.title")} icon={<Upload />}>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
          <p className="helper-text" style={{ margin: 0 }}>
            {say("Sheets are photographed and uploaded in step 1 above.")}
          </p>
          <button
            className="secondary-button"
            type="button"
            onClick={() => {
              setFieldCollectionStep(1);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            <Upload size={16} /> {say("Go to step 1")}
          </button>
        </div>
        {secureFieldUploadMessage && (
          <p className={secureFieldUploadAvailable ? "success-message" : "error-message"}>
            {secureFieldUploadAvailable ? here("Secure field-upload access is active.") : tell(secureFieldUploadMessage)}
          </p>
        )}
        {scanMessage && scanMessage !== secureFieldUploadMessage && (() => {
          const isError = /failed|unavailable|enter a supporter|before creating/i.test(scanMessage);
          return (
            <p
              className={isError ? "error-message" : "info-message"}
              role={isError ? "alert" : "status"}
              aria-live={isError ? "assertive" : "polite"}
            >
              {tell(scanMessage)}
            </p>
          );
        })()}
      </Panel>

      {access.mayWork && <Panel title={t("scans.manual.title")} icon={<Plus />}>
        <div className="form-stack">
          <p className="helper-text">
            {t("scans.manual.description")}
          </p>
          <div className="form-grid compact scan-review-primary-fields">
            {(
              [
                ["name", "Name", "name"],
                ["phone", "Phone", "mobile"],
                ["address", "Address", "village"],
                ["district", "District", "district"],
                ["state", "State", "state"]
              ] as const
            ).map(([field, sourceLabel, displayLabel]) => (
              <Field key={field} label={t(`scans.fields.${displayLabel}`)}>
                <input
                  value={manualReviewSigner[field]}
                  onChange={(event) => updateManualReviewField(sourceLabel, event.target.value)}
                />
              </Field>
            ))}
          </div>
          <div className="button-row">
            <button className="secondary-button" type="button" onClick={onCreateManualScanItem}>
              <Plus size={18} /> {t("scans.manual.createReview")}
            </button>
          </div>
        </div>
      </Panel>}

      <Panel title={t("scans.review.title")} icon={<SearchCheck />}>
        <div className="batch-review-toolbar">
          <div>
            <span className="eyebrow">{t("scans.review.batchReview")}</span>
            <strong>{reviewQueueItems.length.toLocaleString()} {t("scans.review.rowsWaiting")}</strong>
          </div>
          <div className="button-row">
            <button
              className="primary-button"
              type="button"
              disabled={
                !access.mayWork || reviewQueueItems.length === 0 ||
                isBatchApproving ||
                approvalLockRef.current.hasSingleLocks()
              }
              onClick={batchApproveReviewItems}
            >
              {isBatchApproving ? t("scans.review.batchProcessing") : t("scans.review.batchApprove")}
            </button>
            <button
              className="secondary-button"
              type="button"
              disabled={reviewQueueItems.length === 0 || approvingScanItemIds.size > 0}
              onClick={() => rejectReviewItems(reviewQueueItems.map((item) => item.id))}
            >
              {t("scans.review.batchReject")}
            </button>
            <button className="secondary-button" type="button" onClick={() => setShowBatchTable((v) => !v)}>
              {showBatchTable ? here("Card view") : here("Batch table view")}
            </button>
          </div>
        </div>
        {approvalMessage && (
          <p className={approvalMessageIsError ? "error-message" : "info-message"}>
            {approvalMessage}
            {isBatchApproving && batchProgress
              ? ` · ${paperReviewCopy[language].batchProgress}: ${batchProgress.completed}/${batchProgress.total}`
              : ""}
          </p>
        )}
        {batchOutcomes.length > 0 && (
          <div className="field-card" aria-live="polite">
            <div className="batch-review-toolbar">
              <strong>{paperReviewCopy[language].batchOutcomesHeading}</strong>
              {retryableBatchRows.length > 0 && (
                <button
                  className="secondary-button"
                  type="button"
                  disabled={isBatchApproving || approvalLockRef.current.hasSingleLocks()}
                  onClick={retryFailedBatchItems}
                >
                  <RotateCw size={16} /> {paperReviewCopy[language].retryFailed} ({retryableBatchRows.length})
                </button>
              )}
            </div>
            <ul className="checklist">
              {batchOutcomes.map((outcome) => (
                <li key={outcome.reviewItemId}>
                  <strong>{outcome.supporterName}</strong> —{" "}
                  <span>{paperReviewCopy[language].outcomeLabels[outcome.status]}</span>:{" "}
                  <span>{outcome.message}</span>
                  {outcome.matchedSupporterId
                    ? ` (${paperReviewCopy[language].matchedSupporterRef}: ${outcome.matchedSupporterId})`
                    : ""}
                </li>
              ))}
            </ul>
          </div>
        )}
        {showCaptureNext && (
          <button className="secondary-button capture-next-button" type="button" onClick={() => { setShowCaptureNext(false); cameraInputRef.current?.click(); }}>
            <Camera size={18} /> {t("scans.capture.captureNext")}
          </button>
        )}
        {showBatchTable && reviewQueueItems.length > 0 && (
          <div className="manual-correction-table table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("scans.fields.name")}</th>
                  <th>{t("scans.fields.phone")}</th>
                  <th>{t("scans.fields.email")}</th>
                  <th>{t("scans.fields.state")}</th>
                  <th>{t("scans.fields.district")}</th>
                  <th>{t("scans.fields.block")}</th>
                  <th>{t("scans.fields.panchayatWard")}</th>
                  <th>{t("scans.fields.village")}</th>
                  <th>{t("scans.fields.note")}</th>
                  <th>{t("scans.fields.source")}</th>
                  <th>{t("scans.fields.volunteer")}</th>
                  <th>{t("scans.fields.duplicate")}</th>
                </tr>
              </thead>
              <tbody>
                {reviewQueueItems.map((item) => {
                  const isDuplicate = duplicateReviewItems.some((duplicate) => duplicate.id === item.id);
                  return (
                    <tr key={item.id}>
                      {(["name", "phone", "email", "state", "district", "block", "panchayat"] as const).map((field) => (
                        <td key={field}>
                          <input
                            disabled={approvingScanItemIds.has(item.id)}
                            value={item.parsedSigner[field]}
                            onChange={(event) => updateReviewField(item, field, event.target.value)}
                          />
                        </td>
                      ))}
                      <td>
                        <input
                          value={item.parsedSigner.address}
                          onChange={(event) => updateReviewField(item, "address", event.target.value)}
                          placeholder={t("scans.fields.villagePlaceholder")}
                        />
                      </td>
                      <td>
                        <input
                          value={item.parsedSigner.comment}
                          onChange={(event) => updateReviewField(item, "comment", event.target.value)}
                        />
                      </td>
                      <td>{t("scans.status.paper")}</td>
                      <td>{t("scans.status.setupNeeded")}</td>
                      <td>{isDuplicate ? t("scans.status.possibleDuplicate") : item.parsedSigner.phone ? t("scans.status.clear") : t("scans.status.missingPhone")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {currentReviewItem && (
          <div className="single-review-navigator">
            <button className="secondary-button" type="button" disabled={reviewIndex <= 0} onClick={() => setReviewIndex((value) => Math.max(0, value - 1))}>
              <ChevronLeft size={18} /> {t("scans.review.previous")}
            </button>
            <strong>{Math.min(reviewIndex + 1, reviewQueueItems.length)} / {reviewQueueItems.length}</strong>
            <button className="secondary-button" type="button" disabled={reviewIndex >= reviewQueueItems.length - 1} onClick={() => setReviewIndex((value) => Math.min(reviewQueueItems.length - 1, value + 1))}>
              {t("scans.review.next")} <ChevronRight size={18} />
            </button>
          </div>
        )}
        <div className="review-list">
          {reviewQueueItems.length === 0 && <p>{t("scans.review.empty")}</p>}
          {(currentReviewItem ? [currentReviewItem] : []).map((item) => (
            <div className="review-card" key={item.id}>
              <div>
                <strong>{item.fileName}</strong>
                <span className="status-pill" data-status={item.status}>{t(`scans.status.${item.status.replace(/\s/g, "").toLowerCase()}`)}</span>
              </div>
              <div className="scan-review-form-heading">
                <strong>{t("scans.review.supporterDetails")}</strong>
                <span>{t("scans.review.supporterDetailsHelp")}</span>
              </div>
              <div className="form-grid compact scan-review-primary-fields">
                {(
                  [
                    ["name", "name"],
                    ["phone", "mobile"],
                    ["address", "village"],
                    ["district", "district"],
                    ["state", "state"]
                  ] as const
                ).map(([field, label]) => (
                  <Field key={field} label={t(`scans.fields.${label}`)}>
                    <input
                      disabled={approvingScanItemIds.has(item.id)}
                      value={item.parsedSigner[field]}
                      onChange={(e) => updateReviewField(item, field, e.target.value)}
                    />
                  </Field>
                ))}
              </div>
              <details className="scan-review-secondary-fields">
                <summary>{t("scans.review.additionalFields")}</summary>
                <div className="form-grid compact">
                  {(["email", "block", "panchayat", "postalCode", "comment"] as const).map((field) => (
                    <Field key={field} label={t(`scans.fields.${field}`)}>
                      <input
                        disabled={approvingScanItemIds.has(item.id)}
                        value={item.parsedSigner[field]}
                        onChange={(e) => updateReviewField(item, field, e.target.value)}
                      />
                    </Field>
                  ))}
                </div>
              </details>
              {renderReviewMetadata(item)}
              {item.filePath && (
                <div className="private-evidence-card">
                  <button className="secondary-button" type="button" disabled={!secureFieldUploadAvailable} onClick={() => void openPrivateEvidence(item)}>
                    <ShieldCheck size={18} /> {t("scans.capture.openPrivateEvidence")}
                  </button>
                  {privateEvidence?.scanId === item.id && privateEvidence.url && (
                    <img src={privateEvidence.url} alt={t("scans.capture.privateEvidenceAlt")} />
                  )}
                  {privateEvidence?.scanId === item.id && privateEvidence.failed && (
                    <p className="error-message">{t("scans.capture.privateOpenFailed")}</p>
                  )}
                </div>
              )}
              <details className="scan-review-ocr-text">
                <summary>{t("scans.review.viewOcrText")}</summary>
                <pre>{item.extractedText}</pre>
              </details>
              <div className="button-row">
                <button
                  className="primary-button"
                  type="button"
                  disabled={isBatchApproving || approvingScanItemIds.has(item.id)}
                  aria-busy={approvingScanItemIds.has(item.id)}
                  onClick={() => void approveReviewItem(item)}
                >
                  <CheckCircle2 size={18} /> {approvingScanItemIds.has(item.id)
                    ? t("scans.review.processing")
                    : t("scans.review.approveSigner")}
                </button>
                <button
                  className="secondary-button"
                  type="button"
                  disabled={isBatchApproving || approvingScanItemIds.has(item.id)}
                  onClick={() => rejectReviewItems([item.id])}
                >
                  {t("scans.review.reject")}
                </button>
              </div>
            </div>
          ))}
        </div>
      </Panel>

      </fieldset>
      <div className="page-stack">
      <Panel title={t("scans.confirmation.title")} icon={<ShieldCheck />}>
        <div className="confirmation-preview-grid">
          <div className="confirmation-preview-card">
            <span>{t("scans.confirmation.senderIdentity")}</span>
            <strong>VoiceUp</strong>
            <small>{t("scans.confirmation.providersDisabled")}</small>
          </div>
          <div className="confirmation-preview-card">
            <span>{t("scans.confirmation.campaignName")}</span>
            <strong>{activeCampaign.title}</strong>
            <small>{confirmationPreviewUrl}</small>
          </div>
          <div className="confirmation-preview-card">
            <span>{t("scans.confirmation.queue")}</span>
            <strong>{campaignConfirmationQueue.length}</strong>
            <small>{t("scans.confirmation.localOnly")}</small>
          </div>
          <div className="confirmation-preview-card">
            <span>{t("scans.confirmation.estimatedCost")}</span>
            <strong>{t("scans.confirmation.costPlaceholder")}</strong>
            <small data-url-helper={voidKeepUrlUtil.name}>SMS: {smsConfirmationAdapter.enabled ? t("scans.confirmation.enabled") : t("scans.confirmation.disabled")}{" "}· WhatsApp:{" "}{whatsappConfirmationAdapter.enabled ? t("scans.confirmation.enabled") : t("scans.confirmation.disabled")}{" "}{here("· Email:")}{" "}{emailConfirmationAdapter.enabled ? t("scans.confirmation.enabled") : t("scans.confirmation.disabled")}</small>
          </div>
        </div>
        <div className="helper-text">
          <span>{here("Email:")}{" "}{commPolicy.emailEnabled ? (commPolicy.providerReadiness.email ? t("scans.confirmation.enabled") : here("Enabled (provider off)")) : t("scans.confirmation.disabled")}</span>{" · "}
          <span>SMS: {commPolicy.smsEnabled ? (commPolicy.providerReadiness.sms ? t("scans.confirmation.enabled") : here("Enabled (provider off)")) : t("scans.confirmation.disabled")}</span>{" · "}
          <span>WhatsApp: {commPolicy.whatsappEnabled ? (commPolicy.providerReadiness.whatsapp ? t("scans.confirmation.enabled") : here("Enabled (provider off)")) : t("scans.confirmation.disabled")}</span>
        </div>
        <div className="confirmation-template-list">
          {(["en", "hi", "or"] as const).map((tplLocale) => {
            const rendered = renderFieldCollectionNotificationMessage({
              channel: commPolicy.emailEnabled ? "email" : commPolicy.whatsappEnabled ? "whatsapp" : "sms",
              locale: tplLocale,
              campaign: activeCampaign,
              activationUrl: confirmationPreviewUrl
            });
            const fallbackTpl = confirmationTemplatePreviews[tplLocale];
            return (
              <article key={tplLocale}>
                <strong>{tplLocale.toUpperCase()}</strong>
                {rendered.subject ? <small>{rendered.subject}</small> : null}
                <p>{rendered.body || fallbackTpl.replace("{campaignName}", activeCampaign.title).replace("{confirmationUrl}", confirmationPreviewUrl)}</p>
              </article>
            );
          })}
        </div>
        {campaignConfirmationQueue.length > 0 && (
          <div className="activity-list">
            {campaignConfirmationQueue.slice(0, 10).map((entry) => (
              <div className="activity-card" key={entry.id}>
                <div>
                  <strong>{entry.channel.toUpperCase()} · {entry.destinationMasked}</strong>
                  <span>
                    {entry.status} · {entry.attemptCount}/{entry.maxAttempts ?? 5}
                    {entry.existingAccountRecognized ? ` · ${paperReviewCopy[language].existingAccountBadge}` : ""}
                    {entry.failureReason ? ` · ${entry.failureReason}` : ""}
                  </span>
                </div>
                {(entry.status === "failed" || entry.status === "blocked_provider_disabled") && isBackendConfigured && (
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={retryingOutboxId === entry.id}
                    onClick={() => {
                      const wsId = getCurrentWorkspaceId();
                      if (!wsId) return;
                      setRetryingOutboxId(entry.id);
                      void retryFieldCollectionNotification(wsId, activeCampaign.id, entry.id)
                        .then(() => listFieldCollectionCommunications(wsId, activeCampaign.id))
                        .then((items) => setServerOutboxItems(items))
                        .catch(() => undefined)
                        .finally(() => setRetryingOutboxId(""));
                    }}
                  >
                    {paperReviewCopy[language].retryNotificationLabel}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel title={paperReviewCopy[language].roleDashboardHeading} icon={<UsersRound />}>
        {isBackendConfigured && dashboardDenied ? (
          <p className="error-message" role="alert">{paperReviewCopy[language].dashboardAuthDenied}</p>
        ) : (
          <>
            <p className="helper-text" data-testid="fc-dashboard-server-scope">
              <strong>
                {roleDashboard.authorizedRole === "collector" ? paperReviewCopy[language].collectorViewLabel
                  : roleDashboard.authorizedRole === "volunteer" ? paperReviewCopy[language].volunteerViewLabel
                    : roleDashboard.authorizedRole === "coordinator" ? paperReviewCopy[language].coordinatorViewLabel
                      : paperReviewCopy[language].adminViewLabel}
              </strong>
              {" · "}
              {paperReviewCopy[language].serverScopedNotice}
            </p>
            {authorizedDashboardViewer.authorizedRole === "campaign_admin" && (
              <div className="button-row" role="tablist" aria-label={paperReviewCopy[language].roleDashboardHeading}>
                {(["collector", "volunteer", "coordinator", "campaign_admin"] as const).map((tabKey) => (
                  <button
                    key={tabKey}
                    role="tab"
                    aria-selected={roleView === tabKey}
                    type="button"
                    className={roleView === tabKey ? "primary-button" : "secondary-button"}
                    onClick={() => setRoleView(tabKey)}
                  >
                    {tabKey === "collector" ? paperReviewCopy[language].collectorViewLabel
                      : tabKey === "volunteer" ? paperReviewCopy[language].volunteerViewLabel
                        : tabKey === "coordinator" ? paperReviewCopy[language].coordinatorViewLabel
                          : paperReviewCopy[language].adminViewLabel}
                  </button>
                ))}
              </div>
            )}
            {roleDashboard.outboxHiddenForRole && (
              <p className="helper-text">{paperReviewCopy[language].outboxHiddenNotice}</p>
            )}
            {roleDashboard.roleView === "collector" && authorizedDashboardViewer.authorizedRole === "campaign_admin" && (
              <Field label={t("scans.capture.collectorName")}>
                <input value={collectorDashboardFilter} placeholder={t("scans.capture.collectorName")} onChange={(e) => setCollectorDashboardFilter(e.target.value)} />
              </Field>
            )}
            <div className="field-ops-grid" role="tabpanel">
              <div className="field-ops-card"><span>{paperReviewCopy[language].dailyTargetLabel}</span><strong>{roleDashboard.todayCapturedCount}/{roleDashboard.dailyTarget}</strong></div>
              <div className="field-ops-card"><span>{t("scans.operations.readyApproval")}</span><strong>{roleDashboard.needsReviewCount}</strong></div>
              <div className="field-ops-card"><span>{t("scans.status.approved")}</span><strong>{roleDashboard.approvedCount}</strong></div>
              <div className="field-ops-card"><span>{t("scans.operations.importedSupporters")}</span><strong>{roleDashboard.supportersCreatedCount}</strong></div>
              <div className="field-ops-card"><span>{paperReviewCopy[language].verifiedCollectorBadge}</span><strong>{roleDashboard.verifiedCollectorCount}</strong></div>
              <div className="field-ops-card"><span>{paperReviewCopy[language].reviewerAttestedAssignmentBadge}</span><strong>{roleDashboard.reviewerAttestedCount}</strong></div>
            </div>
        {roleDashboard.collectorBreakdown.length > 0 && (
          <details>
            <summary>{paperReviewCopy[language].collectorAttributionLabel} ({roleDashboard.collectorBreakdown.length})</summary>
            <ul className="checklist">
              {roleDashboard.collectorBreakdown.slice(0, 15).map((row) => (
                <li key={row.collectorKey}>
                  <strong>{row.collectorLabel}</strong> · {/^verified_/.test(row.verificationStatus) ? paperReviewCopy[language].verifiedCollectorBadge : row.verificationStatus === "reviewer_attested_collector_assignment" ? paperReviewCopy[language].reviewerAttestedAssignmentBadge : paperReviewCopy[language].reportedCollectorBadge} · {row.approved}/{row.total} {t("scans.status.approved")}
                </li>
              ))}
            </ul>
          </details>
        )}
        {roleDashboard.auditHistory.length > 0 && (
          <details>
            <summary>{paperReviewCopy[language].auditHistoryHeading} ({roleDashboard.auditHistory.length})</summary>
            <div className="activity-list">
              {auditSlice.items.map((entry) => (
                <div className="activity-card" key={entry.id}>
                  <div><strong>{entry.description || entry.action}</strong></div>
                  <small>{entry.createdAt}</small>
                </div>
              ))}
            </div>
            {auditSlice.totalPages > 1 && (
              <div className="button-row">
                <button className="secondary-button" type="button" disabled={auditSlice.page <= 1} onClick={() => setAuditPage((p) => Math.max(1, p - 1))}>{t("scans.review.previous")}</button>
                <span>{auditSlice.page} / {auditSlice.totalPages}</span>
                <button className="secondary-button" type="button" disabled={auditSlice.page >= auditSlice.totalPages} onClick={() => setAuditPage((p) => Math.min(auditSlice.totalPages, p + 1))}>{t("scans.review.next")}</button>
              </div>
            )}
          </details>
        )}
          </>
        )}
      </Panel>

      <Panel title={t("scans.imported.title")} icon={<UsersRound />}>
        <div className="activity-list">
          {importedSupporters.length === 0 && <p>{t("scans.imported.empty")}</p>}
          {importedSlice.items.map((signer) => (
            <div className="activity-card" key={signer.id}>
              <div>
                <strong>{signer.name || t("supporters.common.unnamed")}</strong>
                <span>{[signer.phone, signer.district, signer.state, signer.collectorName || signer.collectorId].filter(Boolean).join(" · ")}</span>
              </div>
              <span className="status-pill" data-status={signer.status}>{t(`scans.status.${signer.status.replace(/\s/g, "").toLowerCase()}`)}</span>
            </div>
          ))}
        </div>
        {importedSlice.totalPages > 1 && (
          <div className="button-row">
            <button className="secondary-button" type="button" disabled={importedSlice.page <= 1} onClick={() => setImportedPage((p) => Math.max(1, p - 1))}>{t("scans.review.previous")}</button>
            <span>{importedSlice.page} / {importedSlice.totalPages}</span>
            <button className="secondary-button" type="button" disabled={importedSlice.page >= importedSlice.totalPages} onClick={() => setImportedPage((p) => Math.min(importedSlice.totalPages, p + 1))}>{t("scans.review.next")}</button>
          </div>
        )}
      </Panel>

      <Panel title={t("scans.rejected.title")} icon={<ClipboardList />}>
        <div className="activity-list">
          {duplicateOrRejectedSigners.length === 0 && rejectedScanItems.length === 0 && (
            <p>{t("scans.rejected.empty")}</p>
          )}
          {duplicateOrRejectedSigners.slice(0, 8).map((signer) => (
            <div className="activity-card" key={signer.id}>
              <div>
                <strong>{signer.name || t("supporters.common.unnamed")}</strong>
                <span>{signer.reviewerNote || t("scans.rejected.needsFollowup")}</span>
              </div>
              <span className="status-pill" data-status={signer.status}>{t(`scans.status.${signer.status.replace(/\s/g, "").toLowerCase()}`)}</span>
            </div>
          ))}
          {rejectedScanItems.slice(0, 8).map((item) => (
            <div className="activity-card" key={item.id}>
              <div>
                <strong>{item.fileName}</strong>
                <span>{t("scans.rejected.reviewItem")}</span>
              </div>
              <span className="status-pill" data-status="rejected">{t("scans.status.rejected")}</span>
            </div>
          ))}
        </div>
      </Panel>
        </div>
      </details>
    </section>
  );
}
