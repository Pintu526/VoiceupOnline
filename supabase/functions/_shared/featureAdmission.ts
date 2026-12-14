// Reusable provider-admission boundary. The application supplies its RPC adapter;
// no credentials, CampaignOS roles or public-session logic belong here.
export interface FeatureUsageRequest {
  p_workspace_id: string; p_campaign_id: string; p_feature: string;
  p_provider: string; p_idempotency_key: string; p_units: number;
}
export async function requireFeatureAdmission(
  call: (parameters: FeatureUsageRequest) => Promise<{ data: unknown; error: unknown }>, parameters: FeatureUsageRequest
): Promise<{ managed: boolean }> {
  if (!parameters.p_workspace_id || !parameters.p_campaign_id || !parameters.p_idempotency_key ||
      parameters.p_idempotency_key.length > 150 || !Number.isSafeInteger(parameters.p_units) || parameters.p_units < 1) {
    throw Error('feature_admission_invalid');
  }
  const { data, error } = await call(parameters);
  if (error || !data || typeof data !== 'object' || typeof (data as { managed?: unknown }).managed !== 'boolean') {
    throw Error('feature_admission_unavailable');
  }
  return data as { managed: boolean };
}
