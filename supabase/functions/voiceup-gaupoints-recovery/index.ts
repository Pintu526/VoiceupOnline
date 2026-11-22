import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const DEVELOPMENT_PROJECT_REF = "ravweavcfrpiykfgtmbf";

function respond(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

function authorized(req: Request): boolean {
  const expected = Deno.env.get("VOICEUP_GAUPOINTS_WORKER_SECRET") ?? "";
  const supplied = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ?? "";

  const left = new TextEncoder().encode(supplied);
  const right = new TextEncoder().encode(expected);

  if (right.length < 32 || left.length !== right.length) return false;

  let difference = 0;
  for (let i = 0; i < left.length; i++) {
    difference |= left[i] ^ right[i];
  }

  return difference === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return respond({ error: "method_not_allowed" }, 405);
  if (!authorized(req)) return respond({ error: "unauthorized" }, 401);

  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim().replace(/\/+$/, "");

  if (url !== `https://${DEVELOPMENT_PROJECT_REF}.supabase.co`) {
    return respond({ error: "development_project_required" }, 403);
  }

  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!key) return respond({ error: "configuration_unavailable" }, 503);

  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > 1024) {
      return respond({ error: "invalid_request" }, 400);
    }

    const body: unknown = JSON.parse(raw || "{}");
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond({ error: "invalid_request" }, 400);
    }

    const request = body as Record<string, unknown>;
    if (Object.keys(request).some((key) => key !== "limit")) {
      return respond({ error: "invalid_request" }, 400);
    }

    const limit = request.limit === undefined ? 50 : request.limit;

    if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 100) {
      return respond({ error: "invalid_limit" }, 400);
    }

    const admin = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false }
    });

    const { data, error } = await admin.rpc("voiceup_gp_process_award_queue", {
      p_limit: limit
    });

    if (error) {
      console.error("gaupoints_recovery_rpc_failed", { code: error.code });
      return respond({ error: "processing_unavailable" }, 503);
    }

    return respond({
      status: "processed",
      processed: data?.processed ?? 0,
      completed: data?.completed ?? 0
    });
  } catch {
    return respond({ error: "processing_unavailable" }, 503);
  }
});