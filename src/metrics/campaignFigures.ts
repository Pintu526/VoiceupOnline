// The one place where the signatures of a campaign are counted. Every screen that shows a total, a verified figure, a way of signing
// or a period reads it here, so two screens can never answer the same question differently.
import type { Campaign, Signer } from "../types.ts";
import { daysAfter, indiaDay } from "../utils/indiaDay.ts";

export interface SignatureFigures {
  /** Every record of the campaign, checked or not. Equals verified + waiting + twice + refused, and online + team + paper + other. */
  all: number;
  /** Passed the check the campaign asks for (status "verified"). Only these count towards the goal. */
  verified: number;
  waiting: number; twice: number; refused: number;
  online: number; team: number; paper: number;
  /** Recorded without a known way of signing. Shown only when there is one, so that nobody is counted where they do not belong. */
  other: number;
  verifiedOnline: number; verifiedTeam: number; verifiedPaper: number; verifiedOther: number;
  /** Came through the link or code of another supporter. */
  invited: number;
  /** Days begin at midnight in India. "week" is today and the six days before it; "weekBefore" the seven before those. */
  today: number; week: number; weekBefore: number;
}

type Counted = Pick<Signer, "id" | "campaignId" | "status" | "source" | "signedAt"> & Partial<Pick<Signer, "referredBy" | "referralSource">>;

export const isVerified = (signer: Pick<Signer, "status">) => signer.status === "verified";
export const wasInvited = (signer: Partial<Pick<Signer, "referredBy" | "referralSource">>) => Boolean(signer.referredBy || signer.referralSource);

export function campaignFigures(signers: readonly Counted[], campaignId: string | undefined, now = Date.now()): SignatureFigures {
  const f: SignatureFigures = { all: 0, verified: 0, waiting: 0, twice: 0, refused: 0, online: 0, team: 0, paper: 0, other: 0, verifiedOnline: 0, verifiedTeam: 0, verifiedPaper: 0, verifiedOther: 0, invited: 0, today: 0, week: 0, weekBefore: 0 };
  if (!campaignId) return f;
  const today = indiaDay(now), weekStart = daysAfter(today, -6), beforeStart = daysAfter(today, -13), seen = new Set<string>();
  for (const signer of signers) {
    if (signer.campaignId !== campaignId || seen.has(signer.id)) continue;
    seen.add(signer.id);
    const good = isVerified(signer);
    f.all += 1;
    f[good ? "verified" : signer.status === "duplicate" ? "twice" : signer.status === "rejected" ? "refused" : "waiting"] += 1;
    if (signer.source === "scan") { f.paper += 1; if (good) f.verifiedPaper += 1; }
    else if (signer.source === "field") { f.team += 1; if (good) f.verifiedTeam += 1; }
    else if (signer.source === "online") { f.online += 1; if (good) f.verifiedOnline += 1; }
    else { f.other += 1; if (good) f.verifiedOther += 1; }
    if (wasInvited(signer)) f.invited += 1;
    const at = Date.parse(signer.signedAt);
    if (!Number.isFinite(at) || at > now) continue;
    const day = indiaDay(at);
    if (day === today) f.today += 1;
    if (day >= weekStart) f.week += 1; else if (day >= beforeStart) f.weekBefore += 1;
  }
  return f;
}

/** The number of verified signatures the campaign works towards, chosen the way the server chooses it for the public page. */
export const signatureGoal = (campaign?: Pick<Campaign, "goal" | "maxSignersAllowed">) =>
  campaign ? (campaign.maxSignersAllowed > 0 ? campaign.maxSignersAllowed : campaign.goal > 0 ? campaign.goal : 0) : 0;

export const goalReached = (verified: number, goal: number) => goal > 0 ? Math.min(100, Math.round(verified / goal * 100)) : 0;
