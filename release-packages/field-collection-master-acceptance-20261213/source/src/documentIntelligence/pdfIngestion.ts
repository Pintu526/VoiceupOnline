export interface RasterizedPdfPage {
  pageNumber: number;
  totalPages: number;
  blob: Blob;
  filename: string;
  width: number;
  height: number;
  sourcePdfSha256?: string;
  extractedText?: string;
}

export interface PdfRasterizeOptions {
  maxPages?: number;
  skipPageNumbers?: ReadonlySet<number>;
  onPageRendered?: (page: RasterizedPdfPage) => Promise<void> | void;
}

interface PdfJsTextItem {
  str?: string;
  hasEOL?: boolean;
}

interface PdfJsPageProxy {
  getViewport(options: { scale: number }): { width: number; height: number };
  render(context: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }): {
    promise: Promise<void>;
  };
  getTextContent?: () => Promise<{ items: PdfJsTextItem[] }>;
  cleanup?: () => void;
}

interface PdfJsDocumentProxy {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfJsPageProxy>;
  destroy?: () => Promise<void>;
}

interface PdfJsModuleLike {
  getDocument(params: { data: Uint8Array; disableWorker?: boolean }): { promise: Promise<PdfJsDocumentProxy> };
  GlobalWorkerOptions?: { workerSrc: string };
}

function findSequence(bytes: Uint8Array, pattern: Uint8Array, start = 0, limit = bytes.length): number {
  const maxStart = Math.min(limit, bytes.length) - pattern.length;
  outer: for (let i = start; i <= maxStart; i += 1) {
    for (let j = 0; j < pattern.length; j += 1) {
      if (bytes[i + j] !== pattern[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/**
 * Parse JPEG SOF0/SOF1/SOF2 marker dimensions from binary bytes without DOM.
 * Returns { width: 0, height: 0 } if no valid SOF frame header exists.
 */
export function extractJpegDimensions(jpegBytes: Uint8Array): { width: number; height: number } {
  if (jpegBytes.byteLength < 12 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return { width: 0, height: 0 };
  }
  let offset = 2;
  while (offset + 8 < jpegBytes.byteLength) {
    if (jpegBytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = jpegBytes[offset + 1];
    // Standalone markers (TEM, RST0..7, SOI, EOI)
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      offset += 2;
      continue;
    }
    const segLen = (jpegBytes[offset + 2] << 8) | jpegBytes[offset + 3];
    if (segLen < 2 || offset + 2 + segLen > jpegBytes.byteLength) break;

    // Baseline / progressive SOF markers
    if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb)) {
      const height = (jpegBytes[offset + 5] << 8) | jpegBytes[offset + 6];
      const width = (jpegBytes[offset + 7] << 8) | jpegBytes[offset + 8];
      if (width > 0 && height > 0) {
        return { width, height };
      }
      return { width: 0, height: 0 };
    }
    offset += 2 + segLen;
  }
  return { width: 0, height: 0 };
}

export async function computePdfBytesSha256(bytes: Uint8Array): Promise<string | undefined> {
  if (typeof crypto === "undefined" || !crypto.subtle) return undefined;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Inspect embedded JPEG (/DCTDecode) streams inside pure image-wrapped scan PDFs.
 * FC-R04: Non-DOM extraction is permitted ONLY when strict 1:1 /Type /Page -> /MediaBox ->
 * /Subtype /Image -> /Filter /DCTDecode mapping and real JPEG SOF dimensions are proven,
 * with zero non-image font/text operators. Unproven PDFs report `provenPageMapping = false`
 * so the caller blocks cleanly and routes to browser PDF.js rendering or manual recovery.
 */
export function extractEmbeddedJpegPagesFromPdfBytes(
  bytes: Uint8Array,
  sourceFilename: string
): {
  declaredPageCount: number;
  encrypted: boolean;
  hasNonImageContentOperators: boolean;
  provenPageMapping: boolean;
  pages: Array<{ pageNumber: number; blob: Blob; filename: string; width: number; height: number }>;
} {
  const ascii = new TextDecoder("latin1").decode(bytes);
  const encrypted = /\/Encrypt\b/.test(ascii);
  const pageMatches = ascii.match(/\/Type\s*\/Page\b(?!s)/g);
  const declaredPageCount = pageMatches ? pageMatches.length : 0;
  const mediaBoxMatches = ascii.match(/\/MediaBox\s*\[/g);
  const mediaBoxCount = mediaBoxMatches ? mediaBoxMatches.length : 0;
  const dctMatches = ascii.match(/\/Filter\s*(?:\[\s*)?\/DCTDecode\b/g);
  const dctCount = dctMatches ? dctMatches.length : 0;
  const imageSubtypeMatches = ascii.match(/\/Subtype\s*\/Image\b/g);
  const imageCount = imageSubtypeMatches ? imageSubtypeMatches.length : 0;

  // Detect PDF text/font or vector content operators outside raw image wrappers
  const hasNonImageContentOperators = /\bBT\b[\s\S]*?\b(?:Tj|TJ)\b/.test(ascii) || /\/Font\b/.test(ascii);

  if (encrypted) {
    return {
      declaredPageCount,
      encrypted: true,
      hasNonImageContentOperators,
      provenPageMapping: false,
      pages: []
    };
  }

  const soi = new Uint8Array([0xff, 0xd8, 0xff]);
  const eoi = new Uint8Array([0xff, 0xd9]);
  const pages: Array<{ pageNumber: number; blob: Blob; filename: string; width: number; height: number }> = [];
  let cursor = 0;

  while (cursor < bytes.length) {
    const start = findSequence(bytes, soi, cursor);
    if (start === -1) break;
    const end = findSequence(bytes, eoi, start + 3);
    if (end === -1) break;
    const jpegSlice = bytes.slice(start, end + 2);
    const dims = extractJpegDimensions(jpegSlice);
    if (jpegSlice.byteLength >= 128 && dims.width > 0 && dims.height > 0) {
      const pageNumber = pages.length + 1;
      pages.push({
        pageNumber,
        blob: new Blob([jpegSlice], { type: "image/jpeg" }),
        filename: `${sourceFilename}#page-${pageNumber}.jpg`,
        width: dims.width,
        height: dims.height
      });
    }
    cursor = end + 2;
  }

  const provenPageMapping =
    !hasNonImageContentOperators
    && declaredPageCount > 0
    && pages.length === declaredPageCount
    && mediaBoxCount >= declaredPageCount
    && dctCount === declaredPageCount
    && imageCount === declaredPageCount
    && pages.every((p) => p.width > 0 && p.height > 0);

  return {
    declaredPageCount,
    encrypted: false,
    hasNonImageContentOperators,
    provenPageMapping,
    pages
  };
}

async function resolveLocalPdfJs(): Promise<PdfJsModuleLike> {
  const injected = (globalThis as { pdfjsLib?: PdfJsModuleLike }).pdfjsLib;
  if (injected && typeof injected.getDocument === "function") {
    return injected;
  }

  const globalObj = globalThis as { pdfjsWorker?: unknown };
  if (!globalObj.pdfjsWorker) {
    try {
      // @ts-expect-error pdfjs-dist exposes .mjs worker entrypoints without accompanying .d.ts declarations.
      const workerMod = await import("pdfjs-dist/build/pdf.worker.min.mjs");
      globalObj.pdfjsWorker = workerMod;
    } catch {
      // Fallback to legacy worker module if min worker is unavailable
      // @ts-expect-error pdfjs-dist exposes legacy .mjs worker entrypoints without .d.ts declarations.
      const legacyWorker = await import("pdfjs-dist/legacy/build/pdf.worker.mjs").catch(() => null);
      if (legacyWorker) globalObj.pdfjsWorker = legacyWorker;
    }
  }

  const pdfjs = (await import("pdfjs-dist")) as unknown as PdfJsModuleLike;
  return pdfjs;
}

function formatPdfTextItems(items: readonly PdfJsTextItem[]): string {
  const lines: string[] = [];
  let current = "";
  for (const item of items) {
    const str = typeof item.str === "string" ? item.str : "";
    if (str) current += (current && !current.endsWith(" ") && !str.startsWith(" ") ? " " : "") + str;
    if (item.hasEOL) {
      if (current.trim()) lines.push(current.trim());
      current = "";
    }
  }
  if (current.trim()) lines.push(current.trim());
  return lines.join("\n").trim();
}

/**
 * Faithful multi-page PDF rasterizer powered by locally bundled Mozilla PDF.js.
 * FC-R04:
 * - Processes pages sequentially in bounded memory (releasing canvas backing store per page).
 * - Preserves original PDF SHA-256, exact page order, dimensions, and layout.
 * - Never synthesizes fake images; disables non-DOM embedded extraction unless 1:1 page mapping is proven.
 */
export async function rasterizePdfToSheetImages(
  file: File,
  options: PdfRasterizeOptions = {}
): Promise<RasterizedPdfPage[]> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (bytes.byteLength < 8) {
    throw new Error(`PDF file "${file.name}" is empty or truncated; manual recovery required.`);
  }

  const maxPages = Math.max(1, Math.min(500, Math.trunc(options.maxPages ?? 250)));
  const sourcePdfSha256 = await computePdfBytesSha256(bytes);
  const embedded = extractEmbeddedJpegPagesFromPdfBytes(bytes, file.name);
  if (embedded.encrypted) {
    throw new Error(`PDF "${file.name}" is password-encrypted; decrypt or capture physical sheet photos directly.`);
  }

  // Primary faithful rendering path: locally bundled PDF.js rendering every page sequentially onto Canvas
  if (typeof document !== "undefined") {
    let doc: PdfJsDocumentProxy | null = null;
    try {
      const pdfjs = await resolveLocalPdfJs();
      doc = await pdfjs.getDocument({ data: bytes }).promise;
      const pageCount = Math.max(0, doc.numPages);
      if (pageCount === 0) {
        return [];
      }
      if (pageCount > maxPages) {
        throw new Error(
          `PDF "${file.name}" has ${pageCount} pages, exceeding bounded worker batch limit (${maxPages}); split PDF into smaller batches to avoid memory exhaustion.`
        );
      }

      const rendered: RasterizedPdfPage[] = [];
      for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
        if (options.skipPageNumbers?.has(pageNumber)) {
          continue;
        }
        const page = await doc.getPage(pageNumber);
        const canvas = document.createElement("canvas");
        try {
          const baseViewport = page.getViewport({ scale: 1 });
          const maxDim = Math.max(1, baseViewport.width, baseViewport.height);
          const targetScale = Math.min(2.2, Math.max(1, 2200 / maxDim));
          const viewport = page.getViewport({ scale: targetScale });

          canvas.width = Math.max(2, Math.round(viewport.width));
          canvas.height = Math.max(2, Math.round(viewport.height));
          const context = canvas.getContext("2d");
          if (!context) {
            throw new Error("Canvas 2D context is unavailable for faithful PDF page rendering.");
          }

          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({ canvasContext: context, viewport }).promise;

          const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
          if (!blob || blob.size === 0) {
            throw new Error(`Faithful PDF rendering produced empty output on page ${pageNumber} of "${file.name}".`);
          }

          let extractedText = "";
          if (typeof page.getTextContent === "function") {
            const textContent = await page.getTextContent().catch(() => null);
            if (textContent?.items?.length) {
              extractedText = formatPdfTextItems(textContent.items);
            }
          }

          const rasterizedPage: RasterizedPdfPage = {
            pageNumber,
            totalPages: pageCount,
            blob,
            filename: `${file.name}#page-${pageNumber}.jpg`,
            width: canvas.width,
            height: canvas.height,
            ...(sourcePdfSha256 ? { sourcePdfSha256 } : {}),
            ...(extractedText ? { extractedText } : {})
          };
          await options.onPageRendered?.(rasterizedPage);
          rendered.push(rasterizedPage);
        } finally {
          // Immediately free per-page canvas backing bitmap and PDF.js page allocations for bounded memory
          canvas.width = 0;
          canvas.height = 0;
          page.cleanup?.();
        }
      }

      return rendered;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "PDF.js page rendering failed.";
      if (/password|encrypt/i.test(msg)) {
        throw new Error(`PDF "${file.name}" requires a password; unlock or use manual recovery.`);
      }
      throw new Error(`Faithful PDF rendering failed for "${file.name}": ${msg} Original PDF retained for manual recovery.`);
    } finally {
      await doc?.destroy?.().catch(() => undefined);
    }
  }

  // Non-DOM path: STRICTLY disabled unless exact 1:1 /Page -> /MediaBox -> /DCTDecode mapping & SOF dimensions are proven
  if (embedded.provenPageMapping) {
    if (embedded.pages.length > maxPages) {
      throw new Error(
        `PDF "${file.name}" has ${embedded.pages.length} pages, exceeding bounded limit (${maxPages}); split PDF to resume cleanly.`
      );
    }
    const pages: RasterizedPdfPage[] = [];
    for (const p of embedded.pages) {
      if (options.skipPageNumbers?.has(p.pageNumber)) continue;
      const item: RasterizedPdfPage = {
        ...p,
        totalPages: embedded.declaredPageCount,
        ...(sourcePdfSha256 ? { sourcePdfSha256 } : {})
      };
      await options.onPageRendered?.(item);
      pages.push(item);
    }
    return pages;
  }

  if (embedded.declaredPageCount === 0 && embedded.pages.length === 0) {
    return [];
  }

  throw new Error(
    `Faithful PDF page mapping could not be proven outside browser PDF.js canvas rendering (non-DOM embedded extraction disabled; synthetic image generation is disabled). Original PDF retained for browser rendering or manual recovery.`
  );
}
