import {
  corsHeaders,
  createAdminClient,
  createUserClient,
  jsonResponse,
  parseJson
} from "../_shared/voiceup.ts";
import {
  genericEnrollmentResponse,
  normalizeEnrollmentEmail,
  normalizeEnrollmentPhone,
  parseIdentifierLinkRequest,
  validateEnrollmentRequest
} from "./logic.ts";

function hasFreshOtp(req: Request, userId: string): boolean {
  // The caller has validated this exact bearer with Auth getUser.
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const segments = token.split(".");
  if (segments.length !== 3) return false;
  try {
    const encoded = segments[1].replace(/-/g, "+").replace(/_/g, "/");
    const claims = JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=")));
    const now = Math.floor(Date.now() / 1000);
    return claims.sub === userId && Array.isArray(claims.amr) &&
      claims.amr.some((entry: { method?: string; timestamp?: number }) =>
        entry?.method === "otp" && typeof entry.timestamp === "number" &&
        Number.isFinite(entry.timestamp) && entry.timestamp <= now && now - entry.timestamp <= 300);
  } catch {
    return false;
  }
}

function isDependentPrincipal(user: { email?: string; app_metadata?: Record<string, unknown> } | null | undefined): boolean {
  return Boolean(user?.app_metadata?.voiceup_dependent_principal === true ||
    user?.app_metadata?.voiceup_internal_principal === true ||
    /@cp1-auth\.internal\.invalid$/i.test(user?.email?.trim() ?? ""));
}

async function updateProviderUser(req: Request, changes: Record<string, string>): Promise<string | null> {
  const url = Deno.env.get("SUPABASE_URL");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
  if (!url || !anonKey) throw new Error("Auth unavailable");
  const response = await fetch(new URL("/auth/v1/user", url).href, {
    method: "PUT",
    headers: { Authorization: req.headers.get("Authorization") ?? "", apikey: anonKey, "Content-Type": "application/json" },
    body: JSON.stringify(changes),
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) return null;
  const updated = await response.json();
  return typeof updated.id === "string" ? updated.id : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const body = await parseJson(req);

  if (body?.action === "request_existing_account_code") {
    const kind = typeof body.identifier === "string" && body.identifier.includes("@") ? "email" : "phone";
    const identifier = kind === "email" ? normalizeEnrollmentEmail(body.identifier) : normalizeEnrollmentPhone(body.identifier);
    if (!identifier || (kind === "email" && /@cp1-auth\.internal\.invalid$/i.test(identifier))) {
      return jsonResponse({ accepted: true }, 202);
    }
    let redirectTo: string | undefined;
    if (kind === "email" && typeof body.redirectTo === "string") {
      try {
        const url = new URL(body.redirectTo);
        const validPath = body.recovery === true ? "/supporter-reset-password.html" : "/supporter-email-confirmed.html";
        if (url.origin === req.headers.get("Origin") && url.pathname === validPath && !url.username && !url.password) {
          redirectTo = url.href;
        }
      } catch { /* Auth uses its configured default when the redirect is unavailable. */ }
    }
    try {
      const auth = createUserClient(req).auth;
      if (kind === "phone") {
        await auth.signInWithOtp({ phone: identifier, options: { channel: "sms", shouldCreateUser: false } });
      } else if (body.recovery === true) {
        await auth.resetPasswordForEmail(identifier, { redirectTo });
      } else {
        await auth.signInWithOtp({ email: identifier, options: { emailRedirectTo: redirectTo, shouldCreateUser: false } });
      }
    } catch {
      // Public responses do not distinguish a missing account or failed delivery.
    }
    return jsonResponse({ accepted: true }, 202);
  }

  if (body?.action === "complete_account_recovery") {
    try {
      const link = parseIdentifierLinkRequest(body);
      const password = typeof body.password === "string" ? body.password : "";
      if (!link || password.length < 12 || password.length > 128) return jsonResponse({ error: "Invalid recovery request." }, 400);
      const { data: current, error } = await createUserClient(req).auth.getUser();
      const user = current.user;
      const normalizer = link.kind === "email" ? normalizeEnrollmentEmail : normalizeEnrollmentPhone;
      const confirmed = link.kind === "email" ? user?.email_confirmed_at : user?.phone_confirmed_at;
      if (error || !user || isDependentPrincipal(user) || user.id !== link.expectedAuthUserId || !confirmed ||
          normalizer(user[link.kind]) !== link.value || !hasFreshOtp(req, user.id)) {
        return jsonResponse({ error: "Fresh verification required." }, 401);
      }
      if (await updateProviderUser(req, { password }) !== user.id) return jsonResponse({ error: "Password update failed." }, 409);
      return jsonResponse({ status: "password_updated" });
    } catch {
      return jsonResponse({ error: "Password update unavailable." }, 503);
    }
  }

  if (body?.action === "begin_identifier_link" || body?.action === "verify_identifier_link") {
    try {
      const link = parseIdentifierLinkRequest(body);
      if (!link) return jsonResponse({ error: "Check the login ID." }, 400);
      const auth = createUserClient(req).auth;
      const { data: current, error: currentError } = await auth.getUser();
      const user = current.user;
      if (currentError || !user || isDependentPrincipal(user) || user.id !== link.expectedAuthUserId ||
          !(user.email_confirmed_at || user.phone_confirmed_at)) {
        return jsonResponse({ error: "Authentication required." }, 401);
      }
      const normalize = link.kind === "email" ? normalizeEnrollmentEmail : normalizeEnrollmentPhone;
      const existing = normalize(user[link.kind]);
      const confirmed = link.kind === "email" ? user.email_confirmed_at : user.phone_confirmed_at;
      const replacing = Boolean(existing && existing !== link.value);
      if (replacing && (body.replaceExisting !== true || !confirmed)) {
        return jsonResponse({ error: "Login ID cannot be changed." }, 409);
      }
      if (body.action === "begin_identifier_link") {
        if (existing === link.value && confirmed) return jsonResponse({ status: "already_verified" });
        if (replacing && !hasFreshOtp(req, user.id)) return jsonResponse({ error: "Fresh verification required." }, 401);
        if (await updateProviderUser(req, { [link.kind]: link.value }) !== link.expectedAuthUserId) {
          return jsonResponse({ error: "Login ID cannot be linked." }, 409);
        }
        return jsonResponse({ status: "verification_required" });
      }
      const code = typeof body.code === "string" ? body.code.trim() : "";
      if (!/^\d{6,10}$/.test(code)) return jsonResponse({ error: "Invalid verification code." }, 400);
      if (existing === link.value && confirmed) return jsonResponse({ status: "verified" });
      const { data: pending, error: pendingError } = await createAdminClient().rpc("voiceup_has_pending_identifier_change", {
        p_auth_user_id: user.id, p_kind: link.kind, p_value: link.value
      });
      if (pendingError || pending !== true) return jsonResponse({ error: "Login ID verification failed." }, 409);
      const currentEmailCode = body.currentEmailCode === true && replacing && link.kind === "email";
      const { data: verified, error: verifyError } = await auth.verifyOtp(link.kind === "email"
        ? { email: currentEmailCode ? existing! : link.value, token: code, type: "email_change" }
        : { phone: link.value, token: code, type: "phone_change" });
      const { data: after, error: afterError } = await createUserClient(req).auth.getUser();
      if (!verifyError && !afterError && after.user?.id === user.id && replacing && link.kind === "email" &&
          (!verified.user || verified.user.id === user.id) &&
          !currentEmailCode && normalize(after.user.email) === existing) {
        return jsonResponse({ status: "current_email_code_required" });
      }
      if (verifyError || afterError || (verified.user && verified.user.id !== user.id) || !after.user || after.user.id !== user.id ||
          normalize(after.user[link.kind]) !== link.value ||
          !(link.kind === "email" ? after.user.email_confirmed_at : after.user.phone_confirmed_at)) {
        return jsonResponse({ error: "Login ID verification failed." }, 409);
      }
      return jsonResponse({ status: "verified" });
    } catch {
      return jsonResponse({ error: "Login ID verification unavailable." }, 503);
    }
  }

  if (
    body?.action === "finalize_enrollment_password" ||
    body?.action === "get_enrollment_status"
  ) {
    try {
      const password = typeof body.password === "string" ? body.password : "";
      if (
        body.action === "finalize_enrollment_password" &&
        (password.length < 12 || password.length > 128)
      ) {
        return jsonResponse({ error: "Invalid password." }, 400);
      }

      const auth = createUserClient(req).auth;
      const { data: verified, error: verifyError } = await auth.getUser();

      if (verifyError || !verified.user?.id || isDependentPrincipal(verified.user) || typeof body.expectedAuthUserId !== "string" || verified.user.id !== body.expectedAuthUserId) {
        return jsonResponse({ error: "Authentication required." }, 401);
      }

      const admin = createAdminClient();
      const { data: current, error: lookupError } =
        await admin.auth.admin.getUserById(verified.user.id);

      const user = current.user;

      if (lookupError || !user ||
          !(user.email_confirmed_at || user.phone_confirmed_at)) {
        return jsonResponse({ error: "Enrollment unavailable." }, 409);
      }

      if (!hasFreshOtp(req, user.id)) {
        return jsonResponse({ error: "Fresh verification required." }, 401);
      }

      // Existing verified accounts retain their original password.
      // This distinction is disclosed only after fresh authentication.
      if (user.app_metadata?.voiceup_enrollment_pending !== true) {
        return jsonResponse({
          status: "existing_account_authenticated"
        }, 200);
      }

      if (body.action === "get_enrollment_status") {
        return jsonResponse({
          status: "password_required"
        }, 200);
      }

      const { data: attempt, error: reservationError } =
        await admin.rpc("voiceup_begin_password_finalization", {
          p_auth_user_id: user.id
        });

      if (reservationError || typeof attempt !== "string" || !attempt) {
        return jsonResponse({
          error: "Password activation unavailable."
        }, 409);
      }

      const { error: updateError } =
        await admin.auth.admin.updateUserById(user.id, {
          password,
          app_metadata: {
            ...user.app_metadata,
            voiceup_enrollment_pending: false,
            voiceup_enrollment_attempt: attempt
          }
        });

      if (updateError) {
        return jsonResponse({ error: "Password activation unavailable." }, 409);
      }

      return jsonResponse({ status: "password_activated" }, 200);
    } catch {
      return jsonResponse({ error: "Enrollment unavailable." }, 503);
    }
  }

  const validation = validateEnrollmentRequest(body);
  if (!validation.valid) {
    return jsonResponse({ error: "Check the account enrollment details.", code: "invalid_request" }, 400);
  }
  const enrollment = validation.request;
  const generic = genericEnrollmentResponse(enrollment.activationChannels);

  try {
    const admin = createAdminClient();
    const primaryChannel = enrollment.activationChannels[0];
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      ...(primaryChannel === "email" ? { email: enrollment.email! } : { phone: enrollment.phone! }),
      app_metadata: {
        voiceup_enrollment_pending: true
      },
      password: `${crypto.randomUUID()}${crypto.randomUUID()}Aa1!`,
      email_confirm: false,
      phone_confirm: false,
      user_metadata: {
        full_name: enrollment.fullName
      }
    });

    // Never bind caller-supplied participation context before authentication.
    // Binding must be performed by the authenticated ownership-checked flow.
    if (createError || !created.user?.id) {
      // Never modify an existing account during public enrollment.
      // An existing identifier may request a fresh provider-managed OTP.
      // Password finalization requires a separate authenticated operation.
      console.info("universal identity enrollment continuing with OTP");
    }

    // Supabase Auth owns activation credentials. These OTPs expire according to
    // Auth policy and no password is ever returned, logged, or stored by VoiceUp.
    const auth = createUserClient(req).auth;
    const deliveryResults = await Promise.allSettled([primaryChannel].map((channel) =>
      channel === "email" && enrollment.email
        ? auth.signInWithOtp({
            email: enrollment.email,
            options: { shouldCreateUser: false }
          })
        : channel === "sms" && enrollment.phone
          ? auth.signInWithOtp({
              phone: enrollment.phone,
              options: { channel: "sms", shouldCreateUser: false }
            })
          : Promise.resolve()
    ));
    deliveryResults.forEach((result, index) => {
      const failed = result.status === "rejected" ||
        (result.status === "fulfilled" &&
          Boolean(result.value?.error));
      if (failed) {
        console.warn("universal identity activation delivery failed", {
          channel: primaryChannel
        });
      }
    });
    return jsonResponse(generic, 202);
  } catch (error) {
    console.error("universal identity enrollment unavailable", {
      name: error instanceof Error ? error.name : "unknown"
    });
    // Operational failures are also generic; details never expose account state.
    return jsonResponse(generic, 202);
  }
});
