import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { AdministrativePortal } from "./administrativeContextClient.ts";
import {
  createAdmissionController,
  idleAdmissionState,
  type AdmissionController,
  type AdmissionDependencies,
  type AdmissionState
} from "./administrativeAdmissionController.ts";

const noopSubscribe = () => () => {};
const idleSnapshot = () => idleAdmissionState;

export function useAdministrativeAdmission(
  portal: AdministrativePortal | null,
  enabled: boolean,
  deps: AdmissionDependencies,
  epoch = 0,
  recheckMs = 60_000
): AdmissionState {
  const controller: AdmissionController | null = useMemo(
    () => (portal && enabled ? createAdmissionController(portal, deps) : null),
    [portal, enabled, deps]
  );

  useEffect(() => {
    if (!controller) return;
    const recheck = () => { void controller.refresh({ silent: true }); };
    const onVisible = () => { if (document.visibilityState === "visible") recheck(); };
    const timer = window.setInterval(recheck, recheckMs);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      controller.cancel();
    };
  }, [controller, recheckMs]);

  useEffect(() => {
    if (controller) void controller.refresh();
  }, [controller, epoch]);

  return useSyncExternalStore(
    controller ? controller.subscribe : noopSubscribe,
    controller ? controller.getState : idleSnapshot,
    idleSnapshot
  );
}
