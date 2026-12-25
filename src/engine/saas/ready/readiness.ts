// What a person still needs before a marketplace business can be started, and who has to do it. It only describes what the database
// answered; the database checks every step again when the business is made.
import type { Fault } from "../../platform/fault";

export type StepKey = "account" | "workspace" | "trade" | "plan";
export type Who = "you" | "administrator" | "voiceup";
export type StepState = "done" | "now" | "later";
/** `why` names the exact situation, so no two different causes ever share one sentence. */
export type Why = "ok" | "signedOut" | "noWorkspace" | "notAdministrator" | "noTrade" | "noPlan" | "ownerNoTrade" | "ownerNoPlan" | "wait";
export interface Step { key: StepKey; state: StepState; who: Who; why: Why }
export interface Known {
  signedIn: boolean;
  /** Active workspaces of this person: how many in all, and how many they administer. */
  workspaces: number; administers: number;
  blueprints: number; plans: number;
  /** Decided by the database, never by the page. */
  platformOwner: boolean;
}
export function readiness(k: Known): { ready: boolean; steps: Step[] } {
  const step = (key: StepKey, ok: boolean, who: Who, why: Why): Step => ({ key, state: ok ? "done" : "now", who, why: ok ? "ok" : why });
  if (!k.signedIn) return { ready: false, steps: [step("account", false, "you", "signedOut"), ...(["workspace", "trade", "plan"] as const).map((key): Step => ({ key, state: "later", who: key === "workspace" ? "you" : "voiceup", why: "wait" }))] };
  const steps = [step("account", true, "you", "ok"),
    step("workspace", k.administers > 0, k.workspaces > 0 ? "administrator" : "you", k.workspaces > 0 ? "notAdministrator" : "noWorkspace"),
    step("trade", k.blueprints > 0, k.platformOwner ? "you" : "voiceup", k.platformOwner ? "ownerNoTrade" : "noTrade"),
    step("plan", k.plans > 0, k.platformOwner ? "you" : "voiceup", k.platformOwner ? "ownerNoPlan" : "noPlan")];
  return { ready: steps.every((s) => s.state === "done"), steps };
}
/** Whether trying again can help. */
export const canRetry = (fault: Fault | undefined) => fault !== "engine_not_set_up" && fault !== "signed_out";
