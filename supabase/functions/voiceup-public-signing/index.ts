import {
  corsHeaders,
  createAdminClient,
  jsonResponse,
  sha256Hex
} from "../_shared/voiceup.ts";
import {
  buildCanonicalSubmitSupportConsents,
  CONSENT_REQUIRED_CODE,
  duplicateSubmissionError,
  hasBase64Image,
  hasSubmittedSigner,
  hasUnsupportedSignerFields,
  isDirectParticipationPolicy,
  isPublicParticipationAction,
  profileFromSigner,
  validateProfileFields,
  validateSignerAuthoritySelection
} from "./logic.ts";
import {
  getElectoralDatasetForState,
  resolveConstituenciesForLocation,
  resolveElectoralDistrictName,
  extractCanonicalPlaceFromLocationReference
} from "../_shared/electoralAuthority.ts";
import { canonicalPublicSigningPhone } from "./phone.ts";
import { fetchCanonicalPublishedCampaignBySlug } from "../_shared/publicCampaignIndex.ts";
import { normalizePublicCampaignSlug } from "../_shared/publicCampaignSlug.ts";
import {
  prepareWorkspaceLocationReference,
  WorkspaceLocationReferenceError
} from "../_shared/workspaceLocationReferences.ts";

const MAX_PUBLIC_BODY_BYTES = 64 * 1024;

function createId(prefix: string) {
  return `${prefix}-${crypto.randomUUID()}`;
}

function publicError(code: string) {
  const errors: Record<string, { status: number; message: string }> = {
    unsupported_action: { status: 400, message: "This participation action is not supported." },
    invalid_payload: { status: 400, message: "Check the submitted participation details." },
    payload_too_large: { status: 413, message: "The participation request is too large." },
    protected_patch_field: { status: 400, message: "Protected campaign data cannot be changed here." },
    unsupported_profile_field: { status: 400, message: "One or more profile fields cannot be updated." },
    unsupported_consent_field: { status: 400, message: "One or more consent fields cannot be updated." },
    unsupported_application_field: { status: 400, message: "One or more application fields cannot be updated." },
    coordinator_authority_protected: { status: 403, message: "Coordinator approval can only be changed by an authorized manager." },
    base64_not_allowed: { status: 400, message: "Upload the image separately instead of embedding it in the profile." },
    invalid_phone: { status: 400, message: "Enter a valid phone number." },
    invalid_email: { status: 400, message: "Enter a valid email address." },
    invalid_idempotency_key: { status: 400, message: "Refresh the page and retry this action." },
    invalid_referral: { status: 400, message: "Enter a valid existing supporter mobile number or referral code." },
    self_referral: { status: 400, message: "You cannot refer yourself." },
    otp_verification_required: { status: 401, message: "Complete verification with a fresh code before continuing." },
    screen_verification_submit_required: { status: 401, message: "Complete a new campaign support submission before continuing." },
    screen_verification_already_consumed: { status: 409, message: "This verification was already used. Start a new signing journey." },
    campaign_unavailable: { status: 404, message: "Campaign is not available for participation." },
    supporter_not_found: { status: 404, message: "No verified supporter profile was found." },
    idempotency_conflict: { status: 409, message: "This request key was already used for another action." },
    consent_required: { status: 400, message: "Campaign-support consent is required before submitting." },
    required_fields_missing: { status: 400, message: "Complete all required campaign fields before submitting." },
    campaign_limit_reached: { status: 402, message: "This campaign has reached its supporter limit." },
    monthly_limit_reached: { status: 402, message: "This campaign owner has reached the monthly supporter limit." },
    invalid_consent: { status: 400, message: "Consent evidence is incomplete." },
    invalid_authority_recipient: { status: 400, message: "The selected authority recipient is not valid for your constituency." },
    authority_selection_required: { status: 400, message: "Select your Assembly constituency before submitting." },
    authority_configuration_incomplete: { status: 422, message: "This campaign has not configured the verified MLA for your constituency. Contact the campaign administrator." },
    location_required_for_authority: { status: 422, message: "Enter a recognized district and block so your appeal can be addressed to the right MLA." },
    location_authority_mismatch: { status: 422, message: "Your verified location does not match the district or block entered. Reselect your location and retry." },
    invalid_geography: { status: 400, message: "Structured geography is incomplete or invalid." },
    invalid_location_reference: { status: 422, message: "The location could not be verified. Reselect it or keep it unverified." },
    invalid_request_payload: { status: 400, message: "Check the application details and retry." },
    unsupported_request_field: { status: 400, message: "One or more application fields cannot be submitted." },
    invalid_request_type: { status: 400, message: "Choose a supported application type." },
    invalid_requested_role: { status: 400, message: "The requested role does not match this application." },
    invalid_coordinator_level: { status: 400, message: "Choose a valid coordinator level." },
    invalid_minimum_level: { status: 400, message: "Choose a valid minimum service level." },
    incomplete_request_geography: { status: 400, message: "Complete the required geographic area for this level." },
    request_consent_required: { status: 400, message: "Consent is required to submit this application." },
    support_completion_required: { status: 400, message: "Complete campaign support before applying." },
    active_participation_request_exists: { status: 409, message: "An active application of this type already exists." },
    invalid_photo_reference: { status: 400, message: "Private photo reference is invalid." },
    coordinator_consent_required: { status: 400, message: "Coordinator contact consent is required to apply." },
    active_coordinator_application_exists: { status: 409, message: "An active coordinator application already exists." },
    coordinator_application_not_found: { status: 404, message: "No coordinator application was found." },
    busy: { status: 503, message: "Participation is busy. Please retry safely." }
  };
  return duplicateSubmissionError(code) ?? errors[code] ?? { status: 500, message: "Participation could not be completed. Please retry." };
}

async function preparePublicLocationReference(admin: any, candidate: unknown) {
  return prepareWorkspaceLocationReference(candidate, {
    async validateCanonical(value) {
      const { data, error } = await admin.rpc(
        "voiceup_validate_persisted_location_reference_v1",
        { candidate: value }
      );
      if (error || !data) throw new WorkspaceLocationReferenceError("invalid_workspace_location_reference");
      return data as Record<string, unknown>;
    },
    async validateShape(value) {
      const { data, error } = await admin.rpc(
        "voiceup_is_persisted_location_reference_v1_shape",
        { candidate: value }
      );
      return !error && data === true;
    }
  }, { allowObservation: true });
}

function rpcErrorCode(error: unknown): string {
  const message = typeof error === "object" && error && "message" in error
    ? String((error as { message?: string }).message ?? "")
    : "";
  const matched = message.match(/voiceup:([a-z_]+)/);
  return matched?.[1] ?? "server_error";
}

async function parseBoundedJson(req: Request) {
  const declaredSize = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredSize) && declaredSize > MAX_PUBLIC_BODY_BYTES) {
    throw new Response("payload_too_large", { status: 413 });
  }
  const text = await req.text();
  if (new TextEncoder().encode(text).byteLength > MAX_PUBLIC_BODY_BYTES) {
    throw new Response("payload_too_large", { status: 413 });
  }
  try {
    const value = JSON.parse(text || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error("invalid");
    }
    return value as Record<string, any>;
  } catch {
    throw new Response("invalid_payload", { status: 400 });
  }
}

function hasValidActionEnvelope(body: Record<string, any>, action: string) {
  const protectedFields = [
    "workspace", "workspaceData", "campaigns", "signers", "auditLogs",
    "organization", "authorities", "scanItems", "coordinators"
  ];
  if (protectedFields.some((key) => key in body)) return false;
  if (
    action === "read_participation_requests"
    && (
      body.payload !== undefined
      || ["requestId", "supporterId", "requesterSupporterId"].some((key) => key in body)
    )
  ) {
    return false;
  }
  if (body.payload !== undefined) {
    if (!body.payload || typeof body.payload !== "object" || Array.isArray(body.payload)) return false;
    if (Object.keys(body.payload).some((key) =>
      !["profile", "consents", "application", "request", "baseUpdatedAt", "idempotencyKey"].includes(key)
    )) return false;
  }
  const consents = body.payload?.consents ?? body.consents;
  if (consents !== undefined && (!consents || typeof consents !== "object" || Array.isArray(consents))) return false;
  const application = body.payload?.application ?? body.application;
  if (application !== undefined && (!application || typeof application !== "object" || Array.isArray(application))) {
    return false;
  }
  if (action === "record_consents" && (!consents || Object.keys(consents).length === 0)) return false;
  if (action === "submit_coordinator_application" && (!application || Object.keys(application).length === 0)) {
    return false;
  }
  const participationRequest = body.payload?.request ?? body.request;
  if (
    action === "submit_participation_request"
    && (
      !participationRequest
      || typeof participationRequest !== "object"
      || Array.isArray(participationRequest)
      || Object.keys(participationRequest).length === 0
    )
  ) {
    return false;
  }
  return true;
}

function consentPayload(
  body: Record<string, any>,
  action: string,
  campaign: Record<string, any>
) {
  const supplied = body.payload?.consents ?? body.consents;
  if (action !== "submit_support") return supplied ?? {};
  const canonical = buildCanonicalSubmitSupportConsents(
    body.consent,
    String(campaign.consentText ?? ""),
    supplied,
    body.communicationConsent === true
  );
  if (!canonical.ok) {
    throw new Response(CONSENT_REQUIRED_CODE, { status: 400 });
  }
  return canonical.consents;
}

async function invokeMutation(
  admin: any,
  resolved: any,
  body: Record<string, any>,
  action: string,
  overrides: Record<string, unknown> = {}
) {
  const signer = body.signer && typeof body.signer === "object" ? body.signer : {};
  if (hasUnsupportedSignerFields(signer)) {
    const code = "unsupported_profile_field";
    const mapped = publicError(code);
    return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
  }
  const profile: Record<string, any> = {
    ...(body.payload?.profile ?? (Object.keys(signer).length ? profileFromSigner(signer) : {}))
  };
  try {
    if (Object.prototype.hasOwnProperty.call(profile, "locationReference")) {
      profile.locationReference = await preparePublicLocationReference(admin, profile.locationReference);
    }
    const application = body.payload?.application ?? body.application;
    if (application && Object.prototype.hasOwnProperty.call(application, "requestedLocationReference")) {
      application.requestedLocationReference = await preparePublicLocationReference(
        admin, application.requestedLocationReference
      );
    }
  } catch (error) {
    if (!(error instanceof WorkspaceLocationReferenceError)) throw error;
    const code = "invalid_location_reference";
    const mapped = publicError(code);
    return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
  }
  if (!validateProfileFields(profile) || hasBase64Image(body)) {
    const code = hasBase64Image(body) ? "base64_not_allowed" : "unsupported_profile_field";
    const mapped = publicError(code);
    return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
  }
  if (action === "submit_support") {
    const campaignObj = (resolved.row.campaign ?? {}) as Record<string, unknown>;
    const authList = Array.isArray(resolved.row.authorities) ? resolved.row.authorities : [];
    const hasElectoral = authList.some(
      (item: any) => item && typeof item.constituencyCode === "string" && item.constituencyCode.trim().length > 0
    );
    const canonicalPlace = extractCanonicalPlaceFromLocationReference(profile.locationReference);
    const signerState = String(campaignObj.state ?? profile.state ?? "").trim();
    const rawSignerDistrict = String(profile.district ?? "").trim();
    const rawSignerBlock = String(profile.block ?? "").trim();
    const signerDistrict = String(rawSignerDistrict || canonicalPlace.district || campaignObj.district || "").trim();
    const signerBlock = String(
      rawSignerBlock || canonicalPlace.block || (!rawSignerDistrict || rawSignerDistrict === campaignObj.district ? campaignObj.block ?? "" : "")
    ).trim();
    const dataset = hasElectoral ? getElectoralDatasetForState(signerState) : null;
    const crosswalk = hasElectoral
      ? (() => {
          const res = resolveConstituenciesForLocation({
            state: signerState,
            district: signerDistrict,
            block: signerBlock
          });
          const distRes = signerDistrict
            ? resolveConstituenciesForLocation({
                state: signerState,
                district: signerDistrict
              })
            : null;
          return {
            mode: res.mode,
            requiresExplicitSelection: res.requiresExplicitSelection,
            candidates: res.candidates,
            likely: res.likely,
            inDistrictCodes: distRes ? distRes.candidates.map((c) => c.acCode) : res.candidates.map((c) => c.acCode)
          };
        })()
      : null;
    const authorityCheck = validateSignerAuthoritySelection({
      campaign: campaignObj,
      authorities: authList,
      selectedAuthorityId: profile.selectedAuthorityId,
      locationReference: profile.locationReference,
      signerDistrict,
      signerBlock,
      canonicalizeDistrict: dataset
        ? (raw: string) => resolveElectoralDistrictName(dataset, raw)
        : undefined,
      crosswalk
    });
    if (!authorityCheck.ok) {
      const mapped = publicError(authorityCheck.code);
      return { response: jsonResponse({ error: mapped.message, code: authorityCheck.code }, mapped.status) };
    }
    profile.selectedAuthorityId = authorityCheck.selectedAuthorityId;
    profile.selectedAuthorityName = authorityCheck.selectedAuthorityName;
  }

  const phone = canonicalPublicSigningPhone(String(overrides.phone ?? body.phone ?? signer.phone ?? ""));
  const verificationToken = String(
    overrides.verificationToken
      ?? body.otpVerificationToken
      ?? signer.otpVerificationToken
      ?? ""
  ).trim();
  const idempotencyKey = String(
    overrides.idempotencyKey
      ?? body.idempotencyKey
      ?? body.payload?.idempotencyKey
      ?? ""
  ).trim();
  const directParticipation = action === "submit_support" &&
    isDirectParticipationPolicy(resolved.row.campaign ?? {});
  if (!phone || (!verificationToken && !directParticipation) || !idempotencyKey) {
    const code = !phone ? "invalid_phone" : !verificationToken ? "otp_verification_required" : "invalid_idempotency_key";
    const mapped = publicError(code);
    return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
  }

  let consents: Record<string, unknown>;
  try {
    consents = consentPayload(body, action, resolved.row.campaign ?? {});
  } catch (error) {
    if (error instanceof Response) {
      const code = await error.text();
      const mapped = publicError(code);
      return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
    }
    throw error;
  }

  const clientFingerprint = await sha256Hex([
    body.clientVersion ?? "",
    resolved.row.workspace_id,
    resolved.row.campaign_id
  ].join(":"));
  const application = body.payload?.application ?? body.application ?? {};
  const hasLocationReference = Object.prototype.hasOwnProperty.call(profile, "locationReference");
  const hasRequestedLocationReference = Object.prototype.hasOwnProperty.call(
    application, "requestedLocationReference"
  );
  const payload = {
    profile,
    consents,
    application,
    baseUpdatedAt: body.payload?.baseUpdatedAt ?? body.baseUpdatedAt ?? null
  };
  const rpcArguments = directParticipation ? {
    p_workspace_id: resolved.row.workspace_id,
    p_campaign_id: resolved.row.campaign_id,
    p_campaign_slug: resolved.row.slug,
    p_phone: phone,
    p_idempotency_key: idempotencyKey,
    p_payload: payload,
    p_server_metadata: {
      source: "public-web-edge",
      requestId: createId("req"),
      clientHash: clientFingerprint,
      verificationMethod: "direct",
      phoneOwnershipVerified: false,
      emailOwnershipVerified: false
    },
    p_has_location_reference: hasLocationReference,
    p_location_reference: hasLocationReference ? profile.locationReference : null,
    p_has_requested_location_reference: hasRequestedLocationReference,
    p_requested_location_reference: hasRequestedLocationReference
      ? application.requestedLocationReference
      : null
  } : {
    p_workspace_id: resolved.row.workspace_id,
    p_campaign_id: resolved.row.campaign_id,
    p_campaign_slug: resolved.row.slug,
    p_action: action,
    p_phone: phone,
    p_verification_token: verificationToken,
    p_idempotency_key: idempotencyKey,
    p_payload: payload,
    p_server_metadata: {
      source: "public-web-edge",
      requestId: createId("req"),
      clientHash: clientFingerprint
    },
    p_has_location_reference: hasLocationReference,
    p_location_reference: hasLocationReference ? profile.locationReference : null,
    p_has_requested_location_reference: hasRequestedLocationReference,
    p_requested_location_reference: hasRequestedLocationReference
      ? application.requestedLocationReference
      : null
  };
  const { data, error } = await (
    directParticipation
      ? admin.rpc("mutate_voiceup_public_participation_direct", rpcArguments)
      : admin.rpc("mutate_voiceup_public_participation_screen_safe", rpcArguments)
  );
  if (error) {
    console.error("voiceup-public-signing RPC failure", {
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint
    });
    const code = rpcErrorCode(error);
    const mapped = publicError(code);
    return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
  }
  if (!data?.ok) {
    const code = String(data?.code ?? "server_error");
    const mapped = publicError(code);
    return {
      response: jsonResponse(
        {
          error: code === "campaign_phone_duplicate" || code === "screen_verification_existing_supporter"
            ? mapped.message
            : data?.message || mapped.message,
          code,
          retryable: Boolean(data?.retryable)
        },
        mapped.status
      )
    };
  }
  if (directParticipation && data?.directReplay === true && data?.outcome === "screen_submission_received") {
    return { data: { ok: true, outcome: "screen_submission_received", message: "Your support has been recorded." } };
  }
  if (action === "submit_support" && !hasSubmittedSigner(data)) {
    // A receipt without a committed signer cannot be represented as success.
    // In particular, an older neutral-receipt RPC is incompatible with the
    // current explicit duplicate response contract and must fail closed.
    const mapped = publicError("server_error");
    return { response: jsonResponse({ error: mapped.message, code: "server_error" }, mapped.status) };
  }
  let responseData = data;
  if (action === "submit_support" && data?.signer?.id && !directParticipation) {
    // Issuance must fail closed across mixed Edge/database versions. A signer
    // returned by a legacy RPC can be an existing draft; phone entry and a
    // matching idempotency record alone do not prove a newly created signer.
    const { data: claimProven, error: proofError } = await admin.rpc(
      "voiceup_signing_claim_is_proven",
      {
        p_workspace_id: resolved.row.workspace_id,
        p_campaign_id: resolved.row.campaign_id,
        p_supporter_id: data.signer.id,
        p_signing_idempotency_key: idempotencyKey,
        p_verification_token: verificationToken
      }
    );
    if (!proofError && claimProven === true) {
      const { data: grant, error: grantError } = await admin.rpc(
        "voiceup_issue_supporter_account_claim_grant",
        {
          p_workspace_id: resolved.row.workspace_id,
          p_campaign_id: resolved.row.campaign_id,
          p_supporter_id: data.signer.id,
          p_signing_idempotency_key: idempotencyKey
        }
      );
      if (grantError) {
        // Account creation is optional. A grant failure must never roll back or
        // change the already-completed public signing transaction.
        console.error("supporter account claim grant issuance failed", {
          code: grantError.code
        });
      } else if (grant?.issued === true && grant?.token) {
        responseData = {
          ...responseData,
          supporterAccountClaimGrant: {
            token: grant.token,
            expiresAt: grant.expiresAt
          }
        };
      }
    }
  }
  if (action === "submit_support" && data?.signer?.id) {
    const participationReceipt = await queueParticipationReceipt(
      admin,
      resolved.row.workspace_id,
      resolved.row.campaign_id,
      data.signer.id,
      idempotencyKey
    );
    responseData = { ...responseData, participationReceipt };

    // GauPoints: durable award recovery.
    // Rewards must never invalidate an otherwise successful signature.
    try {
      const enqueueResult = await admin.rpc(
        "voiceup_gp_enqueue_awards",
        {
          p_workspace_id: resolved.row.workspace_id,
          p_campaign_id: resolved.row.campaign_id,
          p_supporter_id: data.signer.id,
          p_signing_key: idempotencyKey
        }
      );

      if (enqueueResult.error) {
        console.error("gaupoints award enqueue failed", {
          code: enqueueResult.error.code
        });
      } else {
        // Attempt immediate processing. Pending awards remain queued
        // for retry after supporter account claim or transient failure.
        const processResult = await admin.rpc(
          "voiceup_gp_process_award_queue",
          { p_limit: 50 }
        );

        if (processResult.error) {
          console.error("gaupoints award processing deferred", {
            code: processResult.error.code
          });
        }
      }
    } catch (awardError) {
      console.error("gaupoints award recovery integration failed", {
        message: awardError instanceof Error ? awardError.message : "unknown"
      });
    }
  }
  return { data: responseData };
}

async function queueParticipationReceipt(
  admin: any,
  workspaceId: string,
  campaignId: string,
  supporterId: string,
  idempotencyKey: string
): Promise<{ status: string; receiptId?: string }> {
  try {
    const { data, error } = await admin.rpc(
      "voiceup_enqueue_participation_email_receipt",
      {
        p_workspace_id: workspaceId,
        p_campaign_id: campaignId,
        p_supporter_id: supporterId,
        p_signing_idempotency_key: idempotencyKey
      }
    );

    if (error || !data || typeof data.status !== "string") {
      return { status: "queued" };
    }

    const status = data.status;
    const receiptId = typeof data.receiptId === "string"
      ? data.receiptId
      : undefined;

    if (status !== "queued" || !receiptId) {
      return { status };
    }

    const secret = Deno.env.get("VOICEUP_RECEIPT_WORKER_SECRET") ?? "";
    const projectUrl = (Deno.env.get("SUPABASE_URL") ?? "").trim().replace(/\/+$/, "");

    if (
      secret.length < 32
      || projectUrl !== "https://ravweavcfrpiykfgtmbf.supabase.co"
    ) {
      return { status: "queued", receiptId };
    }

    try {
      await fetch(`${projectUrl}/functions/v1/voiceup-participation-receipts`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secret}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ receiptId, limit: 1 }),
        signal: AbortSignal.timeout(1500)
      });
    } catch {
      return { status: "queued" };
    }

    return { status: "queued", receiptId };
  } catch {
    return { status: "queued" };
  }
}
async function authorizeParticipationRequest(
  admin: any,
  resolved: any,
  phone: string,
  verificationToken: string
) {
  const { error } = await admin.rpc("voiceup_public_verification_context", {
    p_workspace_id: resolved.row.workspace_id,
    p_campaign_id: resolved.row.campaign_id,
    p_campaign_slug: resolved.row.slug,
    p_phone: phone,
    p_verification_token: verificationToken
  });
  if (!error) return null;
  const code = rpcErrorCode(error);
  const mapped = publicError(code);
  return jsonResponse({ error: mapped.message, code }, mapped.status);
}

async function invokeParticipationRequest(
  admin: any,
  resolved: any,
  body: Record<string, any>
) {
  const phone = canonicalPublicSigningPhone(String(body.phone ?? ""));
  const verificationToken = String(body.otpVerificationToken ?? "").trim();
  const idempotencyKey = String(
    body.idempotencyKey ?? body.payload?.idempotencyKey ?? ""
  ).trim();
  if (!phone || !verificationToken || !idempotencyKey) {
    const code = !phone
      ? "invalid_phone"
      : !verificationToken
        ? "otp_verification_required"
        : "invalid_idempotency_key";
    const mapped = publicError(code);
    return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
  }
  const authorizationFailure = await authorizeParticipationRequest(
    admin, resolved, phone, verificationToken
  );
  if (authorizationFailure) return { response: authorizationFailure };

  let request = body.payload?.request ?? body.request;
  const protectedRequestFields = new Set([
    "id",
    "workspaceId",
    "applicationKey",
    "resourceType",
    "resourceId",
    "requesterSupporterId",
    "status",
    "routingMetadata",
    "escalationState",
    "submittedAt",
    "updatedAt",
    "auditMetadata"
  ]);
  if (
    !request
    || typeof request !== "object"
    || Array.isArray(request)
    || Object.keys(request).some((key) => protectedRequestFields.has(key))
    || hasBase64Image(request)
  ) {
    const code = hasBase64Image(request) ? "base64_not_allowed" : "invalid_request_payload";
    const mapped = publicError(code);
    return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
  }
  try {
    const geographicScope = request.geographicScope;
    if (geographicScope && Object.prototype.hasOwnProperty.call(geographicScope, "locationReference")) {
      request = {
        ...request,
        geographicScope: {
          ...geographicScope,
          locationReference: await preparePublicLocationReference(
            admin, geographicScope.locationReference
          )
        }
      };
    }
  } catch (error) {
    if (!(error instanceof WorkspaceLocationReferenceError)) throw error;
    const code = "invalid_location_reference";
    const mapped = publicError(code);
    return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
  }

  const clientFingerprint = await sha256Hex([
    body.clientVersion ?? "",
    resolved.row.workspace_id,
    resolved.row.campaign_id,
    "submit_participation_request"
  ].join(":"));
  const geographicScope = request.geographicScope ?? {};
  const hasLocationReference = Object.prototype.hasOwnProperty.call(
    geographicScope, "locationReference"
  );
  const { data, error } = await admin.rpc("voiceup_submit_participation_request_with_location", {
    p_workspace_id: resolved.row.workspace_id,
    p_campaign_id: resolved.row.campaign_id,
    p_campaign_slug: resolved.row.slug,
    p_phone: phone,
    p_verification_token: verificationToken,
    p_idempotency_key: idempotencyKey,
    p_request: request,
    p_server_metadata: {
      source: "public-web-edge",
      requestId: createId("req"),
      clientHash: clientFingerprint
    },
    p_has_location_reference: hasLocationReference,
    p_location_reference: hasLocationReference ? geographicScope.locationReference : null
  });
  if (error) {
    console.error("voiceup-public-signing request RPC failure", {
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint
    });
    const code = rpcErrorCode(error);
    const mapped = publicError(code);
    return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
  }
  if (!data?.ok) {
    const code = String(data?.code ?? "server_error");
    const mapped = publicError(code);
    return {
      response: jsonResponse(
        { error: data?.message || mapped.message, code, retryable: Boolean(data?.retryable) },
        mapped.status
      )
    };
  }
  return { data };
}

async function invokeParticipationRequestRead(
  admin: any,
  resolved: any,
  body: Record<string, any>
) {
  const phone = canonicalPublicSigningPhone(String(body.phone ?? ""));
  const verificationToken = String(body.otpVerificationToken ?? "").trim();
  if (!phone || !verificationToken) {
    const code = !phone ? "invalid_phone" : "otp_verification_required";
    const mapped = publicError(code);
    return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
  }
  const authorizationFailure = await authorizeParticipationRequest(
    admin, resolved, phone, verificationToken
  );
  if (authorizationFailure) return { response: authorizationFailure };

  const { data, error } = await admin.rpc("voiceup_read_own_participation_requests", {
    p_workspace_id: resolved.row.workspace_id,
    p_campaign_id: resolved.row.campaign_id,
    p_campaign_slug: resolved.row.slug,
    p_phone: phone,
    p_verification_token: verificationToken
  });
  if (error) {
    console.error("voiceup-public-signing request read RPC failure", {
      message: error.message,
      code: error.code,
      details: error.details,
      hint: error.hint
    });
    const code = rpcErrorCode(error);
    const mapped = publicError(code);
    return { response: jsonResponse({ error: mapped.message, code }, mapped.status) };
  }
  if (!data?.ok || !Array.isArray(data.requests)) {
    const code = String(data?.code ?? "server_error");
    const mapped = publicError(code);
    return {
      response: jsonResponse(
        { error: data?.message || mapped.message, code },
        mapped.status
      )
    };
  }
  return { data };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const body = await parseBoundedJson(req);
    const rawAction = String(body.action ?? "submit_support");
    const action = rawAction === "submit" ? "submit_support" : rawAction;
    const slug = String(body.slug ?? "").trim();
    if (!normalizePublicCampaignSlug(slug)) {
      return jsonResponse({ error: "Campaign identifier is invalid.", code: "invalid_payload" }, 400);
    }
    if (!hasValidActionEnvelope(body, action)) {
      return jsonResponse({ error: "Check the submitted participation details.", code: "invalid_payload" }, 400);
    }

    const admin = createAdminClient();
    const resolved = await fetchCanonicalPublishedCampaignBySlug(admin, slug);
    if (!resolved.ok) {
      return jsonResponse({ error: "Campaign is not available for participation.", code: "campaign_unavailable" }, 404);
    }

    if (rawAction === "prepare_supporter_photo") {
      const contentType = String(body.contentType ?? "").toLowerCase();
      const fileSize = Number(body.fileSize ?? 0);
      if (!["image/jpeg", "image/png", "image/webp"].includes(contentType)) {
        return jsonResponse({ error: "Choose a JPEG, PNG, or WebP photo." }, 400);
      }
      if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > 5 * 1024 * 1024) {
        return jsonResponse({ error: "Supporter photos must be 5 MB or smaller." }, 400);
      }
      const resume = await invokeMutation(
        admin,
        resolved,
        body,
        "resume_verified_supporter",
        { idempotencyKey: body.idempotencyKey }
      );
      if (resume.response) return resume.response;
      const supporterId = String(body.supporterId ?? "");
      if (!resume.data?.signer || resume.data.signer.id !== supporterId) {
        return jsonResponse({ error: "Verified supporter was not found." }, 404);
      }
      const extension = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
      const path = `${resolved.row.workspace_id}/supporters/${supporterId}/profile-${Date.now()}.${extension}`;
      const { data, error } = await admin.storage.from("campaign-private").createSignedUploadUrl(path);
      if (error || !data?.token) {
        return jsonResponse({ error: "Private photo upload could not be prepared." }, 500);
      }
      return jsonResponse({ path, token: data.token });
    }

    if (rawAction === "attach_supporter_photo") {
      const supporterId = String(body.supporterId ?? "");
      // Resolve the authorized supporter before consulting private storage.
      // A verification token for a different supporter must not become a
      // path-existence oracle. Use a separate key from the later update.
      const resume = await invokeMutation(
        admin,
        resolved,
        body,
        "resume_verified_supporter",
        { idempotencyKey: createId("photo-authorize") }
      );
      if (resume.response) return resume.response;
      if (!resume.data?.signer || resume.data.signer.id !== supporterId) {
        return jsonResponse({ error: "Verified supporter was not found." }, 404);
      }
      const path = String(body.path ?? "").trim();
      const expectedPrefix = `${resolved.row.workspace_id}/supporters/${supporterId}/`;
      if (!path.startsWith(expectedPrefix) || path.includes("..")) {
        return jsonResponse({ error: "Private photo path is invalid." }, 400);
      }
      const fileName = path.slice(expectedPrefix.length);
      const { data: storedFiles, error: storageError } = await admin.storage
        .from("campaign-private")
        .list(expectedPrefix.replace(/\/$/, ""), { search: fileName, limit: 1 });
      if (storageError || !(storedFiles ?? []).some((file: any) => file.name === fileName)) {
        return jsonResponse({ error: "Private photo upload was not found." }, 404);
      }
      body.payload = {
        profile: {
          profilePhotoPath: path,
          profilePhotoUpdatedAt: new Date().toISOString()
        }
      };
      const updated = await invokeMutation(admin, resolved, body, "update_profile");
      if (updated.response) return updated.response;
      if (updated.data?.signer?.id !== supporterId) {
        return jsonResponse({ error: "Verified supporter was not found." }, 404);
      }
      return jsonResponse({
        signer: updated.data.signer,
        profile: updated.data.profile,
        metrics: updated.data.metrics,
        message: "Private profile photo saved."
      });
    }

    if (!isPublicParticipationAction(action)) {
      return jsonResponse({ error: "This participation action is not supported.", code: "unsupported_action" }, 400);
    }

    if (action === "submit_participation_request") {
      const requestMutation = await invokeParticipationRequest(admin, resolved, body);
      if (requestMutation.response) return requestMutation.response;
      return jsonResponse(requestMutation.data);
    }

    if (action === "read_participation_requests") {
      const requestRead = await invokeParticipationRequestRead(admin, resolved, body);
      if (requestRead.response) return requestRead.response;
      return jsonResponse({ requests: requestRead.data.requests });
    }

    const mutation = await invokeMutation(admin, resolved, body, action);
    if (mutation.response) return mutation.response;
    return jsonResponse({
      ...mutation.data,
      signer: mutation.data.signer,
      message: mutation.data.message,
      metrics: mutation.data.metrics
    });
  } catch (error) {
    if (error instanceof Response) {
      const code = await error.text();
      const mapped = publicError(code);
      return jsonResponse({ error: mapped.message, code }, error.status || mapped.status);
    }
    console.error("voiceup-public-signing unexpected failure", error);
    return jsonResponse({
      error: "Participation could not be completed. Please retry.",
      code: "server_error"
    }, 500);
  }
});
