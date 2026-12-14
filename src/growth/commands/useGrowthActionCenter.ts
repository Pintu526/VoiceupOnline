import { useCallback, useEffect, useMemo } from "react";
import { normalizeCampaignGrowthConfiguration } from "../configuration";
import { usePersistentState } from "../../hooks/usePersistentState";
import type { GrowthRuntimeState } from "../lifecycle";
import type { GrowthDashboardModel } from "../types";
import { useGrowth } from "../hooks/useGrowth";
import {
  buildGrowthActionCenterModel,
  createCommandEnvironment,
  executeGrowthCommand,
  runAutomations,
  updateMissionAndChallengeProgress,
  undoGrowthCommand
} from "./commandService";
import { getVoiceupSupabaseClient } from "../../voiceupSupabaseClient";
import { createEmptyExecutionStore, createExecutionStoreKey, normalizeExecutionStore, upsertNotificationState } from "./storage";
import type { GrowthActionCenterModel, GrowthCommandEnvironment, GrowthCommandId, GrowthCommandPersistenceAdapter, GrowthExecutionStore } from "./types";

function createSupabaseActCommandPersistence(): GrowthCommandPersistenceAdapter | undefined {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!url || !key) return undefined;
  const client = getVoiceupSupabaseClient(url, key);
  return {
    async execute(input) {
      try {
        const { data, error } = await client.rpc("voiceup_execute_act_command_v1", {
          p_workspace_id: input.workspaceId,
          p_campaign_id: input.campaignId,
          p_command_id: input.commandId,
          p_dedupe_key: input.dedupeKey,
          p_payload: input.payload
        });
        if (error || !data || typeof data !== "object") {
          return { confirmed: false, message: error?.message || "Server rejected command execution.", retryable: true };
        }
        const res = data as { executionId?: unknown; businessEffectPersisted?: unknown };
        const executionId = typeof res.executionId === "string" ? res.executionId : undefined;
        return {
          confirmed: Boolean(executionId && res.businessEffectPersisted === true),
          executionId,
          message: res.businessEffectPersisted === true ? undefined : "Business effect confirmation missing from server response."
        };
      } catch (err) {
        return { confirmed: false, message: err instanceof Error ? err.message : "Network error.", retryable: true };
      }
    },
    async undo(input) {
      try {
        const { data, error } = await client.rpc("voiceup_undo_act_command_v1", {
          p_workspace_id: input.workspaceId,
          p_campaign_id: input.campaignId,
          p_execution_id: input.executionId
        });
        const res = data && typeof data === "object" ? (data as { status?: unknown; businessEffectReversed?: unknown }) : null;
        if (error || !res || (res.businessEffectReversed !== true && res.status !== "undone")) {
          return { confirmed: false, message: error?.message || "Server did not confirm business-state reversal.", retryable: true };
        }
        return { confirmed: true };
      } catch (err) {
        return { confirmed: false, message: err instanceof Error ? err.message : "Network error.", retryable: true };
      }
    }
  };
}

interface UseGrowthActionCenterOptions {
  model: GrowthDashboardModel;
  runtime?: GrowthRuntimeState;
  activeCampaignId?: string;
}

export function useGrowthActionCenter(options: UseGrowthActionCenterOptions): {
  model: GrowthActionCenterModel;
  store: GrowthExecutionStore;
  execute: (commandId: GrowthCommandId, trigger?: "manual" | "automation" | "recommendation") => Promise<void>;
  undo: (commandId: GrowthCommandId) => Promise<void>;
  dismissAction: (actionId: string) => void;
  markNotificationRead: (id: string) => void;
  toggleNotificationPin: (id: string) => void;
  dismissNotification: (id: string) => void;
  archiveNotification: (id: string) => void;
  markAllNotificationsRead: (ids: string[]) => void;
} {
  const { events, growthContext } = useGrowth();
  const campaignId = options.activeCampaignId ?? options.model.scope.campaign?.id ?? "campaign";
  const workspaceId = growthContext.workspaceId;
  const accountKey = growthContext.actorId;
  const hasScope = Boolean(accountKey && workspaceId && growthContext.campaignId
    && growthContext.campaignId === campaignId && options.model.scope.campaign?.id === campaignId);
  const persistence = useMemo(() => hasScope ? createSupabaseActCommandPersistence() : undefined, [hasScope]);
  // Without a verified principal the store exists only for this mounted view.
  const transientKey = useMemo(() => hasScope ? undefined : crypto.randomUUID(), [hasScope]);
  const [store, setStore] = usePersistentState<GrowthExecutionStore>(
    createExecutionStoreKey(campaignId, hasScope ? accountKey : transientKey, workspaceId),
    createEmptyExecutionStore(),
    hasScope ? "local" : "memory"
  );

  const normalizedStore = useMemo(() => normalizeExecutionStore(store), [store]);
  const configuration = useMemo(
    () => normalizeCampaignGrowthConfiguration(options.model.scope.campaign),
    [options.model.scope.campaign]
  );

  const buildEnv = useCallback((): GrowthCommandEnvironment => createCommandEnvironment({
    workspaceId,
    campaignId,
    model: options.model,
    runtime: options.runtime,
    configuration,
    store: normalizedStore,
    persistence
  }), [campaignId, configuration, normalizedStore, options.model, options.runtime, persistence, workspaceId]);

  useEffect(() => {
    const env = buildEnv();
    const withProgress = updateMissionAndChallengeProgress(env);
    if (JSON.stringify(withProgress) !== JSON.stringify(normalizedStore)) {
      setStore(withProgress);
    }
  }, [buildEnv, normalizedStore, setStore]);

  useEffect(() => {
    const env = buildEnv();
    const automations = runAutomations(env);
    if (automations.length === 0) return;
    automations.forEach(async (item) => {
      const result = await executeGrowthCommand({
        commandId: item.commandId,
        context: {
          campaignId,
          actor: growthContext.actorId ?? "automation",
          trigger: "automation",
          dedupeKey: item.dedupeKey,
          metadata: {
            reason: item.reason
          }
        },
        env,
        publishIntent: events.publishIntent
      });
      setStore(result.store);
    });
  }, [buildEnv, campaignId, events.publishIntent, growthContext.actorId, setStore]);

  const actionCenterModel = useMemo(
    () =>
      buildGrowthActionCenterModel({
        env: buildEnv()
      }),
    [buildEnv]
  );

  const execute = useCallback(
    async (commandId: GrowthCommandId, trigger: "manual" | "automation" | "recommendation" = "manual") => {
      const dedupeKey = `${campaignId}:${commandId}:${trigger}:${new Date().toISOString().slice(0, 16)}`;
      const env = buildEnv();
      const result = await executeGrowthCommand({
        commandId,
        context: {
          campaignId,
          actor: growthContext.actorId ?? "admin",
          trigger,
          dedupeKey
        },
        env,
        publishIntent: events.publishIntent
      });
      setStore(result.store);
    },
    [buildEnv, campaignId, events.publishIntent, growthContext.actorId, setStore]
  );

  const undo = useCallback(
    async (commandId: GrowthCommandId) => {
      const env = buildEnv();
      const result = await undoGrowthCommand({
        commandId,
        context: {
          campaignId,
          actor: growthContext.actorId ?? "admin",
          trigger: "manual",
          dedupeKey: `${campaignId}:${commandId}:undo:${new Date().toISOString().slice(0, 16)}`
        },
        env,
        publishIntent: events.publishIntent
      });
      setStore(result.store);
    },
    [buildEnv, campaignId, events.publishIntent, growthContext.actorId, setStore]
  );

  const dismissAction = useCallback(
    (actionId: string) => {
      setStore((current) => {
        const next = normalizeExecutionStore(current);
        if (next.dismissedActionIds.includes(actionId)) return next;
        return {
          ...next,
          dismissedActionIds: [actionId, ...next.dismissedActionIds]
        };
      });
    },
    [setStore]
  );

  const markNotificationRead = useCallback(
    (id: string) => {
      setStore((current) => upsertNotificationState(normalizeExecutionStore(current), id, { read: true }));
    },
    [setStore]
  );

  const toggleNotificationPin = useCallback(
    (id: string) => {
      setStore((current) => {
        const next = normalizeExecutionStore(current);
        const previous = next.notificationState[id];
        return upsertNotificationState(next, id, { pinned: !previous?.pinned });
      });
    },
    [setStore]
  );

  const dismissNotification = useCallback(
    (id: string) => {
      setStore((current) => upsertNotificationState(normalizeExecutionStore(current), id, { dismissed: true }));
    },
    [setStore]
  );

  const archiveNotification = useCallback(
    (id: string) => {
      setStore((current) => upsertNotificationState(normalizeExecutionStore(current), id, { archived: true }));
    },
    [setStore]
  );

  const markAllNotificationsRead = useCallback(
    (ids: string[]) => {
      setStore((current) => {
        let next = normalizeExecutionStore(current);
        for (const id of ids) {
          next = upsertNotificationState(next, id, { read: true });
        }
        return next;
      });
    },
    [setStore]
  );

  return {
    model: actionCenterModel,
    store: normalizedStore,
    execute,
    undo,
    dismissAction,
    markNotificationRead,
    toggleNotificationPin,
    dismissNotification,
    archiveNotification,
    markAllNotificationsRead
  };
}
