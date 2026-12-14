import {
  analyzeDocumentImageQuality,
  rasterizePdfToSheetImages,
  type DocumentImageQuality,
  type PdfRasterizeOptions,
  type RasterizedPdfPage
} from "../documentIntelligence/index.ts";
import { computeFileSha256 } from "../fieldCollectionRecovery.ts";
import type { StagedIngestSheet, StagedOriginalPdfEvidence } from "./types.ts";

export interface SplitSourceFileOptions {
  pdfRasterizer?: (file: File, options?: PdfRasterizeOptions) => Promise<Array<{
    pageNumber: number;
    totalPages?: number;
    blob: Blob;
    filename: string;
    width?: number;
    height?: number;
    sourcePdfSha256?: string;
    extractedText?: string;
  }>>;
  analyzeQuality?: (blob: Blob) => Promise<DocumentImageQuality>;
  hashBlob?: (blob: Blob) => Promise<string>;
  maxPdfPages?: number;
  resumableScope?: { workspaceId: string; campaignId: string };
}

export interface PdfIngestResumeCheckpoint {
  sourcePdfSha256: string;
  sourceFilename: string;
  totalPages: number;
  serverDocumentId?: string;
  privateStoragePath?: string;
  uploadedPageNumbers: number[];
  updatedAt: string;
}

const PDF_CHECKPOINT_PREFIX = "voiceup_fc_pdf_ingest_v1:";

export function loadPdfIngestCheckpoint(
  workspaceId: string,
  campaignId: string,
  sourcePdfSha256: string
): PdfIngestResumeCheckpoint | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(`${PDF_CHECKPOINT_PREFIX}${workspaceId}:${campaignId}:${sourcePdfSha256}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PdfIngestResumeCheckpoint;
    if (!parsed || parsed.sourcePdfSha256 !== sourcePdfSha256 || !Array.isArray(parsed.uploadedPageNumbers)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function savePdfIngestCheckpoint(
  workspaceId: string,
  campaignId: string,
  checkpoint: PdfIngestResumeCheckpoint
): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      `${PDF_CHECKPOINT_PREFIX}${workspaceId}:${campaignId}:${checkpoint.sourcePdfSha256}`,
      JSON.stringify(checkpoint)
    );
  } catch {
    // Ignore storage quota errors in fallback metadata cache
  }
}

export function clearPdfIngestCheckpoint(workspaceId: string, campaignId: string, sourcePdfSha256: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(`${PDF_CHECKPOINT_PREFIX}${workspaceId}:${campaignId}:${sourcePdfSha256}`);
  } catch {
    // Ignore
  }
}

const DEFAULT_FALLBACK_QUALITY: DocumentImageQuality = {
  width: 0,
  height: 0,
  blurScore: 50,
  brightness: 128,
  brightnessScore: 70,
  contrast: 45,
  contrastScore: 70,
  resolutionScore: 60,
  pageCoverage: 0.7,
  pageInsideFrame: true,
  documentDetected: true,
  skewDegrees: 0,
  glareRatio: 0,
  overallScore: 65,
  status: "almost_ready",
  warnings: []
};

export function isPdfFile(file: Pick<File, "name" | "type">): boolean {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name);
}

/**
 * FC-R04: Prepare sheets AND preserve immutable original PDF evidence records
 * with SHA-256, page dimensions, page order, bounded memory, and resumable checkpoints.
 */
export async function prepareDocumentBundleForIngestion(
  files: readonly { file: File; sourceKind: "camera" | "upload" }[],
  knownSha256Set: Set<string>,
  options: SplitSourceFileOptions = {}
): Promise<{
  sheets: StagedIngestSheet[];
  originalPdfs: Map<string, StagedOriginalPdfEvidence>;
}> {
  const analyzeQuality = options.analyzeQuality ?? analyzeDocumentImageQuality;
  const hashBlob = options.hashBlob ?? ((blob: Blob) => computeFileSha256(blob));
  const staged: StagedIngestSheet[] = [];
  const originalPdfs = new Map<string, StagedOriginalPdfEvidence>();

  for (let fileIdx = 0; fileIdx < files.length; fileIdx += 1) {
    const entry = files[fileIdx];
    if (isPdfFile(entry.file)) {
      const pdfSha256 = (await hashBlob(entry.file)).toLowerCase();
      const checkpoint = options.resumableScope
        ? loadPdfIngestCheckpoint(options.resumableScope.workspaceId, options.resumableScope.campaignId, pdfSha256)
        : null;
      const skipPageNumbers = checkpoint ? new Set<number>(checkpoint.uploadedPageNumbers) : undefined;

      const rasterizer = options.pdfRasterizer ?? rasterizePdfToSheetImages;
      let pages: Array<Partial<RasterizedPdfPage> & { pageNumber: number; blob: Blob; filename: string }>;
      try {
        pages = await rasterizer(entry.file, {
          maxPages: options.maxPdfPages ?? 250,
          skipPageNumbers
        });
      } catch (pdfErr) {
        staged.push({
          localSheetId: `pdf-err-${fileIdx}-${Date.now()}`,
          sourceKind: "pdf_page",
          sourceFilename: entry.file.name,
          sourcePageNumber: 1,
          blob: entry.file,
          byteSize: entry.file.size,
          fileSha256: pdfSha256,
          sourcePdfSha256: pdfSha256,
          quality: {
            ...DEFAULT_FALLBACK_QUALITY,
            status: "document_not_detected",
            overallScore: 0,
            warnings: [pdfErr instanceof Error ? pdfErr.message : "PDF rendering failed; manual recovery required."]
          },
          status: "failed",
          manualRecoveryRequired: true,
          error: pdfErr instanceof Error ? pdfErr.message : "PDF rendering failed; no pages silently dropped."
        });
        continue;
      }

      if (!pages.length && (!checkpoint || checkpoint.uploadedPageNumbers.length === 0)) {
        staged.push({
          localSheetId: `pdf-empty-${fileIdx}-${Date.now()}`,
          sourceKind: "pdf_page",
          sourceFilename: entry.file.name,
          sourcePageNumber: 1,
          blob: entry.file,
          byteSize: entry.file.size,
          fileSha256: pdfSha256,
          sourcePdfSha256: pdfSha256,
          quality: {
            ...DEFAULT_FALLBACK_QUALITY,
            status: "document_not_detected",
            overallScore: 0,
            warnings: ["PDF contained zero renderable pages; please verify file."]
          },
          status: "failed",
          manualRecoveryRequired: true,
          error: "PDF produced zero pages; no pages silently dropped."
        });
        continue;
      }

      const resolvedTotalPages = Math.max(
        pages.reduce((acc, p) => Math.max(acc, p.totalPages ?? 0, p.pageNumber), 0),
        checkpoint?.totalPages ?? 0
      );
      const pageDimensions: Array<{ pageNumber: number; width: number; height: number; pageSha256?: string }> = [];

      for (const page of pages) {
        const sha = (await hashBlob(page.blob)).toLowerCase();
        const duplicate = knownSha256Set.has(sha);
        if (!duplicate) knownSha256Set.add(sha);
        let quality: DocumentImageQuality;
        try {
          quality = await analyzeQuality(page.blob);
        } catch {
          quality = { ...DEFAULT_FALLBACK_QUALITY };
        }
        const width = page.width && page.width > 0 ? page.width : quality.width;
        const height = page.height && page.height > 0 ? page.height : quality.height;
        const enrichedQuality: DocumentImageQuality = {
          ...quality,
          ...(width > 0 ? { width } : {}),
          ...(height > 0 ? { height } : {})
        };
        pageDimensions.push({
          pageNumber: page.pageNumber,
          width,
          height,
          pageSha256: sha
        });
        staged.push({
          localSheetId: `pdf-${sha.slice(0, 12)}-p${page.pageNumber}`,
          sourceKind: "pdf_page",
          sourceFilename: page.filename || `${entry.file.name}#page-${page.pageNumber}`,
          sourcePageNumber: page.pageNumber,
          sourcePageCount: resolvedTotalPages || pages.length,
          ...(width > 0 ? { width } : {}),
          ...(height > 0 ? { height } : {}),
          blob: page.blob,
          byteSize: page.blob.size,
          fileSha256: sha,
          sourcePdfSha256: page.sourcePdfSha256 ?? pdfSha256,
          ...(checkpoint?.serverDocumentId ? { originalDocumentId: checkpoint.serverDocumentId } : {}),
          ...(checkpoint?.privateStoragePath ? { originalDocumentStoragePath: checkpoint.privateStoragePath } : {}),
          quality: enrichedQuality,
          status: duplicate ? "duplicate_blocked" : "queued",
          error: duplicate ? `Duplicate sheet image detected (SHA-256 ${sha.slice(0, 12)}).` : undefined,
          ...(page.extractedText ? { pdfTextHint: page.extractedText } : {})
        });
      }

      if (resolvedTotalPages > 0) {
        originalPdfs.set(pdfSha256, {
          file: entry.file,
          sha256: pdfSha256,
          byteSize: entry.file.size,
          pageCount: resolvedTotalPages,
          pageDimensions,
          ...(checkpoint?.serverDocumentId ? { serverDocumentId: checkpoint.serverDocumentId } : {}),
          ...(checkpoint?.privateStoragePath ? { privateStoragePath: checkpoint.privateStoragePath } : {})
        });
      }
      continue;
    }

    const sha = (await hashBlob(entry.file)).toLowerCase();
    const duplicate = knownSha256Set.has(sha);
    if (!duplicate) knownSha256Set.add(sha);

    let quality: DocumentImageQuality;
    try {
      quality = await analyzeQuality(entry.file);
    } catch {
      quality = { ...DEFAULT_FALLBACK_QUALITY };
    }

    staged.push({
      localSheetId: `${entry.sourceKind}-${sha.slice(0, 12)}-${fileIdx}`,
      sourceKind: entry.sourceKind,
      sourceFilename: entry.file.name,
      sourcePageNumber: 1,
      sourcePageCount: 1,
      ...(quality.width > 0 ? { width: quality.width } : {}),
      ...(quality.height > 0 ? { height: quality.height } : {}),
      blob: entry.file,
      byteSize: entry.file.size,
      fileSha256: sha,
      quality,
      status: duplicate ? "duplicate_blocked" : "queued",
      error: duplicate ? `Duplicate sheet image detected (SHA-256 ${sha.slice(0, 12)}).` : undefined
    });
  }

  return { sheets: staged, originalPdfs };
}

/**
 * Backwards-compatible wrapper returning staged sheets (preserving existing callers/tests).
 */
export async function prepareSheetsForIngestion(
  files: readonly { file: File; sourceKind: "camera" | "upload" }[],
  knownSha256Set: Set<string>,
  options: SplitSourceFileOptions = {}
): Promise<StagedIngestSheet[]> {
  const { sheets } = await prepareDocumentBundleForIngestion(files, knownSha256Set, options);
  return sheets;
}
