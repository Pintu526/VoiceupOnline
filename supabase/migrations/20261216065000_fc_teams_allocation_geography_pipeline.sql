-- FC high-volume physical-to-digital operations. Additive; reuses voiceup_fc_actor_authorization, the FC rows/sheets/batches,
-- voiceup_field_collection_assignments (teams) and voiceup_coordinator_geographies (canonical Organise geography).
--   1. Teams: scoped team-member upsert + overview (a state coordinator can only appoint inside their own state).
--   2. Parallel review: lease-based claim with FOR UPDATE SKIP LOCKED, so concurrent reviewers never get the same row.
--   3. Canonical geography: resolve empty row jurisdiction from extracted state/district; extracted data is never rewritten.
--   4. Incomplete records: park a row for follow-up (evidence kept, out of the active queue), then resolve.
--   5. Pipeline dashboard: backlog, throughput, geography and conversion, scoped like voiceup_fc_operational_summary_v1.
begin;

create table if not exists public.voiceup_fc_review_leases (
  row_id uuid primary key references public.voiceup_field_collection_rows(row_id) on delete cascade,
  workspace_id text not null,
  campaign_id text not null,
  leased_by uuid not null,
  leased_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists voiceup_fc_review_leases_owner_idx
  on public.voiceup_fc_review_leases (workspace_id, campaign_id, leased_by, expires_at);

create table if not exists public.voiceup_fc_row_followups (
  row_id uuid primary key references public.voiceup_field_collection_rows(row_id) on delete cascade,
  workspace_id text not null,
  campaign_id text not null,
  reasons text[] not null
    check (cardinality(reasons) between 1 and 6
           and reasons <@ array['missing_name','missing_mobile','invalid_mobile','illegible','missing_geography','other']::text[]),
  note text check (note is null or char_length(note) <= 500),
  status text not null default 'open' check (status in ('open', 'resolved')),
  parked_by uuid not null,
  parked_at timestamptz not null default now(),
  resolved_by uuid,
  resolved_at timestamptz
);
create index if not exists voiceup_fc_row_followups_open_idx
  on public.voiceup_fc_row_followups (workspace_id, campaign_id, status);

create table if not exists public.voiceup_fc_row_geography_resolutions (
  row_id uuid primary key references public.voiceup_field_collection_rows(row_id) on delete cascade,
  workspace_id text not null,
  campaign_id text not null,
  resolved_path text[] not null,
  method text not null default 'exact_state_district',
  source_state text,
  source_district text,
  resolved_by uuid not null,
  resolved_at timestamptz not null default now()
);

alter table public.voiceup_fc_review_leases enable row level security;
alter table public.voiceup_fc_row_followups enable row level security;
alter table public.voiceup_fc_row_geography_resolutions enable row level security;
revoke all on public.voiceup_fc_review_leases from public, anon, authenticated;
revoke all on public.voiceup_fc_row_followups from public, anon, authenticated;
revoke all on public.voiceup_fc_row_geography_resolutions from public, anon, authenticated;

-- ---------------------------------------------------------------- teams
create or replace function public.voiceup_fc_upsert_team_member_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_actor_user_id uuid,
  p_operational_role text,
  p_jurisdiction_path text[],
  p_daily_target integer default 100,
  p_status text default 'active'
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_me uuid := auth.uid();
  v_role text;
  v_actor_jur text[];
  v_path text[] := coalesce(p_jurisdiction_path, '{}'::text[]);
  v_row public.voiceup_field_collection_assignments%rowtype;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_me is null or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or not coalesce((v_auth ->> 'canAssign')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_team_forbidden';
  end if;
  v_role := coalesce(v_auth ->> 'operationalRole', 'none');

  if p_operational_role not in ('collector', 'volunteer', 'reviewer', 'coordinator')
     or p_status not in ('active', 'paused', 'revoked')
     or p_daily_target is null or p_daily_target not between 1 and 50000
     or p_actor_user_id is null then
    raise exception using errcode = '22023', message = 'fc_team_invalid';
  end if;
  if exists (select 1 from unnest(v_path) e where e is null or btrim(e) = '') or coalesce(cardinality(v_path), 0) > 8 then
    raise exception using errcode = '22023', message = 'fc_team_invalid';
  end if;
  -- reviewers and coordinators must be scoped; campaign-wide grants are a separate administrator action.
  if p_operational_role in ('reviewer', 'coordinator') and cardinality(v_path) = 0 then
    raise exception using errcode = '22023', message = 'fc_team_jurisdiction_required';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_actor_user_id) then
    raise exception using errcode = 'P0002', message = 'fc_team_user_not_found';
  end if;

  if not coalesce((v_auth ->> 'campaignWide')::boolean, false) then
    -- a scoped coordinator manages only people strictly inside their own geography, and never themselves.
    v_actor_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));
    if p_actor_user_id = v_me then
      raise exception using errcode = '42501', message = 'fc_team_self_change_forbidden';
    end if;
    if cardinality(v_path) = 0 or public.voiceup_organise_path_contains(v_actor_jur, v_path) is not true then
      raise exception using errcode = '42501', message = 'fc_team_outside_jurisdiction';
    end if;
    -- and cannot alter an existing member whose current scope is outside theirs
    select * into v_row from public.voiceup_field_collection_assignments a
    where a.workspace_id = p_workspace_id and a.campaign_id = p_campaign_id
      and a.actor_user_id = p_actor_user_id and a.operational_role = p_operational_role;
    if found and (cardinality(v_row.jurisdiction_path) = 0
        or public.voiceup_organise_path_contains(v_actor_jur, v_row.jurisdiction_path) is not true) then
      raise exception using errcode = '42501', message = 'fc_team_outside_jurisdiction';
    end if;
  end if;

  insert into public.voiceup_field_collection_assignments as a (
    workspace_id, campaign_id, actor_user_id, operational_role, jurisdiction_path, daily_target, status, assigned_by
  ) values (
    p_workspace_id, p_campaign_id, p_actor_user_id, p_operational_role, v_path, p_daily_target, p_status, v_me
  )
  on conflict (workspace_id, campaign_id, actor_user_id, operational_role) do update set
    jurisdiction_path = excluded.jurisdiction_path,
    daily_target = excluded.daily_target,
    status = excluded.status,
    assigned_by = excluded.assigned_by,
    updated_at = now()
  returning * into v_row;

  insert into public.voiceup_field_collection_audit (actor_user_id, workspace_id, campaign_id, result_code, audit_payload)
  values (v_me, p_workspace_id, p_campaign_id, 'team_member_upserted',
    jsonb_build_object('memberUserId', p_actor_user_id, 'role', p_operational_role, 'path', v_path, 'status', p_status));

  return jsonb_build_object('assignmentId', v_row.assignment_id, 'memberUserId', v_row.actor_user_id,
    'role', v_row.operational_role, 'jurisdictionPath', to_jsonb(v_row.jurisdiction_path), 'status', v_row.status);
end;
$$;

create or replace function public.voiceup_fc_team_overview_v1(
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
  v_actor_jur text[];
  v_wide boolean;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if auth.uid() is null or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or coalesce(v_auth ->> 'operationalRole', 'none') not in ('campaign_admin', 'coordinator') then
    raise exception using errcode = '42501', message = 'fc_team_forbidden';
  end if;
  v_wide := coalesce((v_auth ->> 'campaignWide')::boolean, false);
  v_actor_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  return coalesce((
    select jsonb_agg(m order by (m ->> 'depth')::int, m ->> 'role', m ->> 'memberUserId')
    from (
      select jsonb_build_object(
        'memberUserId', a.actor_user_id,
        'role', a.operational_role,
        'status', a.status,
        'jurisdictionPath', to_jsonb(a.jurisdiction_path),
        'depth', cardinality(a.jurisdiction_path),
        'dailyTarget', a.daily_target,
        'openRowsInScope', (
          select count(*) from public.voiceup_field_collection_rows r
          where r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id
            and r.review_status in ('pending', 'needs_review')
            and (cardinality(a.jurisdiction_path) = 0
                 or public.voiceup_organise_path_contains(a.jurisdiction_path, r.jurisdiction_path) is true)),
        'activeLeases', (
          select count(*) from public.voiceup_fc_review_leases l
          where l.workspace_id = p_workspace_id and l.campaign_id = p_campaign_id
            and l.leased_by = a.actor_user_id and l.expires_at > now()),
        'reviewedLast7Days', (
          select count(*) from public.voiceup_field_collection_rows r
          where r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id
            and r.reviewed_by = a.actor_user_id and r.reviewed_at >= now() - interval '7 days')
      ) as m
      from public.voiceup_field_collection_assignments a
      where a.workspace_id = p_workspace_id and a.campaign_id = p_campaign_id
        and (v_wide or (cardinality(a.jurisdiction_path) > 0
                        and public.voiceup_organise_path_contains(v_actor_jur, a.jurisdiction_path) is true))
    ) t
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------- parallel review leases
create or replace function public.voiceup_fc_claim_review_work_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_limit integer default 25,
  p_lease_minutes integer default 30,
  p_geography text[] default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_wide boolean;
  v_jur text[];
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_minutes integer := least(greatest(coalesce(p_lease_minutes, 30), 5), 240);
  v_items jsonb;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_actor is null or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or not coalesce((v_auth ->> 'canReview')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_claim_forbidden';
  end if;
  v_role := coalesce(v_auth ->> 'operationalRole', 'none');
  v_wide := coalesce((v_auth ->> 'campaignWide')::boolean, false);
  v_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));
  if not v_wide and coalesce(cardinality(v_jur), 0) = 0 then
    raise exception using errcode = '42501', message = 'fc_claim_forbidden';
  end if;

  delete from public.voiceup_fc_review_leases l
  where l.workspace_id = p_workspace_id and l.campaign_id = p_campaign_id and l.expires_at <= now();

  with picked as (
    select r.row_id
    from public.voiceup_field_collection_rows r
    left join public.voiceup_field_collection_sheets s on s.sheet_id = r.sheet_id
    left join public.voiceup_field_collection_batches b on b.batch_id = r.batch_id
    where r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id
      and r.review_status in ('pending', 'needs_review')
      and not exists (select 1 from public.voiceup_fc_row_followups f where f.row_id = r.row_id and f.status = 'open')
      and (v_wide or (cardinality(r.jurisdiction_path) > 0
                      and public.voiceup_organise_path_contains(v_jur, r.jurisdiction_path) is true))
      and (p_geography is null or (cardinality(r.jurisdiction_path) > 0
                      and public.voiceup_organise_path_contains(p_geography, r.jurisdiction_path) is true))
      and (v_role <> 'reviewer'
           or coalesce(s.assigned_reviewer_user_id, b.assigned_reviewer_user_id) is null
           or coalesce(s.assigned_reviewer_user_id, b.assigned_reviewer_user_id) = v_actor)
      and not exists (select 1 from public.voiceup_fc_review_leases l
                      where l.row_id = r.row_id and l.leased_by <> v_actor and l.expires_at > now())
    order by r.created_at, r.row_id
    limit v_limit
    for update of r skip locked
  ),
  taken as (
    insert into public.voiceup_fc_review_leases as l (row_id, workspace_id, campaign_id, leased_by, leased_at, expires_at)
    select p.row_id, p_workspace_id, p_campaign_id, v_actor, now(), now() + make_interval(mins => v_minutes)
    from picked p
    on conflict (row_id) do update set
      leased_by = excluded.leased_by, leased_at = excluded.leased_at, expires_at = excluded.expires_at
    where l.expires_at <= now() or l.leased_by = excluded.leased_by
    returning l.row_id, l.expires_at
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'rowId', r.row_id, 'rowVersion', r.row_version, 'sheetId', r.sheet_id,
      'jurisdictionPath', to_jsonb(r.jurisdiction_path), 'createdAt', r.created_at, 'leaseExpiresAt', t.expires_at)
      order by r.created_at, r.row_id), '[]'::jsonb)
  into v_items
  from taken t join public.voiceup_field_collection_rows r on r.row_id = t.row_id;

  return jsonb_build_object('items', v_items, 'leaseMinutes', v_minutes);
end;
$$;

create or replace function public.voiceup_fc_release_review_work_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_row_ids uuid[]
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_n integer;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if auth.uid() is null or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or not coalesce((v_auth ->> 'canReview')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_claim_forbidden';
  end if;
  if coalesce(array_length(p_row_ids, 1), 0) > 500 then
    raise exception using errcode = '22023', message = 'fc_claim_invalid';
  end if;
  delete from public.voiceup_fc_review_leases l
  where l.workspace_id = p_workspace_id and l.campaign_id = p_campaign_id
    and l.row_id = any(coalesce(p_row_ids, '{}'::uuid[])) and l.leased_by = auth.uid();
  get diagnostics v_n = row_count;
  return jsonb_build_object('released', v_n);
end;
$$;

-- The reviewer's active claim, in the same item shape as voiceup_fc_list_review_rows_v1 (the edge function signs evidence URLs).
create or replace function public.voiceup_fc_claimed_rows_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_limit integer default 100
) returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 100);
  v_items jsonb;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if auth.uid() is null or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or not coalesce((v_auth ->> 'canReview')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_claim_forbidden';
  end if;
  select coalesce(jsonb_agg(item order by created_at, row_id), '[]'::jsonb) into v_items
  from (
    select r.created_at, r.row_id, jsonb_build_object(
      'rowId', r.row_id, 'sheetId', r.sheet_id, 'batchId', r.batch_id, 'sheetRowIndex', r.sheet_row_index,
      'reportedSerialNumber', r.reported_serial_number, 'missingBeforeRow', r.missing_before_row,
      'extractedFields', r.extracted_fields, 'candidateValues', r.candidate_values, 'fieldConfidences', r.field_confidences,
      'conflictingFields', to_jsonb(r.conflicting_fields), 'missingFields', to_jsonb(r.missing_fields),
      'evidenceBbox', r.evidence_bbox, 'consensusConfidence', r.consensus_confidence, 'reviewStatus', r.review_status,
      'failureReason', r.failure_reason, 'supporterId', r.supporter_id, 'rowVersion', r.row_version, 'createdAt', r.created_at,
      'privateStoragePath', s.private_storage_path, 'fileSha256', s.file_sha256, 'byteSize', s.byte_size,
      'sourceFilename', s.source_filename, 'sourcePageNumber', s.source_page_number, 'sourcePageCount', s.source_page_count,
      'originalDocumentId', s.original_document_id, 'originalDocumentSha256', s.original_document_sha256,
      'originalDocumentStoragePath', s.original_document_storage_path) as item
    from public.voiceup_fc_review_leases l
    join public.voiceup_field_collection_rows r on r.row_id = l.row_id
    join public.voiceup_field_collection_sheets s on s.sheet_id = r.sheet_id
    where l.workspace_id = p_workspace_id and l.campaign_id = p_campaign_id
      and l.leased_by = auth.uid() and l.expires_at > now()
      and r.review_status in ('pending', 'needs_review')
    order by r.created_at, r.row_id
    limit v_limit
  ) q;
  return jsonb_build_object('items', v_items, 'limit', v_limit, 'operationalRole', v_auth ->> 'operationalRole');
end;
$$;

-- ---------------------------------------------------------------- canonical geography
create or replace function public.voiceup_fc_resolve_geography_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_limit integer default 500
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_me uuid := auth.uid();
  v_limit integer := least(greatest(coalesce(p_limit, 500), 1), 2000);
  v_row record;
  v_match record;
  v_n integer;
  v_resolved integer := 0;
  v_unresolved integer := 0;
  v_ambiguous integer := 0;
  v_scanned integer := 0;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_me is null or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or not coalesce((v_auth ->> 'campaignWide')::boolean, false)
     or not coalesce((v_auth ->> 'canAssign')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_geography_forbidden';
  end if;

  for v_row in
    select r.row_id,
           btrim(coalesce(r.extracted_fields ->> 'state', '')) as st,
           btrim(coalesce(r.extracted_fields ->> 'district', '')) as di
    from public.voiceup_field_collection_rows r
    where r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id
      and r.review_status in ('pending', 'needs_review')
      and cardinality(r.jurisdiction_path) = 0
    order by r.created_at, r.row_id
    limit v_limit
    for update of r skip locked
  loop
    v_scanned := v_scanned + 1;
    if v_row.st = '' or v_row.di = '' then
      v_unresolved := v_unresolved + 1;
      continue;
    end if;
    select count(*)::int into v_n
    from public.voiceup_coordinator_geographies d
    join public.voiceup_coordinator_geographies s on s.id = d.parent_id
    where d.workspace_id = p_workspace_id and d.level = 'district' and d.active
      and s.level = 'state' and s.active
      and lower(regexp_replace(btrim(d.name), '\s+', ' ', 'g')) = lower(regexp_replace(v_row.di, '\s+', ' ', 'g'))
      and lower(regexp_replace(btrim(s.name), '\s+', ' ', 'g')) = lower(regexp_replace(v_row.st, '\s+', ' ', 'g'));
    if v_n = 0 then
      v_unresolved := v_unresolved + 1;
    elsif v_n > 1 then
      v_ambiguous := v_ambiguous + 1;
    else
      select d.path into v_match
      from public.voiceup_coordinator_geographies d
      join public.voiceup_coordinator_geographies s on s.id = d.parent_id
      where d.workspace_id = p_workspace_id and d.level = 'district' and d.active
        and s.level = 'state' and s.active
        and lower(regexp_replace(btrim(d.name), '\s+', ' ', 'g')) = lower(regexp_replace(v_row.di, '\s+', ' ', 'g'))
        and lower(regexp_replace(btrim(s.name), '\s+', ' ', 'g')) = lower(regexp_replace(v_row.st, '\s+', ' ', 'g'));
      update public.voiceup_field_collection_rows set jurisdiction_path = v_match.path, updated_at = now()
      where row_id = v_row.row_id;
      insert into public.voiceup_fc_row_geography_resolutions (row_id, workspace_id, campaign_id, resolved_path, source_state, source_district, resolved_by)
      values (v_row.row_id, p_workspace_id, p_campaign_id, v_match.path, v_row.st, v_row.di, v_me)
      on conflict (row_id) do update set resolved_path = excluded.resolved_path, source_state = excluded.source_state,
        source_district = excluded.source_district, resolved_by = excluded.resolved_by, resolved_at = now();
      v_resolved := v_resolved + 1;
    end if;
  end loop;

  return jsonb_build_object('scanned', v_scanned, 'resolved', v_resolved, 'unresolved', v_unresolved, 'ambiguous', v_ambiguous);
end;
$$;

-- ---------------------------------------------------------------- incomplete records
create or replace function public.voiceup_fc_park_row_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_row_id uuid,
  p_reasons text[],
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_row public.voiceup_field_collection_rows%rowtype;
  v_actor_jur text[];
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_actor is null or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or (not coalesce((v_auth ->> 'canCapture')::boolean, false) and not coalesce((v_auth ->> 'canReview')::boolean, false)) then
    raise exception using errcode = '42501', message = 'fc_followup_forbidden';
  end if;
  v_role := coalesce(v_auth ->> 'operationalRole', 'none');
  if coalesce(cardinality(p_reasons), 0) not between 1 and 6
     or not (p_reasons <@ array['missing_name','missing_mobile','invalid_mobile','illegible','missing_geography','other']::text[])
     or (v_note is not null and char_length(v_note) > 500) then
    raise exception using errcode = '22023', message = 'fc_followup_invalid';
  end if;

  select * into v_row from public.voiceup_field_collection_rows r
  where r.row_id = p_row_id and r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'fc_row_not_found'; end if;
  if v_row.review_status not in ('pending', 'needs_review') then
    raise exception using errcode = '55000', message = 'fc_followup_row_closed';
  end if;
  if v_role in ('collector', 'volunteer') and v_row.collector_user_id is distinct from v_actor then
    raise exception using errcode = '42501', message = 'fc_cross_collector_write_forbidden';
  end if;
  v_actor_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));
  if not coalesce((v_auth ->> 'campaignWide')::boolean, false) and v_role in ('coordinator', 'reviewer') then
    if cardinality(v_row.jurisdiction_path) = 0 or public.voiceup_organise_path_contains(v_actor_jur, v_row.jurisdiction_path) is not true then
      raise exception using errcode = '42501', message = 'fc_cross_jurisdiction_write_forbidden';
    end if;
  end if;

  insert into public.voiceup_fc_row_followups as f (row_id, workspace_id, campaign_id, reasons, note, status, parked_by)
  values (p_row_id, p_workspace_id, p_campaign_id, p_reasons, v_note, 'open', v_actor)
  on conflict (row_id) do update set reasons = excluded.reasons, note = excluded.note, status = 'open',
    parked_by = excluded.parked_by, parked_at = now(), resolved_by = null, resolved_at = null;
  delete from public.voiceup_fc_review_leases where row_id = p_row_id;
  return jsonb_build_object('rowId', p_row_id, 'parked', true);
end;
$$;

create or replace function public.voiceup_fc_resolve_followup_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_row_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_row public.voiceup_field_collection_rows%rowtype;
  v_actor_jur text[];
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_actor is null or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or (not coalesce((v_auth ->> 'canCapture')::boolean, false) and not coalesce((v_auth ->> 'canReview')::boolean, false)) then
    raise exception using errcode = '42501', message = 'fc_followup_forbidden';
  end if;
  v_role := coalesce(v_auth ->> 'operationalRole', 'none');
  select * into v_row from public.voiceup_field_collection_rows r
  where r.row_id = p_row_id and r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id for update;
  if not found then raise exception using errcode = 'P0002', message = 'fc_row_not_found'; end if;
  if v_role in ('collector', 'volunteer') and v_row.collector_user_id is distinct from v_actor then
    raise exception using errcode = '42501', message = 'fc_cross_collector_write_forbidden';
  end if;
  v_actor_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));
  if not coalesce((v_auth ->> 'campaignWide')::boolean, false) and v_role in ('coordinator', 'reviewer') then
    if cardinality(v_row.jurisdiction_path) = 0 or public.voiceup_organise_path_contains(v_actor_jur, v_row.jurisdiction_path) is not true then
      raise exception using errcode = '42501', message = 'fc_cross_jurisdiction_write_forbidden';
    end if;
  end if;
  update public.voiceup_fc_row_followups f set status = 'resolved', resolved_by = v_actor, resolved_at = now()
  where f.row_id = p_row_id and f.status = 'open';
  if not found then raise exception using errcode = 'P0002', message = 'fc_followup_not_found'; end if;
  return jsonb_build_object('rowId', p_row_id, 'resolved', true);
end;
$$;

-- ---------------------------------------------------------------- pipeline dashboard
create or replace function public.voiceup_fc_pipeline_dashboard_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_days integer default 14
) returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_wide boolean;
  v_jur text[];
  v_days integer := least(greatest(coalesce(p_days, 14), 1), 90);
  v_out jsonb;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_actor is null or not coalesce((v_auth ->> 'authorized')::boolean, false) then
    raise exception using errcode = '42501', message = coalesce(v_auth ->> 'reason', 'fc_access_denied');
  end if;
  v_role := coalesce(v_auth ->> 'operationalRole', 'none');
  v_wide := coalesce((v_auth ->> 'campaignWide')::boolean, false);
  v_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  with s as (
    select r.row_id, r.review_status, r.created_at, r.reviewed_at, r.reviewed_by, r.jurisdiction_path, r.supporter_id,
           exists (select 1 from public.voiceup_fc_row_followups f where f.row_id = r.row_id and f.status = 'open') as parked
    from public.voiceup_field_collection_rows r
    where r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id
      and (
        v_wide
        or (v_role in ('collector', 'volunteer') and r.collector_user_id = v_actor)
        or (v_role in ('coordinator', 'reviewer') and cardinality(r.jurisdiction_path) > 0
            and public.voiceup_organise_path_contains(v_jur, r.jurisdiction_path) is true)
      )
  ),
  days as (
    select (date_trunc('day', now() at time zone 'Asia/Kolkata') - make_interval(days => g))::date as d
    from generate_series(0, v_days - 1) g
  )
  select jsonb_build_object(
    'statusCounts', (select coalesce(jsonb_object_agg(review_status, n), '{}'::jsonb)
                     from (select review_status, count(*) n from s group by 1) x),
    'backlog', jsonb_build_object(
      'open', (select count(*) from s where review_status in ('pending', 'needs_review') and not parked),
      'parkedIncomplete', (select count(*) from s where parked),
      'ageUnder1Day', (select count(*) from s where review_status in ('pending', 'needs_review') and not parked and created_at >= now() - interval '1 day'),
      'age1To3Days', (select count(*) from s where review_status in ('pending', 'needs_review') and not parked and created_at < now() - interval '1 day' and created_at >= now() - interval '3 days'),
      'age3To7Days', (select count(*) from s where review_status in ('pending', 'needs_review') and not parked and created_at < now() - interval '3 days' and created_at >= now() - interval '7 days'),
      'ageOver7Days', (select count(*) from s where review_status in ('pending', 'needs_review') and not parked and created_at < now() - interval '7 days'),
      'withoutGeography', (select count(*) from s where review_status in ('pending', 'needs_review') and cardinality(jurisdiction_path) = 0)),
    'throughput', (select coalesce(jsonb_agg(jsonb_build_object(
        'day', d.d,
        'captured', (select count(*) from s where (s.created_at at time zone 'Asia/Kolkata')::date = d.d),
        'approved', (select count(*) from s where s.review_status = 'approved' and (s.reviewed_at at time zone 'Asia/Kolkata')::date = d.d),
        'rejected', (select count(*) from s where s.review_status = 'rejected' and (s.reviewed_at at time zone 'Asia/Kolkata')::date = d.d)
      ) order by d.d), '[]'::jsonb) from days d),
    'byGeography', (select coalesce(jsonb_agg(jsonb_build_object('geography', y.geo, 'open', y.o, 'approved', y.a, 'total', y.t) order by y.o desc, y.geo), '[]'::jsonb)
        from (
          select z.geo, count(*) filter (where z.review_status in ('pending', 'needs_review') and not z.parked) as o,
                 count(*) filter (where z.review_status = 'approved') as a, count(*) as t
          from (select s.*, case when cardinality(s.jurisdiction_path) = 0 then 'Unresolved geography'
                                 else array_to_string(s.jurisdiction_path[1:3], ' / ') end as geo from s) z
          group by z.geo
          order by count(*) filter (where z.review_status in ('pending', 'needs_review') and not z.parked) desc, z.geo
          limit 50) y),
    'reviewers', case when v_role in ('campaign_admin', 'coordinator') then
        (select coalesce(jsonb_agg(jsonb_build_object('reviewerUserId', reviewed_by, 'approved', a, 'rejected', rj) order by a desc), '[]'::jsonb) from (
          select reviewed_by, count(*) filter (where review_status = 'approved') a, count(*) filter (where review_status = 'rejected') rj
          from s where reviewed_by is not null and reviewed_at >= now() - make_interval(days => v_days)
          group by reviewed_by order by count(*) desc limit 20) q)
      else '[]'::jsonb end,
    'conversion', jsonb_build_object(
      'approvedRows', (select count(*) from s where review_status = 'approved'),
      'approvedWithSupporter', (select count(*) from s where review_status = 'approved' and supporter_id is not null),
      'activationGrantsIssued', (select count(distinct g.supporter_id) from public.voiceup_paper_supporter_activation_grants g
          where g.workspace_id = p_workspace_id and g.campaign_id = p_campaign_id
            and g.supporter_id in (select supporter_id from s where supporter_id is not null)),
      'activationsClaimed', (select count(distinct g.supporter_id) from public.voiceup_paper_supporter_activation_grants g
          where g.workspace_id = p_workspace_id and g.campaign_id = p_campaign_id and g.status = 'claimed'
            and g.supporter_id in (select supporter_id from s where supporter_id is not null))),
    'windowDays', v_days
  ) into v_out;
  return v_out;
end;
$$;

-- ---------------------------------------------------------------- lease ownership (trigger, no rewrite of approve/reject)
-- A row leased to one reviewer cannot be approved, rejected or corrected by another authenticated user, except by a
-- campaign-wide supervisor (campaign admin / campaign-wide coordinator), whose override is audited. Service/worker paths
-- (no auth.uid()) are not affected. Closing a row releases its lease.
create or replace function public.voiceup_fc_enforce_review_lease()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor uuid := auth.uid();
  v_owner uuid;
  v_auth jsonb;
begin
  if v_actor is not null
     and (new.review_status is distinct from old.review_status or new.extracted_fields is distinct from old.extracted_fields) then
    select l.leased_by into v_owner from public.voiceup_fc_review_leases l where l.row_id = old.row_id and l.expires_at > now();
    if v_owner is not null and v_owner <> v_actor then
      v_auth := public.voiceup_fc_actor_authorization(old.workspace_id, old.campaign_id);
      if coalesce((v_auth ->> 'campaignWide')::boolean, false) and coalesce((v_auth ->> 'canAssign')::boolean, false) then
        insert into public.voiceup_field_collection_audit (actor_user_id, workspace_id, campaign_id, result_code, audit_payload)
        values (v_actor, old.workspace_id, old.campaign_id, 'review_lease_override',
          jsonb_build_object('rowId', old.row_id, 'leaseOwner', v_owner, 'newStatus', new.review_status));
      else
        raise exception using errcode = '55P03', message = 'fc_row_leased_by_another';
      end if;
    end if;
  end if;
  if new.review_status not in ('pending', 'needs_review') then
    delete from public.voiceup_fc_review_leases where row_id = old.row_id;
  end if;
  return new;
end;
$$;
revoke all on function public.voiceup_fc_enforce_review_lease() from public, anon, authenticated, service_role;

drop trigger if exists voiceup_fc_rows_review_lease on public.voiceup_field_collection_rows;
create trigger voiceup_fc_rows_review_lease
  before update of review_status, extracted_fields on public.voiceup_field_collection_rows
  for each row execute function public.voiceup_fc_enforce_review_lease();

-- ---------------------------------------------------------------- assignment and reassignment
-- Reviewer assignment is validated against the team (active reviewer/coordinator whose area covers the work). Collector
-- assignment only sets the batch's assigned collector: row/sheet collector attribution is evidence and is never rewritten.
create or replace function public.voiceup_fc_reassign_work_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_batch_id uuid default null,
  p_sheet_ids uuid[] default null,
  p_reviewer_user_id uuid default null,
  p_clear_reviewer boolean default false,
  p_collector_user_id uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_wide boolean;
  v_jur text[];
  v_sheet record;
  v_batch public.voiceup_field_collection_batches%rowtype;
  v_target text[];
  v_sheets integer := 0;
  v_leases integer := 0;
  v_n integer;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_actor is null or not coalesce((v_auth ->> 'authorized')::boolean, false) or not coalesce((v_auth ->> 'canAssign')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_assignment_forbidden';
  end if;
  v_wide := coalesce((v_auth ->> 'campaignWide')::boolean, false);
  v_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));
  if (p_batch_id is null) = (p_sheet_ids is null) or (p_reviewer_user_id is not null and p_clear_reviewer)
     or (p_reviewer_user_id is null and not p_clear_reviewer and p_collector_user_id is null)
     or coalesce(array_length(p_sheet_ids, 1), 0) > 1000 then
    raise exception using errcode = '22023', message = 'fc_assignment_invalid';
  end if;

  if p_batch_id is not null then
    select * into v_batch from public.voiceup_field_collection_batches b
    where b.batch_id = p_batch_id and b.workspace_id = p_workspace_id and b.campaign_id = p_campaign_id for update;
    if not found then raise exception using errcode = 'P0002', message = 'fc_batch_not_found'; end if;
  end if;

  -- every affected sheet must be inside the actor's area, and inside the assignee's area
  for v_sheet in
    select s.sheet_id, coalesce(b.jurisdiction_path, '{}'::text[]) as path
    from public.voiceup_field_collection_sheets s
    join public.voiceup_field_collection_batches b on b.batch_id = s.batch_id
    where s.workspace_id = p_workspace_id and s.campaign_id = p_campaign_id
      and ((p_batch_id is not null and s.batch_id = p_batch_id) or (p_sheet_ids is not null and s.sheet_id = any(p_sheet_ids)))
    for update of s
  loop
    v_target := v_sheet.path;
    if not v_wide and (cardinality(v_target) = 0 or public.voiceup_organise_path_contains(v_jur, v_target) is not true) then
      raise exception using errcode = '42501', message = 'fc_cross_jurisdiction_assignment_forbidden';
    end if;
    if p_reviewer_user_id is not null and not exists (
      select 1 from public.voiceup_field_collection_assignments a
      where a.workspace_id = p_workspace_id and a.campaign_id = p_campaign_id and a.actor_user_id = p_reviewer_user_id
        and a.status = 'active' and a.operational_role in ('reviewer', 'coordinator')
        and cardinality(a.jurisdiction_path) > 0
        and public.voiceup_organise_path_contains(a.jurisdiction_path, v_target) is true
    ) then
      raise exception using errcode = '22023', message = 'fc_assignee_not_eligible';
    end if;
    v_sheets := v_sheets + 1;
  end loop;
  if p_sheet_ids is not null and v_sheets <> (select count(distinct x) from unnest(p_sheet_ids) x) then
    raise exception using errcode = 'P0002', message = 'fc_sheet_not_found';
  end if;

  if p_collector_user_id is not null and not exists (
    select 1 from public.voiceup_field_collection_assignments a
    where a.workspace_id = p_workspace_id and a.campaign_id = p_campaign_id and a.actor_user_id = p_collector_user_id
      and a.status = 'active' and a.operational_role in ('collector', 'volunteer')
  ) then
    raise exception using errcode = '22023', message = 'fc_assignee_not_eligible';
  end if;

  if p_reviewer_user_id is not null or p_clear_reviewer then
    update public.voiceup_field_collection_sheets s
    set assigned_reviewer_user_id = p_reviewer_user_id, updated_at = clock_timestamp()
    where s.workspace_id = p_workspace_id and s.campaign_id = p_campaign_id
      and ((p_batch_id is not null and s.batch_id = p_batch_id) or (p_sheet_ids is not null and s.sheet_id = any(p_sheet_ids)));
    -- an active claim held by someone else on the moved work is released so the new assignment takes effect
    delete from public.voiceup_fc_review_leases l
    using public.voiceup_field_collection_rows r, public.voiceup_field_collection_sheets s
    where l.row_id = r.row_id and r.sheet_id = s.sheet_id
      and s.workspace_id = p_workspace_id and s.campaign_id = p_campaign_id
      and ((p_batch_id is not null and s.batch_id = p_batch_id) or (p_sheet_ids is not null and s.sheet_id = any(p_sheet_ids)))
      and l.leased_by is distinct from p_reviewer_user_id;
    get diagnostics v_leases = row_count;
  end if;
  if p_batch_id is not null then
    update public.voiceup_field_collection_batches b
    set assigned_reviewer_user_id = case when p_clear_reviewer then null else coalesce(p_reviewer_user_id, b.assigned_reviewer_user_id) end,
        assigned_collector_user_id = coalesce(p_collector_user_id, b.assigned_collector_user_id),
        updated_at = clock_timestamp()
    where b.batch_id = p_batch_id;
  end if;

  insert into public.voiceup_field_collection_audit (actor_user_id, workspace_id, campaign_id, result_code, audit_payload)
  values (v_actor, p_workspace_id, p_campaign_id, 'work_reassigned',
    jsonb_build_object('batchId', p_batch_id, 'sheetCount', v_sheets, 'reviewer', p_reviewer_user_id, 'clearReviewer', p_clear_reviewer,
      'collector', p_collector_user_id, 'leasesReleased', v_leases));
  v_n := v_sheets;
  return jsonb_build_object('sheetsUpdated', v_n, 'leasesReleased', v_leases);
end;
$$;

-- ---------------------------------------------------------------- parked (incomplete) rows
create or replace function public.voiceup_fc_parked_rows_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_limit integer default 100
) returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_wide boolean;
  v_jur text[];
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 100);
  v_items jsonb;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_actor is null or not coalesce((v_auth ->> 'authorized')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_followup_forbidden';
  end if;
  v_role := coalesce(v_auth ->> 'operationalRole', 'none');
  v_wide := coalesce((v_auth ->> 'campaignWide')::boolean, false);
  v_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));
  select coalesce(jsonb_agg(item order by parked_at, row_id), '[]'::jsonb) into v_items
  from (
    select f.parked_at, r.row_id, jsonb_build_object(
      'rowId', r.row_id, 'sheetId', r.sheet_id, 'batchId', r.batch_id, 'sheetRowIndex', r.sheet_row_index,
      'reportedSerialNumber', r.reported_serial_number, 'missingBeforeRow', r.missing_before_row,
      'extractedFields', r.extracted_fields, 'candidateValues', r.candidate_values, 'fieldConfidences', r.field_confidences,
      'conflictingFields', to_jsonb(r.conflicting_fields), 'missingFields', to_jsonb(r.missing_fields),
      'evidenceBbox', r.evidence_bbox, 'consensusConfidence', r.consensus_confidence, 'reviewStatus', r.review_status,
      'failureReason', r.failure_reason, 'supporterId', r.supporter_id, 'rowVersion', r.row_version, 'createdAt', r.created_at,
      'privateStoragePath', s.private_storage_path, 'fileSha256', s.file_sha256, 'byteSize', s.byte_size,
      'sourceFilename', s.source_filename, 'sourcePageNumber', s.source_page_number, 'sourcePageCount', s.source_page_count,
      'originalDocumentId', s.original_document_id, 'originalDocumentSha256', s.original_document_sha256,
      'originalDocumentStoragePath', s.original_document_storage_path,
      'followup', jsonb_build_object('reasons', to_jsonb(f.reasons), 'note', f.note, 'parkedAt', f.parked_at, 'parkedBy', f.parked_by)) as item
    from public.voiceup_fc_row_followups f
    join public.voiceup_field_collection_rows r on r.row_id = f.row_id
    join public.voiceup_field_collection_sheets s on s.sheet_id = r.sheet_id
    where f.workspace_id = p_workspace_id and f.campaign_id = p_campaign_id and f.status = 'open'
      and r.review_status in ('pending', 'needs_review')
      and (
        v_wide
        or (v_role in ('collector', 'volunteer') and r.collector_user_id = v_actor)
        or (v_role in ('coordinator', 'reviewer') and cardinality(r.jurisdiction_path) > 0
            and public.voiceup_organise_path_contains(v_jur, r.jurisdiction_path) is true)
      )
    order by f.parked_at, r.row_id
    limit v_limit
  ) q;
  return jsonb_build_object('items', v_items, 'limit', v_limit, 'operationalRole', v_role);
end;
$$;

-- ---------------------------------------------------------------- customer-scale reconciliation
-- Per batch: do the counts the batch reports match what actually exists? Bounded pages, newest first.
create or replace function public.voiceup_fc_batch_reconciliation_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_limit integer default 50,
  p_before timestamptz default null
) returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_auth jsonb;
  v_wide boolean;
  v_jur text[];
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_items jsonb;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if auth.uid() is null or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or coalesce(v_auth ->> 'operationalRole', 'none') not in ('campaign_admin', 'coordinator', 'reviewer') then
    raise exception using errcode = '42501', message = 'fc_reconciliation_forbidden';
  end if;
  v_wide := coalesce((v_auth ->> 'campaignWide')::boolean, false);
  v_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  select coalesce(jsonb_agg(x.item order by x.updated_at desc, x.batch_id), '[]'::jsonb) into v_items
  from (
    select b.updated_at, b.batch_id, jsonb_build_object(
      'batchId', b.batch_id, 'status', b.status, 'updatedAt', b.updated_at,
      'jurisdictionPath', to_jsonb(b.jurisdiction_path),
      'reported', jsonb_build_object('sheets', b.total_sheets, 'rows', b.total_rows, 'approved', b.approved_rows, 'failed', b.failed_rows),
      'actual', jsonb_build_object('sheets', c.sheets, 'rows', c.rows, 'approved', c.approved, 'rejected', c.rejected,
        'open', c.open, 'parked', c.parked, 'failedRows', c.failed_rows, 'duplicateBlocked', c.dup),
      'sheetsByOcrStatus', c.ocr,
      'discrepancies', to_jsonb(array_remove(array[
        case when c.sheets <> b.total_sheets then 'sheet_count_mismatch' end,
        case when c.rows <> b.total_rows then 'row_count_mismatch' end,
        case when c.approved <> b.approved_rows then 'approved_count_mismatch' end,
        case when c.sheets_without_rows > 0 then 'sheets_without_rows' end,
        case when c.expected_mismatch > 0 then 'expected_row_count_mismatch' end,
        case when c.ocr_failed > 0 then 'ocr_failed_sheets' end
      ], null))
    ) as item
    from public.voiceup_field_collection_batches b
    cross join lateral (
      select
        (select count(*) from public.voiceup_field_collection_sheets s where s.batch_id = b.batch_id) as sheets,
        (select count(*) from public.voiceup_field_collection_sheets s where s.batch_id = b.batch_id and s.ocr_status = 'failed') as ocr_failed,
        (select coalesce(jsonb_object_agg(o.ocr_status, o.n), '{}'::jsonb) from (
           select s.ocr_status, count(*) n from public.voiceup_field_collection_sheets s where s.batch_id = b.batch_id group by 1) o) as ocr,
        (select count(*) from public.voiceup_field_collection_rows r where r.batch_id = b.batch_id) as rows,
        (select count(*) from public.voiceup_field_collection_rows r where r.batch_id = b.batch_id and r.review_status = 'approved') as approved,
        (select count(*) from public.voiceup_field_collection_rows r where r.batch_id = b.batch_id and r.review_status = 'rejected') as rejected,
        (select count(*) from public.voiceup_field_collection_rows r where r.batch_id = b.batch_id and r.review_status = 'failed') as failed_rows,
        (select count(*) from public.voiceup_field_collection_rows r where r.batch_id = b.batch_id and r.review_status = 'duplicate_blocked') as dup,
        (select count(*) from public.voiceup_field_collection_rows r where r.batch_id = b.batch_id and r.review_status in ('pending', 'needs_review')
           and not exists (select 1 from public.voiceup_fc_row_followups f where f.row_id = r.row_id and f.status = 'open')) as open,
        (select count(*) from public.voiceup_fc_row_followups f join public.voiceup_field_collection_rows r on r.row_id = f.row_id
           where r.batch_id = b.batch_id and f.status = 'open') as parked,
        (select count(*) from public.voiceup_field_collection_sheets s where s.batch_id = b.batch_id
           and s.ocr_status in ('consensus_ready', 'needs_review', 'ocr_complete')
           and not exists (select 1 from public.voiceup_field_collection_rows r where r.sheet_id = s.sheet_id)) as sheets_without_rows,
        (select count(*) from public.voiceup_field_collection_sheets s where s.batch_id = b.batch_id and s.last_expected_row_count is not null
           and s.last_expected_row_count <> (select count(*) from public.voiceup_field_collection_rows r where r.sheet_id = s.sheet_id)) as expected_mismatch
    ) c
    where b.workspace_id = p_workspace_id and b.campaign_id = p_campaign_id
      and (p_before is null or b.updated_at < p_before)
      and (v_wide or (cardinality(b.jurisdiction_path) > 0 and public.voiceup_organise_path_contains(v_jur, b.jurisdiction_path) is true))
    order by b.updated_at desc, b.batch_id
    limit v_limit
  ) x;
  return jsonb_build_object('items', v_items, 'limit', v_limit);
end;
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public.voiceup_fc_upsert_team_member_v1(text, text, uuid, text, text[], integer, text) from public, anon;
revoke all on function public.voiceup_fc_team_overview_v1(text, text) from public, anon;
revoke all on function public.voiceup_fc_claim_review_work_v1(text, text, integer, integer, text[]) from public, anon;
revoke all on function public.voiceup_fc_release_review_work_v1(text, text, uuid[]) from public, anon;
revoke all on function public.voiceup_fc_claimed_rows_v1(text, text, integer) from public, anon;
grant execute on function public.voiceup_fc_claimed_rows_v1(text, text, integer) to authenticated;
revoke all on function public.voiceup_fc_resolve_geography_v1(text, text, integer) from public, anon;
revoke all on function public.voiceup_fc_park_row_v1(text, text, uuid, text[], text) from public, anon;
revoke all on function public.voiceup_fc_resolve_followup_v1(text, text, uuid) from public, anon;
revoke all on function public.voiceup_fc_pipeline_dashboard_v1(text, text, integer) from public, anon;
grant execute on function public.voiceup_fc_upsert_team_member_v1(text, text, uuid, text, text[], integer, text) to authenticated;
grant execute on function public.voiceup_fc_team_overview_v1(text, text) to authenticated;
grant execute on function public.voiceup_fc_claim_review_work_v1(text, text, integer, integer, text[]) to authenticated;
grant execute on function public.voiceup_fc_release_review_work_v1(text, text, uuid[]) to authenticated;
grant execute on function public.voiceup_fc_resolve_geography_v1(text, text, integer) to authenticated;
grant execute on function public.voiceup_fc_park_row_v1(text, text, uuid, text[], text) to authenticated;
grant execute on function public.voiceup_fc_resolve_followup_v1(text, text, uuid) to authenticated;
grant execute on function public.voiceup_fc_pipeline_dashboard_v1(text, text, integer) to authenticated;
revoke all on function public.voiceup_fc_reassign_work_v1(text, text, uuid, uuid[], uuid, boolean, uuid) from public, anon;
revoke all on function public.voiceup_fc_parked_rows_v1(text, text, integer) from public, anon;
revoke all on function public.voiceup_fc_batch_reconciliation_v1(text, text, integer, timestamptz) from public, anon;
grant execute on function public.voiceup_fc_reassign_work_v1(text, text, uuid, uuid[], uuid, boolean, uuid) to authenticated;
grant execute on function public.voiceup_fc_parked_rows_v1(text, text, integer) to authenticated;
grant execute on function public.voiceup_fc_batch_reconciliation_v1(text, text, integer, timestamptz) to authenticated;

commit;
