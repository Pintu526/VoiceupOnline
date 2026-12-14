import type { resolveAdministrativeSession } from './administrativeSession.ts';
type Scope = Parameters<typeof resolveAdministrativeSession>[0];
type Admission = Awaited<ReturnType<typeof resolveAdministrativeSession>>;

/** Read-only admission discovery. Never authorizes subsequent resource operations. */
export async function administrativeContext(req: Request, admit: (scope: Scope) => Promise<Admission>, cors: Record<string,string>): Promise<Response> {
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: {...cors, 'Content-Type':'application/json', 'Cache-Control':'no-store'}});
  if (req.method === 'OPTIONS') return new Response(null, {status:204, headers:cors});
  if (req.method !== 'POST') return reply({error:'method_not_allowed'},405);
  let body: unknown;
  try { body = await req.json(); } catch { return reply({error:'invalid_request'},400); }
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || !('portal' in body)) return reply({error:'invalid_request'},400);
  const portal = body.portal;
  const scope: Scope | null = portal === 'platform' ? {kind:'platform'} : portal === 'campaignos' ? {kind:'application',applicationId:'campaignos'} : portal === 'engine' ? {kind:'application',applicationId:'engine'} : null;
  if (!scope) return reply({error:'invalid_portal'},400);
  try {
    const result = await admit(scope);
    return reply({scope:result.scope, admission:result.admission});
  } catch (error) {
    if (error instanceof Response && (error.status === 401 || error.status === 403)) return reply({error:error.status === 401 ? 'authentication_required' : 'access_denied'},error.status);
    return reply({error:'authorization_unavailable'},503);
  }
}
