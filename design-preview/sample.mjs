import { records, SLUG } from "./seed.js";
/** The petition's sample campaign and its counts, taken from the same records as the workspace. */
export function sample(origin) {
  globalThis.location ??= { origin };
  const data = records(); const campaign = { ...data.campaigns.find(c => c.slug === SLUG), requestedActions: [], languages: ["en", "hi", "or"], screenOtpEnabled: true, smsOtpEnabled: false };
  const own = data.signers.filter(s => s.campaignId === campaign.id); const n = f => own.filter(f).length;
  const verified = n(s => s.status === "verified");
  return { campaign, organization: { ...data.organization, country: "India" }, authorities: data.authorities,
    counts: { total: own.length, verified, pending: n(s => s.status === "pending"), duplicates: n(s => s.status === "duplicate"), online: n(s => s.source === "online"), scanned: n(s => s.source === "scan"), progress: Math.round(verified / campaign.goal * 100) } };
}
