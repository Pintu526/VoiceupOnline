-- FC-UAT-008: Authoritative server-side campaign-wide Field Collection daily target.
-- Strictly additive forward migration. Reuses voiceup_fc_actor_authorization and
-- public.voiceup_field_collection_audit for permissions, tenant isolation, and auditability.
begin;

create table if not exists public.voiceup_fc_campaign_targets (
  workspace_id text not null references public.voiceup_workspaces(id) on delete cascade,
  campaign_id text not null,
  daily_target integer not null default 25 check (daily_target between 1 and 50000),
  revision integer not null default 1 check (revision >= 1),
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id, campaign_id)
);

alter table public.voiceup_fc_campaign_targets enable row level security;
revoke all on public.voiceup_fc_campaign_targets from public, anon, authenticated;

create or replace function public.voiceup_fc_get_campaign_target_v1(
  p_workspace_id text,
  p_campaign_id text
) returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_row public.voiceup_fc_campaign_targets%rowtype;
  v_can_edit boolean;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if auth.uid() is null or not coalesce((v_auth ->> 'authorized')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_campaign_target_forbidden';
  end if;

  v_can_edit := coalesce((v_auth ->> 'campaignWide')::boolean, false)
    or coalesce(v_auth ->> 'operationalRole', '') = 'campaign_admin';

  select * into v_row
  from public.voiceup_fc_campaign_targets t
  where t.workspace_id = p_workspace_id
    and t.campaign_id = p_campaign_id;

  if not found then
    return jsonb_build_object(
      'dailyTarget', 25,
      'revision', 0,
      'source', 'default',
      'updatedBy', null,
      'updatedAt', null,
      'canEdit', v_can_edit
    );
  end if;

  return jsonb_build_object(
    'dailyTarget', v_row.daily_target,
    'revision', v_row.revision,
    'source', 'server',
    'updatedBy', v_row.updated_by,
    'updatedAt', v_row.updated_at,
    'canEdit', v_can_edit
  );
end;
$$;

create or replace function public.voiceup_fc_set_campaign_target_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_daily_target integer,
  p_expected_revision integer default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_me uuid := auth.uid();
  v_existing public.voiceup_fc_campaign_targets%rowtype;
  v_saved public.voiceup_fc_campaign_targets%rowtype;
  v_prev_target integer;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_me is null or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or (
       not coalesce((v_auth ->> 'campaignWide')::boolean, false)
       and coalesce(v_auth ->> 'operationalRole', '') <> 'campaign_admin'
     ) then
    raise exception using errcode = '42501', message = 'fc_campaign_target_write_forbidden';
  end if;

  if p_daily_target is null or p_daily_target not between 1 and 50000 then
    raise exception using errcode = '22023', message = 'fc_campaign_target_invalid';
  end if;

  -- Serialize concurrent first-inserts/updates for the same campaign so racing writers
  -- return deterministic 40001 (fc_campaign_target_revision_conflict) instead of 23505.
  perform pg_advisory_xact_lock(hashtext('fc_target:' || p_workspace_id || ':' || p_campaign_id));

  select * into v_existing
  from public.voiceup_fc_campaign_targets t
  where t.workspace_id = p_workspace_id
    and t.campaign_id = p_campaign_id
  for update;

  if found then
    if p_expected_revision is not null and v_existing.revision <> p_expected_revision then
      raise exception using errcode = 'PT409', message = 'fc_campaign_target_revision_conflict';
    end if;
    v_prev_target := v_existing.daily_target;

    update public.voiceup_fc_campaign_targets t
    set daily_target = p_daily_target,
        revision = v_existing.revision + 1,
        updated_by = v_me,
        updated_at = clock_timestamp()
    where t.workspace_id = p_workspace_id
      and t.campaign_id = p_campaign_id
    returning * into v_saved;
  else
    if p_expected_revision is not null and p_expected_revision <> 0 then
      raise exception using errcode = 'PT409', message = 'fc_campaign_target_revision_conflict';
    end if;
    v_prev_target := null;

    insert into public.voiceup_fc_campaign_targets (
      workspace_id, campaign_id, daily_target, revision, updated_by, updated_at
    ) values (
      p_workspace_id, p_campaign_id, p_daily_target, 1, v_me, clock_timestamp()
    )
    returning * into v_saved;
  end if;

  insert into public.voiceup_field_collection_audit (
    actor_user_id, workspace_id, campaign_id, result_code, metadata, audit_payload
  ) values (
    v_me,
    p_workspace_id,
    p_campaign_id,
    'campaign_daily_target_updated',
    jsonb_build_object('source', 'voiceup_fc_set_campaign_target_v1'),
    jsonb_build_object(
      'previousDailyTarget', v_prev_target,
      'dailyTarget', v_saved.daily_target,
      'revision', v_saved.revision
    )
  );

  return jsonb_build_object(
    'dailyTarget', v_saved.daily_target,
    'revision', v_saved.revision,
    'source', 'server',
    'updatedBy', v_saved.updated_by,
    'updatedAt', v_saved.updated_at,
    'canEdit', true
  );
end;
$$;

revoke all on function public.voiceup_fc_get_campaign_target_v1(text, text) from public, anon;
revoke all on function public.voiceup_fc_set_campaign_target_v1(text, text, integer, integer) from public, anon;
grant execute on function public.voiceup_fc_get_campaign_target_v1(text, text) to authenticated, service_role;
grant execute on function public.voiceup_fc_set_campaign_target_v1(text, text, integer, integer) to authenticated, service_role;

commit;
