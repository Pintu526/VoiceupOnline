import type { OcrProvider } from "../types.ts";

/**
 * Self-hosted, pinned Apache-2.0 Tesseract.js v7 asset paths under `public/ocr/`.
 * Eliminates runtime CDN fetches so browser OCR works under strict CSP
 * (`script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:`) at INR 0.
 * See `public/ocr/PROVENANCE.md` for version pins, licenses, and SHA-256 digests.
 */
export const SELF_HOSTED_TESSERACT_OPTIONS = {
  workerPath: "/ocr/worker.min.js",
  corePath: "/ocr/core",
  langPath: "/ocr/lang",
  gzip: true,
  workerBlobURL: false
} as const;

export function isBrowserRuntime(): boolean {
  return typeof window !== "undefined" && typeof document !== "undefined";
}

function scoreExtractedText(raw: string): number {
  const compact = raw.replace(/\s+/g, "");
  const phoneRuns = (raw.match(/\d{6,}/g) ?? []).length;
  return compact.length + phoneRuns * 80;
}

function shouldRetryTablePsm(raw: string): boolean {
  const compactLen = raw.replace(/\s+/g, "").length;
  const hasPhoneRun = /\d{6,}/.test(raw);
  return compactLen < 160 || !hasPhoneRun;
}

export const tesseractOcrProvider: OcrProvider = {
  id: "tesseract-js",
  displayName: "Tesseract.js (self-hosted)",
  async recognize(input) {
    const { createWorker } = await import("tesseract.js");
    const language = input.languages.join("+") || "eng";
    const options = isBrowserRuntime()
      ? { ...SELF_HOSTED_TESSERACT_OPTIONS }
      : {};
    const worker = await createWorker(language, 1, options);
    try {
      let best = await worker.recognize(input.image);
      let usedPsm = "3";

      // Default Tesseract PSM 3 can silently discard ruled table cells on bordered
      // signature sheets while reporting high confidence on just the header line.
      // Retry with PSM 4 (single column of variable-size rows) on the same warm worker.
      if (shouldRetryTablePsm(best.data.text ?? "")) {
        await worker.setParameters({ tessedit_pageseg_mode: "4" as never });
        const retry = await worker.recognize(input.image);
        if (scoreExtractedText(retry.data.text ?? "") > scoreExtractedText(best.data.text ?? "")) {
          best = retry;
          usedPsm = "4";
        }
      }

      return {
        rawText: best.data.text ?? "",
        confidence: typeof best.data.confidence === "number" ? best.data.confidence : null,
        providerDiagnostics: {
          language,
          pageSegMode: usedPsm,
          assetSource: isBrowserRuntime() ? "self-hosted:/ocr" : "node-default",
          confidenceNote: "OCR engine confidence reflects character certainty, not verified field accuracy."
        }
      };
    } finally {
      await worker.terminate();
    }
  }
};
