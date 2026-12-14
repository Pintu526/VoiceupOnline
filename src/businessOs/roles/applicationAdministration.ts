/** Administrative admission contract. Inputs must come from verified server records,
 * never from browser role claims. Admission does not grant customer-data access. */
export interface ApplicationAdminAssignment {
  accountId: string;
  applicationId: string;
  role: "application_admin";
  status: "active" | "inactive" | "revoked";
  expiresAt: string | null;
}

export type AdministrativeScope =
  | { kind: "platform" }
  | { kind: "application"; applicationId: string };

export function canEnterAdministration(input: {
  accountId: string;
  platformOwner: boolean;
  assignments: readonly ApplicationAdminAssignment[];
  scope: AdministrativeScope;
  now: number;
}): boolean {
  if (!input.accountId.trim() || !Number.isFinite(input.now)) return false;
  if (input.scope.kind === "platform") return input.platformOwner === true;
  if (input.scope.kind !== "application") return false;
  const applicationId = input.scope.applicationId;
  if (!applicationId.trim()) return false;
  if (input.platformOwner === true) return true;
  const matches = input.assignments.filter(a =>
    a.accountId === input.accountId && a.applicationId === applicationId);
  if (matches.length !== 1) return false;
  const a = matches[0];
  return a.role === "application_admin" && a.status === "active"
    && (a.expiresAt === null || Date.parse(a.expiresAt) > input.now);
}
