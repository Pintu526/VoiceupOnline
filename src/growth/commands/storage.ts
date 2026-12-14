import type {
  GrowthCertificateRecord,
  GrowthChallengeExecutionRecord,
  GrowthExecutionStore,
  GrowthMissionExecutionRecord,
  GrowthNotificationActionState
} from "./types";

const EMPTY_STORE: GrowthExecutionStore = {
  logs: [],
  audits: [],
  timeline: [],
  dismissedActionIds: [],
  notificationState: {},
  certificates: [],
  missions: {},
  challenges: {}
};

export function normalizeExecutionScopeSegment(value: string | undefined, fallback: string): string {
  // Encode delimiters and Unicode without folding distinct scopes into the same key.
  return encodeURIComponent(String(value ?? "").trim() || fallback);
}

/**
 * R10: Execution storage is strictly scoped by workspace, verified account, and campaign.
 * Sensitive growth execution state, certificates, and logs are purged on logout or account switch.
 */
export function createExecutionStoreKey(
  campaignId: string,
  accountKey = "guest",
  workspaceId = "default"
) {
  const safeWorkspace = normalizeExecutionScopeSegment(workspaceId, "default");
  const safeAccount = normalizeExecutionScopeSegment(accountKey, "guest");
  const safeCampaign = normalizeExecutionScopeSegment(campaignId, "campaign");
  return `growth-execution-store:v2:${safeWorkspace}:${safeAccount}:${safeCampaign}`;
}

export function purgeGrowthExecutionStorage(storage?: Storage | null): number {
  const targets: Storage[] = storage ? [storage] : [];
  if (!storage && typeof window !== "undefined") {
    for (const kind of ["localStorage", "sessionStorage"] as const) {
      try { targets.push(window[kind]); } catch { /* This storage may be blocked. */ }
    }
  }
  let removed = 0;
  for (const target of targets) {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < target.length; i += 1) {
        const key = target.key(i);
        if (key && key.startsWith("growth-execution-store:")) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        target.removeItem(key);
        removed += 1;
      }
    } catch {
      // Ignore storage access errors cleanly
    }
  }
  return removed;
}

export function createEmptyExecutionStore(): GrowthExecutionStore {
  return {
    ...EMPTY_STORE,
    logs: [],
    audits: [],
    timeline: [],
    dismissedActionIds: [],
    notificationState: {},
    certificates: [],
    missions: {},
    challenges: {}
  };
}

export function normalizeExecutionStore(input?: Partial<GrowthExecutionStore> | null): GrowthExecutionStore {
  return {
    ...createEmptyExecutionStore(),
    ...input,
    logs: input?.logs ?? [],
    audits: input?.audits ?? [],
    timeline: input?.timeline ?? [],
    dismissedActionIds: input?.dismissedActionIds ?? [],
    notificationState: input?.notificationState ?? {},
    certificates: input?.certificates ?? [],
    missions: input?.missions ?? {},
    challenges: input?.challenges ?? {}
  };
}

export function upsertNotificationState(
  store: GrowthExecutionStore,
  notificationId: string,
  patch: Partial<GrowthNotificationActionState>
): GrowthExecutionStore {
  const previous = store.notificationState[notificationId] ?? {
    id: notificationId,
    read: false,
    archived: false,
    pinned: false,
    dismissed: false
  };
  return {
    ...store,
    notificationState: {
      ...store.notificationState,
      [notificationId]: {
        ...previous,
        ...patch
      }
    }
  };
}

export function upsertMissionRecord(
  store: GrowthExecutionStore,
  missionId: string,
  patch: Partial<GrowthMissionExecutionRecord>
): GrowthExecutionStore {
  const previous: GrowthMissionExecutionRecord =
    store.missions[missionId] ?? {
      missionId,
      status: "draft",
      progress: 0
    };
  return {
    ...store,
    missions: {
      ...store.missions,
      [missionId]: {
        ...previous,
        ...patch
      }
    }
  };
}

export function upsertChallengeRecord(
  store: GrowthExecutionStore,
  challengeId: string,
  patch: Partial<GrowthChallengeExecutionRecord>
): GrowthExecutionStore {
  const previous: GrowthChallengeExecutionRecord =
    store.challenges[challengeId] ?? {
      challengeId,
      status: "draft",
      progress: 0,
      participants: 0,
      winners: []
    };
  return {
    ...store,
    challenges: {
      ...store.challenges,
      [challengeId]: {
        ...previous,
        ...patch
      }
    }
  };
}

export function addCertificateRecord(
  store: GrowthExecutionStore,
  record: GrowthCertificateRecord
): GrowthExecutionStore {
  const exists = store.certificates.some(
    (item) =>
      item.campaignId === record.campaignId &&
      item.supporterId === record.supporterId &&
      item.templateId === record.templateId
  );
  if (exists) return store;
  return {
    ...store,
    certificates: [record, ...store.certificates]
  };
}
