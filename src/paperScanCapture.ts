import type { ScanCaptureMetadata, ScanReviewItem } from "./types";

type PaperConsentFields = Pick<
  ScanReviewItem,
  "collectorId" | "collectorName" | "paperConsentRecorded" | "smsConsent" |
  "whatsappConsent" | "noOngoingCommunications" | "consentPurpose" |
  "consentCapturedAt" | "consentCapturedBy"
>;

export function normalizePaperConsent(fields: PaperConsentFields) {
  const collectorId = fields.collectorId?.trim() || undefined;
  const collectorName = fields.collectorName?.trim() || undefined;
  const paperConsentRecorded = fields.paperConsentRecorded === true;
  const noOngoingCommunications = fields.noOngoingCommunications === true;
  return {
    collectorId,
    collectorName,
    paperConsentRecorded,
    noOngoingCommunications,
    smsConsent: paperConsentRecorded && !noOngoingCommunications && fields.smsConsent === true,
    whatsappConsent: paperConsentRecorded && !noOngoingCommunications && fields.whatsappConsent === true,
    consentPurpose: fields.consentPurpose?.trim() || undefined,
    consentCapturedAt: paperConsentRecorded ? fields.consentCapturedAt : undefined,
    consentCapturedBy: paperConsentRecorded
      ? fields.consentCapturedBy?.trim() || collectorName || collectorId
      : undefined
  };
}

export function buildPaperCaptureMetadata(fields: ScanCaptureMetadata): ScanCaptureMetadata {
  const consent = normalizePaperConsent(fields);
  return {
    ...fields,
    ...consent,
    sourceBatchId: fields.sourceBatchId.trim(),
    collectorId: consent.collectorId ?? "",
    collectorName: consent.collectorName ?? "",
    consentPurpose: consent.consentPurpose ?? ""
  };
}

export function updatePaperScanDraft(
  item: ScanReviewItem,
  updates: Partial<PaperConsentFields>
): ScanReviewItem {
  const next = { ...item, ...updates };
  const { smsConsent, whatsappConsent, consentCapturedAt, consentCapturedBy } = normalizePaperConsent(next);
  return { ...next, smsConsent, whatsappConsent, consentCapturedAt, consentCapturedBy };
}

export function hasCompletePaperConsent(item: ScanReviewItem): boolean {
  const consent = normalizePaperConsent(item);
  return Boolean(consent.paperConsentRecorded && consent.consentPurpose
    && (consent.collectorId || consent.collectorName)
    && consent.consentCapturedAt && Number.isFinite(Date.parse(consent.consentCapturedAt)));
}

export async function uploadPrivatePaperCapture(
  file: File,
  upload: (file: File) => Promise<{ path: string }>
): Promise<string> {
  const { path } = await upload(file);
  const objectKey = path?.trim();
  if (!objectKey || /^(?:[a-z][a-z\d+.-]*:|\/|\\)/i.test(objectKey)) {
    throw new Error("Private storage did not return an object key.");
  }
  return objectKey;
}

export function stripInlinePaperEvidence(item: ScanReviewItem): ScanReviewItem {
  const inline = (value: string | undefined) => /^\s*data:/i.test(value ?? "");
  const { fileUrl, filePath, parsedSigner } = item;
  if (!inline(fileUrl) && !inline(filePath) && !inline(parsedSigner.scanFileUrl)
      && !inline(parsedSigner.scanFilePath)) return item;
  return {
    ...item,
    fileUrl: inline(fileUrl) ? undefined : fileUrl,
    filePath: inline(filePath) ? undefined : filePath,
    parsedSigner: {
      ...parsedSigner,
      scanFileUrl: inline(parsedSigner.scanFileUrl) ? undefined : parsedSigner.scanFileUrl,
      scanFilePath: inline(parsedSigner.scanFilePath) ? undefined : parsedSigner.scanFilePath
    }
  };
}

export const paperReviewCopy = {
  en: {
    validationFailed: "Validation failed",
    consentMissing: "Consent incomplete",
    staleConflict: "Review changed",
    reviewChanged: "The review has changed or is still saving. Reload the workspace if it does not resolve, then review the row before approving again.",
    recordConsent: "Review the paper consent and enter its purpose and the collector’s name or ID before approving."
  },
  hi: {
    validationFailed: "सत्यापन विफल",
    consentMissing: "सहमति अधूरी",
    staleConflict: "समीक्षा बदल गई",
    reviewChanged: "समीक्षा बदल गई है या अभी सहेजी जा रही है। यदि समस्या बनी रहे, तो कार्यक्षेत्र फिर से लोड करें और अनुमोदन से पहले पंक्ति की समीक्षा करें।",
    recordConsent: "अनुमोदन से पहले कागज़ पर दी गई सहमति की समीक्षा करें और उसका उद्देश्य तथा संग्रहकर्ता का नाम या आईडी दर्ज करें।"
  },
  or: {
    validationFailed: "ଯାଞ୍ଚ ବିଫଳ",
    consentMissing: "ସମ୍ମତି ଅସମ୍ପୂର୍ଣ୍ଣ",
    staleConflict: "ସମୀକ୍ଷା ବଦଳିଛି",
    reviewChanged: "ସମୀକ୍ଷା ବଦଳିଛି କିମ୍ବା ଏବେ ମଧ୍ୟ ସଞ୍ଚୟ ହେଉଛି। ସମସ୍ୟା ରହିଲେ, କାର୍ଯ୍ୟକ୍ଷେତ୍ର ପୁନଃ ଲୋଡ୍ କରନ୍ତୁ ଏବଂ ଅନୁମୋଦନ ପୂର୍ବରୁ ଧାଡ଼ିଟି ଯାଞ୍ଚ କରନ୍ତୁ।",
    recordConsent: "ଅନୁମୋଦନ ପୂର୍ବରୁ କାଗଜରେ ଦିଆଯାଇଥିବା ସମ୍ମତି ଯାଞ୍ଚ କରି ତାହାର ଉଦ୍ଦେଶ୍ୟ ଓ ସଂଗ୍ରାହକଙ୍କ ନାମ କିମ୍ବା ID ଲେଖନ୍ତୁ।"
  }
} as const;

export async function savePrivatePaperReview(
  item: ScanReviewItem,
  file: File,
  upload: (file: File) => Promise<{ path: string }>,
  prepareReview: (uploaded: ScanReviewItem) => Promise<ScanReviewItem>,
  persist: (review: ScanReviewItem) => void
): Promise<void> {
  const path = await uploadPrivatePaperCapture(file, upload);
  const uploaded = { ...stripInlinePaperEvidence(item), filePath: path };
  const review = await prepareReview(uploaded);
  persist({ ...stripInlinePaperEvidence(review), filePath: path });
}
