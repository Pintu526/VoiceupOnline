import { createAdminClient, getUser } from './voiceup.ts';
import { requireApplicationAdministration } from './applicationAdministration.ts';

/** Call with a server-selected product ID. Does not authorize customer data,
 * platform settings or writes; those require their own permission checks. */
export function requireAssignedApplicationAdmin(req: Request, applicationId: string) {
  return requireApplicationAdministration(applicationId, {
    verifiedUser: () => getUser(req),
    lookupAssignment: async (accountId, productId) => {
      const { data, error } = await createAdminClient()
        .from('voiceup_application_admin_assignments')
        .select('account_id,application_id,role,status,expires_at')
        .eq('account_id', accountId)
        .eq('application_id', productId)
        .maybeSingle();
      if (error) throw new Error('application_authorization_lookup_failed');
      return data;
    }
  });
}
