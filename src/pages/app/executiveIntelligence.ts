import type { Campaign, ScanReviewItem, Signer, ConfirmationQueueItem, AuditLogEntry } from "../../types";
import type { CampaignPlanWork } from "../../backend";
import { verifiedGeographicIds } from "../../businessOs/geography/OrganiseGeographicMetrics.ts";

export const DAY = 86_400_000;
/** Days of the campaign begin at midnight in India, 5:30 before UTC. */
export const INDIA = 19_800_000;
export const periods = ["today", "yesterday", "week", "month", "quarter", "year", "lifetime", "custom"] as const;
export type Period = typeof periods[number];
export type Range = { start: number; end: number; previousStart: number | null };

function dateBoundary(value: string) {
  const ms = Date.parse(value + "T00:00:00Z");
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : NaN;
}

export function reportingRange(period: Period, now: number, from = "", through = "", offset = 0): Range | null {
  const date = new Date(now + offset);
  const day = Math.floor((now + offset) / DAY) * DAY;
  if (period === "lifetime") return { start: -Infinity, end: now + 1, previousStart: null };
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth();
  const start = -offset + {
    today: day, yesterday: day - DAY, week: day - ((date.getUTCDay() + 6) % 7) * DAY,
    month: Date.UTC(y, m, 1), quarter: Date.UTC(y, m - m % 3, 1), year: Date.UTC(y, 0, 1),
    custom: dateBoundary(from)
  }[period];
  const end = period === "custom" ? Math.min(dateBoundary(through) + DAY - offset, now + 1) : period === "yesterday" ? day - offset : now + 1;
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end, previousStart: start - (end - start) } : null;
}

export function reportingVariance(value: number, previous: number | null) {
  return { absolute: previous === null ? null : value - previous, percent: previous !== null && previous > 0 ? (value - previous) / previous * 100 : null };
}

export function campaignTarget(campaign: Pick<Campaign, "goal" | "startDate" | "endDate">, actual: number, now: number, offset = 0) {
  const goal = Number.isFinite(campaign.goal) && campaign.goal > 0 ? campaign.goal : null;
  const start = dateBoundary(campaign.startDate) - offset;
  const end = dateBoundary(campaign.endDate) + DAY - offset;
  const remaining = goal === null ? null : Math.max(0, goal - actual);
  const elapsed = (now - start) / DAY;
  const daysLeft = (end - now) / DAY;
  return {
    goal, remaining, progress: goal === null ? null : actual / goal * 100,
    required: remaining !== null && end > start && elapsed >= 0 && daysLeft > 0 ? remaining / daysLeft : null,
    projection: goal !== null && end > start && elapsed >= 7 && daysLeft > 0 && actual > 0 ? Math.floor(actual * (end - start) / (now - start)) : null
  };
}

const tally = <T extends string>(keys: readonly T[]) => Object.fromEntries(keys.map(key => [key, 0])) as Record<T, number>;
const scanStages = ["Needs review", "Approved", "Rejected"] as const;
const methods = ["phone_otp", "email_otp", "whatsapp_otp", "screen_otp", "direct"] as const;

export function aggregateExecutive(input: {
  campaignId: string; workspaceId: string; region: string; range: Range; now: number;
  signers: readonly Signer[]; scans?: readonly ScanReviewItem[]; confirmations?: readonly ConfirmationQueueItem[];
  audit?: readonly AuditLogEntry[]; plan?: CampaignPlanWork; offset?: number;
}) {
  const { campaignId, workspaceId, region, range, now, offset = 0 } = input;
  const inPeriod = (when: number) => when >= range.start && when < range.end && when <= now;
  const inRegion = (ids: readonly string[]) => !region || ids.includes(region);
  const days = new Map<number, number>();
  const seen = new Set<string>();
  const status = tally(["verified", "pending", "duplicate", "rejected"]);
  const source = tally(["online", "scan", "field"]);
  const method = tally(methods);
  const people = tally(["phone", "email", "linked", "activated", "consent", "referred", "url", "manual"]);
  let lifetime = 0, goalEligible = 0, goalVerified = 0, count = 0, mapped = 0, unmatched = 0, invalidDates = 0, earliest = Infinity;
  let previous = range.previousStart === null ? null : 0;
  for (const signer of input.signers) {
    if (!campaignId || signer.campaignId !== campaignId || !signer.id || seen.has(signer.id)) continue;
    seen.add(signer.id);
    const when = Date.parse(signer.signedAt);
    const selected = inPeriod(when) || (range.start === -Infinity && !Number.isFinite(when));
    const ids = verifiedGeographicIds(signer.locationReference);
    if (!ids.length && selected) unmatched++;
    const regionMatches = inRegion(ids);
    if (!Number.isFinite(when) || when > now) invalidDates++;
    if (!(when > now)) {
      lifetime++;
      if (signer.status !== "duplicate" && signer.status !== "rejected") goalEligible++;
      if (signer.status === "verified") goalVerified++;
    }
    if (!regionMatches) continue;
    if (previous !== null && when >= range.previousStart! && when < range.start) previous++;
    if (!selected) continue;
    count++;
    if (ids.length) mapped++;
    status[signer.status]++;
    source[signer.source]++;
    if (signer.verificationMethod) method[signer.verificationMethod]++;
    if (signer.phoneOwnershipVerified === true) people.phone++;
    if (signer.emailOwnershipVerified === true) people.email++;
    if (signer.accountId) people.linked++;
    if (signer.activatedAt && Date.parse(signer.activatedAt) <= now) people.activated++;
    if (signer.consentAccepted === true) people.consent++;
    if (signer.referredBy || signer.referralSource) people.referred++;
    if (signer.referralSource === "url") people.url++;
    if (signer.referralSource === "manual") people.manual++;
    if (!Number.isFinite(when)) continue;
    const day = Math.floor((when + offset) / DAY) * DAY - offset;
    earliest = Math.min(earliest, day);
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  const paper = input.scans ? { stage: tally(scanStages), total: 0, backlog: 0, ocrText: 0, linked: 0, uncertain: 0, consent: 0, batches: 0, reviewed: 0 } : null;
  if (paper) {
    const batches = new Set<string>();
    const scanIds = new Set<string>();
    for (const scan of input.scans ?? []) {
      if (!campaignId || scan.campaignId !== campaignId || !scan.id || scanIds.has(scan.id) ||
          !inRegion(verifiedGeographicIds(scan.locationReference))) continue;
      scanIds.add(scan.id);
      if (scan.status === "Needs review") paper.backlog++;
      if (inPeriod(Date.parse(scan.reviewedAt ?? ""))) paper.reviewed++;
      const when = Date.parse(scan.createdAt);
      if (!inPeriod(when) && !(range.start === -Infinity && !Number.isFinite(when))) continue;
      paper.total++;
      paper.stage[scan.status]++;
      if (scan.extractedText?.trim()) paper.ocrText++;
      if (scan.supporterId && !scan.historicalLinkUncertain) paper.linked++;
      if (scan.historicalLinkUncertain) paper.uncertain++;
      if (scan.paperConsentRecorded === true) paper.consent++;
      if (scan.sourceBatchId) batches.add(scan.sourceBatchId);
    }
    paper.batches = batches.size;
  }
  const communication = !region && input.confirmations ? tally(["queued", "ready", "sending", "sent", "delivered", "failed", "blocked", "suppressed", "cancelled"]) : null;
  if (communication) {
    for (const entry of input.confirmations ?? []) {
      if (!campaignId || !workspaceId || entry.campaignId !== campaignId || entry.workspaceId !== workspaceId || !inPeriod(Date.parse(entry.createdAt))) continue;
      if (entry.status.startsWith("blocked_")) communication.blocked++;
      else if (Object.prototype.hasOwnProperty.call(communication, entry.status)) communication[entry.status as keyof typeof communication]++;
    }
  }
  const audit = !region && input.audit ? input.audit.filter(item => campaignId && item.campaignId === campaignId && inPeriod(Date.parse(item.createdAt))).length : null;
  const plan = input.plan?.workspaceId === workspaceId ? input.plan.work.reduce((counts, work) => {
    counts.total++;
    counts[work.status]++;
    return counts;
  }, { total: 0, scheduled: 0, active: 0, overdue: 0, complete: 0 }) : null;
  const first = Number.isFinite(range.start) ? range.start : earliest;
  const dayCount = Number.isFinite(first) ? Math.max(1, Math.ceil((range.end - first) / DAY)) : 0;
  const bucketDays = Math.max(1, Math.ceil(dayCount / 60));
  const trend = Array.from({ length: Math.ceil(dayCount / bucketDays) }, (_, i) => ({ date: first + i * bucketDays * DAY, value: 0 }));
  for (const [day, value] of days) trend[Math.floor((day - first) / (bucketDays * DAY))].value += value;
  return { mapped, unmatched, invalidDates, count, lifetime, goalEligible, goalVerified, previous, status, source, method, people, paper, communication, audit, plan, trend, bucketDays };
}
