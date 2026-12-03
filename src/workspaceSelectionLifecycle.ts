export const voiceupWorkspaceSelectionStorageKey = "voiceup-customer-workspace-v1";
export const voiceupCustomerSessionWorkspaceStorageKey =
  "voiceup-customer-session-workspace-v1";
export const voiceupWorkspaceSelectionChangedEvent =
  "voiceup:workspace-selection-changed";

export interface WorkspaceSelectionLifecycleInput {
  authorizedWorkspaceId: string;
  persistedWorkspaceId: string;
  principalId: string;
  customerSessionToken: string;
  customerSessionWorkspaceId: string;
  synchronizeAuthenticatedSelection: boolean;
}

export interface WorkspaceSelectionLifecycleResolution {
  selectedWorkspaceId: string;
  customerSessionToken: string;
  workspaceIdToPersist: string;
  customerSessionWorkspaceIdToPreserve: string;
}

export function selectVerifiedVoiceupWorkspace(workspaceId: string): void {
  const normalizedWorkspaceId = workspaceId.trim();
  if (typeof window === "undefined" || !normalizedWorkspaceId) return;

  window.localStorage.setItem(
    voiceupWorkspaceSelectionStorageKey,
    normalizedWorkspaceId,
  );
  window.dispatchEvent(
    new CustomEvent(voiceupWorkspaceSelectionChangedEvent, {
      detail: { workspaceId: normalizedWorkspaceId },
    }),
  );
}

export function finalizeVerifiedWorkspaceLoad<T>(input: {
  activate: () => T;
  persistSelection: () => void;
}): T {
  const context = input.activate();
  input.persistSelection();
  return context;
}

/**
 * Reconciles browser selection only after the caller has resolved an
 * authoritative workspace. Authenticated principals never inherit a customer
 * token; customer-only sessions retain their independently bound workspace.
 */
export function resolveWorkspaceSelectionLifecycle(
  input: WorkspaceSelectionLifecycleInput
): WorkspaceSelectionLifecycleResolution {
  if (input.principalId) {
    const selectedWorkspaceId = input.synchronizeAuthenticatedSelection
      ? input.authorizedWorkspaceId
      : input.persistedWorkspaceId || input.authorizedWorkspaceId;
    return {
      selectedWorkspaceId,
      customerSessionToken: "",
      workspaceIdToPersist: input.synchronizeAuthenticatedSelection
        && input.persistedWorkspaceId !== input.authorizedWorkspaceId
        ? input.authorizedWorkspaceId
        : "",
      customerSessionWorkspaceIdToPreserve: input.synchronizeAuthenticatedSelection
        && input.customerSessionToken
        && !input.customerSessionWorkspaceId
        && input.persistedWorkspaceId
        ? input.persistedWorkspaceId
        : ""
    };
  }

  return {
    selectedWorkspaceId: input.customerSessionWorkspaceId || input.persistedWorkspaceId,
    customerSessionToken: input.customerSessionToken,
    workspaceIdToPersist: "",
    customerSessionWorkspaceIdToPreserve: ""
  };
}
