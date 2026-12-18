export interface SheetStorageConfirmation {
  confirmed: boolean;
  sheetId?: string;
  ocrStatus?: string;
  ocrScheduled?: boolean;
  retryAfterSeconds?: number;
  reason?: string;
}

export function storageOutcome(result: SheetStorageConfirmation, sheetId: string, requestOcr: boolean): "saved" | "admitted" | "deferred" | "existing" {
  if (!result.confirmed || result.sheetId !== sheetId) throw new Error("fc_storage_confirmation_failed");
  if (!requestOcr) return "saved";
  if (result.ocrScheduled === true) return "admitted";
  if (result.ocrScheduled === false && result.ocrStatus === "stored") return "deferred";
  return "existing";
}

/** Adapt capture guidance to the existing server quality-status vocabulary. */
export function registrationQuality(value: unknown): Record<string, unknown> {
  const quality = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const statuses = ["pending", "acceptable", "warn_blur", "warn_glare", "warn_skew", "warn_framing", "rejected_retake"];
  const captureStatus = typeof quality.status === "string" ? quality.status : "";
  const status = statuses.includes(captureStatus) ? captureStatus : captureStatus === "ready" ? "acceptable" : "pending";
  return { ...quality, status, captureStatus };
}
