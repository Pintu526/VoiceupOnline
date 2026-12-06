import {
  corsHeaders,
  createAdminClient,
  createUserClient,
  jsonResponse,
  parseJson
} from "../_shared/voiceup.ts";
import {
  genericEnrollmentResponse,
  validateEnrollmentRequest
} from "./logic.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const validation = validateEnrollmentRequest(await parseJson(req));
  if (!validation.valid) {
    return jsonResponse({ error: "Check the account enrollment details.", code: "invalid_request" }, 400);
  }
  const enrollment = validation.request;
  const generic = genericEnrollmentResponse(enrollment.activationChannels);

  try {
    const admin = createAdminClient();
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      ...(enrollment.email ? { email: enrollment.email } : {}),
      ...(enrollment.phone ? { phone: enrollment.phone } : {}),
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
      return jsonResponse(generic, 202);
    }

    // Supabase Auth owns activation credentials. These OTPs expire according to
    // Auth policy and no password is ever returned, logged, or stored by VoiceUp.
    const auth = createUserClient(req).auth;
    await Promise.allSettled(enrollment.activationChannels.map((channel) =>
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
    return jsonResponse(generic, 202);
  } catch (error) {
    console.error("universal identity enrollment unavailable", {
      name: error instanceof Error ? error.name : "unknown"
    });
    // Operational failures are also generic; details never expose account state.
    return jsonResponse(generic, 202);
  }
});
