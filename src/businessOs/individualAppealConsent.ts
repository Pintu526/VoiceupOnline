import { getCurrentSupporterIdentity, getSupporterAuthClient } from "../supporterAuth.ts";

export const individualLetterConsentVersion = "individual-letter-v1";

export interface IndividualAppealScope {
  campaignId: string;
  supporterId: string;
}

export interface IndividualAppealReview {
  recipientId: string;
  recipient: { name: string; position: string; department: string };
  campaignTitle: string;
  appeal: string;
  includedName?: string;
  locale: "en" | "hi" | "or";
  consentVersion: typeof individualLetterConsentVersion;
}

export interface IndividualAppealRecord extends Omit<IndividualAppealReview, "includedName"> {
  id: string;
  includedName: string | null;
  consentedAt: string;
  selfReportedSubmittedAt: string | null;
  withdrawnAt: string | null;
}

export type IndividualAppealAction =
  | { action: "list"; recordId?: string }
  | { action: "consent"; requestId: string; review: IndividualAppealReview }
  | { action: "withdraw" | "report_submission"; recordId: string };

export async function manageIndividualAppeal<T extends IndividualAppealAction>(
  scope: IndividualAppealScope,
  operation: T
): Promise<T extends { action: "list" } ? IndividualAppealRecord[] : IndividualAppealRecord> {
  const actor = await getCurrentSupporterIdentity();
  if (!actor) throw new Error("individual_appeal_denied");
  const { data, error } = await getSupporterAuthClient().rpc("voiceup_manage_individual_appeal", {
    p_expected_user_id: actor.id,
    p_campaign_id: scope.campaignId,
    p_supporter_id: scope.supporterId,
    p_action: operation.action,
    ...("recordId" in operation && operation.recordId ? { p_record_id: operation.recordId } : {}),
    ...("review" in operation ? { p_review: operation.review, p_request_id: operation.requestId } : {})
  });
  if (error || !data || (await getCurrentSupporterIdentity())?.id !== actor.id) {
    throw new Error("individual_appeal_denied");
  }
  if (operation.action === "list" ? !Array.isArray(data) : typeof data !== "object" || Array.isArray(data) || !("id" in data)) {
    throw new Error("individual_appeal_unavailable");
  }
  return data as T extends { action: "list" } ? IndividualAppealRecord[] : IndividualAppealRecord;
}
