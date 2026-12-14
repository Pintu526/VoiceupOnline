import {
  defaultDocumentLanguagePacks,
  englishDocumentLanguagePack
} from "./languages.ts";
import { logDocumentIntelligenceStage } from "./diagnostics.ts";
import { analyzeDocumentImageQuality } from "./imageQuality.ts";
import { analyzeDocument } from "./pipeline.ts";
import type { DocumentLanguagePack, OcrProvider } from "./types.ts";
import { tesseractOcrProvider } from "./providers/tesseract.ts";
import type { CanonicalLocationCatalogReader } from "../businessOs/location/ui/CanonicalLocationUiModel.ts";
import {
  getCameraRecommendationReasons,
  scoreOcrCandidate,
  shouldRecommendDocumentCamera,
  type BusinessOsDocumentAnalysis
} from "./selection.ts";
import { generateOcrImageVariants } from "./variants.ts";

export const DOCUMENT_CAMERA_RECOMMENDATION_MESSAGE =
  "Document quality is too low for reliable automatic extraction.";

export type BusinessOsDocumentConsumerApp = "voiceup" | "topicwise" | "goudhan" | "engine";

export interface BusinessOsDocumentPipelineOptions {
  provider?: OcrProvider;
  fallbackProviders?: readonly OcrProvider[];
  languages?: string[];
  languagePacks?: DocumentLanguagePack[];
  application?: BusinessOsDocumentConsumerApp;
}

export async function analyzeBusinessOsDocument(
  image: Blob,
  diagnosticId: string,
  canonicalLocationReader?: CanonicalLocationCatalogReader,
  provider: OcrProvider = tesseractOcrProvider
): Promise<BusinessOsDocumentAnalysis> {
  // Loaded on demand: references/india.ts pulls in the 20 MB Odisha LGD dataset,
  // which must never be part of the initial page load.
  const { createCanonicalIndiaDocumentReferenceData, createIndiaDocumentReferenceData } =
    await import("./references/india.ts");
  let referenceData = createIndiaDocumentReferenceData();
  if (canonicalLocationReader) {
    try {
      referenceData = (await createCanonicalIndiaDocumentReferenceData(canonicalLocationReader)).referenceData;
    } catch (error) {
      logDocumentIntelligenceStage(diagnosticId, "Canonical OCR vocabulary unavailable; using compatibility vocabulary", {
        error: error instanceof Error ? error.message : "Unknown canonical catalog error"
      });
    }
  }
  const imageQuality = await analyzeDocumentImageQuality(image);
  const variants = await generateOcrImageVariants(image, imageQuality);
  const candidates = [];
  for (const variant of variants) {
    let output;
    try {
      output = await analyzeDocument(variant.image, {
        diagnosticId,
        provider,
        languages: ["eng", "hin", "ori"],
        languagePacks: [...defaultDocumentLanguagePacks],
        referenceData
      });
    } catch {
      output = await analyzeDocument(variant.image, {
        diagnosticId,
        provider,
        languages: ["eng"],
        languagePacks: [englishDocumentLanguagePack],
        referenceData
      });
    }
    candidates.push({ output, score: scoreOcrCandidate(variant.id, output) });
  }
  candidates.sort((left, right) => right.score.score - left.score.score);
  const selected = candidates[0];
  const cameraRecommendationReasons = getCameraRecommendationReasons(
    selected.output,
    imageQuality,
    selected.score
  );
  const cameraRecommended = shouldRecommendDocumentCamera(selected.output, imageQuality, selected.score);
  logDocumentIntelligenceStage(diagnosticId, "Best OCR variant selected", {
    imageQuality,
    selectedVariant: selected.score.variantId,
    candidateScores: candidates.map((candidate) => candidate.score),
    cameraRecommended,
    cameraRecommendationReasons
  });
  return {
    ...selected.output,
    imageQuality,
    selectedVariant: selected.score.variantId,
    candidateScores: candidates.map((candidate) => candidate.score),
    automaticExtractionSufficient: !cameraRecommended,
    cameraRecommended,
    cameraRecommendationReasons
  };
}

/**
 * Multi-engine fallback & cross-application Document Intelligence entry point
 * reusable across VoiceUp CampaignOS, TopicWise, Goudhan, and Engine workflows.
 */
export async function analyzeBusinessOsDocumentWithProviders(
  image: Blob,
  diagnosticId: string,
  canonicalLocationReader?: CanonicalLocationCatalogReader,
  options: BusinessOsDocumentPipelineOptions = {}
): Promise<BusinessOsDocumentAnalysis> {
  const primaryProvider = options.provider ?? tesseractOcrProvider;
  const providers = [
    primaryProvider,
    ...(options.fallbackProviders ?? []).filter((candidate) => candidate.id !== primaryProvider.id)
  ];

  const candidates: Array<{ result: BusinessOsDocumentAnalysis; topScore: number }> = [];
  for (const activeProvider of providers) {
    try {
      const result = await analyzeBusinessOsDocument(
        image,
        diagnosticId,
        canonicalLocationReader,
        activeProvider
      );
      const topScore = result.candidateScores[0]?.score ?? 0;
      candidates.push({ result, topScore });
      logDocumentIntelligenceStage(diagnosticId, "Multi-engine candidate evaluated", {
        application: options.application ?? "voiceup",
        providerId: activeProvider.id,
        topScore
      });
      if (topScore >= 70) return result;
    } catch (error) {
      logDocumentIntelligenceStage(diagnosticId, "Fallback OCR engine triggered", {
        application: options.application ?? "voiceup",
        providerId: activeProvider.id,
        error: error instanceof Error ? error.message : "OCR provider failed"
      });
    }
  }

  if (!candidates.length) {
    throw new Error("All configured OCR providers failed to analyze the document.");
  }
  candidates.sort((left, right) => right.topScore - left.topScore);
  return candidates[0].result;
}
