// The commercial terms of a workspace are VoiceUp's. A save of the workspace document keeps them as the server holds them.
// The database enforces the same list (20261228141500); it is applied here too, so that limits are checked against the terms that count.
type JsonRecord = Record<string, unknown>;
const isRecord = (value: unknown): value is JsonRecord => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export const PROTECTED_SUBSCRIPTION_FIELDS = [
  "plan", "subscriptionStatus", "trialEndsAt", "subscriptionId", "renewsAt", "billingCadence", "billingCycleAnchor", "paymentReference",
  "suspendedAt", "suspendedReason", "cancelledAt", "cancelAtPeriodEnd", "scheduledPlanChange", "addOns", "entitlementAuditLog",
  "monthlySignatureLimit", "monthlyScanLimit", "monthlyMessageLimit", "bonusSignatureCredits", "bonusScanCredits", "bonusMessageCredits",
  "bonusStorageMb", "bonusOperatorSeats", "bonusSmsCredits", "bonusWhatsappCredits", "bonusOcrPages", "bonusAiCredits", "seats",
  "enabledFeatureKeys", "customBranding", "customDomain", "prepaidWalletEnabled", "prepaidWalletMode", "signaturePriceInr", "signatureWalletBalanceInr"
] as const;

/** The requested document with the commercial terms of the authoritative one. Everything else stays as requested. */
export function preserveSubscriptionTerms<T extends JsonRecord>(authoritativeState: unknown, requestedState: T): T {
  if (!isRecord(requestedState.organization)) return requestedState;
  const held = isRecord(authoritativeState) && isRecord(authoritativeState.organization) ? authoritativeState.organization : {};
  const organization: JsonRecord = { ...requestedState.organization };
  for (const field of PROTECTED_SUBSCRIPTION_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(held, field)) organization[field] = held[field];
    else delete organization[field];
  }
  return { ...requestedState, organization };
}
