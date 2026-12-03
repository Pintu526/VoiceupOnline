\set ON_ERROR_STOP on

-- Required invocation: psql -v project_ref=ravweavcfrpiykfgtmbf -f this-file.sql
select set_config('p0.project_ref', :'project_ref', false);
begin;

do $p0$
begin
  if current_setting('p0.project_ref') is distinct from 'ravweavcfrpiykfgtmbf' then
    raise exception 'P0 certification is DEV-only; received project_ref=%', current_setting('p0.project_ref');
  end if;
end;
$p0$;

create temporary table p0_protected_tables(name regclass primary key) on commit drop;
insert into p0_protected_tables(name)
values
  ('public.voiceup_workspaces'::regclass),
  ('public.voiceup_public_campaign_index'::regclass);

-- Effective privileges include grants inherited from PUBLIC and any memberships.
do $p0$
declare
  v_role text;
  v_table regclass;
  v_privilege text;
begin
  foreach v_role in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select 1 from pg_roles where rolname = v_role) then
      raise exception 'Required role % does not exist', v_role;
    end if;
    for v_table in select name from p0_protected_tables loop
      foreach v_privilege in array array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES'] loop
        if has_table_privilege(v_role, v_table, v_privilege) then
          raise exception 'P04 containment failure: % effectively has % on %', v_role, v_privilege, v_table;
        end if;
      end loop;
      if v_role = 'service_role' and not has_table_privilege(v_role, v_table, 'SELECT') then
        raise exception 'P04 compatibility failure: service_role lacks SELECT on %', v_table;
      end if;
    end loop;
  end loop;
end;
$p0$;

-- Every stored writer must be SECURITY DEFINER and pin its search_path.
do $p0$
declare
  v_writer record;
begin
  for v_writer in
    select
      p.oid::regprocedure as function_name,
      p.prosecdef,
      owner_role.rolname as owner_role,
      coalesce(array_to_string(p.proconfig, ','), '') as function_config,
      pg_get_functiondef(p.oid) as definition
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    join pg_roles owner_role on owner_role.oid = p.proowner
    where n.nspname = 'public'
      and p.prokind = 'f'
      and pg_get_functiondef(p.oid) ~* '(insert[[:space:]]+into|update|delete[[:space:]]+from)[[:space:]]+(public[.])?voiceup_(workspaces|public_campaign_index)'
  loop
    if not v_writer.prosecdef then
      raise exception 'Writer % is not SECURITY DEFINER', v_writer.function_name;
    end if;
    if v_writer.owner_role in ('public', 'anon', 'authenticated', 'service_role') then
      raise exception 'Writer % has unsafe owner role %', v_writer.function_name, v_writer.owner_role;
    end if;
    if v_writer.function_config !~* 'search_path=' then
      raise exception 'Writer % does not pin search_path', v_writer.function_name;
    end if;
    raise notice 'CERTIFIED DB WRITER: %', v_writer.function_name;
  end loop;
end;
$p0$;

-- Inventory is emitted as certification evidence for review and archiving.
select
  p.oid::regprocedure as function_name,
  r.rolname as owner,
  p.prosecdef as security_definer,
  p.proconfig,
  p.proacl
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
join pg_roles r on r.oid = p.proowner
where n.nspname = 'public'
  and p.prokind = 'f'
  and pg_get_functiondef(p.oid) ~* 'voiceup_(workspaces|public_campaign_index)'
order by 1;

select
  c.oid::regclass as protected_table,
  t.tgname as trigger_name,
  t.tgenabled,
  t.tgfoid::regprocedure as trigger_function
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
where not t.tgisinternal
  and c.oid in (select name from p0_protected_tables)
order by 1, 2;

select
  grantee,
  table_schema,
  table_name,
  privilege_type,
  is_grantable
from information_schema.role_table_grants
where table_schema = 'public'
  and table_name in ('voiceup_workspaces', 'voiceup_public_campaign_index')
order by table_name, grantee, privilege_type;

rollback;
