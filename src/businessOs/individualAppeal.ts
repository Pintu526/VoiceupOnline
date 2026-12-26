import type { AuthorityRule, Signer } from "../types.ts";

export function getIndividualAppealRecipient(
  authorities: readonly AuthorityRule[],
  signer: Pick<Signer, "campaignId" | "status" | "selectedAuthorityId">,
  campaignId: string
): Pick<AuthorityRule, "name" | "department" | "position"> | null {
  if (signer.campaignId !== campaignId || signer.status !== "verified" || !signer.selectedAuthorityId) return null;
  const authority = authorities.find(item => item.id === signer.selectedAuthorityId);
  if (!authority?.name.trim() || authority.name === "New Authority") return null;
  return { name: authority.name, department: authority.department, position: authority.position };
}

/** Name, post and office on separate lines. A line that an earlier one already holds is left out ("… MLA, Nuapada"). */
export function recipientLines(recipient: Pick<AuthorityRule, "name" | "department" | "position">): string[] {
  const lines = [recipient.name, recipient.position, recipient.department].map(value => (value ?? "").replace(/[\r\n]+/g, " ").trim()).filter(Boolean);
  return lines.filter((line, index) => !lines.slice(0, index).some(earlier => earlier.includes(line)));
}

export function buildIndividualAppealLetter(input: {
  recipient: Pick<AuthorityRule, "name" | "department" | "position">;
  campaignTitle: string;
  appeal: string;
  includedName?: string;
}): string {
  const heading = recipientLines(input.recipient);
  return [...heading, "", input.campaignTitle.trim(), "", input.appeal.trim(), "", input.includedName?.trim() ?? ""].join("\n").trimEnd() + "\n";
}
