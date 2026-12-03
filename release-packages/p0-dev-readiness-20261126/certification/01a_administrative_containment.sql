begin;

do $p0$
declare
  v_role text;
  v_table regclass;
  v_column record;
  v_proc_name text;
begin
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    foreach v_table in array array[
      'public.voiceup_workspaces'::regclass,
      'public.voiceup_public_campaign_index'::regclass
    ] loop
      if has_table_privilege(v_role, v_table, 'INSERT')
        or has_table_privilege(v_role, v_table, 'UPDATE')
        or has_table_privilege(v_role, v_table, 'DELETE')
        or has_table_privilege(v_role, v_table, 'TRUNCATE')
        or has_table_privilege(v_role, v_table, 'TRIGGER')
        or has_table_privilege(v_role, v_table, 'REFERENCES') then
        raise exception 'Administrative containment failure: % has an effective mutation privilege on %', v_role, v_table;
      end if;
    end loop;

    for v_column in
      select table_name, column_name
      from information_schema.columns
      where table_schema = 'public'
        and table_name in ('voiceup_workspaces', 'voiceup_public_campaign_index')
    loop
      if has_column_privilege(v_role, format('public.%I', v_column.table_name), v_column.column_name, 'INSERT')
        or has_column_privilege(v_role, format('public.%I', v_column.table_name), v_column.column_name, 'UPDATE') then
        raise exception 'Administrative containment failure: % has an effective column mutation privilege on %.%',
          v_role, v_column.table_name, v_column.column_name;
      end if;
    end loop;
  end loop;

  foreach v_proc_name in array array['voiceup_commit_workspace_state_v2', 'voiceup_recover_campaign_configuration_v1'] loop
    if not exists (
      select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = v_proc_name
    ) then
      raise exception 'Required contained function is missing: %', v_proc_name;
    end if;
    if exists (
      select 1
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = v_proc_name
        and has_function_privilege('service_role', p.oid, 'EXECUTE')
    ) then
      raise exception 'Administrative containment failure: service_role can execute %', v_proc_name;
    end if;
  end loop;
end;
$p0$;

select 'P0_ADMINISTRATIVE_CONTAINMENT_PASS' as p0_marker;

rollback;
