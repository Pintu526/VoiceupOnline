import type { Signer } from "../../types";

const DAY = 86_400_000;

export function executiveSignatureMetrics(signers: readonly Signer[], campaignId: string, days: number, now = Date.now(), offset = 0) {
  const scoped = new Map<string, Signer>();
  for (const signer of signers) {
    if (campaignId && signer.campaignId === campaignId && signer.id && !scoped.has(signer.id)) {
      scoped.set(signer.id, signer);
    }
  }
  const today = Math.floor((now + offset) / DAY) * DAY - offset;
  const start = today - (days - 1) * DAY;
  const previousStart = start - days * DAY;
  const daily = Array.from({ length: days }, (_, i) => ({ date: start + i * DAY, value: 0 }));
  let previous = 0;
  let before = 0;
  let verified = 0;
  let field = 0;
  let referrals = 0;
  let latest: number | null = null;
  const locations = new Set<string>();
  for (const signer of scoped.values()) {
    if (signer.status === "verified") verified++;
    if (signer.source === "field" || signer.source === "scan") field++;
    if (signer.referredBy || signer.referralSource) referrals++;
    const location = signer.locationReference;
    if (location?.verificationState === "canonical_verified" && location.sourceDataset === "india-lgd") {
      locations.add(location.canonicalNodeId);
    }
    const date = Date.parse(signer.signedAt);
    if (!Number.isFinite(date) || date > now) continue;
    latest = Math.max(latest ?? date, date);
    if (date >= start) daily[Math.floor((date - start) / DAY)].value++;
    else {
      before++;
      if (date >= previousStart) previous++;
    }
  }
  let cumulative = before;
  const points = daily.map(day => ({ ...day, cumulative: cumulative += day.value }));
  const recent = points.reduce((total, day) => total + day.value, 0);
  return { total: scoped.size, verified, field, referrals, locations: locations.size, latest, recent, previous, points };
}
