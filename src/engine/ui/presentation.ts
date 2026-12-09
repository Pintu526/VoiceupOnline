import type { AccentTheme } from "../../businessOs/design/theme.ts";
import type { composeBlueprintPreview } from "../preview.ts";
import { isRecord, validateJsonDocument } from "../validation.ts";
import type { CopyKey } from "./copy.ts";

export type PreviewResult = ReturnType<typeof composeBlueprintPreview>;
export type PreviewPage = Extract<PreviewResult, { ok: true }>["pages"][number];
export type PreviewComponent = PreviewPage["components"][number];

export const availableAssets = ["ritual", "study"] as const;
export type Asset = typeof availableAssets[number];
export interface Presentation {
  readonly layout: "editorial" | "directory";
  readonly artwork: Asset;
  readonly navigation: readonly ["collection" | "lessons", "about"];
}

export interface PreviewExperience {
  name: string;
  type: CopyKey;
  presentation: Presentation;
  headline: CopyKey;
  description: CopyKey;
  browse: CopyKey;
  catalogue: {
    symbols: readonly ("leaf" | "lamp" | "book")[];
    minutes?: readonly number[];
  };
  preview: PreviewResult;
  appearance: { theme: AccentTheme; invalidOverrides: readonly number[] };
}

export function validatePresentation(input: unknown): input is Presentation {
  if (validateJsonDocument(input, 1024).length || !isRecord(input) || Object.keys(input).length !== 3) return false;
  const { layout, artwork, navigation } = input;
  if (layout !== "editorial" && layout !== "directory") return false;
  const route = layout === "editorial" ? "collection" : "lessons";
  return typeof artwork === "string" && availableAssets.some((key) => key === artwork)
    && Array.isArray(navigation) && navigation.length === 2
    && navigation[0] === route && navigation[1] === "about";
}
