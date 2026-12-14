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
