import { createAdminClient, getUser, isPlatformAdmin } from './voiceup.ts';
import { resolveAdministrativeSession } from './administrativeSession.ts';

/** Admission only: callers must separately enforce resource and write permissions.
 * The protected operation selects scope; no customer-session token is accepted. */
export function requireAdministrativeSession(
  req: Request,
  scope: Parameters<typeof resolveAdministrativeSession>[0],
) {
  return resolveAdministrativeSession(scope, {
    verifiedUser: () => getUser(req),
    isPlatformOwner: (accountId) => isPlatformAdmin(createAdminClient(), accountId),
    lookupAssignment: async (accountId, applicationId) => {
      const { data, error } = await createAdminClient()
        .from('voiceup_application_admin_assignments')
        .select('account_id,application_id,role,status,expires_at')
        .eq('account_id', accountId)
        .eq('application_id', applicationId)
        .maybeSingle();
      if (error) throw new Error('application_authorization_lookup_failed');
      return data;
    },
  });
}
