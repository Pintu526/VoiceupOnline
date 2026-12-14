/** Server-only admission. The application identifier must be selected by the
 * protected endpoint, never taken from a caller's claimed authorization scope. */
export async function requireApplicationAdministration(
  applicationId: string,
  dependencies: {
    verifiedUser: () => Promise<{ id: string; is_anonymous?: boolean } | null>;
    lookupAssignment: (accountId: string, applicationId: string) => Promise<{
      account_id: string; application_id: string; role: string; status: string;
      expires_at: string | null;
    } | null>;
  }
): Promise<{ accountId: string; applicationId: string }> {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(applicationId)) throw new Response('Invalid application scope.', { status: 403 });
  const user = await dependencies.verifiedUser();
  if (!user?.id || user.is_anonymous === true) throw new Response('Authentication required.', { status: 401 });
  const assignment = await dependencies.lookupAssignment(user.id, applicationId);
  if (!assignment || assignment.account_id !== user.id || assignment.application_id !== applicationId ||
      assignment.role !== 'application_admin' || assignment.status !== 'active' ||
      !(assignment.expires_at === null || Date.parse(assignment.expires_at) > Date.now())) {
    throw new Response('Application access denied.', { status: 403 });
  }
  return { accountId: user.id, applicationId };
}
