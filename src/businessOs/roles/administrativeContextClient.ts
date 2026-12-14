export type AdministrativePortal = 'platform' | 'campaignos' | 'engine';
export type AdministrativeAdmission = 'platform_owner' | 'application_admin';
type Result = { data: unknown; error: unknown };

/** Discovery only: never use this result to authorize resource operations. */
export async function discoverAdministrativeAdmission(
  portal: AdministrativePortal,
  invoke: (name: string, options: { body: { portal: AdministrativePortal } }) => Promise<Result>
): Promise<AdministrativeAdmission | null> {
  if (!['platform', 'campaignos', 'engine'].includes(portal)) return null;
  try {
    const { data, error } = await invoke('voiceup-administrative-context', { body: { portal } });
    if (error || !data || typeof data !== 'object' || !('scope' in data) || !('admission' in data)) return null;
    const { scope, admission } = data;
    if (!scope || typeof scope !== 'object' || !('kind' in scope)) return null;
    if (portal === 'platform') return scope.kind === 'platform' && !('applicationId' in scope) && admission === 'platform_owner' ? admission : null;
    if (scope.kind !== 'application' || !('applicationId' in scope) || scope.applicationId !== portal) return null;
    return admission === 'platform_owner' || admission === 'application_admin' ? admission : null;
  } catch { return null; }
}
