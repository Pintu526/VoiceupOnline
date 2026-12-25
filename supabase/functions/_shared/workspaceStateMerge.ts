type JsonRecord = Record<string, unknown>;

export interface WorkspaceStateMergeResult {
  state: JsonRecord;
  conflicts: string[];
}

const publicParticipationSignerFields = new Set([
  "id",
  "campaignId",
  "phone",
  "canonicalPhone",
  "otpVerified",
  "verificationMethod",
  "phoneOwnershipVerified",
  "emailOwnershipVerified",
  "source",
  "status",
  "createdAt",
  "name",
  "email",
  "whatsappNumber",
  "telegramHandle",
  "selectedAuthorityId",
  "selectedAuthorityName",
  "countryId",
  "country",
  "stateId",
  "state",
  "districtId",
  "district",
  "blockId",
  "block",
  "panchayatId",
  "panchayat",
  "wardId",
  "ward",
  "address",
  "postalCode",
  "comment",
  "languagePreference",
  "communicationPreference",
  "volunteerInterest",
  "coordinatorInterest",
  "profilePhotoPath",
  "profilePhotoUpdatedAt",
  "profileCompletion",
  "referredBy",
  "referredByPhoneOrCode",
  "referralSource",
  "referralCode",
  "draftUpdatedAt",
  "profileUpdatedAt",
  "supportSubmittedAt",
  "signedAt",
  "digitalSupportedAt",
  "consentAccepted",
  "consentTextSnapshot",
  "consentVersion",
  "consentAcceptedAt",
  "consentSource",
  "consentCampaignId",
  "consentWorkspaceId",
  "consentEvidence",
  "consents",
  "consentHistory",
  "participationSources",
  "coordinatorApplication"
  ,"locationReference"
]);

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asRecord(value: unknown): JsonRecord {
  return isRecord(value) ? value : {};
}

function asRecordArray(value: unknown): JsonRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function hasOwn(record: JsonRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function valuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length
      && left.every((value, index) => valuesEqual(value, right[index]));
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    return leftKeys.length === rightKeys.length
      && leftKeys.every((key, index) =>
        key === rightKeys[index] && valuesEqual(left[key], right[key])
      );
  }
  return false;
}

export function workspaceStatesEqual(left: unknown, right: unknown): boolean {
  return valuesEqual(left, right);
}

function fieldsEqual(left: JsonRecord, right: JsonRecord, key: string): boolean {
  const leftHasKey = hasOwn(left, key);
  const rightHasKey = hasOwn(right, key);
  return leftHasKey === rightHasKey
    && (!leftHasKey || valuesEqual(left[key], right[key]));
}

function assignField(target: JsonRecord, source: JsonRecord, key: string) {
  if (hasOwn(source, key)) target[key] = source[key];
  else delete target[key];
}

function isVerifiedLocationReference(value: unknown): boolean {
  return isRecord(value)
    && value.schemaVersion === "voiceup.location-reference/v1"
    && value.verificationState === "canonical_verified"
    && typeof value.canonicalNodeId === "string";
}

function preserveOmittedVerifiedReference(
  serverOwner: JsonRecord,
  requestedOwner: JsonRecord,
  mergedOwner: JsonRecord,
  legacyFields: readonly string[],
  field = "locationReference"
): JsonRecord {
  if (!hasOwn(requestedOwner, field) && isVerifiedLocationReference(serverOwner[field])) {
    const protectedOwner = { ...mergedOwner, [field]: serverOwner[field] };
    for (const legacyField of legacyFields) {
      if (hasOwn(serverOwner, legacyField)) protectedOwner[legacyField] = serverOwner[legacyField];
    }
    return protectedOwner;
  }
  return mergedOwner;
}

function protectWorkspaceLocationReferences(
  serverState: JsonRecord,
  requestedState: JsonRecord,
  state: JsonRecord
): void {
  const serverCampaigns = new Map(
    asRecordArray(serverState.campaigns).map((campaign) => [String(campaign.id ?? ""), campaign])
  );
  const requestedCampaigns = new Map(
    asRecordArray(requestedState.campaigns).map((campaign) => [String(campaign.id ?? ""), campaign])
  );
  if (Array.isArray(state.campaigns)) {
    state.campaigns = asRecordArray(state.campaigns).map((campaign) => {
      const id = String(campaign.id ?? "");
      // Studio validates the canonical identity but saves the submitted
      // reference verbatim. Preserve its exact validation stamp after
      // revalidation only when all other fields are identical.
      const stored = serverCampaigns.get(id)?.locationReference;
      const fresh = campaign.locationReference;
      if (hasOwn(requestedCampaigns.get(id) ?? {}, "locationReference") &&
          isRecord(stored) && isVerifiedLocationReference(stored) &&
          isRecord(stored.validation) && typeof stored.validation.validatedAt === "string" &&
          isRecord(fresh) && isRecord(fresh.validation) && typeof fresh.validation.validatedAt === "string" &&
          (stored.validation.validatorVersion === fresh.validation.validatorVersion ||
            (stored.validation.validatorVersion === "browser-claim/v1" &&
             fresh.validation.validatorVersion === "location-db-v1")) &&
          valuesEqual(stored, {
            ...fresh,
            validation: {
              ...fresh.validation,
              validatedAt: stored.validation.validatedAt,
              validatorVersion: stored.validation.validatorVersion
            }
          })) {
        return { ...campaign, locationReference: stored };
      }
      return preserveOmittedVerifiedReference(
        serverCampaigns.get(id) ?? {},
        requestedCampaigns.get(id) ?? {},
        campaign,
        ["country", "state", "district", "block", "panchayat", "location", "postalCode"]
      );
    });
  }

  const serverOrganization = asRecord(serverState.organization);
  const requestedOrganization = asRecord(requestedState.organization);
  const mergedOrganization = asRecord(state.organization);
  const serverGovernance = asRecord(serverOrganization.locationGovernance);
  const requestedGovernance = asRecord(requestedOrganization.locationGovernance);
  const mergedGovernance = asRecord(mergedOrganization.locationGovernance);
  if (!hasOwn(requestedOrganization, "locationGovernance") && isVerifiedLocationReference(serverGovernance.locationReference)) {
    state.organization = {
      ...mergedOrganization,
      locationGovernance: serverGovernance
    };
  } else if (isRecord(mergedOrganization.locationGovernance)) {
    state.organization = {
      ...mergedOrganization,
      locationGovernance: preserveOmittedVerifiedReference(
        serverGovernance,
        requestedGovernance,
        mergedGovernance,
        ["state", "district", "block", "panchayat"]
      )
    };
  }

  if (!hasOwn(requestedState, "locationOverrideReferences")
    && isRecord(serverState.locationOverrideReferences)) {
    state.locationOverrideReferences = serverState.locationOverrideReferences;
  }
}

function signerId(signer: JsonRecord): string {
  return String(signer.id ?? "");
}

function campaignId(signer: JsonRecord): string {
  return String(signer.campaignId ?? "");
}

function signerMap(signers: JsonRecord[]): Map<string, JsonRecord> {
  return new Map(
    signers
      .map((signer) => [signerId(signer), signer] as const)
      .filter(([id]) => Boolean(id))
  );
}

function isPublicParticipationSigner(signer: JsonRecord): boolean {
  return Boolean(
    signer.canonicalPhone
    || signer.draftUpdatedAt
    || signer.profileUpdatedAt
    || signer.supportSubmittedAt
    || signer.digitalSupportedAt
    || signer.consents
    || signer.consentHistory
    || signer.coordinatorApplication
  );
}

function mergeSigner(
  serverSigner: JsonRecord,
  requestedSigner: JsonRecord,
  serverBaseSigner: JsonRecord,
  clientBaseSigner: JsonRecord,
  conflicts: string[]
): JsonRecord {
  const merged: JsonRecord = {};
  const keys = new Set([
    ...Object.keys(serverBaseSigner),
    ...Object.keys(clientBaseSigner),
    ...Object.keys(serverSigner),
    ...Object.keys(requestedSigner)
  ]);
  const protectParticipation = isPublicParticipationSigner(serverSigner);
  const id = signerId(serverSigner) || signerId(requestedSigner) || "unknown";

  for (const key of keys) {
    const serverChanged = !fieldsEqual(serverSigner, serverBaseSigner, key);
    const clientChanged = !fieldsEqual(requestedSigner, clientBaseSigner, key);

    if (
      protectParticipation
      && publicParticipationSignerFields.has(key)
      && serverChanged
      && clientChanged
      && !fieldsEqual(serverSigner, requestedSigner, key)
    ) {
      conflicts.push(`signers.${id}.${key}`);
      assignField(merged, serverSigner, key);
      continue;
    }

    if (clientChanged && !serverChanged) {
      assignField(merged, requestedSigner, key);
    } else if (serverChanged && !clientChanged) {
      assignField(merged, serverSigner, key);
    } else if (clientChanged && serverChanged) {
      assignField(merged, requestedSigner, key);
    } else if (hasOwn(serverSigner, key)) {
      assignField(merged, serverSigner, key);
    } else {
      assignField(merged, requestedSigner, key);
    }
  }

  return preserveOmittedVerifiedReference(
    serverSigner,
    requestedSigner,
    merged,
    ["country", "state", "district", "block", "panchayat", "ward", "postalCode"]
  );
}

function mergeSigners(
  serverState: JsonRecord,
  requestedState: JsonRecord,
  serverBaseState: JsonRecord,
  clientBaseState: JsonRecord,
  mergedState: JsonRecord,
  conflicts: string[]
): JsonRecord[] {
  const serverSigners = asRecordArray(serverState.signers);
  const requestedSigners = asRecordArray(requestedState.signers);
  const serverBaseById = signerMap(asRecordArray(serverBaseState.signers));
  const clientBaseById = signerMap(asRecordArray(clientBaseState.signers));
  const serverById = signerMap(serverSigners);
  const requestedIds = new Set(requestedSigners.map(signerId).filter(Boolean));
  const requestedCampaignIds = new Set(
    asRecordArray(mergedState.campaigns)
      .map((campaign) => String(campaign.id ?? ""))
      .filter(Boolean)
  );

  const merged = requestedSigners.map((requestedSigner) => {
    const id = signerId(requestedSigner);
    const serverSigner = id ? serverById.get(id) : undefined;
    if (!serverSigner) return requestedSigner;
    return mergeSigner(
      serverSigner,
      requestedSigner,
      serverBaseById.get(id) ?? {},
      clientBaseById.get(id) ?? {},
      conflicts
    );
  });

  for (const serverSigner of serverSigners) {
    const id = signerId(serverSigner);
    if (id && requestedIds.has(id)) continue;

    const signerCampaignId = campaignId(serverSigner);
    const campaignStillExists = requestedCampaignIds.size === 0
      || !signerCampaignId
      || requestedCampaignIds.has(signerCampaignId);
    const wasVisibleToClient = Boolean(id && clientBaseById.has(id));

    if (
      campaignStillExists
      && (isPublicParticipationSigner(serverSigner) || !wasVisibleToClient)
    ) {
      merged.push(serverSigner);
    }
  }

  return merged;
}

function auditId(entry: JsonRecord): string {
  return String(entry.id ?? "");
}

function mergeAuditLogs(serverState: JsonRecord, requestedState: JsonRecord): JsonRecord[] {
  const merged = new Map<string, JsonRecord>();
  const anonymous: JsonRecord[] = [];

  for (const entry of [
    ...asRecordArray(serverState.auditLogs),
    ...asRecordArray(requestedState.auditLogs)
  ]) {
    const id = auditId(entry);
    if (!id) {
      anonymous.push(entry);
      continue;
    }
    const existing = merged.get(id);
    const existingIsPublicParticipation = String(existing?.action ?? "")
      .startsWith("public_participation.");
    if (!existing || !existingIsPublicParticipation) merged.set(id, entry);
  }

  return [...merged.values(), ...anonymous]
    .sort((left, right) =>
      String(right.createdAt ?? "").localeCompare(String(left.createdAt ?? ""))
    )
    .slice(0, 500);
}

export function mergeWorkspaceStateForSave(
  serverValue: unknown,
  requestedValue: unknown,
  serverBaseValue: unknown,
  clientBaseValue: unknown = serverBaseValue
): WorkspaceStateMergeResult {
  const serverState = asRecord(serverValue);
  const requestedState = asRecord(requestedValue);
  const serverBaseState = asRecord(serverBaseValue);
  const clientBaseState = asRecord(clientBaseValue);
  const state: JsonRecord = {};
  const conflicts: string[] = [];
  const keys = new Set([
    ...Object.keys(serverBaseState),
    ...Object.keys(clientBaseState),
    ...Object.keys(serverState),
    ...Object.keys(requestedState)
  ]);

  for (const key of keys) {
    if (key === "signers" || key === "auditLogs" || key === "publicParticipationIdempotency") {
      continue;
    }
    const serverChanged = !fieldsEqual(serverState, serverBaseState, key);
    const clientChanged = !fieldsEqual(requestedState, clientBaseState, key);
    if (clientChanged && !serverChanged) {
      assignField(state, requestedState, key);
    } else if (serverChanged && !clientChanged) {
      assignField(state, serverState, key);
    } else if (clientChanged && serverChanged) {
      assignField(state, requestedState, key);
    } else if (hasOwn(serverState, key)) {
      assignField(state, serverState, key);
    } else {
      assignField(state, requestedState, key);
    }
  }

  state.signers = mergeSigners(
    serverState,
    requestedState,
    serverBaseState,
    clientBaseState,
    state,
    conflicts
  );
  state.auditLogs = mergeAuditLogs(serverState, requestedState);

  if (hasOwn(serverState, "publicParticipationIdempotency")) {
    state.publicParticipationIdempotency = serverState.publicParticipationIdempotency;
  }

  protectWorkspaceLocationReferences(serverState, requestedState, state);

  return { state, conflicts: [...new Set(conflicts)].sort() };
}

export function nextWorkspaceUpdatedAt(
  currentUpdatedAt: string | null | undefined,
  now = Date.now()
): string {
  const current = Date.parse(String(currentUpdatedAt ?? ""));
  const next = Number.isFinite(current) ? Math.max(now, current + 1) : now;
  return new Date(next).toISOString();
}
