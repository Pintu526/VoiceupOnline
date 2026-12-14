import { computeFileSha256 } from "../fieldCollectionRecovery.ts";

export interface ExpectedEvidenceMetadata {
  expectedSha256?: string | null;
  expectedByteSize?: number | null;
  sourceLabel?: string;
}

export interface VerifiedEvidenceResult {
  sha256: string;
  byteSize: number;
}

export class EvidenceIntegrityError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "EvidenceIntegrityError";
    this.code = code;
  }
}

/**
 * Cryptographic SHA-256 & byte-size integrity verifier for retrieved private evidence.
 * Never equates storage object existence or non-empty bytes with integrity.
 */
export async function verifyEvidenceBlobIntegrity(
  blob: Blob,
  expected: ExpectedEvidenceMetadata
): Promise<VerifiedEvidenceResult> {
  const label = expected.sourceLabel ?? "evidence";
  if (!blob || blob.size <= 0) {
    throw new EvidenceIntegrityError(
      "fc_evidence_empty",
      `Retrieved ${label} is empty (0 bytes); refusing processing.`
    );
  }

  if (
    typeof expected.expectedByteSize === "number"
    && Number.isFinite(expected.expectedByteSize)
    && expected.expectedByteSize > 0
    && blob.size !== expected.expectedByteSize
  ) {
    throw new EvidenceIntegrityError(
      "fc_evidence_size_mismatch",
      `Byte size mismatch for ${label}: expected ${expected.expectedByteSize} bytes, received ${blob.size} bytes.`
    );
  }

  const actualSha256 = (await computeFileSha256(blob)).toLowerCase();
  const normalizedExpectedSha = expected.expectedSha256?.trim().toLowerCase();
  if (normalizedExpectedSha && /^[0-9a-f]{64}$/.test(normalizedExpectedSha)) {
    if (actualSha256 !== normalizedExpectedSha) {
      throw new EvidenceIntegrityError(
        "fc_evidence_checksum_mismatch",
        `SHA-256 mismatch for ${label}: expected ${normalizedExpectedSha.slice(0, 12)}..., got ${actualSha256.slice(0, 12)}....`
      );
    }
  }

  return {
    sha256: actualSha256,
    byteSize: blob.size
  };
}
