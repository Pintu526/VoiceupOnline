// VoiceUp Engine write commands that need the shared kernel: application creation, draft save, version publication,
// registry release registration and certification. The caller's JWT identifies the actor; the database functions
// re-check every authorization for that actor and are executable only by service_role.
import { corsHeaders, createAdminClient, createUserClient, jsonResponse, parseJson } from "../_shared/voiceup.ts";
import { dispatchCommand, EngineError, toEngineError, type EngineRpc } from "../../../src/engine/platform/commands.ts";

function rpcOf(client: ReturnType<typeof createAdminClient>): EngineRpc {
  return async (name, args) => {
    const { data, error } = await client.rpc(name, args);
    if (error) throw error;
    return data;
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  try {
    const userClient = createUserClient(req);
    const { data: auth, error: authError } = await userClient.auth.getUser();
    if (authError || !auth?.user?.id) throw new EngineError(401, "authentication_required");
    let body: unknown;
    try { body = await parseJson(req); } catch { throw new EngineError(400, "invalid_request"); }
    // Allowlisted action and per-command input validation happen before any database call (ENG-IR-003).
    const ctx = { actor: auth.user.id, serviceRpc: rpcOf(createAdminClient()), userRpc: rpcOf(userClient) };
    const result = await dispatchCommand(ctx, body);
    return jsonResponse({ ok: true, result });
  } catch (error) {
    const failure = toEngineError(error);
    if (failure.status === 500) console.error("voiceup-engine internal error", error instanceof Error ? error.message : "unknown");
    return jsonResponse({ ok: false, error: failure.code, detail: failure.detail, issues: failure.issues }, failure.status);
  }
});
