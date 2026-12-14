import type { AdministrativeAdmission, AdministrativePortal } from "./administrativeContextClient.ts";

export function administrativePortalForPath(pathname: string): AdministrativePortal | null {
  const path = pathname.replace(/\/+$/, "").toLowerCase();
  if (path === "/admin") return "platform";
  if (path === "/campaignos/admin") return "campaignos";
  if (path === "/engine/admin") return "engine";
  return null;
}

export const administrativePortalPaths: Readonly<Record<AdministrativePortal, string>> = Object.freeze({
  platform: "/admin",
  campaignos: "/campaignOS/admin",
  engine: "/engine/admin"
});

export function admitsPortal(portal: AdministrativePortal, admission: AdministrativeAdmission | null): boolean {
  if (admission === "platform_owner") return true;
  return admission === "application_admin" && (portal === "campaignos" || portal === "engine");
}

export type AdmissionState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "denied" }
  | { status: "granted"; admission: AdministrativeAdmission; accountId: string };

export interface AdmissionDependencies {
  getAccountId: () => Promise<string | null>;
  discover: (portal: AdministrativePortal, accountId: string) => Promise<AdministrativeAdmission | null>;
}

export interface AdmissionController {
  getState: () => AdmissionState;
  subscribe: (listener: () => void) => () => void;
  refresh: (options?: { silent?: boolean }) => Promise<void>;
  cancel: () => void;
  deny: () => void;
}

const IDLE: AdmissionState = Object.freeze({ status: "idle" });
export const idleAdmissionState: AdmissionState = IDLE;

export function createAdmissionController(
  portal: AdministrativePortal,
  deps: AdmissionDependencies
): AdmissionController {
  let state: AdmissionState = IDLE;
  let generation = 0;
  const listeners = new Set<() => void>();
  const publish = (next: AdmissionState) => {
    state = next;
    for (const listener of [...listeners]) listener();
  };

  async function resolve(): Promise<AdmissionState> {
    try {
      const before = (await deps.getAccountId())?.trim() || null;
      if (!before) return { status: "denied" };
      const admission = await deps.discover(portal, before);
      if (!admitsPortal(portal, admission) || !admission) return { status: "denied" };
      const after = (await deps.getAccountId())?.trim() || null;
      if (after !== before) return { status: "denied" };
      return { status: "granted", admission, accountId: before };
    } catch {
      return { status: "denied" };
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async refresh(options = {}) {
      const mine = ++generation;
      if (!options.silent || state.status !== "granted") publish({ status: "loading" });
      const next = await resolve();
      if (mine !== generation) return;
      publish(next);
    },
    cancel() { generation += 1; },
    deny() { generation += 1; publish({ status: "denied" }); }
  };
}
