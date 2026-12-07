export interface ReferralLevelRule {
  level: number;
  provisionalPoints: number;
  qualificationEvent: string;
}

export interface ReferralProgramPolicy {
  enabled: boolean;
  levels: ReferralLevelRule[];
  promotionThreshold: number;
  requireServerAttestation: true;
}

export interface ServerAttestedGrowthEvidence {
  source: "server";
  eventId: string;
  eventType: string;
  occurredAt: string;
  subjectSupporterId: string;
  referralLevel: number;
  signature: string;
  revokedAt?: string;
}

export interface ProvisionalGrowthAward {
  evidenceId: string;
  supporterId: string;
  points: number;
  status: "provisional";
  promotionEligible: boolean;
}

export function validateReferralProgramPolicy(policy: ReferralProgramPolicy): string[] {
  const errors: string[] = [];
  if (policy.requireServerAttestation !== true) errors.push("server_attestation_required");
  if (!Number.isSafeInteger(policy.promotionThreshold) || policy.promotionThreshold < 1) {
    errors.push("promotion_threshold_invalid");
  }
  if (policy.levels.length < 1 || policy.levels.length > 20) errors.push("referral_levels_invalid");
  const levelNumbers = policy.levels.map((rule) => rule.level);
  if (new Set(levelNumbers).size !== levelNumbers.length) errors.push("referral_levels_duplicate");
  for (const rule of policy.levels) {
    if (!Number.isSafeInteger(rule.level) || rule.level < 1 || rule.level > 20) errors.push("referral_level_invalid");
    if (!Number.isSafeInteger(rule.provisionalPoints) || rule.provisionalPoints < 0) errors.push("provisional_points_invalid");
    if (!rule.qualificationEvent.trim()) errors.push("qualification_event_required");
  }
  return [...new Set(errors)];
}

export function createProvisionalGrowthAward(options: {
  policy: ReferralProgramPolicy;
  evidence: ServerAttestedGrowthEvidence;
  currentQualifiedPoints: number;
}): ProvisionalGrowthAward | null {
  if (!options.policy.enabled || validateReferralProgramPolicy(options.policy).length) return null;
  if (
    options.evidence.source !== "server"
    || !options.evidence.signature.trim()
    || options.evidence.revokedAt
  ) return null;
  const rule = options.policy.levels.find((candidate) =>
    candidate.level === options.evidence.referralLevel
    && candidate.qualificationEvent === options.evidence.eventType
  );
  if (!rule) return null;
  const total = options.currentQualifiedPoints + rule.provisionalPoints;
  return {
    evidenceId: options.evidence.eventId,
    supporterId: options.evidence.subjectSupporterId,
    points: rule.provisionalPoints,
    status: "provisional",
    promotionEligible: total >= options.policy.promotionThreshold
  };
}
