-- Serial numbers describe the paper. Sheet row indexes describe storage.
create table public.voiceup_fc_manual_receipts (
  actor uuid not null, request_id uuid not null, sheet_id uuid not null,
  slot integer not null, payload_hash text not null, receipt jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key(actor,request_id), unique(sheet_id,slot)
);
alter table public.voiceup_fc_manual_receipts enable row level security;
revoke all on public.voiceup_fc_manual_receipts from public, anon, authenticated;

-- Preserve the actor, batch, assignment and geography checks from 20261215160000.
create or replace function public.voiceup_fc_upsert_sheet_rows_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_batch_id uuid,
  p_sheet_id uuid,
  p_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_request uuid;
  v_slot integer;
  v_hash text;
  v_prior public.voiceup_fc_manual_receipts%rowtype;
  v_result jsonb;
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_actor_jur text[];
  v_sheet public.voiceup_field_collection_sheets%rowtype;
  v_batch public.voiceup_field_collection_batches%rowtype;
  v_target_collector uuid;
  v_target_reviewer uuid;
  v_target_jur text[];
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'authorized')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_row_write_forbidden';
  end if;

  v_role := coalesce(v_auth ->> 'operationalRole', 'none');
  if v_role not in ('campaign_admin', 'coordinator', 'reviewer', 'collector', 'volunteer')
     or (not coalesce((v_auth ->> 'canCapture')::boolean, false) and not coalesce((v_auth ->> 'canReview')::boolean, false)) then
    raise exception using errcode = '42501', message = 'fc_row_write_forbidden';
  end if;

  select s.* into v_sheet
  from public.voiceup_field_collection_sheets s
  where s.sheet_id = p_sheet_id
    and s.batch_id = p_batch_id
    and s.workspace_id = p_workspace_id
    and s.campaign_id = p_campaign_id for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'fc_sheet_not_found';
  end if;

  select b.* into v_batch
  from public.voiceup_field_collection_batches b
  where b.batch_id = p_batch_id
    and b.workspace_id = p_workspace_id
    and b.campaign_id = p_campaign_id;

  v_target_collector := coalesce(v_sheet.collector_user_id, v_batch.collector_user_id);
  v_target_reviewer := coalesce(v_sheet.assigned_reviewer_user_id, v_batch.assigned_reviewer_user_id);
  v_target_jur := coalesce(nullif(v_sheet.jurisdiction_path, '{}'::text[]), v_batch.jurisdiction_path, '{}'::text[]);
  v_actor_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  if v_role in ('collector', 'volunteer') and v_target_collector is distinct from v_actor then
    raise exception using errcode = '42501', message = 'fc_cross_collector_write_forbidden';
  end if;

  if v_role = 'reviewer' and v_target_reviewer is not null and v_target_reviewer is distinct from v_actor then
    raise exception using errcode = '42501', message = 'fc_reviewer_assignment_mismatch';
  end if;

  if not coalesce((v_auth ->> 'campaignWide')::boolean, false)
     and (
       v_role in ('coordinator', 'reviewer')
       or coalesce(cardinality(v_actor_jur), 0) > 0
     ) then
    if coalesce(cardinality(v_target_jur), 0) = 0
       or public.voiceup_organise_path_contains(v_actor_jur, v_target_jur) is not true then
      raise exception using errcode = '42501', message = 'fc_cross_jurisdiction_write_forbidden';
    end if;
  end if;
  if p_rows->0 ? 'manualRequestId' then
    if jsonb_array_length(p_rows) <> 1 or nullif(trim(p_rows#>>'{0,extractedFields,name}'),'') is null then
      raise exception 'fc_manual_payload_invalid';
    end if;
    v_request := (p_rows#>>'{0,manualRequestId}')::uuid;
    v_hash := encode(sha256(convert_to(p_rows::text,'UTF8')),'hex');
    select * into v_prior from public.voiceup_fc_manual_receipts
      where actor=v_actor and request_id=v_request;
    if found then
      if v_prior.sheet_id <> p_sheet_id or v_prior.payload_hash <> v_hash then
        raise exception 'fc_manual_retry_mismatch';
      end if;
      return v_prior.receipt;
    end if;
    select greatest(coalesce(max(sheet_row_index),0),
      coalesce((select max(slot) from public.voiceup_fc_manual_receipts where sheet_id=p_sheet_id),0))+1
      into v_slot from public.voiceup_field_collection_rows where sheet_id=p_sheet_id;
    p_rows := jsonb_set(p_rows,'{0,sheetRowIndex}',to_jsonb(v_slot));
  end if;
  v_result := public.voiceup_fc_apply_rows_core_v1(
    p_workspace_id,p_campaign_id,p_batch_id,p_sheet_id,null,null,v_actor,p_rows);
  if v_request is not null then
    if (v_result->>'insertedCount')::int is distinct from 1 or not exists (
      select 1 from public.voiceup_field_collection_rows where sheet_id=p_sheet_id and sheet_row_index=v_slot
    ) then raise exception 'fc_manual_append_failed'; end if;
    v_result := v_result || jsonb_build_object('manualSlot',v_slot);
    insert into public.voiceup_fc_manual_receipts(actor,request_id,sheet_id,slot,payload_hash,receipt)
      values(v_actor,v_request,p_sheet_id,v_slot,v_hash,v_result);
  end if;
  return v_result;
end;
$$;

create table public.voiceup_fc_source_checks (
  check_id uuid primary key default gen_random_uuid(), sheet_id uuid not null,
  actor uuid not null, checked_at timestamptz not null default clock_timestamp(),
  source_count integer not null check(source_count>0),
  exclusions integer not null check(exclusions>=0), explanation text not null,
  checked_rows jsonb not null, invalidated_at timestamptz
);
create unique index voiceup_fc_current_check on public.voiceup_fc_source_checks(sheet_id) where invalidated_at is null;
alter table public.voiceup_fc_source_checks enable row level security;
revoke all on public.voiceup_fc_source_checks from public, anon, authenticated;

create function public.voiceup_fc_source_check_v1(
 p_workspace_id text,p_campaign_id text,p_batch_id uuid,p_sheet_id uuid,
 p_checked jsonb,p_count integer,p_excluded integer,p_reason text,p_confirm boolean
) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_rows jsonb;
  v_count integer;
  v_issues boolean;
  v_auth jsonb;
  v_actor uuid := auth.uid();
  v_role text;
  v_actor_jur text[];
  v_sheet public.voiceup_field_collection_sheets%rowtype;
  v_batch public.voiceup_field_collection_batches%rowtype;
  v_target_collector uuid;
  v_target_reviewer uuid;
  v_target_jur text[];
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if not coalesce((v_auth ->> 'authorized')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_row_write_forbidden';
  end if;

  v_role := coalesce(v_auth ->> 'operationalRole', 'none');
  if v_role not in ('campaign_admin', 'coordinator', 'reviewer', 'collector', 'volunteer')
     or (not coalesce((v_auth ->> 'canCapture')::boolean, false) and not coalesce((v_auth ->> 'canReview')::boolean, false)) then
    raise exception using errcode = '42501', message = 'fc_row_write_forbidden';
  end if;

  select s.* into v_sheet
  from public.voiceup_field_collection_sheets s
  where s.sheet_id = p_sheet_id
    and s.batch_id = p_batch_id
    and s.workspace_id = p_workspace_id
    and s.campaign_id = p_campaign_id for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'fc_sheet_not_found';
  end if;

  select b.* into v_batch
  from public.voiceup_field_collection_batches b
  where b.batch_id = p_batch_id
    and b.workspace_id = p_workspace_id
    and b.campaign_id = p_campaign_id;

  v_target_collector := coalesce(v_sheet.collector_user_id, v_batch.collector_user_id);
  v_target_reviewer := coalesce(v_sheet.assigned_reviewer_user_id, v_batch.assigned_reviewer_user_id);
  v_target_jur := coalesce(nullif(v_sheet.jurisdiction_path, '{}'::text[]), v_batch.jurisdiction_path, '{}'::text[]);
  v_actor_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));

  if v_role in ('collector', 'volunteer') and v_target_collector is distinct from v_actor then
    raise exception using errcode = '42501', message = 'fc_cross_collector_write_forbidden';
  end if;

  if v_role = 'reviewer' and v_target_reviewer is not null and v_target_reviewer is distinct from v_actor then
    raise exception using errcode = '42501', message = 'fc_reviewer_assignment_mismatch';
  end if;

  if not coalesce((v_auth ->> 'campaignWide')::boolean, false)
     and (
       v_role in ('coordinator', 'reviewer')
       or coalesce(cardinality(v_actor_jur), 0) > 0
     ) then
    if coalesce(cardinality(v_target_jur), 0) = 0
       or public.voiceup_organise_path_contains(v_actor_jur, v_target_jur) is not true then
      raise exception using errcode = '42501', message = 'fc_cross_jurisdiction_write_forbidden';
    end if;
  end if;
  if not coalesce((v_auth->>'canApprove')::boolean,false) or p_confirm is not true
     or nullif(trim(v_sheet.private_storage_path),'') is null then raise exception 'fc_source_review_required'; end if;
  if not exists(select 1 from storage.objects o where o.bucket_id=v_sheet.private_storage_bucket
      and o.name=v_sheet.private_storage_path) then raise exception 'fc_private_evidence_missing'; end if;
  if v_sheet.original_document_id is not null and not exists (
    select 1 from public.voiceup_field_collection_source_documents d
    join storage.objects o on o.bucket_id=d.private_storage_bucket and o.name=d.private_storage_path
    where d.document_id=v_sheet.original_document_id and d.batch_id=p_batch_id and d.workspace_id=p_workspace_id
    and d.campaign_id=p_campaign_id and d.upload_verified and d.page_count=v_sheet.source_page_count
    and v_sheet.source_page_number between 1 and d.page_count
  ) then raise exception 'fc_source_document_unverified'; end if;
  if coalesce(v_sheet.source_page_count,1)>1 and (v_sheet.original_document_id is null or exists (
    select 1 from generate_series(1,v_sheet.source_page_count) page_no where not exists (
      select 1 from public.voiceup_field_collection_sheets p
      where p.workspace_id=p_workspace_id and p.campaign_id=p_campaign_id and p.batch_id=p_batch_id
      and p.original_document_id=v_sheet.original_document_id and p.source_page_number=page_no
      and exists(select 1 from storage.objects o where o.bucket_id=p.private_storage_bucket and o.name=p.private_storage_path)
    ))) then raise exception 'fc_source_page_missing'; end if;
  select jsonb_object_agg(row_id::text,row_version),count(*) filter(where review_status<>'rejected'),
    bool_or(reported_serial_number is distinct from seq or missing_before_row or review_status='rejected')
    into v_rows,v_count,v_issues from (
      select r.*, row_number() over(order by sheet_row_index) seq
      from public.voiceup_field_collection_rows r where sheet_id=p_sheet_id
    ) a;
  if v_rows is null or v_rows is distinct from p_checked then raise exception 'fc_refresh_all_source_rows'; end if;
  if p_count is null or p_excluded is null or p_count-p_excluded<>v_count or
    ((v_issues or p_excluded>0) and nullif(trim(p_reason),'') is null)
    then raise exception 'fc_source_reconciliation_required'; end if;
  update public.voiceup_fc_source_checks set invalidated_at=clock_timestamp()
    where sheet_id=p_sheet_id and invalidated_at is null;
  insert into public.voiceup_fc_source_checks(sheet_id,actor,source_count,exclusions,explanation,checked_rows)
    values(p_sheet_id,v_actor,p_count,p_excluded,coalesce(p_reason,''),p_checked);
  return jsonb_build_object('checked',v_count);
end;
$$;
revoke all on function public.voiceup_fc_source_check_v1(text,text,uuid,uuid,jsonb,integer,integer,text,boolean) from public,anon;
grant execute on function public.voiceup_fc_source_check_v1(text,text,uuid,uuid,jsonb,integer,integer,text,boolean) to authenticated;

create function public.voiceup_fc_source_guard_v1() returns trigger language plpgsql security definer
set search_path=pg_catalog,public as $$
declare
  v_sheet uuid := case when tg_op='DELETE' then old.sheet_id else new.sheet_id end;
begin
  perform 1 from public.voiceup_field_collection_sheets where sheet_id=v_sheet for update;
  -- Reject legacy row-one overwrites and unversioned replacements. The explicit
  -- manual placeholder remains fillable. Versioned reviewer decisions use their own RPC.
  if tg_op='UPDATE' and old.row_version=new.row_version and old.extracted_fields<>new.extracted_fields
     and old.extracted_fields<>'{}'::jsonb and old.review_status in ('pending','needs_review')
     and old.review_status=new.review_status then raise exception 'fc_versioned_edit_required'; end if;
  if tg_op='INSERT' and exists(select 1 from public.voiceup_fc_manual_receipts
    where sheet_id=v_sheet and slot=new.sheet_row_index) then raise exception 'fc_manual_slot_reserved'; end if;
  if tg_op='UPDATE' and (old.sheet_id,old.sheet_row_index) is distinct from (new.sheet_id,new.sheet_row_index)
    then raise exception 'fc_row_identity_immutable'; end if;
  if tg_op<>'DELETE' and new.review_status='approved' then
    if tg_op='INSERT' then raise exception 'fc_source_review_required'; end if;
    if old.review_status<>'approved' and not exists (
      select 1 from public.voiceup_fc_source_checks c where c.sheet_id=v_sheet and invalidated_at is null
        and (c.checked_rows->>old.row_id::text)::bigint=old.row_version
    ) then raise exception 'fc_source_review_required'; end if;
  elsif tg_op<>'UPDATE' or old.extracted_fields is distinct from new.extracted_fields
    or old.reported_serial_number is distinct from new.reported_serial_number
    or old.review_status is distinct from new.review_status then
    if tg_op='UPDATE' and new.row_version=old.row_version then
      new.row_version := old.row_version+1;
    end if;
    update public.voiceup_fc_source_checks set invalidated_at=clock_timestamp()
      where sheet_id=v_sheet and invalidated_at is null;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
create trigger voiceup_fc_source_guard before insert or update or delete on public.voiceup_field_collection_rows
for each row execute function public.voiceup_fc_source_guard_v1();
