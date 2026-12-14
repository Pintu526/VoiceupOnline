export interface ExistingAuthUser {
  id?: string | null;
  email?: string | null;
  is_anonymous?: boolean | null;
}

export type AdministrativeLoginDecision =
  | { action: "proceed" }
  | { action: "blocked"; reason: "other_account_signed_in" };

export const ADMIN_LOGIN_SESSION_CONFLICT_MESSAGE =
  "Another VoiceUp account is already signed in on this browser. Sign out of that account first, then sign in to administration. Your existing session was not changed.";

export function decideAdministrativeLogin(
  existing: ExistingAuthUser | null | undefined,
  typedEmail: string
): AdministrativeLoginDecision {
  if (!existing || !existing.id) return { action: "proceed" };
  if (existing.is_anonymous === true) return { action: "proceed" };
  const current = (existing.email ?? "").trim().toLowerCase();
  const typed = (typedEmail ?? "").trim().toLowerCase();
  if (current && typed && current === typed) return { action: "proceed" };
  return { action: "blocked", reason: "other_account_signed_in" };
}

/** Compare the stored session with the independently verified user. */
export function canStartAdministrativeLogin(
  session: { userId: string } | null,
  user: ExistingAuthUser | null,
  email: string
): boolean {
  if (!session && !user) return true;
  if (!session || !user?.id || session.userId !== user.id) return false;
  return decideAdministrativeLogin(user, email).action === "proceed";
}
