-- Independently safe on an existing Coordinator Network schema.
-- Keep its live policies, function bodies and records unchanged.
begin;

revoke all privileges on table
  public.voiceup_coordinator_geographies,
  public.voiceup_coordinators,
  public.voiceup_coordinator_campaigns,
  public.voiceup_coordinator_referrals,
  public.voiceup_coordinator_audit
from public, anon, authenticated;

grant select on table
  public.voiceup_coordinator_geographies,
  public.voiceup_coordinators,
  public.voiceup_coordinator_campaigns,
  public.voiceup_coordinator_referrals,
  public.voiceup_coordinator_audit
to authenticated;

revoke execute on function
  public.voiceup_can_read_coordinator_network(text),
  public.voiceup_can_manage_coordinator_network(text),
  public.get_voiceup_coordinator_network(text)
from public, anon;

-- Refuse a partial or unexpected privileges state, including inherited grants.
do $$
declare
  v_table regclass;
  v_priv text;
begin
  foreach v_table in array array[
    'public.voiceup_coordinator_geographies'::regclass,
    'public.voiceup_coordinators'::regclass,
    'public.voiceup_coordinator_campaigns'::regclass,
    'public.voiceup_coordinator_referrals'::regclass,
    'public.voiceup_coordinator_audit'::regclass
  ] loop
    if not (select relrowsecurity from pg_class where oid = v_table) then
      raise exception 'organise_coordinator_rls_required: %', v_table;
    end if;
    if has_table_privilege('anon', v_table, 'SELECT')
      or not has_table_privilege('authenticated', v_table, 'SELECT') then
      raise exception 'organise_coordinator_read_grant_mismatch: %', v_table;
    end if;
    foreach v_priv in array array['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] loop
      if has_table_privilege('anon', v_table, v_priv)
        or has_table_privilege('authenticated', v_table, v_priv) then
        raise exception 'organise_coordinator_unsafe_grant: % %', v_table, v_priv;
      end if;
    end loop;
  end loop;
end $$;

commit;
