export type WorkspaceContextInvalidationReason =
  | "authentication_changed"
  | "customer_session_changed"
  | "load_replaced"
  | "logout"
  | "onboarding_transition"
  | "workspace_selection_changed"
  | "manual";

export interface WorkspaceEditingIdentity {
  workspaceId: string;
  selectedWorkspaceId: string;
  principalId: string;
  customerSessionToken: string;
}

export interface WorkspaceLoadTicket {
  readonly generation: number;
  readonly ticketId: string;
}

export interface WorkspaceEditingContext {
  readonly contextId: string;
  readonly generation: number;
  readonly workspaceId: string;
  readonly selectedWorkspaceId: string;
  readonly principalId: string;
  readonly authenticationKind: "supabase" | "customer_session";
}

export class WorkspaceEditingContextError extends Error {
  readonly code:
    | "invalid_identity"
    | "stale_load"
    | "stale_context"
    | "workspace_mismatch"
    | "principal_mismatch"
    | "customer_session_mismatch";

  constructor(
    message: string,
    code:
      | "invalid_identity"
      | "stale_load"
      | "stale_context"
      | "workspace_mismatch"
      | "principal_mismatch"
      | "customer_session_mismatch"
  ) {
    super(message);
    this.name = "WorkspaceEditingContextError";
    this.code = code;
  }
}

interface ActiveWorkspaceEditingContext {
  context: WorkspaceEditingContext;
  identity: WorkspaceEditingIdentity;
}

function identitiesMatch(left: WorkspaceEditingIdentity, right: WorkspaceEditingIdentity): boolean {
  return left.workspaceId === right.workspaceId
    && left.selectedWorkspaceId === right.selectedWorkspaceId
    && left.principalId === right.principalId
    && left.customerSessionToken === right.customerSessionToken;
}

function createOpaqueId(prefix: string, generation: number): string {
  const random = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${generation}-${random}`;
}

/**
 * Owns the lifetime of one authorized workspace editing generation.
 * The returned context is intentionally opaque: callers can carry it, but only this
 * coordinator can prove that it is still current and bound to the same identity.
 */
export class WorkspaceEditingContextCoordinator {
  private generation = 0;
  private active: ActiveWorkspaceEditingContext | null = null;

  beginLoad(): WorkspaceLoadTicket {
    this.generation += 1;
    this.active = null;
    return {
      generation: this.generation,
      ticketId: createOpaqueId("workspace-load", this.generation)
    };
  }

  activate(ticket: WorkspaceLoadTicket, identity: WorkspaceEditingIdentity): WorkspaceEditingContext {
    if (ticket.generation !== this.generation) {
      throw new WorkspaceEditingContextError(
        "Workspace load was superseded by a newer request.",
        "stale_load"
      );
    }
    if (
      !identity.workspaceId
      || !identity.selectedWorkspaceId
      || identity.workspaceId !== identity.selectedWorkspaceId
      || (!identity.principalId && !identity.customerSessionToken)
    ) {
      throw new WorkspaceEditingContextError(
        "Workspace load did not produce an exact authorized identity.",
        "invalid_identity"
      );
    }

    const context: WorkspaceEditingContext = Object.freeze({
      contextId: createOpaqueId("workspace-edit", ticket.generation),
      generation: ticket.generation,
      workspaceId: identity.workspaceId,
      selectedWorkspaceId: identity.selectedWorkspaceId,
      principalId: identity.principalId,
      authenticationKind: identity.principalId ? "supabase" : "customer_session"
    });
    this.active = { context, identity: { ...identity } };
    return context;
  }

  invalidate(_reason: WorkspaceContextInvalidationReason = "manual"): void {
    this.generation += 1;
    this.active = null;
  }

  isCurrent(context: WorkspaceEditingContext): boolean {
    return Boolean(
      this.active
      && this.active.context.contextId === context.contextId
      && this.active.context.generation === context.generation
    );
  }

  requireCurrent(
    context: WorkspaceEditingContext,
    currentIdentity: WorkspaceEditingIdentity
  ): WorkspaceEditingIdentity {
    const active = this.active;
    if (!active || !this.isCurrent(context)) {
      throw new WorkspaceEditingContextError(
        "Workspace save blocked: the editing context is stale.",
        "stale_context"
      );
    }
    if (
      currentIdentity.workspaceId !== active.identity.workspaceId
      || currentIdentity.selectedWorkspaceId !== active.identity.selectedWorkspaceId
    ) {
      throw new WorkspaceEditingContextError(
        "Workspace save blocked: the selected workspace changed.",
        "workspace_mismatch"
      );
    }
    if (currentIdentity.principalId !== active.identity.principalId) {
      throw new WorkspaceEditingContextError(
        "Workspace save blocked: the authenticated principal changed.",
        "principal_mismatch"
      );
    }
    if (currentIdentity.customerSessionToken !== active.identity.customerSessionToken) {
      throw new WorkspaceEditingContextError(
        "Workspace save blocked: the customer session changed.",
        "customer_session_mismatch"
      );
    }
    if (!identitiesMatch(active.identity, currentIdentity)) {
      throw new WorkspaceEditingContextError(
        "Workspace save blocked: the editing identity changed.",
        "stale_context"
      );
    }
    return { ...active.identity };
  }
}

/** Serializes saves for one context without coupling independent workspaces. */
export class WorkspaceContextSaveQueue {
  private readonly queues = new Map<string, Promise<unknown>>();

  enqueue<T>(context: WorkspaceEditingContext, operation: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(context.contextId) ?? Promise.resolve();
    const queued = previous.catch(() => undefined).then(operation);
    this.queues.set(context.contextId, queued);
    void queued.finally(() => {
      if (this.queues.get(context.contextId) === queued) this.queues.delete(context.contextId);
    }).catch(() => undefined);
    return queued;
  }
}
