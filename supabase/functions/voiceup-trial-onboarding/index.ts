import {validManifest} from "../../../src/campaignStudio/media.ts";
import {assetBucket,assetFolder,assetKey,trialAssetScope} from "../_shared/campaignAssetScope.ts";
import { resolveTrialAuthorities, trialRulesFor, trialOfficeRule } from "../../../src/campaignStudio/trialAuthorities.ts";
import { validTrialTargets, reviewSignature } from "../_shared/trialReview.ts";
import {
  corsHeaders,
  commitWorkspaceStateAtomic,
  createAdminClient,
  getUser,
  createSecureToken,
  jsonResponse,
  normalizePhone,
  parseJson,
  readWorkspace,
  sha256Hex
} from "../_shared/voiceup.ts";
import { isValidOtpIdentifier, normalizeOtpIdentifier } from "../_shared/otpProvider.ts";
import { resolveOnboardingOtpPolicy } from "../_shared/otpPolicy.ts";
import { isAuthenticatedOnboardingIdentity } from "../../../src/onboardingF03.ts";

function createId(prefix: string) {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const random = Array.from(bytes).map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${prefix}-${Date.now()}-${random}`;
}

function slugify(value: string) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64) || "voice-campaign";
}

function titleCase(value: string) {
  return String(value || "")
    .trim()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ") || "New Voiceup Campaign";
}

function addDaysIso(days: number) {
  return new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
}

function inferGoal(goalText: string) {
  const numberMatch = String(goalText || "").replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(lakhs?|lacs?|crores?|thousand|million)\b|\d{2,}/i);
  if (!numberMatch) return 100;
  const unitMultipliers: Record<string, number> = {
    lakh: 100000, lakhs: 100000,
    lac: 100000, lacs: 100000,
    crore: 10000000, crores: 10000000,
    thousand: 1000, million: 1000000
  };
  const parsed = numberMatch[2]
    ? Math.round(Number(numberMatch[1]) *
        unitMultipliers[numberMatch[2].toLowerCase()])
    : Number(numberMatch[0]);
  if (!Number.isFinite(parsed)) return 100;
  return Math.min(Math.max(parsed, 25), 1000000);
}

function inferCategory(text: string) {
  const normalized = text.toLowerCase();
  if (/cow|forest|tree|river|water|pollution|climate|animal|environment/.test(normalized)) return "Environment";
  if (/school|student|college|education|teacher/.test(normalized)) return "Education";
  if (/blood|health|hospital|doctor|medicine|clinic/.test(normalized)) return "Health";
  if (/road|bus|train|traffic|transport|metro/.test(normalized)) return "Transport";
  if (/house|housing|rent|slum|apartment/.test(normalized)) return "Housing";
  return "Civic";
}

function resolvePublicOrigin() {
  const configured = (Deno.env.get("VOICEUP_PUBLIC_ORIGIN") ?? "").trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.origin;
    } catch {
      // Fall through to an environment-safe default.
    }
  }
  return (Deno.env.get("VOICEUP_ENVIRONMENT") ?? "").trim().toLowerCase() === "production"
    ? "https://voiceup.live"
    : "http://localhost:5173";
}

function buildPublicUrl(origin: string, slug: string) {
  return `${origin.replace(/\/$/, "")}/c/${slug}`;
}

/** The offices of this trial, read from the register. The older single choice (officeId) is understood as well. */
function chosenAuthorities(payload: any, researchIsPrivate: boolean) {
  const country = String(payload.country || "India"), state = String(payload.trialState ?? ""), district = String(payload.trialDistrict ?? "");
  let chosen = resolveTrialAuthorities(country, state, district, payload.authorityChoice, new Date());
  if (chosen && payload.officeId && !payload.authorityChoice) {
    const office = trialOfficeRule(country, state, payload.officeId);
    chosen = office && { ...chosen, authorities: [office], main: office.id };
  }
  // Without the trigger that keeps research out of the public index, sources, published contacts and the next office are not stored.
  return chosen && !researchIsPrivate ? { ...chosen, later: [], parts: {}, authorities: chosen.authorities.map(({ intelligence: _private, ...rule }) => rule) } : chosen;
}

function buildState(payload: any, workspaceId: string, existingSlugs: string[], verifiedUserId: string, publicOrigin: string,
  chosen: NonNullable<ReturnType<typeof chosenAuthorities>>) {
  const campaignId = payload.campaignMedia?.length ? "cmp-trial-"+workspaceId.slice("workspace-onboarding-".length) : createId("cmp");
  const userId = verifiedUserId;
  const tenantId = createId("tenant");
  const title = String(payload.campaignName).trim();
  const baseSlug = slugify(payload.campaignName || payload.campaignGoal);
  const slugSet = new Set(existingSlugs);
  let slug = baseSlug;
  let suffix = 2;
  while (slugSet.has(slug)) {
    slug = `${baseSlug}-${suffix}`;
    suffix += 1;
  }
  const goal = payload.supporterGoal;
  const activeParticipantGoal = payload.activeParticipantGoal;
  const trialEndsAt = addDaysIso(1);
  const country = String(payload.country || "India");
  const ownerEmail = String(payload.email || "").trim();
  const organization = {
    id: tenantId,
    name: String(payload.businessName || "Voiceup campaign").trim(),
    plan: "Free Trial",
    subscriptionStatus: "Trial",
    trialEndsAt,
    monthlySignatureLimit: 100,
    monthlyScanLimit: 10,
    monthlyMessageLimit: 0,
    bonusSignatureCredits: 0,
    bonusScanCredits: 0,
    bonusMessageCredits: 0,
    customBranding: false,
    customDomain: "",
    ownerEmail,
    billingEmail: ownerEmail,
    seats: 1,
    paymentReference: "",
    billingCadence: "monthly",
    campaignDurationDays: 30,
    supporterCountEstimate: Math.min(goal, 100),
    enabledFeatureKeys: ["public_signing", "basic_reports"],
    prepaidWalletEnabled: false,
    prepaidWalletMode: "online_payment",
    signaturePriceInr: 0,
    signatureWalletBalanceInr: 0,
    signaturePinPrefix: "VUP"
  };
  const district = String(payload.trialDistrict ?? "");
  const campaign = {
    id: campaignId,
    title,
    slug,
    category: inferCategory(`${payload.campaignName} ${payload.campaignGoal}`),
    description: String(payload.campaignGoal).trim(),
    appealContent: `I support "${title}" and request the relevant authority, community leaders, and stakeholders to take timely action. ${String(payload.campaignGoal || "").trim()}`,
    authorityTargetLevel: chosen.level,
    authoritySelectionMode: "admin_enforced",
    selectedAuthorityId: chosen.main,
    ...(chosen.also.length ? { secondaryAuthorityIds: chosen.also } : {}),
    ...(chosen.cc.length ? { ccAuthorityIds: chosen.cc } : {}),
    // A state of India uses the Indian places and offices everywhere else in CampaignOS. Other countries keep the worldwide form.
    geographyMode: payload.trialState ? "india_detailed" : "global",
    campaignScope: district ? "local" : payload.trialState ? "state_province" : country === "Other" ? "global" : "national",
    country,
    donationEnabled: false,
    donationLockedBySaas: false,
    donationCaption: "Support this campaign with a voluntary contribution.",
    donationUpiId: "",
    donationQrImage: "",
    donationPaymentDetails: "",
    donationAllowOneTime: true,
    donationAllowRecurring: false,
    state: payload.trialState,
    district,
    block: "",
    panchayat: "",
    location: [district, payload.trialState, country].filter(Boolean).join(", "),
    postalCode: "",
    startDate: new Date().toISOString().slice(0, 10),
    endDate: addDaysIso(30),
    goal,
    activeParticipantGoal,
    status: "Published",
    consentText: "I consent to this organization storing my details and using them only for this campaign.",
    requiredFields: ["name", "phone"],
    requiredFieldsLockedBySaas: false,
    authorityLockedBySaas: false,
    publishingLockedBySaas: false,
    goalLockedBySaas: false,
    datesLockedBySaas: false,
    maxSignersAllowed: Math.min(goal, 100),
    maxScansAllowed: 10,
    shareUrl: buildPublicUrl(publicOrigin, slug),
    adminUrl: `${buildPublicUrl(publicOrigin, slug)}/admin`,
    adminEmail: ownerEmail,
    adminPasscode: createSecureToken("camp").slice(0, 18),
    qrLabel: "VOICEUP-GLOBAL-TRIAL",
    heroImage: "",
    ...(payload.campaignMedia?.length ? {campaignMedia:payload.campaignMedia} : {}),
    heroImagePosition: "center center",
    heroImageZoom: 120,
    campaignVideoUrl: "",
    socialShareText: `Add your voice to ${title}.`,
    thankYouMessage: `Thank you for signing ${title}. Share this campaign: {{url}}`,
    participantUpdateMessage: `{{campaign}} update: {{verified}} verified supporters have joined. Share this campaign: {{url}}`,
    signerLocationRestrictionLevel: "none"
  };
  const auditLogs = [
    {
      id: createId("audit"),
      action: "campaign.created",
      actor: ownerEmail || String(payload.mobileNumber || ""),
      campaignId,
      description: `Created public onboarding campaign "${title}"`,
      createdAt: new Date().toISOString(),
      metadata: {
        userId,
        tenantId,
        workspaceId,
        source: payload.tracking?.utmSource || "direct",
        deviceId: payload.tracking?.deviceId || ""
      }
    },
    {
      id: createId("audit"),
      action: "campaign.published",
      actor: ownerEmail || String(payload.mobileNumber || ""),
      campaignId,
      description: "Published approved trial campaign",
      createdAt: new Date().toISOString(),
      metadata: { shareUrl: campaign.shareUrl, trialEndsAt }
    }
  ];
  return {
    result: {
      campaign,
      organization,
      userId,
      tenantId,
      workspaceId,
      shareUrl: campaign.shareUrl,
      shortUrl: campaign.shareUrl,
      qrValue: campaign.shareUrl,
      trialEndsAt,
      restored: false
    },
    state: {
      campaigns: [campaign],
      signers: [],
      authorities: trialRulesFor(campaignId, chosen),
      organization,
      scanItems: [],
      locationOverrides: {},
      locationDeletions: { state: [], district: [], block: [], panchayat: [] },
      auditLogs,
      integrations: {
        razorpayKeyId: "",
        razorpayPlanReference: "",
        whatsappProvider: "Not configured",
        whatsappSenderId: "",
        smsProvider: "Not configured",
        smsSenderId: "",
        emailProvider: "Not configured",
        emailSender: "",
        storageProvider: "Supabase Storage",
        storageBucket: "voiceup-campaign-media",
        analyticsProvider: "Vercel Analytics",
        analyticsKey: ""
      },
      commercialPackages: []
    }
  };
}

async function ensureOnboardingMembership(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  caller: {
    id: string;
    email?: string | null;
    email_confirmed_at?: string | null
  }
) {
  const row = {
    workspace_id: workspaceId,
    user_id: caller.id,
    role: "workspace_admin",
    active: true
  };

  const options = {
    onConflict: "workspace_id,user_id",
    ignoreDuplicates: true
  };

  const first = await admin
    .from("voiceup_workspace_members").upsert(row, options);

  if (!first.error) return;

  if (
    first.error.code !== "23502" ||
    !/null value in column "email" of relation "voiceup_workspace_members"/i
      .test(first.error.message || "")
  ) {
    throw first.error;
  }

  const verifiedEmail = caller.email_confirmed_at
    ? String(caller.email || "").trim().toLowerCase()
    : "";

  const legacy = await admin
    .from("voiceup_workspace_members").upsert({ ...row, email: verifiedEmail }, options);

  if (legacy.error) throw legacy.error;
}

async function issueCustomerSession(
  admin: ReturnType<typeof createAdminClient>,
  workspaceId: string,
  phoneHash: string,
  campaignId: string
) {
  const token = createSecureToken("cust");
  const { error } = await admin.from("voiceup_customer_sessions").insert({
    workspace_id: workspaceId,
    token_hash: await sha256Hex(token),
    mobile_hash: phoneHash,
    role: "organization_admin",
    campaign_id: campaignId,
    expires_at: new Date(Date.now() + 30 * 86400_000).toISOString()
  });
  if (error) throw error;
  return token;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    const body = await parseJson(req);
    const reviewing = body?.action === "review";
    const payload = (reviewing ? body.reviewDraft : body?.payload) ?? {};
    const caller = await getUser(req);
    if (!caller?.id) {
      return jsonResponse({ error: "A valid onboarding session is required.", code: "onboarding_session_required" }, 401);
    }
    const admin = createAdminClient();
    const bootstrapWorkspaceId = `workspace-onboarding-${(
      await sha256Hex(`voiceup-onboarding:${caller.id}`)
    ).slice(0, 32)}`;
    const providerReadiness = {
      email: true,
      sms: Boolean((Deno.env.get("MSG91AUTHKEY") ?? "").trim() && (Deno.env.get("MSG91WIDGETID") ?? "").trim()),
      whatsapp: false
    };
    const policy = await resolveOnboardingOtpPolicy(admin, providerReadiness);
    const requestedChannel = payload?.otpChannel === "sms"
      ? "sms"
      : payload?.otpChannel === "whatsapp" ? "whatsapp" : "email";
    const channel = policy.verificationRequired
      ? requestedChannel
      : policy.operationalChannels.includes(requestedChannel) ? requestedChannel : policy.defaultChannel;
    if (policy.verificationRequired &&
      (!policy.enabledChannels.includes(channel) || !policy.operationalChannels.includes(channel))) {
      return jsonResponse({ error: "This verification channel is not permitted.", code: "otp_channel_disabled" }, 403);
    }
    const ownershipIdentifier = channel === "email"
      ? String(payload?.email ?? "")
      : String(payload?.mobileNumber ?? "");
    if (!isAuthenticatedOnboardingIdentity(caller, channel, ownershipIdentifier)) {
      return jsonResponse({
        error: "A verified account identity is required.",
        code: "onboarding_identity_required"
      }, 401);
    }

    if (!validTrialTargets(payload) || ![payload.businessName,payload.campaignName,payload.campaignGoal].every(x => typeof x === "string" && x.trim() && x.length <= 10000)) {
      return jsonResponse({error:"Check your campaign details and targets."},400);
    }
    if (payload.campaignMedia !== undefined) {
      if (!validManifest(payload.campaignMedia)) return jsonResponse({error:"Invalid attachments"},400);
      const scope=await trialAssetScope(caller.id);
      if (scope.workspaceId!==bootstrapWorkspaceId) return jsonResponse({error:"Invalid scope"},403);
      const folder=await assetFolder(scope.workspaceId,scope.campaignId);
      const {data,error}=await admin.storage.from(assetBucket).list(folder,{limit:100});
      const available=new Set(data?.map(entry=>folder+"/"+entry.name));
      for (const file of payload.campaignMedia) {
        if(error || !available.has(await assetKey(folder,file))) return jsonResponse({error:"Missing attachment"},409);
      }
    }
    const { data: researchIsPrivate, error: researchError } = await admin.rpc("voiceup_authority_research_writes_supported");
    const chosen = chosenAuthorities(payload, !researchError && researchIsPrivate === true);
    if (!chosen) return jsonResponse({error:"Office outside campaign scope."},400);
    const candidate = buildState(payload, bootstrapWorkspaceId, [], caller.id, resolvePublicOrigin(), chosen);
    const { adminUrl: _admin, adminPasscode: _pass, adminEmail: _email, id: _id, slug: _slug, shareUrl: _url, ...content } = candidate.result.campaign;
    // The campaign has a new id at every call. What is reviewed must not depend on it, so the offices' parts are signed under a fixed name.
    const revision = { authorities: trialRulesFor("reviewed", chosen), campaign: content, organization: { name: candidate.result.organization.name } };
    const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (reviewing) {
      const expires = Date.now() + 10 * 60_000;
      const signature = await reviewSignature(secret,caller.id,payload,revision,expires);
      return jsonResponse({ revision, expires, signature, principal: caller.id });
    }
    const approval = payload.approval;
    if (approval?.confirmed !== true || typeof approval.signature !== "string" ||
      await reviewSignature(secret,caller.id,payload,revision,approval.expires,approval.signature) !== true) {
      return jsonResponse({error:"Review the current campaign before publishing.",code:"review_required"},409);
    }

    let proofHash = "";
    let identityHash = "";
    if (channel === "email") {
      const normalizedEmail = (caller.email ?? "").trim().toLowerCase();
      if (!normalizedEmail || !caller.email_confirmed_at) {
        return jsonResponse({ error: "Verified email sign-in is required.", code: "email_auth_required" }, 401);
      }
      if (String(payload?.email ?? "").trim().toLowerCase() !== normalizedEmail) {
        return jsonResponse({ error: "Creator email does not match authenticated identity.", code: "email_mismatch" }, 403);
      }
      proofHash = await sha256Hex(`email:${normalizedEmail}`);
      if (policy.verificationRequired) {
        const verificationToken = String(payload?.otpVerificationToken ?? "").trim();
        if (!verificationToken) {
          return jsonResponse({ error: "Fresh email verification is required.", code: "email_verification_required" }, 403);
        }
        const { data: consumedProof, error: consumeError } = await admin.rpc(
          "voiceup_consume_onboarding_email_proof",
          {
            p_workspace_id: `onboarding:${caller.id}`,
            p_identifier_hash: await sha256Hex(`email:${normalizedEmail}`),
            p_verification_token_hash: await sha256Hex(verificationToken),
            p_auth_user_id: caller.id,
            p_auth_email_hash: await sha256Hex(normalizedEmail)
          }
        );
        if (consumeError) throw consumeError;
        if (consumedProof?.status !== "redeemed") {
          return jsonResponse({
            error: "Email verification is expired, mismatched, or already used. Request a fresh code.",
            code: "email_verification_invalid"
          }, 403);
        }
      }
    } else {
      const verificationToken = String(payload?.otpVerificationToken ?? "").trim();
      const identifier = normalizeOtpIdentifier(
        channel,
        String(payload?.mobileNumber ?? ""),
        String(payload?.country ?? "")
      );
      if (policy.verificationRequired && (!verificationToken || !isValidOtpIdentifier(channel, identifier))) {
        return jsonResponse({ error: `Fresh ${channel} verification is required.`, code: `${channel}_verification_required` }, 403);
      }
      const onboardingWorkspaceId = `onboarding:${caller.id}`;
      if (policy.verificationRequired) {
        proofHash = await sha256Hex(`${onboardingWorkspaceId}:${identifier}`);
        identityHash = await sha256Hex(`${channel}:${identifier}`);
        const { data: consumedChallengeId, error: consumeError } = await admin.rpc(
          "voiceup_consume_onboarding_otp_v2",
          {
            p_workspace_id: onboardingWorkspaceId,
            p_identifier_hash: proofHash,
            p_verification_token_hash: await sha256Hex(verificationToken),
            p_user_id: caller.id,
            p_channel: channel
          }
        );
        if (consumeError) throw consumeError;
        if (!consumedChallengeId) {
          return jsonResponse({
            error: `${channel === "sms" ? "SMS" : "WhatsApp"} verification is expired, mismatched, or already used. Request a new code.`,
            code: `${channel}_verification_invalid`
          }, 403);
        }
      } else {
        proofHash = await sha256Hex(`onboarding:${caller.id}:optional:${channel}`);
      }
    }

    const restorationWorkspaceIds = new Set<string>();
    // This deterministic, authenticated-user-derived ID makes a workspace
    // created before a later membership/session failure discoverable on retry
    // and serializes concurrent first-workspace attempts onto one row.
    restorationWorkspaceIds.add(bootstrapWorkspaceId);
    const { data: memberships, error: membershipError } = await admin
      .from("voiceup_workspace_members")
      .select("workspace_id")
      .eq("user_id", caller.id)
      .eq("role", "workspace_admin")
      .eq("active", true)
      .order("created_at", { ascending: false })
      .limit(20);
    if (membershipError) throw membershipError;
    for (const member of memberships ?? []) restorationWorkspaceIds.add(member.workspace_id);
    if (identityHash) {
      const { data: bindings, error: bindingReadError } = await admin
        .from("voiceup_otp_identity_bindings")
        .select("workspace_id")
        .eq("channel", channel)
        .eq("identifier_hash", identityHash)
        .eq("user_id", caller.id)
        .order("last_used_at", { ascending: false })
        .limit(20);
      if (bindingReadError) throw bindingReadError;
      for (const binding of bindings ?? []) restorationWorkspaceIds.add(binding.workspace_id);
    }
    for (const restorationWorkspaceId of restorationWorkspaceIds) {
      const state = await readWorkspace(admin, restorationWorkspaceId);
      if (!state?.organization || !Array.isArray(state.campaigns) || !state.campaigns[0]) continue;
      const readMembership = () => admin
        .from("voiceup_workspace_members")
        .select("role,active")
        .eq("workspace_id", restorationWorkspaceId)
        .eq("user_id", caller.id)
        .maybeSingle();
      let { data: currentMembership, error: currentMembershipError } = await readMembership();
      if (currentMembershipError) throw currentMembershipError;
      if (!currentMembership && restorationWorkspaceId === bootstrapWorkspaceId) {
        // Recover only a first workspace whose server-written creation history
        // proves this authenticated principal created its initial campaign.
        const { data: creation, error: creationError } = await admin
          .from("voiceup_campaign_configuration_history")
          .select("id")
          .eq("workspace_id", restorationWorkspaceId)
          .eq("campaign_id", state.campaigns[0].id)
          .eq("version", 1)
          .eq("change_source", "campaign_created")
          .eq("actor_user_id", caller.id)
          .maybeSingle();
        if (creationError) throw creationError;
        if (creation) {
          await ensureOnboardingMembership(admin, restorationWorkspaceId, caller);
          const refreshed = await readMembership();
          if (refreshed.error) throw refreshed.error;
          currentMembership = refreshed.data;
        }
      }
      // Never promote, reactivate or issue an administrator session to a
      // lower-privilege member merely because an OTP binding exists.
      if (currentMembership?.role !== "workspace_admin" || currentMembership.active !== true) {
        if (restorationWorkspaceId === bootstrapWorkspaceId) {
          return jsonResponse({ error: "Workspace recovery is not authorized.", code: "workspace_recovery_forbidden" }, 403);
        }
        continue;
      }
      const campaign = state.campaigns[0];
      if (identityHash) {
        const { error: identityTouchError } = await admin.from("voiceup_otp_identity_bindings").upsert({
          channel,
          identifier_hash: identityHash,
          user_id: caller.id,
          workspace_id: restorationWorkspaceId,
          verified_at: new Date().toISOString(),
          last_used_at: new Date().toISOString()
        }, { onConflict: "channel,identifier_hash,workspace_id" });
        if (identityTouchError) throw identityTouchError;
      }
      const token = await issueCustomerSession(admin, restorationWorkspaceId, proofHash, campaign.id);
      return jsonResponse({
        result: {
          campaign,
          organization: state.organization,
          userId: caller.id,
          tenantId: state.organization.id,
          workspaceId: restorationWorkspaceId,
          shareUrl: campaign.shareUrl,
          shortUrl: campaign.shareUrl,
          qrValue: campaign.shareUrl,
          trialEndsAt: state.organization.trialEndsAt,
          restored: true
        },
        state,
        customerSessionToken: token
      });
    }
    // An existing Auth identity without a membership can bootstrap its FIRST
    // workspace; no client-supplied role or workspace ID is trusted.
    const existingSlugRows = await admin
      .from("voiceup_campaign_identity_registry")
      .select("normalized_slug");
    if (existingSlugRows.error) throw existingSlugRows.error;
    const workspaceId = bootstrapWorkspaceId;
    const built = buildState(
      payload,
      workspaceId,
      (existingSlugRows.data ?? []).map((item: any) => item.normalized_slug),
      caller.id,
      resolvePublicOrigin(),
      chosen
    );
    // Keep dates identical to the authenticated review even across midnight.
    Object.assign(built.result.campaign, content);
    await commitWorkspaceStateAtomic(admin, {
      workspaceId,
      expectedUpdatedAt: null,
      baseState: {},
      nextState: built.state,
      allowCreate: true,
      actorUserId: caller.id,
      changeSource: "trial_onboarding"
    });
    await ensureOnboardingMembership(admin, workspaceId, caller);
    const { data: createdMembership, error: createdMembershipError } = await admin
      .from("voiceup_workspace_members")
      .select("role,active")
      .eq("workspace_id", workspaceId)
      .eq("user_id", caller.id)
      .maybeSingle();
    if (createdMembershipError) throw createdMembershipError;
    if (createdMembership?.role !== "workspace_admin" || createdMembership.active !== true) {
      return jsonResponse({ error: "Workspace access is not authorized.", code: "workspace_recovery_forbidden" }, 403);
    }
    if (identityHash) {
      const { error: identityBindError } = await admin.from("voiceup_otp_identity_bindings").upsert({
        channel,
        identifier_hash: identityHash,
        user_id: caller.id,
        workspace_id: workspaceId,
        verified_at: new Date().toISOString(),
        last_used_at: new Date().toISOString()
      }, { onConflict: "channel,identifier_hash,workspace_id" });
      if (identityBindError) throw identityBindError;
    }
    const token = await issueCustomerSession(admin, workspaceId, proofHash, built.result.campaign.id);

    return jsonResponse({
      ...built,
      customerSessionToken: token
    });
  } catch (error) {
    console.error("voiceup-trial-onboarding unexpected failure", error);
    return jsonResponse({ error: "Secure trial onboarding failed. Please retry.", code: "server_error" }, 500);
  }
});
