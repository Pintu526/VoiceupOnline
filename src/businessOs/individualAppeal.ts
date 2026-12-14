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

export function buildIndividualAppealLetter(input: {
  recipient: Pick<AuthorityRule, "name" | "department" | "position">;
  campaignTitle: string;
  appeal: string;
  includedName?: string;
}): string {
  const heading = [...new Set([input.recipient.name, input.recipient.position, input.recipient.department]
    .map(value => value.replace(/[\r\n]+/g, " ").trim()).filter(Boolean))];
  return [...heading, "", input.campaignTitle.trim(), "", input.appeal.trim(), "", input.includedName?.trim() ?? ""].join("\n").trimEnd() + "\n";
}
