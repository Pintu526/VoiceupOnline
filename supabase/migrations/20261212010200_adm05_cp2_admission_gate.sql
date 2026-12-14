-- ADM05 server-side gate on CP2 feature admission. *** NOT EXECUTED. Separable: skip to defer enforcement. ***
-- Same wrapper pattern as CP2 provider enforcement: rename the existing function, re-create it with a gate.
begin;
alter function public.voiceup_cp2_admit_feature_internal(text,text,text,text,text,bigint) rename to voiceup_cp2_admit_feature_internal_v1;
create function public.voiceup_cp2_admit_feature_internal(p_workspace_id text,p_campaign_id text,p_feature text,p_provider text,p_idempotency_key text,p_units bigint)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
begin
  -- Managed features need platform permission AND application allocation; absence is default deny.
  if not public.voiceup_governance_application_permits('campaignos', p_feature) then
    raise exception using errcode='42501', message='governance_capability_not_allocated';
  end if;
  return public.voiceup_cp2_admit_feature_internal_v1(p_workspace_id,p_campaign_id,p_feature,p_provider,p_idempotency_key,p_units);
end; $$;
revoke all on function public.voiceup_cp2_admit_feature_internal_v1(text,text,text,text,text,bigint),
  public.voiceup_cp2_admit_feature_internal(text,text,text,text,text,bigint) from public,anon,authenticated;
commit;
