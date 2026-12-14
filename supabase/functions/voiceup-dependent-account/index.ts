import {
  corsHeaders,
  createAdminClient,
  createUserClient,
  jsonResponse
} from "../_shared/voiceup.ts";
import {
  deriveDependentProviderPassword,
  internalAliasForAccount,
  normalizeDependentChosenId,
  normalizePermanentAccountId,
  validDependentPassword
} from "./logic.ts";

const genericDenied = () => new Response(JSON.stringify({ error: "Dependent account operation unavailable." }), {
  status: 403,
  headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" }
});

async function boundedJson(req: Request): Promise<Record<string, unknown> | null> {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.length;
    if (size > 4096) { await reader.cancel(); return null; }
    chunks.push(part.value);
  }
  try {
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of chunks) { bytes.set(part, offset); offset += part.length; }
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
  if (Deno.env.get("VOICEUP_DEPENDENT_PROVISIONING_ENABLED") !== "true") return genericDenied();
  const pepper = Deno.env.get("VOICEUP_ACCOUNT_PASSWORD_PEPPER") ?? "";
  if (pepper.length < 32) return genericDenied();
  const body = await boundedJson(req);
  if (!body) return genericDenied();

  try {
    const admin = createAdminClient();
    if (body.action === "create_invitation") {
      const { data, error } = await createUserClient(req).auth.getUser();
      if (error || !data.user?.id) return genericDenied();
      const { data: invitation, error: inviteError } = await admin.rpc("voiceup_issue_dependent_invitation", {
        p_expected_auth_user_id: data.user.id
      }).abortSignal(AbortSignal.timeout(3000));
      if (inviteError || typeof invitation?.invitationToken !== "string") return genericDenied();
      return new Response(JSON.stringify(invitation), {
        status: 201,
        headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" }
      });
    }

    if (body.action !== "provision") return genericDenied();
    const invitationToken = typeof body.invitationToken === "string" ? body.invitationToken.trim() : "";
    const chosenId = normalizeDependentChosenId(body.chosenId);
    const password = body.password;
    if (!/^dep_inv_[a-f0-9]{64}$/.test(invitationToken) || !chosenId || !validDependentPassword(password)) {
      return genericDenied();
    }

    const { data: reservation, error: reserveError } = await admin.rpc("voiceup_reserve_dependent_provisioning", {
      p_invitation_token: invitationToken,
      p_chosen_id: chosenId
    }).abortSignal(AbortSignal.timeout(3000));
    const reservationId = typeof reservation?.reservationId === "string" ? reservation.reservationId : "";
    const reservationSecret = typeof reservation?.reservationSecret === "string" ? reservation.reservationSecret : "";
    const accountId = normalizePermanentAccountId(reservation?.accountId);
    const internalEmail = typeof reservation?.internalEmail === "string" ? reservation.internalEmail : "";
    if (reserveError || !reservationId || !reservationSecret || !accountId || internalEmail !== internalAliasForAccount(accountId)) {
      return genericDenied();
    }

    try {
      const providerPassword = await deriveDependentProviderPassword(accountId, password, pepper);
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: internalEmail,
        password: providerPassword,
        email_confirm: true,
        phone_confirm: false,
        app_metadata: {
          voiceup_dependent_principal: true,
          voiceup_internal_principal: true,
          voiceup_account_id: accountId,
          voiceup_dependent_reservation_id: reservationId,
          voiceup_dependent_reservation_secret: reservationSecret
        }
      });
      if (createError || !created.user?.id) throw new Error("dependent_auth_creation_failed");
      // The database trigger atomically binds the immutable Account ID and
      // consumes the reservation. No session is created before approval.
      return new Response(JSON.stringify({ status: "activation_pending", accountId, chosenId }), {
        status: 201,
        headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" }
      });
    } catch {
      // An Auth request can succeed transactionally even if its HTTP response
      // is lost. Resolve that ambiguity with the one-time reservation secret
      // before making the invitation retryable.
      const { data: completed } = await admin.rpc("voiceup_get_dependent_provisioning_result", {
        p_reservation_id: reservationId,
        p_reservation_secret: reservationSecret
      }).abortSignal(AbortSignal.timeout(3000));
      if (completed?.status === "activation_pending" && completed.accountId === accountId && completed.chosenId === chosenId) {
        return new Response(JSON.stringify({ status: "activation_pending", accountId, chosenId }), {
          status: 201,
          headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" }
        });
      }
      await admin.rpc("voiceup_cancel_dependent_provisioning", { p_reservation_id: reservationId })
        .abortSignal(AbortSignal.timeout(3000));
      return genericDenied();
    }
  } catch {
    return genericDenied();
  }
});
