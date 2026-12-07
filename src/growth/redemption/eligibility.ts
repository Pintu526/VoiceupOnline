export type KycMethod =
  | "offline_aadhaar_xml"
  | "passport"
  | "voter_id"
  | "driving_licence"
  | "authorized_alternative";

export interface VerifiedKycEvidence {
  status: "verified";
  method: KycMethod;
  /** Provider or reviewer reference only. Raw identity numbers must never enter this contract. */
  referenceToken: string;
  verifiedAt: string;
  expiresAt?: string;
  verifiedBy: string;
}

export interface RedemptionQualificationEvidence {
  source: "server" | "client";
  referralQualified: boolean;
  qualifyingEventIds: string[];
  eligiblePoints: number;
  evidenceVersion: string;
}

export interface RedemptionInventory {
  rewardId: string;
  active: boolean;
  availableQuantity: number;
  pointsPerUnit: number;
  minimumPoints: number;
  maximumPointsPerRequest?: number;
  approvalRequired: boolean;
}

export interface GovernedRedemptionRequest {
  rewardId: string;
  supporterId: string;
  requestedPoints: number;
  quantity: number;
  kycReferenceToken: string;
  evidenceVersion: string;
  status: "pending_approval";
  execution: "server_atomic_ledger";
}

function isCurrentKyc(evidence: VerifiedKycEvidence, now: number): boolean {
  return Boolean(evidence.referenceToken.trim() && evidence.verifiedBy.trim())
    && (!evidence.expiresAt || Date.parse(evidence.expiresAt) > now);
}

export function evaluateRedemptionEligibility(options: {
  supporterId: string;
  requestedPoints: number;
  quantity?: number;
  kyc: VerifiedKycEvidence;
  qualification: RedemptionQualificationEvidence;
  inventory: RedemptionInventory;
  now?: number;
}): { eligible: boolean; reasons: string[]; request?: GovernedRedemptionRequest } {
  const quantity = options.quantity ?? 1;
  const reasons: string[] = [];
  if (!isCurrentKyc(options.kyc, options.now ?? Date.now())) reasons.push("verified_kyc_required");
  if (options.qualification.source !== "server") reasons.push("server_qualification_required");
  if (!options.qualification.referralQualified || options.qualification.qualifyingEventIds.length === 0) {
    reasons.push("referral_or_event_qualification_required");
  }
  if (!options.inventory.active || options.inventory.availableQuantity < quantity) reasons.push("reward_inventory_unavailable");
  if (!Number.isSafeInteger(quantity) || quantity < 1) reasons.push("redemption_quantity_invalid");
  if (!Number.isSafeInteger(options.requestedPoints) || options.requestedPoints < options.inventory.minimumPoints) {
    reasons.push("redemption_points_below_minimum");
  }
  if (options.requestedPoints > options.qualification.eligiblePoints) reasons.push("redemption_points_exceed_eligible_balance");
  if (
    options.inventory.maximumPointsPerRequest !== undefined
    && options.requestedPoints > options.inventory.maximumPointsPerRequest
  ) reasons.push("redemption_points_exceed_request_limit");
  const exactCost = options.inventory.pointsPerUnit * quantity;
  if (options.requestedPoints !== exactCost) reasons.push("redemption_inventory_cost_mismatch");
  if (reasons.length) return { eligible: false, reasons: [...new Set(reasons)] };
  return {
    eligible: true,
    reasons: [],
    request: {
      rewardId: options.inventory.rewardId,
      supporterId: options.supporterId,
      requestedPoints: options.requestedPoints,
      quantity,
      kycReferenceToken: options.kyc.referenceToken,
      evidenceVersion: options.qualification.evidenceVersion,
      status: "pending_approval",
      execution: "server_atomic_ledger"
    }
  };
}
