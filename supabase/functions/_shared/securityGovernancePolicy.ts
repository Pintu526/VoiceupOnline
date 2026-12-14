export interface JwtSecurityClaims {
  aal?: string;
  iat?: number;
}

export function decodeJwtSecurityClaims(authHeader: string | null): JwtSecurityClaims {
  if (!authHeader) return {};
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return {};
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const json = atob(padded);
    const parsed = JSON.parse(json) as Record<string, unknown>;
    return {
      aal: typeof parsed.aal === "string" ? parsed.aal : undefined,
      iat: typeof parsed.iat === "number" ? parsed.iat : undefined
    };
  } catch {
    return {};
  }
}

export function evaluateGovernanceSecurityPolicy(input: {
  effectiveSettings: Record<string, unknown>;
  jwtClaims: JwtSecurityClaims;
  hasCustomerSession?: boolean;
  customerSessionCreatedAt?: string | null;
  nowMs?: number;
}): { allowed: true } | { allowed: false; status: 401 | 403; code: string; error: string } {
  const settings = input.effectiveSettings ?? {};
  const nowMs = input.nowMs ?? Date.now();
  if (settings["security.mfa_required"] === true) {
    // A customer session is a separate authorization route. An accompanying
    // bearer token cannot establish MFA for that session.
    if (input.hasCustomerSession || input.jwtClaims.aal !== "aal2") {
      return {
        allowed: false,
        status: 403,
        code: "governance_mfa_required",
        error: "Multi-factor authentication (aal2) is required by governance security policy."
      };
    }
  }
  const timeoutMinutes = settings["security.session_timeout_minutes"];
  if (typeof timeoutMinutes === "number" && Number.isFinite(timeoutMinutes) && timeoutMinutes > 0) {
    const maxAgeMs = timeoutMinutes * 60_000;
    const issuedMs = input.hasCustomerSession
      ? Date.parse(input.customerSessionCreatedAt ?? "")
      : typeof input.jwtClaims.iat === "number"
        ? input.jwtClaims.iat * 1000
        : NaN;
    if (!Number.isFinite(issuedMs) || issuedMs > nowMs || nowMs - issuedMs > maxAgeMs) {
      return {
        allowed: false,
        status: 401,
        code: "governance_session_timeout",
        error: "Session exceeded governance session timeout policy. Please sign in again."
      };
    }
  }
  return { allowed: true };
}
