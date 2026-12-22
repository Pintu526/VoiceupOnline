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
      const result = await worker.recognize(input.image);
      return {
        rawText: result.data.text ?? "",
        confidence: typeof result.data.confidence === "number" ? result.data.confidence : null,
        providerDiagnostics: {
          language,
          assetSource: isBrowserRuntime() ? "self-hosted:/ocr" : "node-default",
          confidenceNote: "OCR engine confidence reflects character certainty, not verified field accuracy."
        }
      };
    } finally {
      await worker.terminate();
    }
  }
};
