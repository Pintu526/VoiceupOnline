import type { CampaignCategory } from "../types";
import type { AuthorityIntelligenceField } from "../businessOs/authorityIntelligence";
import { hasCloudflareBannerProvider } from "./campaignBannerProvider.ts";
import { mockAiCampaignProvider } from "./mockProvider.ts";
import type { AiCampaignCopilotResult, AiCampaignDraft, AiCampaignIdeaInput, AiLanguage } from "./types";

/** Genuine text generation runs on the same host and bindings as the banners. */
export const hasCloudflareTextProvider = hasCloudflareBannerProvider;

/** Sends one bounded request. The signed-in sender lives in backend.ts, so this file never sees a token. */
export type CampaignAiSender = (body: Record<string, unknown>, signal: AbortSignal) => Promise<Response>;
export type CampaignAiFailure = "QUOTA" | "SIGN_IN" | "UNAVAILABLE";
export interface AiOffice { id: string; label: string }

export const guestAiSender: CampaignAiSender = (body, signal) => fetch("/api/voiceup-campaign-text-ai", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal
});

export function campaignAiFailure(error: unknown): CampaignAiFailure {
  const message = error instanceof Error ? error.message : "";
  return message === "QUOTA" || message === "SIGN_IN" ? message : "UNAVAILABLE";
}

async function ask<T>(send: CampaignAiSender, body: Record<string, unknown>, signal: AbortSignal): Promise<T> {
  const response = await send(body, signal);
  if (response.status === 429) throw new Error("QUOTA");
  if (response.status === 401) throw new Error("SIGN_IN");
  if (!response.ok) throw new Error("UNAVAILABLE");
  const data = await response.json() as { provider?: string; result?: T };
  if (data.provider !== "cloudflare-workers-ai" || !data.result || typeof data.result !== "object") throw new Error("UNAVAILABLE");
  return data.result;
}

type GeneratedDraft = Pick<AiCampaignDraft, "title" | "subtitle" | "summary" | "fullDescription" | "objectives"
  | "problemStatement" | "expectedOutcome" | "whatsappMessage" | "facebookPost" | "xPost" | "linkedInPost"
  | "emailSubject" | "emailBody" | "pressRelease" | "volunteerPlan" | "qrPosterHeadline">
  & { hashtags: string[]; category: CampaignCategory | ""; offices: { id: string; reason: string }[] };

/** Figures the organiser did not supply. They are shown for checking, never silently accepted. */
export function unsuppliedFigures(written: string, supplied: string): string[] {
  const figures = (value: string) => (value.normalize("NFKC").match(/\p{Nd}[\p{Nd},.]*/gu) ?? []).map(item => item.replace(/[,.]+$/, ""));
  const known = new Set(figures(supplied));
  return [...new Set(figures(written))].filter(item => !known.has(item));
}

export async function generateCampaignText(
  input: AiCampaignIdeaInput, offices: AiOffice[], send: CampaignAiSender, signal: AbortSignal
): Promise<AiCampaignCopilotResult> {
  const draft = await ask<GeneratedDraft>(send, {
    task: "draft", language: input.language, idea: input.idea.slice(0, 1500),
    ...(input.locationHint ? { location: input.locationHint.slice(0, 100) } : {}), offices: offices.slice(0, 40)
  }, signal);
  const template = await mockAiCampaignProvider.generateCampaign(input);
  const { hashtags, category, offices: chosen, ...text } = draft;
  const authoritySuggestions = chosen.flatMap(item => {
    const office = offices.find(row => row.id === item.id);
    return office ? [{ ...office, reason: item.reason }] : [];
  });
  return {
    ...template,
    source: "ai",
    authoritySuggestions,
    draft: {
      ...template.draft, ...text, suggestedHashtags: hashtags, suggestedTags: hashtags.map(tag => tag.replace(/^#/, "")),
      suggestedCategory: category || template.draft.suggestedCategory,
      suggestedAuthority: authoritySuggestions.map(item => item.label).join("; ")
    },
    advisor: [],
    figuresToCheck: unsuppliedFigures(JSON.stringify({ text, hashtags }), input.idea + " " + (input.locationHint ?? ""))
  };
}

export async function rewriteCampaignText(text: string, instruction: string, language: AiLanguage, send: CampaignAiSender, signal: AbortSignal) {
  return (await ask<{ text: string }>(send, {
    task: "rewrite", language, text: text.slice(0, 4000), instruction: instruction.slice(0, 300)
  }, signal)).text;
}

export function improveCampaignBrief(
  brief: { title: string; goal: string; location: string }, language: AiLanguage, send: CampaignAiSender, signal: AbortSignal
) {
  return ask<{ title: string; goal: string }>(send, {
    task: "brief", language, title: brief.title.slice(0, 160), goal: brief.goal.slice(0, 600), location: brief.location.slice(0, 100)
  }, signal);
}

/** Copies details that are literally on the supplied page. The server drops anything that is not. */
export async function extractAuthorityDetails(office: string, pageText: string, send: CampaignAiSender, signal: AbortSignal) {
  return (await ask<{ fields: Partial<Record<AuthorityIntelligenceField, string>> }>(send, {
    task: "extract", office: office.slice(0, 300), pageText: pageText.slice(0, 8000)
  }, signal)).fields;
}
