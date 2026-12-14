import { requireApplicationAdministration } from './applicationAdministration.ts';

type Scope = { kind: 'platform' } | { kind: 'application'; applicationId: string };
type User = { id: string; is_anonymous?: boolean };
type Dependencies = Parameters<typeof requireApplicationAdministration>[1] & {
  isPlatformOwner: (accountId: string) => Promise<boolean>;
};

/** Request-local admission only. Never persist this as a bearer credential.
 * Scope must be selected by the protected server operation. */
export async function resolveAdministrativeSession(scope: Scope, deps: Dependencies) {
  const user = await deps.verifiedUser();
  if (!user?.id?.trim() || user.is_anonymous === true) throw new Response('Authentication required.', { status: 401 });
  if (scope.kind !== 'platform' && (scope.kind !== 'application' || !/^[a-z][a-z0-9_-]{0,63}$/.test(scope.applicationId))) {
    throw new Response('Invalid administrative scope.', { status: 403 });
  }
  const owner = await deps.isPlatformOwner(user.id);
  if (scope.kind === 'platform') {
    if (owner !== true) throw new Response('Platform access denied.', { status: 403 });
    return { accountId: user.id, scope: { kind: 'platform' } as const, admission: 'platform_owner' as const };
  }
  const applicationId = scope.applicationId;
  if (owner !== true) await requireApplicationAdministration(applicationId, { ...deps, verifiedUser: async (): Promise<User> => user });
  return { accountId: user.id, scope: { kind: 'application', applicationId } as const, admission: owner === true ? 'platform_owner' as const : 'application_admin' as const };
}
