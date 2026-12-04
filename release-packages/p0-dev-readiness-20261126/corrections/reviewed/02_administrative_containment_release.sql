-- REVIEW ONLY: restore authorized RPC access.
begin;

grant execute on function
public.voiceup_commit_workspace_state_v2(
    text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text
) to service_role;

grant execute on function
public.voiceup_recover_campaign_configuration_v1(
    text,text,bigint,timestamptz,jsonb,uuid
) to service_role;

rollback;
