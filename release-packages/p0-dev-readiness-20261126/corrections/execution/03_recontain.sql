begin;

-- Exact inner body of reviewed 02_administrative_containment.sql.

-- REVIEW ONLY: administrative RPC containment.
revoke execute on function
public.voiceup_commit_workspace_state_v2(
    text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text
) from public, anon, authenticated, service_role;

revoke execute on function
public.voiceup_recover_campaign_configuration_v1(
    text,text,bigint,timestamptz,jsonb,uuid
) from public, anon, authenticated, service_role;

do $$
declare
    v_role text;
begin
    foreach v_role in array
        array['anon','authenticated','service_role']
    loop
        if has_function_privilege(
            v_role,
            'public.voiceup_commit_workspace_state_v2(text,timestamptz,jsonb,jsonb,jsonb,boolean,uuid,text)',
            'EXECUTE'
        ) or has_function_privilege(
            v_role,
            'public.voiceup_recover_campaign_configuration_v1(text,text,bigint,timestamptz,jsonb,uuid)',
            'EXECUTE'
        ) then
            raise exception 'P0 containment privilege remains';
        end if;
    end loop;
end;
$$;

commit;
