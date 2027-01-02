import type { AuthorityRule } from "../contracts/authority.ts";
import type { PublicOfficeholderProfile } from "../../supabase/functions/_shared/publicOfficeholderProfiles.ts";

export const authorityIntelligenceFields = [
  "officeholder", "designation", "department", "photograph", "responsibilities",
  "email", "phone", "whatsapp", "facebook", "x", "instagram", "linkedin", "youtube",
  "website", "grievancePortal", "contactForm", "officeAddress"
] as const;

export type AuthorityIntelligenceField = typeof authorityIntelligenceFields[number];
export interface AuthorityPublicEvidence {
  sourceUrl: string;
  retrievedOn: string;
}
export interface AuthorityPublicDetail {
  value: string;
  evidence?: AuthorityPublicEvidence;
}
export interface AuthorityOfficeholderHistory {
  replacedAt: string;
  officeholder: AuthorityPublicDetail;
  designation?: AuthorityPublicDetail;
  department?: AuthorityPublicDetail;
  photograph?: AuthorityPublicDetail;
  publicProfile?: PublicOfficeholderProfile;
}
export interface AuthorityIntelligence {
  details: Partial<Record<AuthorityIntelligenceField, AuthorityPublicDetail>>;
  officeholderHistory: AuthorityOfficeholderHistory[];
  publicProfile?: PublicOfficeholderProfile;
  /** Who uses these contacts compared them with the official page on this day. A later change needs a new review. */
  review?: { reviewedOn: string; email: string; phone: string; address: string };
  /** What this office is for in a campaign, by campaign id, where the campaign's own lists do not say it. Kept here because the public
   *  page never receives this object: whom an organiser would turn to next is their own plan. */
  parts?: Record<string, { part: AuthorityCampaignPart; rank?: number }>;
}
export type AuthorityCampaignPart = "implementing" | "information" | "escalation";

const legacyFields = {
  designation: "position", department: "department", email: "email", phone: "phone", officeAddress: "address"
} as const;
const urlFields = new Set<AuthorityIntelligenceField>([
  "photograph", "facebook", "x", "instagram", "linkedin", "youtube", "website", "grievancePortal", "contactForm"
]);

export function isPublicAuthoritySourceUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const hostname = url.hostname.replace(/\.$/, "");
    return url.protocol === "https:" && !url.username && !url.password && hostname.includes(".")
      && !/^[\d.]+$/.test(hostname) && !/\.(?:local|localhost|internal|invalid)$/.test(hostname);
  } catch {
    return false;
  }
}

function dateKey(value: string): boolean {
  const date = new Date(value + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function readAuthorityDetail(authority: AuthorityRule, field: AuthorityIntelligenceField): AuthorityPublicDetail {
  const stored = authority.intelligence?.details[field];
  const legacy = legacyFields[field as keyof typeof legacyFields];
  // Research is separate from the existing routing and public contact fields.
  return stored ?? { value: legacy ? authority[legacy] : "" };
}

export function authorityEvidenceStatus(detail: AuthorityPublicDetail): "missing" | "unsourced" | "sourceRecorded" {
  if (!detail.value.trim()) return "missing";
  return detail.evidence ? "sourceRecorded" : "unsourced";
}

export function updateAuthorityIntelligence(
  authority: AuthorityRule,
  input: Partial<Record<AuthorityIntelligenceField, AuthorityPublicDetail>>,
  now: Date
): AuthorityRule {
  const details = { ...authority.intelligence?.details };
  const officeholderHistory = [...(authority.intelligence?.officeholderHistory ?? [])];
  const today = now.toISOString().slice(0, 10);
  for (const field of authorityIntelligenceFields) {
    const change = input[field];
    if (!change) continue;
    const previous = readAuthorityDetail(authority, field);
    const value = change.value.trim();
    const sourceUrl = change.evidence?.sourceUrl.trim() ?? "";
    const retrievedOn = change.evidence?.retrievedOn ?? "";
    if (value === previous.value && sourceUrl === (previous.evidence?.sourceUrl ?? "")
      && retrievedOn === (previous.evidence?.retrievedOn ?? "")) continue;
    if (value.length > 2048 || (value && urlFields.has(field) && !isPublicAuthoritySourceUrl(value))) throw new Error(field);
    if (value && field === "email" && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value)) throw new Error(field);
    if (value && (field === "phone" || field === "whatsapp") && !/^\+?[0-9][0-9 ().-]{5,31}$/.test(value)) throw new Error(field);
    if ((sourceUrl || retrievedOn) && (!value || sourceUrl.length > 2048 || !isPublicAuthoritySourceUrl(sourceUrl) || !dateKey(retrievedOn) || retrievedOn > today)) {
      throw new Error(field);
    }
    details[field] = { value, ...(sourceUrl ? { evidence: { sourceUrl, retrievedOn } } : {}) };
  }
  const previousHolder = readAuthorityDetail(authority, "officeholder");
  const holderChanged = Boolean(previousHolder.value && details.officeholder && previousHolder.value !== details.officeholder.value);
  const publicProfile = authority.intelligence?.publicProfile;
  if (holderChanged) {
    officeholderHistory.push({
      replacedAt: now.toISOString(),
      officeholder: previousHolder,
      designation: readAuthorityDetail(authority, "designation"),
      department: readAuthorityDetail(authority, "department"),
      photograph: readAuthorityDetail(authority, "photograph"),
      ...(publicProfile ? { publicProfile } : {})
    });
    // A previous officeholder's photo does not become evidence about their successor.
    if (details.photograph?.value === readAuthorityDetail(authority, "photograph").value
      && details.photograph?.evidence?.sourceUrl === readAuthorityDetail(authority, "photograph").evidence?.sourceUrl) {
      details.photograph = { value: "" };
    }
  }
  const review = authority.intelligence?.review;
  return { ...authority, intelligence: { details, officeholderHistory, ...(!holderChanged && publicProfile ? { publicProfile } : {}), ...(review ? { review } : {}), ...(authority.intelligence?.parts ? { parts: authority.intelligence.parts } : {}) } };
}
