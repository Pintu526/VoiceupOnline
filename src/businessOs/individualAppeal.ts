import type { AuthorityRule, Signer } from "../types.ts";

/** Safe public recipient projection — never exposes private `intelligence` or personal phone numbers. */
export interface AppealRecipient {
  name: string;
  department: string;
  position: string;
  email?: string;
  address?: string;
}

export function getIndividualAppealRecipient(
  authorities: readonly AuthorityRule[],
  signer: Pick<Signer, "campaignId" | "status" | "selectedAuthorityId">,
  campaignId: string
): AppealRecipient | null {
  if (signer.campaignId !== campaignId || signer.status !== "verified" || !signer.selectedAuthorityId) return null;
  const authority = authorities.find(item => item.id === signer.selectedAuthorityId);
  if (!authority?.name.trim() || authority.name === "New Authority") return null;
  return toSafeAppealRecipient(authority);
}

/** Resolves Secondary / CC authorities in exact configured order using safe public fields only. */
export function getIndividualAppealAdditionalRecipients(
  authorities: readonly AuthorityRule[],
  ids: readonly string[] | undefined,
  excludeId?: string
): AppealRecipient[] {
  if (!ids || ids.length === 0) return [];
  const seen = new Set<string>(excludeId ? [excludeId] : []);
  const result: AppealRecipient[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    const authority = authorities.find(item => item.id === id);
    if (!authority?.name?.trim() || authority.name === "New Authority") continue;
    seen.add(id);
    result.push(toSafeAppealRecipient(authority));
  }
  return result;
}

function toSafeAppealRecipient(authority: AuthorityRule): AppealRecipient {
  const email = (authority.email ?? "").trim();
  const address = (authority.address ?? "").trim();
  return {
    name: authority.name,
    department: authority.department,
    position: authority.position,
    ...(email && email.includes("@") ? { email } : {}),
    ...(address ? { address } : {})
  };
}

/** Name, post, office, and authorised contact details on separate lines (no duplicates, no private research). */
export function recipientLines(recipient: AppealRecipient): string[] {
  const base = [recipient.name, recipient.position, recipient.department]
    .map(value => (value ?? "").replace(/[\r\n]+/g, " ").trim())
    .filter(Boolean);
  const deduped = base.filter((line, index) => !base.slice(0, index).some(earlier => earlier.includes(line)));
  const address = (recipient.address ?? "").replace(/[\r\n]+/g, " ").trim();
  const email = (recipient.email ?? "").replace(/[\r\n]+/g, " ").trim();
  if (address && !deduped.some(earlier => earlier.includes(address))) deduped.push(address);
  if (email && email.includes("@")) deduped.push(email);
  return deduped;
}

export function buildIndividualAppealLetter(input: {
  recipient: AppealRecipient;
  alsoTo?: readonly AppealRecipient[];
  copyTo?: readonly AppealRecipient[];
  alsoToLabel?: string;
  copyToLabel?: string;
  notSentNotice?: string;
  campaignTitle: string;
  appeal: string;
  includedName?: string;
}): string {
  const heading = recipientLines(input.recipient);
  const sections: string[] = [heading.join("\n")];
  if (input.alsoTo && input.alsoTo.length > 0) {
    const label = (input.alsoToLabel ?? "Also addressed to:").trim();
    sections.push([label, ...input.alsoTo.map(r => `- ${recipientLines(r).join(" | ")}`)].join("\n"));
  }
  if (input.copyTo && input.copyTo.length > 0) {
    const label = (input.copyToLabel ?? "Copy to (CC):").trim();
    sections.push([label, ...input.copyTo.map(r => `- ${recipientLines(r).join(" | ")}`)].join("\n"));
  }
  sections.push(input.campaignTitle.trim());
  sections.push(input.appeal.trim());
  const name = input.includedName?.trim();
  if (name) sections.push(name);
  const notice = input.notSentNotice?.trim();
  if (notice) sections.push(notice);
  return sections.join("\n\n").trimEnd() + "\n";
}

export function buildProfessionalAppealText(input: {
  subject: string;
  background: string;
  specificAppeal: string;
  supportingEvidence?: string;
  originalDocuments?: string;
  dateIso?: string;
  signatureName?: string;
}): string {
  const sections = [
    `SUBJECT: ${input.subject.trim() || "Professional appeal"}`,
    `CAMPAIGN BACKGROUND\n${input.background.trim()}`,
    `SPECIFIC APPEAL\n${input.specificAppeal.trim()}`
  ];
  const evidence = input.supportingEvidence?.trim();
  if (evidence) sections.push(`SUPPORTING EVIDENCE\n${evidence}`);
  const documents = input.originalDocuments?.trim();
  if (documents) sections.push(`ORIGINAL LEGISLATIVE DOCUMENTS\n${documents}`);
  sections.push(`DATE\n${input.dateIso?.trim() || ""}`);
  const signature = input.signatureName?.trim();
  sections.push(`SIGNATURE\n${signature || "____________________"}`);
  return sections.join("\n\n").trimEnd();
}
