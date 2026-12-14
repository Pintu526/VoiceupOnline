  import {
    corsHeaders,
    createAdminClient,
    createSecureToken,
    createUserClient,
    getUser,
    isPlatformAdmin,
    jsonResponse,
    normalizePhone,
    parseJson,
    sha256Hex
  } from "../_shared/voiceup.ts";
  import {
    createMsg91OtpProvider,
    isInvalidOtpProviderCode,
    isValidOtpIdentifier,
    normalizeOtpIdentifier,
    OtpProviderError,
    type OtpChannel
  } from "../_shared/otpProvider.ts";
  import {
    CAMPAIGNOS_APPLICATION_KEY,
    ONBOARDING_POLICY_ID,
    resolveOnboardingOtpPolicy,
    validateOtpPolicyForSave
  } from "../_shared/otpPolicy.ts";
  import { getOtpChallengeRejection, otpIdentifiersMatch } from "../_shared/otpChallengePolicy.ts";
  import { fetchCanonicalPublishedCampaignBySlug } from "../_shared/publicCampaignIndex.ts";
  import { canonicalProviderPhone, canonicalPublicSigningPhone } from "../voiceup-public-signing/phone.ts";
  import {
    createOnboardingEmailProofIssuer,
    isAuthenticatedOnboardingIdentity,
    resolveOnboardingEmailAuthEvidence,
    resolveOnboardingProofExpiry
  } from "../../../src/onboardingF03.ts";

  const OTP_EXPIRY_MINUTES = 10;
  const OTP_MAX_SENDS = 4;
  const OTP_MAX_ATTEMPTS = 5;
  const DEV_MODE = Deno.env.get("DEV_MODE") === "true";
  // Platform-controlled, disabled-by-default. A campaign opt-in cannot override this.
  const SMS_OTP_PLATFORM_ENABLED = Deno.env.get("VOICEUP_SMS_OTP_ENABLED") === "true";
  const SHOW_GSAA_OTP = Deno.env.get("VOICEUP_SHOW_OTP") === "true";
  const SCREEN_OTP_SLUGS = new Set(["GSAA", "gau-samman-ahvaan-abhiyan"]);
  const issueOnboardingEmailProof = createOnboardingEmailProofIssuer();

  function createOtpCode() {
    const bytes = new Uint8Array(4);
    crypto.getRandomValues(bytes);
    const value = new DataView(bytes.buffer).getUint32(0);
    return String(100000 + (value % 900000));
  }

  function isValidPublicPhone(phone: string) {
    return /^[0-9]{8,15}$/.test(phone);
  }

  function getOtpProvider() {
    return createMsg91OtpProvider({
      authKey: Deno.env.get("MSG91AUTHKEY") ?? "",
      widgetId: Deno.env.get("MSG91WIDGETID") ?? ""
    });
  }

  function getProviderReadiness() {
    return {
      email: true,
      sms: Boolean((Deno.env.get("MSG91AUTHKEY") ?? "").trim() && (Deno.env.get("MSG91WIDGETID") ?? "").trim()),
      // Do not advertise WhatsApp until a provider-specific transport has
      // completed readiness verification.
      whatsapp: false
    };
  }

  function getBearerToken(req: Request): string {
    return req.headers.get("Authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() ?? "";
  }

  async function hmacSha256(value: string, key: string): Promise<string> {
    const encoder = new TextEncoder();
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      encoder.encode(key),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const signature = await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(value));
    return Array.from(new Uint8Array(signature))
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }

  Deno.serve(async (req) => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
    try {
      const body = await parseJson(req);
      const action = String(body?.action ?? "");
      const purpose = String(body?.purpose ?? "");
      const channel: OtpChannel = body?.channel === "email"
        ? "email"
        : body?.channel === "whatsapp" ? "whatsapp" : "sms";

      const providerReadiness = getProviderReadiness();

      if (purpose === "onboarding" && action === "issue_onboarding_email_proof") {
        const emailProofAdmin = createAdminClient();
        const caller = await getUser(req);
        if (!caller?.id || !isAuthenticatedOnboardingIdentity(caller, "email", caller.email ?? "")) {
          return jsonResponse({ error: "A fresh verified email session is required.", code: "email_auth_required" }, 401);
        }
        const accessToken = getBearerToken(req);
        const claimsResult = await createUserClient(req).auth.getClaims(accessToken);
        const evidence = claimsResult.data
          ? resolveOnboardingEmailAuthEvidence(claimsResult.data.claims, caller)
          : null;
        if (!accessToken || claimsResult.error || !evidence) {
          return jsonResponse({ error: "A fresh email OTP session is required.", code: "fresh_email_otp_required" }, 403);
        }
        const signingKey = Deno.env.get("SUPABASE_JWT_SECRET") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
        if (!signingKey) throw new Error("Missing onboarding proof signing configuration.");
        const normalizedEmail = evidence.email;
        const workspaceId = `onboarding:${caller.id}`;
        const identifierHash = await sha256Hex(`email:${normalizedEmail}`);
        const authEventHash = await sha256Hex(evidence.authEventKey);
        const verificationToken = `email_onboarding_${await hmacSha256(authEventHash, signingKey)}`;
        const verificationTokenHash = await sha256Hex(verificationToken);
        const expiresAt = new Date(resolveOnboardingProofExpiry(evidence.authEventDeadline)).toISOString();
        const issueResult = await issueOnboardingEmailProof(authEventHash, async () => {
          const { data, error } = await emailProofAdmin.rpc("voiceup_issue_onboarding_email_proof", {
            p_workspace_id: workspaceId,
            p_identifier_hash: identifierHash,
            p_verification_token_hash: verificationTokenHash,
            p_auth_event_key: authEventHash,
            p_auth_user_id: caller.id,
            p_auth_email_hash: await sha256Hex(normalizedEmail),
            p_expires_at: expiresAt
          });
          if (error) throw error;
          return {
            status: data?.status === "issued" || data?.status === "active"
              ? data.status
              : "invalid"
          };
        });
        if (issueResult.status === "invalid") {
          return jsonResponse({ error: "This email verification proof has already been used or expired.", code: "email_proof_invalid" }, 403);
        }
        return jsonResponse({ verificationToken });
      }

      if (purpose === "onboarding" && action === "get_policy") { const policyAdmin = createAdminClient();
        return jsonResponse(await resolveOnboardingOtpPolicy(policyAdmin, providerReadiness));
      }

      if (purpose === "onboarding" && action === "update_policy") { const policyAdmin = createAdminClient();
        const caller = await getUser(req);
        if (!caller?.id || !await isPlatformAdmin(policyAdmin, caller.id)) {
          return jsonResponse({ error: "Platform administrator authorization is required.", code: "unauthorized" }, 403);
        }
        const scope = body?.scope === "platform" ? "platform" : body?.scope === "application" ? "application" : "";
        const enabledChannels: OtpChannel[] = Array.isArray(body?.enabledChannels)
          ? [...new Set<OtpChannel>((body.enabledChannels as unknown[]).filter((value: unknown): value is OtpChannel =>
              value === "email" || value === "sms" || value === "whatsapp"))]
          : [];
        const verificationRequired = body?.verificationRequired !== false;
        const defaultChannel: OtpChannel = body?.defaultChannel === "sms"
          ? "sms"
          : body?.defaultChannel === "whatsapp" ? "whatsapp" : "email";
        if (!scope) return jsonResponse({ error: "A valid policy scope is required.", code: "invalid_scope" }, 400);
        const validationError = validateOtpPolicyForSave(
          verificationRequired,
          enabledChannels,
          defaultChannel,
          providerReadiness
        );
        if (validationError) {
          return jsonResponse({
            error: validationError === "channel_not_operational"
              ? "Every enabled channel must have a verified operational provider."
              : "Required verification must have at least one operational channel.",
            code: validationError
          }, 400);
        }
        const scopeId = scope === "platform" ? "global" : ONBOARDING_POLICY_ID;
        const { data: previous, error: previousError } = await policyAdmin
          .from("voiceup_otp_policies")
          .select("*")
          .eq("scope_type", scope)
          .eq("scope_id", scopeId)
          .eq("application_key", CAMPAIGNOS_APPLICATION_KEY)
          .maybeSingle();
        if (previousError) throw previousError;
        const nextPolicy = {
          scope_type: scope,
          scope_id: scopeId,
          application_key: CAMPAIGNOS_APPLICATION_KEY,
          verification_required: verificationRequired,
          default_channel: defaultChannel,
          email_enabled: enabledChannels.includes("email"),
          sms_enabled: enabledChannels.includes("sms"),
          whatsapp_enabled: enabledChannels.includes("whatsapp"),
          updated_by: caller.id,
          updated_at: new Date().toISOString(),
          ...(!previous ? { created_by: caller.id } : {})
        };
        const { error: saveError } = await policyAdmin.from("voiceup_otp_policies").upsert(
          nextPolicy,
          { onConflict: "scope_type,scope_id,application_key" }
        );
        if (saveError) throw saveError;
        const { error: auditError } = await policyAdmin.from("voiceup_otp_policy_audit").insert({
          actor_user_id: caller.id,
          scope_type: scope,
          scope_id: scopeId,
          application_key: CAMPAIGNOS_APPLICATION_KEY,
          action: previous ? "updated" : "created",
          previous_policy: previous,
          next_policy: nextPolicy
        });
        if (auditError) throw auditError;
        return jsonResponse(await resolveOnboardingOtpPolicy(policyAdmin, providerReadiness));
      }

      const requestedMetadata = body?.metadata && typeof body.metadata === "object" ? body.metadata : {};
      const country = typeof requestedMetadata?.country === "string" ? requestedMetadata.country : "";
      const rawIdentifier = String(body?.identifier ?? body?.phone ?? "");
      // Public signing and its transactional RPC must hash precisely the same
      // canonical string. A challenge issued with a lossy key needs a fresh
      // code because its original country-qualified identity cannot be recovered.
      const identifier = channel === "email"
        ? normalizeOtpIdentifier("email", rawIdentifier)
        : purpose === "public-signing"
        ? canonicalPublicSigningPhone(String(body?.phone ?? ""))
        : purpose === "onboarding"
          ? normalizeOtpIdentifier("sms", rawIdentifier, country)
          : purpose === "supporter-phone-claim"
            ? String(body?.phone ?? rawIdentifier).trim().slice(1)
            : normalizePhone(String(body?.phone ?? rawIdentifier));
      if (!purpose || !["public-signing", "coordinator-mobile", "onboarding", "supporter-phone-claim"].includes(purpose)) {
        return jsonResponse({ error: "Identifier and purpose are required.", code: "invalid_request" }, 400);
      }
      if (channel === "email" && purpose !== "onboarding") {
        return jsonResponse({ error: "Email OTP is not available for this purpose.", code: "invalid_channel" }, 400);
      }
      const deliveryIdentifier = purpose === "public-signing" ? identifier?.slice(1) ?? "" : identifier ?? "";
      if (!identifier || !isValidOtpIdentifier(channel, deliveryIdentifier) ||
        (channel === "sms" && purpose !== "onboarding" && purpose !== "public-signing" && !isValidPublicPhone(identifier))) {
        return jsonResponse({
          error: channel === "email" ? "Enter a valid email address." : "Enter a valid phone number.",
          code: channel === "email" ? "invalid_email" : "invalid_phone"
        }, 400);
      }

      const admin = createAdminClient();
      let workspaceId = String(body?.workspaceId ?? "default");
      let metadata = requestedMetadata;
      let canonicalPublicSlug = "";
      let canonicalCampaignId = "";
      let canonicalCampaign: Record<string, unknown> | null = null;
      if (purpose === "onboarding") {
        const caller = await getUser(req);
        if (!caller?.id || (channel === "email" && (!caller.email || !caller.email_confirmed_at))) {
          return jsonResponse({
            error: channel === "email" ? "Verified email sign-in is required." : "A valid onboarding session is required.",
            code: channel === "email" ? "email_auth_required" : "onboarding_session_required"
          }, 401);
        }
        // The browser cannot select another creator's onboarding namespace.
        workspaceId = `onboarding:${caller.id}`;
        metadata = {
          ...metadata,
          authUserId: caller.id,
          ...(caller.email ? { authEmailHash: await sha256Hex(caller.email.trim().toLowerCase()) } : {})
        };
      }
      if (purpose === "coordinator-mobile") {
        const caller = await getUser(req);
        if (!caller) {
          return jsonResponse({ error: "A valid Supabase session is required.", code: "unauthorized" }, 401);
        }
        const [platformAdmin, membershipResult] = await Promise.all([
          isPlatformAdmin(admin, caller.id),
          admin
            .from("voiceup_workspace_members")
            .select("role, active")
            .eq("workspace_id", workspaceId)
            .eq("user_id", caller.id)
            .eq("active", true)
            .maybeSingle()
        ]);
        if (membershipResult.error) throw membershipResult.error;
        const workspaceRole = membershipResult.data?.role ?? "";
        if (!platformAdmin && !["platform_owner", "workspace_admin", "campaign_admin"].includes(workspaceRole)) {
          return jsonResponse({
            error: "Coordinator mobile verification is not authorized.",
            code: "unauthorized"
          }, 403);
        }
      }
      if (purpose === "supporter-phone-claim") {
        if (!/^\+[1-9][0-9]{7,14}$/.test(String(body?.phone ?? rawIdentifier).trim())) {
          return jsonResponse({ error: "An international phone number is required.", code: "invalid_phone" }, 400);
        }
        const caller = await getUser(req);
        if (!caller?.id || !caller.email || !caller.email_confirmed_at) {
          return jsonResponse({
            error: "A verified supporter account is required.",
            code: "authentication_required"
          }, 401);
        }
        if (channel === "whatsapp" && !providerReadiness.whatsapp) {
          return jsonResponse({
            error: "WhatsApp verification is not operational.",
            code: "provider_unavailable"
          }, 503);
        }
        workspaceId = `supporter-phone-claim:${caller.id}`;
        metadata = {
          ...metadata,
          authUserId: caller.id,
          channel,
          verificationMethod: channel === "whatsapp" ? "whatsapp_otp" : "phone_otp"
        };
      }
      const publicSlug = typeof metadata?.slug === "string" ? metadata.slug : "";
      if (purpose === "public-signing") {
        const resolved = await fetchCanonicalPublishedCampaignBySlug(admin, publicSlug);
        if (!resolved.ok) {
          return jsonResponse({
            error: "Campaign is not available for verification.",
            code: "campaign_unavailable"
          }, 404);
        }
        workspaceId = resolved.row.workspace_id;
        canonicalPublicSlug = resolved.row.slug;
        canonicalCampaignId = resolved.row.campaign_id;
        canonicalCampaign = resolved.row.campaign ?? null;
      }
      // Read the setting from the server-resolved, published campaign snapshot.
      // Never trust a browser-supplied metadata flag or workspace ID.
      const smsOtpEnabled = purpose === "public-signing" &&
        canonicalCampaign?.smsOtpEnabled === true;
      const phoneHash = await sha256Hex(`${workspaceId}:${identifier}`);
      const configuredScreenOtp = canonicalCampaign?.screenOtpEnabled;
      const requestedVerificationMethod = metadata?.verificationMethod === "phone_otp"
        ? "phone_otp"
        : metadata?.verificationMethod === "screen_otp"
          ? "screen_otp"
          : null;
      const screenOtpEnabled = purpose === "public-signing" &&
        (typeof configuredScreenOtp === "boolean"
          ? configuredScreenOtp
          : SHOW_GSAA_OTP && SCREEN_OTP_SLUGS.has(canonicalPublicSlug));
      const isScreenOtp = purpose === "public-signing" &&
        screenOtpEnabled && requestedVerificationMethod !== "phone_otp";
      if (purpose === "public-signing" && requestedVerificationMethod === "screen_otp" && !screenOtpEnabled) {
        return jsonResponse({ error: "Screen verification is not enabled for this campaign.", code: "screen_otp_disabled" }, 403);
      }
      if (purpose === "public-signing" && requestedVerificationMethod === "phone_otp" && !smsOtpEnabled) {
        return jsonResponse({ error: "SMS verification is not enabled for this campaign.", code: "sms_otp_disabled" }, 403);
      }
      if (purpose === "public-signing") {
        metadata = {
          ...metadata,
          slug: canonicalPublicSlug,
          campaignId: canonicalCampaignId,
          verificationMethod: isScreenOtp ? "screen_otp" : "phone_otp",
          phoneOwnershipVerified: !isScreenOtp && !DEV_MODE
        };
      }

      // The existing screen-OTP flow is explicitly exempt. All other public
      // SMS OTP issuance fails closed unless the Campaign Admin enabled it.
      if (purpose === "public-signing" && !isScreenOtp && !smsOtpEnabled) {
        return jsonResponse({
          error: "SMS verification is not enabled for this campaign.",
          code: "sms_otp_disabled"
        }, 403);
      }

      if (purpose === "onboarding") {
        const policy = await resolveOnboardingOtpPolicy(admin, providerReadiness);
        if (policy.verificationRequired && policy.operationalChannels.length === 0) {
          return jsonResponse({ error: "No operational verification channel is configured.", code: "otp_policy_unavailable" }, 503);
        }
        if (!policy.enabledChannels.includes(channel) || !policy.operationalChannels.includes(channel)) {
          return jsonResponse({ error: "This verification channel is not available.", code: "otp_channel_disabled" }, 403);
        }
        metadata = {
          ...metadata,
          channel,
          verificationMethod: channel === "email" ? "email_otp" : channel === "whatsapp" ? "whatsapp_otp" : "phone_otp",
          phoneOwnershipVerified: false,
          emailOwnershipVerified: false,
          whatsappOwnershipVerified: false
        };
      }
      // Real SMS delivery requires both platform authorization and provider readiness.
      // Keep the pre-existing GSAA screen-OTP exception isolated to public signing.
      if (!isScreenOtp && purpose !== "onboarding" && !SMS_OTP_PLATFORM_ENABLED) {
        return jsonResponse({ error: "SMS verification is not available.", code: "sms_otp_platform_disabled" }, 403);
      }
      if (action === "send") {
        const onboardingPolicy = purpose === "onboarding"
          ? await resolveOnboardingOtpPolicy(admin, providerReadiness)
          : null;
        const expiryMinutes = onboardingPolicy?.limits.expiryMinutes ?? OTP_EXPIRY_MINUTES;
        const maxSends = onboardingPolicy?.limits.maxSends ?? OTP_MAX_SENDS;
        const expiresAt = new Date(Date.now() + expiryMinutes * 60_000).toISOString();
        const { data: reservedChallengeId, error: reserveError } = await admin.rpc(
          "voiceup_reserve_otp_challenge",
          {
            p_workspace_id: workspaceId,
            p_phone_hash: phoneHash,
            p_purpose: purpose,
            p_metadata: metadata,
            p_expires_at: expiresAt,
            p_window_seconds: expiryMinutes * 60,
            p_max_sends: maxSends
          }
        );
        if (reserveError) throw reserveError;
        if (!reservedChallengeId) {
          return jsonResponse({
            error: "Too many OTP requests. Try again later.",
            code: "otp_rate_limited"
          }, 429);
        }

        let code = "";
        let codeHash = "provider-managed";

        if (isScreenOtp) {
          // The code is intentionally returned to the same public signing screen.
          // It is still generated, expired, attempt-limited, and verified server-side.
          code = createOtpCode();
          codeHash = await sha256Hex(`${workspaceId}:${identifier}:${code}`);
        } else {
          const provider = getOtpProvider();
          const sent = await provider.send(identifier);
          metadata = {
            ...metadata,
            provider: provider.name,
            providerRequestId: sent.requestId,
            channel
          };
        }

        const { data, error } = await admin
          .from("voiceup_otp_challenges")
          .update({
            code_hash: codeHash,
            metadata
          })
          .eq("id", reservedChallengeId)
          .eq("workspace_id", workspaceId)
          .eq("phone_hash", phoneHash)
          .eq("purpose", purpose)
          .eq("code_hash", "provider-pending")
          .select("id")
          .maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("OTP challenge reservation could not be finalized.");

        return jsonResponse({
          challengeId: data.id,
          resendAfterSeconds: onboardingPolicy?.limits.resendSeconds ?? 30,
          ...(purpose === "supporter-phone-claim" ? {
            maskedPhone: identifier.length > 4 ? `${"*".repeat(identifier.length - 4)}${identifier.slice(-4)}` : identifier,
            expiresAt,
            resendAfter: new Date(Date.now() + (onboardingPolicy?.limits.resendSeconds ?? 30) * 1000).toISOString()
          } : {}),
          message: isScreenOtp ? "Enter the verification code shown below." : "Verification code sent.",
          verificationMethod: isScreenOtp ? "screen_otp" : channel === "email" ? "email_otp" : channel === "whatsapp" ? "whatsapp_otp" : "phone_otp",
          ...(isScreenOtp
            ? { otp: code }
            : {})
        });
      }

      if (action === "verify") {
        const challengeId = String(body?.challengeId ?? "");
        const code = String(body?.code ?? "").trim();
        if (!challengeId || !/^\d{4,10}$/.test(code)) {
          return jsonResponse({
            error: "Challenge and code are required.",
            code: "invalid_request"
          }, 400);
        }

        const { data: challenge, error } = await admin
          .from("voiceup_otp_challenges")
          .select("*")
          .eq("id", challengeId)
          .eq("workspace_id", workspaceId)
          .eq("phone_hash", phoneHash)
          .eq("purpose", purpose)
          .maybeSingle();
        if (error) throw error;
        if (!challenge) {
          return jsonResponse({ error: "OTP challenge not found.", code: "otp_challenge_not_found" }, 404);
        }
        if ((challenge.metadata?.channel ?? "sms") !== channel) {
          return jsonResponse({
            error: "OTP challenge does not match this verification channel.",
            code: "otp_identifier_mismatch"
          }, 403);
        }
        // An OTP challenge belongs to one canonical campaign, not merely its
        // workspace. Never redeem a code issued for another campaign.
        if (purpose === "public-signing" && (
          challenge.metadata?.campaignId !== canonicalCampaignId ||
          challenge.metadata?.slug !== canonicalPublicSlug
        )) {
          return jsonResponse({
            error: "OTP challenge does not belong to this campaign. Request a new code.",
            code: "otp_campaign_mismatch"
          }, 403);
        }
        const finalizePhoneClaim = async (providerVerified: boolean) => {
          const { data, error } = await admin.rpc("voiceup_finalize_supporter_phone_claim", {
            p_auth_user_id: challenge.metadata?.authUserId,
            p_challenge_id: challenge.id,
            p_challenge_hash: phoneHash,
            p_normalized_phone: identifier,
            p_channel: channel,
            p_expected_attempt_count: challenge.attempt_count,
            p_provider_verified: providerVerified,
            p_campaign_id: typeof challenge.metadata?.campaignId === "string" ? challenge.metadata.campaignId : null
          });
          if (error?.message === "voiceup:phone_ownership_conflict") {
            return jsonResponse({ error: "This phone cannot be claimed by this account.", code: "phone_ownership_conflict" }, 409);
          }
          if (error) throw error;
          if (!data || typeof data !== "object" || Array.isArray(data)) {
            throw new Error("Phone claim finalization returned an invalid result.");
          }
          return jsonResponse({ ...data, verified: true });
        };
        const onboardingPolicy = purpose === "onboarding"
          ? await resolveOnboardingOtpPolicy(admin, providerReadiness)
          : null;
        const maxAttempts = onboardingPolicy?.limits.maxAttempts ?? OTP_MAX_ATTEMPTS;
        const challengeRejection = getOtpChallengeRejection({
          verifiedAt: challenge.verified_at,
          expiresAt: challenge.expires_at,
          attemptCount: challenge.attempt_count
        }, maxAttempts);
        if (challengeRejection === "otp_already_used") {
          if (purpose === "supporter-phone-claim") return await finalizePhoneClaim(false);
          return jsonResponse({
            error: "OTP already used. Request a new code.",
            code: "otp_already_used"
          }, 409);
        }
        if (challengeRejection === "otp_expired") {
          return jsonResponse({ error: "OTP expired. Request a new code.", code: "otp_expired" }, 410);
        }
        if (challengeRejection === "otp_attempts_exceeded") {
          return jsonResponse({
            error: "Too many incorrect attempts. Request a fresh OTP.",
            code: "otp_attempts_exceeded"
          }, 429);
        }

        let invalidCode = false;
        if (isScreenOtp) {
          const expectedHash = await sha256Hex(`${workspaceId}:${identifier}:${code}`);
          invalidCode = expectedHash !== challenge.code_hash;
        } else {
          const providerRequestId = typeof challenge.metadata?.providerRequestId === "string"
            ? challenge.metadata.providerRequestId
            : "";
          if (challenge.metadata?.provider !== "msg91" || !providerRequestId) {
            throw new Error("OTP provider challenge is incomplete.");
          }
          try {
            const verified = await getOtpProvider().verify(providerRequestId, code);
            const matches = purpose === "public-signing"
              ? canonicalProviderPhone(verified.identifier) === identifier
              : otpIdentifiersMatch(channel, identifier, verified.identifier, country);
            if (!matches) {
              return jsonResponse({
                error: "Verified identifier does not match this challenge.",
                code: "otp_identifier_mismatch"
              }, 403);
            }
          } catch (error) {
            if (isInvalidOtpProviderCode(error)) invalidCode = true;
            else throw error;
          }
        }
        if (invalidCode) {
          const { data: attemptCount, error: attemptError } = await admin.rpc(
            "voiceup_record_otp_failure",
            {
              p_challenge_id: challenge.id,
              p_workspace_id: workspaceId,
              p_phone_hash: phoneHash,
              p_purpose: purpose,
              p_max_attempts: maxAttempts
            }
          );
          if (attemptError) throw attemptError;
          if (Number(attemptCount) >= maxAttempts) {
            return jsonResponse({
              error: "Too many incorrect attempts. Request a fresh code.",
              code: "otp_attempts_exceeded"
            }, 429);
          }
          return jsonResponse({ error: "Invalid OTP.", code: "invalid_otp" }, 401);
        }

        if (purpose === "supporter-phone-claim") return await finalizePhoneClaim(true);

        const verificationMethod = challenge.metadata?.verificationMethod === "screen_otp"
          ? "screen_otp"
          : channel === "email" ? "email_otp" : channel === "whatsapp" ? "whatsapp_otp" : "phone_otp";
        const phoneOwnershipVerified = verificationMethod === "phone_otp" &&
          !isScreenOtp;
        const emailOwnershipVerified = verificationMethod === "email_otp";
        const whatsappOwnershipVerified = verificationMethod === "whatsapp_otp";
        const verificationToken = createSecureToken("otpv");
        const verificationTokenHash = await sha256Hex(verificationToken);
        const verifiedMetadata = {
          ...(challenge.metadata ?? {}),
          verificationTokenHash,
          phoneOwnershipVerified,
          emailOwnershipVerified,
          whatsappOwnershipVerified
        };

        const { data: consumedChallenge, error: consumeError } = await admin
          .from("voiceup_otp_challenges")
          .update({
            verified_at: new Date().toISOString(),
            metadata: verifiedMetadata
          })
          .eq("id", challenge.id)
          .is("verified_at", null)
          .eq("attempt_count", challenge.attempt_count)
          .gt("expires_at", new Date().toISOString())
          .select("id")
          .maybeSingle();
        if (consumeError) throw consumeError;
        if (!consumedChallenge) {
          return jsonResponse({
            error: "Verification challenge was already used or expired. Request a new code.",
            code: "otp_already_used"
          }, 409);
        }

        return jsonResponse({
          verified: true,
          verificationToken,
          verificationMethod,
          phoneOwnershipVerified,
          emailOwnershipVerified,
          whatsappOwnershipVerified,
          message: phoneOwnershipVerified
            ? "Phone number verified."
            : emailOwnershipVerified
              ? "Email address verified. This does not grant account access."
              : whatsappOwnershipVerified
                ? "WhatsApp number verified."
              : "Signing verification complete. This does not verify ownership of the mobile number."
        });
      }

      return jsonResponse({ error: "Unsupported OTP action.", code: "unsupported_action" }, 400);
    } catch (error) {
      console.error("voiceup-otp unexpected failure", error);
      if (error instanceof OtpProviderError) {
        const unavailable = error.code === "provider_configuration_error";
        return jsonResponse({
          error: unavailable
            ? "The selected verification provider is not configured."
            : "The verification provider could not complete this request. Please retry.",
          code: error.code
        }, unavailable ? 503 : 502);
      }
      return jsonResponse({
        error: "Verification service is temporarily unavailable. Please retry.",
        code: "server_error"
      }, 500);
    }
  });
