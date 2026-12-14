import type { AdministrativeAdmission, AdministrativePortal } from "./administrativeContextClient.ts";
import { discoverAdministrativeAdmission } from "./administrativeContextClient.ts";

export type AdmissionOutcome =
  | { outcome: "granted"; admission: AdministrativeAdmission }
  | { outcome: "denied" }
  | { outcome: "unavailable" };

type Result = { data: unknown; error: unknown };
type Invoke = (name: string, options: { body: { portal: AdministrativePortal } }) => Promise<Result>;

const PORTALS = ["platform", "campaignos", "engine"];
const KNOWN_ADMISSIONS = ["platform_owner", "application_admin"];

function httpStatus(error: unknown): number | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as { context?: { status?: unknown }; status?: unknown };
  const status = candidate.context && typeof candidate.context === "object" ? candidate.context.status : candidate.status;
  return typeof status === "number" ? status : null;
}

export async function discoverAdministrativeAdmissionOutcome(
  portal: AdministrativePortal,
  invoke: Invoke
): Promise<AdmissionOutcome> {
  if (!PORTALS.includes(portal)) return { outcome: "denied" };
  let error: unknown = null;
  let data: unknown = null;
  let threw = false;
  const admission = await discoverAdministrativeAdmission(portal, async (name, options) => {
    try {
      const result = await invoke(name, options);
      error = result.error;
      data = result.data;
      return result;
    } catch (caught) {
      threw = true;
      throw caught;
    }
  });
  if (admission) return { outcome: "granted", admission };
  if (threw) return { outcome: "unavailable" };
  const status = httpStatus(error);
  if (status === 401 || status === 403) return { outcome: "denied" };
  if (error) return { outcome: "unavailable" };
  const reported = data && typeof data === "object" ? (data as { admission?: unknown }).admission : null;
  return typeof reported === "string" && KNOWN_ADMISSIONS.includes(reported) ? { outcome: "denied" } : { outcome: "unavailable" };
}
