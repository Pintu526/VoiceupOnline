-- Giving somebody a campaign failed with "null value in column email" where voiceup_workspace_members.email must be filled, as in
-- supabase-schema.sql. The address of the member's own sign-in account is written now. Databases without that column, or with an optional one,
-- work as before. The lock, the one assignment per place and the audit line stay word for word.
-- Also: somebody without any membership in the workspace is refused by the function itself, not only by the Edge Function in front of it.
-- And a membership that was switched off keeps no administrator role when it is switched on again for a campaign.
begin;
do $provision$
declare
  f regprocedure := 'public.voiceup_provision_workspace_member_atomic(uuid,text,uuid,text,text,text,text,text,timestamptz,jsonb,uuid)'::regprocedure; v text := pg_get_functiondef(f); e record;
begin
  if strpos(v, 'v_member_email') = 0 then
    for e in select * from (values
    ($a0$  -- R11: Platform-level role isolation: workspace_admin can NEVER mint platform_owner
$a0$, $b0$  v_caller_workspace_role := coalesce(v_caller_workspace_role, ''); -- without a membership the checks below compared with nothing and let everybody through

  -- R11: Platform-level role isolation: workspace_admin can NEVER mint platform_owner
$b0$),
    ($a1$  v_ws_data jsonb;
begin
$a1$, $b1$  v_ws_data jsonb;
  v_member_email text;
  v_email_needed boolean;
  v_member_active boolean;
begin
$b1$),
    ($a2$  select role into v_existing_member_role
$a2$, $b2$  select role, active into v_existing_member_role, v_member_active
$b2$),
    ($a3$    when v_existing_member_role in ('platform_owner', 'workspace_admin') then v_existing_member_role
$a3$, $b3$    -- Somebody who was taken out as an administrator does not come back as one by being given a campaign.
    when v_member_active and v_existing_member_role in ('platform_owner', 'workspace_admin') then v_existing_member_role
$b3$),
    ($a4$  insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, updated_at)
  values (p_workspace_id, p_target_user_id, v_membership_role, true, v_now)
  on conflict (workspace_id, user_id) do update
    set role = excluded.role,
        active = true,
        updated_at = v_now;
$a4$, $b4$  -- The member's own address from the sign-in account, where the table has a column for it. It is never made up.
  select nullif(lower(btrim(u.email)), '') into v_member_email from auth.users u where u.id = p_target_user_id;
  if not found then raise exception using errcode = '22023', message = 'voiceup:member_account_unknown'; end if;
  select bool_or(a.attnotnull) into v_email_needed from pg_catalog.pg_attribute a where a.attrelid = 'public.voiceup_workspace_members'::regclass and a.attname = 'email' and not a.attisdropped;
  if v_email_needed and v_member_email is null and v_existing_member_role is null then raise exception using errcode = '22023', message = 'voiceup:member_email_required'; end if;
  if v_email_needed is null then
    insert into public.voiceup_workspace_members (workspace_id, user_id, role, active, updated_at)
    values (p_workspace_id, p_target_user_id, v_membership_role, true, v_now)
    on conflict (workspace_id, user_id) do update set role = excluded.role, active = true, updated_at = v_now;
  elsif v_existing_member_role is not null then
    update public.voiceup_workspace_members set role = v_membership_role, active = true, updated_at = v_now where workspace_id = p_workspace_id and user_id = p_target_user_id;
  else
    execute 'insert into public.voiceup_workspace_members (workspace_id, user_id, email, role, active, updated_at) values ($1, $2, $3, $4, true, $5) on conflict (workspace_id, user_id) do update set role = excluded.role, active = true, updated_at = excluded.updated_at'
      using p_workspace_id, p_target_user_id, v_member_email, v_membership_role, v_now;
  end if;
$b4$)
    ) x(a, b) loop
      if cardinality(string_to_array(v, e.a)) <> 2 then raise exception 'voiceup_provision_workspace_member_atomic is not the expected version'; end if;
      v := replace(v, e.a, e.b);
    end loop;
    execute v;
  end if;
  if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') then raise exception 'voiceup_provision_workspace_member_atomic is open to browsers'; end if;
end $provision$;
notify pgrst, 'reload schema';
commit;
