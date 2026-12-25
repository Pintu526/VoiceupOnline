// VoiceUp Engine PRACTICE payments, for Development and demonstrations. No payment company is connected, no money moves, no card is asked for.
// The caller's own sign-in decides whether the order is theirs; the pretend notice is recorded by functions that only the service role may run.
import { corsHeaders, createAdminClient, createUserClient, jsonResponse, parseJson } from "../_shared/voiceup.ts";
import { toEngineError } from "../../../src/engine/platform/commands.ts";
import { practisePayment } from "../../../src/engine/payments/practice.ts";

const rpcOf = (client: ReturnType<typeof createAdminClient>) => async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await client.rpc(name, args);
  if (error) throw error;
  return data as T;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return jsonResponse({ error: "method_not_allowed" }, 405);
  try {
    const userClient = createUserClient(req);
    const { data: auth, error: authError } = await userClient.auth.getUser();
    if (authError || !auth?.user?.id) return jsonResponse({ error: "authentication_required" }, 401);
    let body: unknown;
    try { body = await parseJson(req); } catch { return jsonResponse({ error: "invalid_request" }, 400); }
    const r = await practisePayment({ userRpc: rpcOf(userClient), serviceRpc: rpcOf(createAdminClient()) }, body);
    return jsonResponse(r.body, r.status);
  } catch (error) {
    const failure = toEngineError(error);
    if (failure.status === 500) console.error("voiceup-engine-payments internal error", error instanceof Error ? error.message : "unknown");
    return jsonResponse({ error: failure.code }, failure.status);
  }
});
