import { tesseractOcrProvider } from "./tesseract.ts";
import type { OcrProvider, OcrProviderInput, OcrProviderResult } from "../types.ts";

export interface PaidOcrAdapterConfig {
  id: string;
  displayName?: string;
  enabled?: boolean;
  provider?: OcrProvider;
}

export interface MultiEngineOcrConfig {
  preferredLanguages?: ("en" | "hi" | "or")[];
  enableBrowserTextDetector?: boolean;
  enableEnglishFallback?: boolean;
  paidAdapters?: PaidOcrAdapterConfig[];
  customProviders?: OcrProvider[];
}

export const tesseractMultilingualOcrProvider: OcrProvider = {
  id: "tesseract-multilingual",
  displayName: "Tesseract.js Multilingual (EN/HI/OR)",
  async recognize(input: OcrProviderInput): Promise<OcrProviderResult> {
    const requested = input.languages.length ? input.languages : ["eng", "hin", "ori"];
    return tesseractOcrProvider.recognize({
      ...input,
      languages: requested
    });
  }
};

export const tesseractEnglishFallbackProvider: OcrProvider = {
  id: "tesseract-eng-fallback",
  displayName: "Tesseract.js English Fallback",
  async recognize(input: OcrProviderInput): Promise<OcrProviderResult> {
    return tesseractOcrProvider.recognize({
      ...input,
      languages: ["eng"]
    });
  }
};

type BrowserTextDetectorCtor = new () => {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
};

export const browserTextDetectorOcrProvider: OcrProvider = {
  id: "browser-text-detector",
  displayName: "Browser Shape Detection TextDetector",
  async recognize(input: OcrProviderInput): Promise<OcrProviderResult> {
    const detectorCtor = (globalThis as unknown as { TextDetector?: BrowserTextDetectorCtor }).TextDetector;
    if (typeof detectorCtor !== "function" || typeof createImageBitmap !== "function") {
      throw new Error("Browser TextDetector API is unavailable in this environment.");
    }
    const bitmap = await createImageBitmap(input.image);
    try {
      const detector = new detectorCtor();
      const blocks = await detector.detect(bitmap);
      const lines = blocks
        .map((block) => block.rawValue?.trim() ?? "")
        .filter(Boolean);
      return {
        rawText: lines.join("\n"),
        confidence: lines.length ? 0.65 : 0,
        providerDiagnostics: { blockCount: blocks.length }
      };
    } finally {
      if (typeof (bitmap as { close?: () => void }).close === "function") {
        (bitmap as { close: () => void }).close();
      }
    }
  }
};

export function createCloudVisionOcrAdapter(options?: {
  enabled?: boolean;
  recognize?: (input: OcrProviderInput) => Promise<OcrProviderResult>;
}): PaidOcrAdapterConfig {
  const enabled = options?.enabled === true;
  return {
    id: "cloud-vision-paid",
    displayName: "Cloud Vision API (Paid - Disabled by Default)",
    enabled,
    provider: {
      id: "cloud-vision-paid",
      displayName: "Cloud Vision API (Paid)",
      async recognize(input: OcrProviderInput): Promise<OcrProviderResult> {
        if (!enabled || !options?.recognize) {
          throw new Error("Paid Cloud Vision OCR adapter is disabled by default.");
        }
        return options.recognize(input);
      }
    }
  };
}

export function resolveConfiguredOcrProviderChain(config?: MultiEngineOcrConfig): OcrProvider[] {
  const chain: OcrProvider[] = [];
  if (config?.customProviders?.length) {
    chain.push(...config.customProviders);
  } else {
    chain.push(tesseractMultilingualOcrProvider);
    if (config?.enableBrowserTextDetector !== false && typeof (globalThis as { TextDetector?: unknown }).TextDetector === "function") {
      chain.push(browserTextDetectorOcrProvider);
    }
    if (config?.enableEnglishFallback !== false) {
      chain.push(tesseractEnglishFallbackProvider);
    }
  }

  const paidAdapters = config?.paidAdapters?.length ? config.paidAdapters : [createCloudVisionOcrAdapter({ enabled: false })];
  for (const adapter of paidAdapters) {
    if (adapter.enabled === true && adapter.provider) {
      chain.push(adapter.provider);
    }
  }

  return chain;
}

export function resolveConfiguredOcrPipelineOptions(config?: MultiEngineOcrConfig): {
  provider: OcrProvider;
  fallbackProviders: OcrProvider[];
} {
  const chain = resolveConfiguredOcrProviderChain(config);
  const [primary = tesseractOcrProvider, ...rest] = chain;
  return {
    provider: primary,
    fallbackProviders: rest
  };
}
