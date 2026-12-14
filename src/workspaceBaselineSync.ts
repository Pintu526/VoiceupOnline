import {
  mergeWorkspaceStateForSave,
  workspaceStatesEqual
} from "../supabase/functions/_shared/workspaceStateMerge.ts";
import { mergeApprovedPaperSupporters } from "./scanApproval.ts";
import {
  WorkspaceContextSaveQueue,
  WorkspaceEditingContextCoordinator,
  WorkspaceEditingContextError,
  type WorkspaceEditingContext,
  type WorkspaceEditingIdentity
} from "./workspaceEditingContext.ts";
import type { ScanReviewItem, Signer } from "./types.ts";

export interface SyncableWorkspaceStateSnapshot<TState = Record<string, unknown>> {
  state: TState | null;
  updatedAt: string | null;
}

export interface SyncableWorkspaceSaveBaseline<TState = Record<string, unknown>> {
  serverState: TState | Record<string, unknown>;
  clientState: TState | Record<string, unknown>;
  updatedAt: string | null;
}

export interface WorkspaceBaselineReconciliationResult<TState = Record<string, unknown>> {
  reconciledState: TState;
  serverState: TState;
  updatedAt: string | null;
  conflicts: string[];
  hasPendingLocalChanges: boolean;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asRecordArray(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function mapById(records: readonly JsonRecord[]): Map<string, JsonRecord> {
  const mapped = new Map<string, JsonRecord>();
  for (const record of records) {
    const id = String(record.id ?? "");
    if (id) mapped.set(id, record);
  }
  return mapped;
}

function mergeObjectThreeWay(
  serverObj: JsonRecord,
  requestedObj: JsonRecord,
  serverBaseObj: JsonRecord | undefined,
  clientBaseObj: JsonRecord | undefined
): JsonRecord {
  const sBase = serverBaseObj ?? {};
  const cBase = clientBaseObj ?? {};
  const merged: JsonRecord = {};
  const keys = new Set([
    ...Object.keys(sBase),
    ...Object.keys(cBase),
    ...Object.keys(serverObj),
    ...Object.keys(requestedObj)
  ]);

  for (const key of keys) {
    const serverChanged = !workspaceStatesEqual(serverObj[key], sBase[key]);
    const clientChanged = !workspaceStatesEqual(requestedObj[key], cBase[key]);
    if (clientChanged && !serverChanged) {
      if (Object.prototype.hasOwnProperty.call(requestedObj, key)) merged[key] = requestedObj[key];
    } else if (serverChanged && !clientChanged) {
      if (Object.prototype.hasOwnProperty.call(serverObj, key)) merged[key] = serverObj[key];
    } else if (clientChanged && serverChanged) {
      if (Object.prototype.hasOwnProperty.call(requestedObj, key)) merged[key] = requestedObj[key];
      else if (Object.prototype.hasOwnProperty.call(serverObj, key)) merged[key] = serverObj[key];
    } else if (Object.prototype.hasOwnProperty.call(serverObj, key)) {
      merged[key] = serverObj[key];
    } else if (Object.prototype.hasOwnProperty.call(requestedObj, key)) {
      merged[key] = requestedObj[key];
    }
  }
  return merged;
}

function mergeCampaignsByIdThreeWay(
  serverCampaignsRaw: unknown,
  requestedCampaignsRaw: unknown,
  serverBaseCampaignsRaw: unknown,
  clientBaseCampaignsRaw: unknown
): JsonRecord[] {
  const serverList = asRecordArray(serverCampaignsRaw);
  const requestedList = asRecordArray(requestedCampaignsRaw);
  const serverById = mapById(serverList);
  const requestedById = mapById(requestedList);
  const serverBaseById = mapById(asRecordArray(serverBaseCampaignsRaw));
  const clientBaseById = mapById(asRecordArray(clientBaseCampaignsRaw));

  const merged: JsonRecord[] = [];
  const seen = new Set<string>();

  for (const requestedCampaign of requestedList) {
    const id = String(requestedCampaign.id ?? "");
    if (!id) {
      merged.push(requestedCampaign);
      continue;
    }
    seen.add(id);
    const serverCampaign = serverById.get(id);
    if (!serverCampaign) {
      const existedOnServerBase = serverBaseById.has(id);
      const clientModified = !workspaceStatesEqual(requestedCampaign, clientBaseById.get(id));
      if (!existedOnServerBase || clientModified) merged.push(requestedCampaign);
      continue;
    }
    const serverChanged = !workspaceStatesEqual(serverCampaign, serverBaseById.get(id));
    const clientChanged = !workspaceStatesEqual(requestedCampaign, clientBaseById.get(id));
    if (serverChanged && !clientChanged) {
      merged.push(serverCampaign);
    } else if (clientChanged && !serverChanged) {
      merged.push(requestedCampaign);
    } else if (!serverChanged && !clientChanged) {
      merged.push(serverCampaign);
    } else {
      merged.push(mergeObjectThreeWay(
        serverCampaign,
        requestedCampaign,
        serverBaseById.get(id),
        clientBaseById.get(id)
      ));
    }
  }

  for (const serverCampaign of serverList) {
    const id = String(serverCampaign.id ?? "");
    if (id && seen.has(id)) continue;
    const existedOnClientBase = Boolean(id && clientBaseById.has(id));
    const serverChanged = !workspaceStatesEqual(serverCampaign, serverBaseById.get(id));
    if (!existedOnClientBase || serverChanged) {
      merged.push(serverCampaign);
    }
  }

  return merged;
}

function mergeScanItemsByIdThreeWay(
  serverScansRaw: unknown,
  requestedScansRaw: unknown,
  serverBaseScansRaw: unknown,
  clientBaseScansRaw: unknown
): JsonRecord[] {
  const serverList = asRecordArray(serverScansRaw);
  const requestedList = asRecordArray(requestedScansRaw);
  const serverById = mapById(serverList);
  const requestedById = mapById(requestedList);
  const serverBaseById = mapById(asRecordArray(serverBaseScansRaw));
  const clientBaseById = mapById(asRecordArray(clientBaseScansRaw));

  const merged: JsonRecord[] = [];
  const seen = new Set<string>();

  for (const serverScan of serverList) {
    const id = String(serverScan.id ?? "");
    if (!id) {
      merged.push(serverScan);
      continue;
    }
    seen.add(id);
    const requestedScan = requestedById.get(id);
    if (serverScan.status === "Approved") {
      merged.push(serverScan);
      continue;
    }
    if (!requestedScan) {
      const existedOnClientBase = clientBaseById.has(id);
      const serverChanged = !workspaceStatesEqual(serverScan, serverBaseById.get(id));
      if (!existedOnClientBase || serverChanged) {
        merged.push(serverScan);
      }
      continue;
    }

    const serverChanged = !workspaceStatesEqual(serverScan, serverBaseById.get(id));
    const clientChanged = !workspaceStatesEqual(requestedScan, clientBaseById.get(id));
    if (clientChanged && !serverChanged) {
      merged.push(requestedScan);
    } else if (serverChanged && !clientChanged) {
      merged.push(serverScan);
    } else if (!serverChanged && !clientChanged) {
      merged.push(serverScan);
    } else {
      const serverVersion = Number(serverScan.reviewVersion ?? 1);
      const clientVersion = Number(requestedScan.reviewVersion ?? 1);
      const fieldMerged = mergeObjectThreeWay(
        serverScan,
        requestedScan,
        serverBaseById.get(id),
        clientBaseById.get(id)
      );
      merged.push({
        ...fieldMerged,
        reviewVersion: Number.isFinite(serverVersion) && Number.isFinite(clientVersion)
          ? Math.max(serverVersion, clientVersion)
          : (serverScan.reviewVersion ?? requestedScan.reviewVersion),
        ...(serverScan.historicalLinkUncertain !== undefined
          ? { historicalLinkUncertain: serverScan.historicalLinkUncertain }
          : {})
      });
    }
  }

  for (const requestedScan of requestedList) {
    const id = String(requestedScan.id ?? "");
    if (id && seen.has(id)) continue;
    const existedOnServerBase = Boolean(id && serverBaseById.has(id));
    const clientChanged = !workspaceStatesEqual(requestedScan, clientBaseById.get(id));
    if (!existedOnServerBase || clientChanged) {
      merged.push(requestedScan);
    }
  }

  return merged;
}

export function reconcileThreeWayWorkspaceState<TState extends object>(
  serverState: TState,
  currentClientState: TState,
  previousBaseline: SyncableWorkspaceSaveBaseline<TState>
): { reconciledState: TState; conflicts: string[]; hasPendingLocalChanges: boolean } {
  const serverBase = previousBaseline.serverState as JsonRecord;
  const clientBase = previousBaseline.clientState as JsonRecord;
  const server = serverState as unknown as JsonRecord;
  const requested = currentClientState as unknown as JsonRecord;

  const baseMerged = mergeWorkspaceStateForSave(
    server,
    requested,
    serverBase,
    clientBase
  );

  const nextState: JsonRecord = { ...baseMerged.state };

  if (Array.isArray(server.campaigns) || Array.isArray(requested.campaigns)) {
    const campaigns = mergeCampaignsByIdThreeWay(
      server.campaigns,
      requested.campaigns,
      serverBase.campaigns,
      clientBase.campaigns
    );
    const serverCampaignsById = mapById(asRecordArray(server.campaigns));
    const requestedCampaignsById = mapById(asRecordArray(requested.campaigns));
    const mergedCampaignsById = mapById(asRecordArray(baseMerged.state.campaigns));
    nextState.campaigns = campaigns.map((campaign) => {
      const id = String(campaign.id ?? "");
      if (!id) return campaign;
      const requestedCampaign = requestedCampaignsById.get(id);
      const serverCampaign = serverCampaignsById.get(id);
      const protectedFromBaseMerge = mergedCampaignsById.get(id);
      if (
        protectedFromBaseMerge?.locationReference
        && (!requestedCampaign || requestedCampaign.locationReference === undefined)
        && serverCampaign?.locationReference !== undefined
      ) {
        return {
          ...campaign,
          locationReference: protectedFromBaseMerge.locationReference
        };
      }
      return campaign;
    });
  }

  if (Array.isArray(server.scanItems) || Array.isArray(requested.scanItems)) {
    nextState.scanItems = mergeScanItemsByIdThreeWay(
      server.scanItems,
      requested.scanItems,
      serverBase.scanItems,
      clientBase.scanItems
    );
  }

  const serverSigners = asRecordArray(server.signers) as unknown as Signer[];
  const mergedSigners = asRecordArray(nextState.signers) as unknown as Signer[];
  if (serverSigners.length > 0 || mergedSigners.length > 0) {
    nextState.signers = mergeApprovedPaperSupporters(mergedSigners, serverSigners);
  }

  const hasPendingLocalChanges = !workspaceStatesEqual(nextState, server);
  return {
    reconciledState: nextState as TState,
    conflicts: baseMerged.conflicts,
    hasPendingLocalChanges
  };
}

export interface ReconcileWorkspaceBaselineParams<TState extends object> {
  originatingContext: WorkspaceEditingContext;
  currentClientState: TState;
  coordinator: WorkspaceEditingContextCoordinator;
  saveQueue: WorkspaceContextSaveQueue;
  baselines: Map<string, SyncableWorkspaceSaveBaseline<TState>>;
  captureIdentity: (expectedWorkspaceId?: string) => Promise<WorkspaceEditingIdentity>;
  readSnapshot: (
    workspaceId: string,
    customerSessionToken: string
  ) => Promise<SyncableWorkspaceStateSnapshot<TState>>;
}

/**
 * Reconciles the local editing baseline after server-side authoritative RPCs
 * using serialized queue execution, three-way merge over `(server, currentClient,
 * serverBase, clientBase)`, and strict pre/post-async context revalidation.
 */
export function reconcileWorkspaceSaveBaseline<TState extends object>(
  params: ReconcileWorkspaceBaselineParams<TState>
): Promise<WorkspaceBaselineReconciliationResult<TState> | null> {
  const {
    originatingContext,
    currentClientState,
    coordinator,
    saveQueue,
    baselines,
    captureIdentity,
    readSnapshot
  } = params;

  return saveQueue.enqueue(originatingContext, async () => {
    const preIdentity = await captureIdentity(originatingContext.workspaceId);
    const authorizedIdentity = coordinator.requireCurrent(originatingContext, preIdentity);
    const previousBaseline = baselines.get(originatingContext.contextId);
    if (!previousBaseline) {
      throw new WorkspaceEditingContextError(
        "Workspace save blocked: reload the authorized workspace.",
        "stale_context"
      );
    }

    const snapshot = await readSnapshot(
      originatingContext.workspaceId,
      authorizedIdentity.customerSessionToken
    );

    const postIdentity = await captureIdentity(originatingContext.workspaceId);
    coordinator.requireCurrent(originatingContext, postIdentity);

    if (
      previousBaseline.updatedAt
      && snapshot.updatedAt
      && Number.isFinite(Date.parse(previousBaseline.updatedAt))
      && Number.isFinite(Date.parse(snapshot.updatedAt))
      && Date.parse(snapshot.updatedAt) < Date.parse(previousBaseline.updatedAt)
    ) {
      throw new WorkspaceEditingContextError(
        "Workspace snapshot was older than the active baseline.",
        "stale_load"
      );
    }

    if (!snapshot.state) return null;

    const { reconciledState, conflicts, hasPendingLocalChanges } = reconcileThreeWayWorkspaceState(
      snapshot.state,
      currentClientState,
      previousBaseline
    );

    // Server snapshot becomes the authoritative server/base comparison point so any
    // preserved pending local edits in `reconciledState` are detected and saved on
    // the next queued autosave rather than skipped as unchanged.
    baselines.set(originatingContext.contextId, {
      serverState: snapshot.state,
      clientState: snapshot.state,
      updatedAt: snapshot.updatedAt
    });

    return {
      reconciledState,
      serverState: snapshot.state,
      updatedAt: snapshot.updatedAt,
      conflicts,
      hasPendingLocalChanges
    };
  });
}

export type ReconciledScanItem = ScanReviewItem;
