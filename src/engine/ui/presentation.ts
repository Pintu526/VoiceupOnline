import type { AccentTheme } from "../../businessOs/design/theme.ts";
import type { composeBlueprintPreview } from "../preview.ts";
import { isRecord, validateJsonDocument } from "../validation.ts";
import type { CopyKey } from "./copy.ts";

export type PreviewResult = ReturnType<typeof composeBlueprintPreview>;
export type PreviewPage = Extract<PreviewResult, { ok: true }>["pages"][number];
export type PreviewComponent = PreviewPage["components"][number];

export const availableAssets = ["ritual", "study", "workshop", "exchange", "team", "workspace"] as const;
export type Asset = typeof availableAssets[number];
export interface Presentation {
  readonly layout: "editorial" | "directory";
  readonly artwork: Asset;
  readonly navigation: readonly ["collection" | "lessons" | "offerings" | "resources", "about"];
}

export interface PreviewExperience {
  name: string;
  type: CopyKey;
  presentation: Presentation;
  headline: CopyKey;
  description: CopyKey;
  browse: CopyKey;
  content?: { headline: string; description: string };
  catalogue: {
    symbols: readonly ("leaf" | "lamp" | "book" | "tool" | "package" | "people")[];
    minutes?: readonly number[];
  };
  preview: PreviewResult;
  appearance: { theme: AccentTheme; invalidOverrides: readonly number[] };
}

export function validatePresentation(input: unknown): input is Presentation {
  if (validateJsonDocument(input, 1024).length || !isRecord(input) || Object.keys(input).length !== 3) return false;
  const { layout, artwork, navigation } = input;
  if (layout !== "editorial" && layout !== "directory") return false;
  return typeof artwork === "string" && availableAssets.some((key) => key === artwork)
    && Array.isArray(navigation) && navigation.length === 2
    && (layout === "editorial" ? navigation[0] === "collection"
      : navigation[0] === "lessons" || navigation[0] === "offerings" || navigation[0] === "resources") && navigation[1] === "about";
}
