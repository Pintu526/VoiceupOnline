import {
  reconcileThreeWayWorkspaceState,
  type WorkspaceBaselineReconciliationResult
} from "./workspaceBaselineSync.ts";
import {
  WorkspaceEditingContextError,
  type WorkspaceEditingContext
} from "./workspaceEditingContext.ts";

export class SerializedApprovalSyncQueue {
  private readonly workspaceChains = new Map<string, Promise<unknown>>();
  private activeCount = 0;

  isInFlight(): boolean {
    return this.activeCount > 0;
  }

  enqueue<T>(workspaceKey: string, operation: () => Promise<T>): Promise<T> {
    const previous = this.workspaceChains.get(workspaceKey) ?? Promise.resolve();
    const run = previous.catch(() => undefined).then(async () => {
      this.activeCount += 1;
      try {
        return await operation();
      } finally {
        this.activeCount -= 1;
      }
    });
    this.workspaceChains.set(workspaceKey, run);
    void run.finally(() => {
      if (this.workspaceChains.get(workspaceKey) === run) {
        this.workspaceChains.delete(workspaceKey);
      }
    }).catch(() => undefined);
    return run;
  }
}

export interface CoordinatedApprovalReconciliationParams<TState extends object> {
  approvalContext: WorkspaceEditingContext;
  expectedWorkspaceId: string;
  getActiveContext: () => WorkspaceEditingContext | null;
  getLatestClientState: () => TState;
  syncBaseline: (
    context: WorkspaceEditingContext,
    currentClientState: TState
  ) => Promise<WorkspaceBaselineReconciliationResult<TState> | null>;
}

/**
 * Reconciles baseline against actual latest React state (not pre-await closures),
 * revalidates active workspace editing context across async boundaries, and
 * preserves any edits committed locally while the snapshot read was in flight.
 */
export async function executeCoordinatedApprovalReconciliation<TState extends object>(
  params: CoordinatedApprovalReconciliationParams<TState>
): Promise<{
  reconciledState: TState;
  conflicts: string[];
  updatedAt: string | null;
} | null> {
  const {
    approvalContext,
    expectedWorkspaceId,
    getActiveContext,
    getLatestClientState,
    syncBaseline
  } = params;

  const assertContextCurrent = () => {
    const active = getActiveContext();
    if (
      !active
      || active.contextId !== approvalContext.contextId
      || active.workspaceId !== expectedWorkspaceId
    ) {
      throw new WorkspaceEditingContextError(
        "Workspace editing context changed or is missing during approval reconciliation.",
        "stale_context"
      );
    }
  };

  assertContextCurrent();
  const preSyncClientState = getLatestClientState();
  const syncResult = await syncBaseline(approvalContext, preSyncClientState);
  assertContextCurrent();
  if (!syncResult) return null;

  // Capture any edits made while `syncBaseline` awaited the remote snapshot.
  const postSyncClientState = getLatestClientState();
  const lateReconciled = reconcileThreeWayWorkspaceState(
    syncResult.reconciledState,
    postSyncClientState,
    {
      serverState: preSyncClientState,
      clientState: preSyncClientState,
      updatedAt: syncResult.updatedAt
    }
  );

  return {
    reconciledState: lateReconciled.reconciledState,
    conflicts: [...new Set([...syncResult.conflicts, ...lateReconciled.conflicts])],
    updatedAt: syncResult.updatedAt
  };
}
