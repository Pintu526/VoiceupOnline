import type { WorkspaceEditingContext } from "./workspaceEditingContext";

/** Cached values are never evidence that the current caller may view a workspace. */
export function canRenderWorkspaceHydration(input: {
  loaded: boolean;
  authPending: boolean;
  context: WorkspaceEditingContext | null;
  contextIsCurrent: boolean;
  selectedWorkspaceId: string;
}): boolean {
  return Boolean(
    input.loaded && !input.authPending && input.context && input.contextIsCurrent
    && input.selectedWorkspaceId
    && input.context.workspaceId === input.selectedWorkspaceId
    && input.context.selectedWorkspaceId === input.selectedWorkspaceId
  );
}

export function workspaceHydrationDeadline(now: number, authorizationExpiresAt?: string | null): number {
  const expires = authorizationExpiresAt ? Date.parse(authorizationExpiresAt) : NaN;
  const hasExpiry = authorizationExpiresAt !== undefined && authorizationExpiresAt !== null;
  return Math.min(now + 30_000, hasExpiry ? (Number.isFinite(expires) ? expires : now) : Infinity);
}

interface WorkspaceAuthorizationRenewal {
  deadline: () => number;
  renew: () => Promise<void>;
  onVisibilityChanged: () => void;
  onRejected: () => void;
  isOnline: () => boolean;
  now: () => number;
  setTimer: (callback: () => void, delay: number) => number;
  clearTimer: (timer: number) => void;
}

const RENEWAL_LEAD_MS = 15_000;

/** Recheck ahead of the deadline and paint only when the proof actually expires or returns. */
export function scheduleWorkspaceAuthorization(options: WorkspaceAuthorizationRenewal) {
  let disposed = false;
  let inFlight = false;
  let expired = false;
  let renewalTimer: number | undefined;
  let expiryTimer: number | undefined;

  function clearTimers() {
    if (renewalTimer !== undefined) options.clearTimer(renewalTimer);
    if (expiryTimer !== undefined) options.clearTimer(expiryTimer);
  }

  function syncVisibility() {
    const isExpired = options.deadline() <= options.now();
    if (isExpired === expired) return;
    expired = isExpired;
    options.onVisibilityChanged();
  }

  function enforceDeadline() {
    if (disposed) return;
    const remaining = options.deadline() - options.now();
    if (remaining > 0) {
      expiryTimer = options.setTimer(enforceDeadline, remaining);
    } else {
      syncVisibility();
    }
  }

  function schedule() {
    clearTimers();
    enforceDeadline();
    const remaining = options.deadline() - options.now();
    if (remaining > 0) {
      // A fixed server expiry may be near. Avoid repeatedly hitting it with zero-delay renewals.
      const delay = remaining > RENEWAL_LEAD_MS ? remaining - RENEWAL_LEAD_MS : remaining;
      renewalTimer = options.setTimer(check, delay);
    } else {
      renewalTimer = options.setTimer(check, 0);
    }
  }

  async function check() {
    if (disposed) return;
    syncVisibility();
    if (inFlight || !options.isOnline()) return;
    if (renewalTimer !== undefined) options.clearTimer(renewalTimer);
    inFlight = true;
    try {
      await options.renew();
      if (!disposed) {
        syncVisibility();
        schedule();
      }
    } catch (error) {
      if (!disposed) {
        const failure = error as {
          name?: string;
          status?: number;
          code?: string;
        } | null;

        const retryable =
          failure?.name === "WorkspaceSaveError" &&
          !failure.code &&
          [502, 503, 504].includes(failure.status ?? 0);

        const remaining = options.deadline() - options.now();

        if (retryable && remaining > 1000 && options.isOnline()) {
          renewalTimer = options.setTimer(check, 1000);
        } else {
          clearTimers();
          options.onRejected();
        }
      }
    } finally {
      inFlight = false;
    }
  }

  schedule();
  return {
    check,
    dispose() {
      disposed = true;
      clearTimers();
    }
  };
}
