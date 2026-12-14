import type { AdministrativeAdmission, AdministrativePortal } from "./administrativeContextClient.ts";
import type { AdmissionOutcome } from "./administrativeAdmissionOutcome.ts";
import { admitsPortal } from "./administrativeAdmissionController.ts";

export interface ResolutionDependencies {
  discoverOutcome: (portal: AdministrativePortal) => Promise<AdmissionOutcome>;
  getVerifiedAccountId: () => Promise<string | null>;
  isPlatformOwner: () => Promise<boolean>;
}

export async function resolvePortalAdmission(
  portal: AdministrativePortal,
  expectedAccountId: string,
  deps: ResolutionDependencies
): Promise<AdministrativeAdmission | null> {
  const expected = expectedAccountId?.trim();
  if (!expected || !["platform", "campaignos", "engine"].includes(portal)) return null;
  const sameAccount = async () => ((await deps.getVerifiedAccountId())?.trim() || null) === expected;
  try {
    let outcome: AdmissionOutcome;
    try { outcome = await deps.discoverOutcome(portal); } catch { outcome = { outcome: "unavailable" }; }
    if (outcome.outcome === "denied") return null;
    if (outcome.outcome === "granted") {
      return admitsPortal(portal, outcome.admission) && (await sameAccount()) ? outcome.admission : null;
    }
    if (!(await sameAccount())) return null;
    if ((await deps.isPlatformOwner()) !== true) return null;
    return (await sameAccount()) ? "platform_owner" : null;
  } catch {
    return null;
  }
}
