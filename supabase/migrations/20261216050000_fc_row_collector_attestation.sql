-- FC: collector attestation of paper consent on a captured row.
-- Additive. Records what the collector says the participant agreed to on the paper form,
-- separately from the reviewer's approval consent (which stays authoritative and default-off).
-- The collector is stamped from auth.uid(), never from the request body.
begin;

create table if not exists public.voiceup_fc_row_collector_attestations (
  row_id uuid primary key references public.voiceup_field_collection_rows(row_id) on delete cascade,
  workspace_id text not null,
  campaign_id text not null,
  paper_consent_recorded boolean not null default false,
  sms_consent boolean not null default false,
  whatsapp_consent boolean not null default false,
  no_ongoing_communications boolean not null default false,
  collector_note text check (collector_note is null or char_length(collector_note) <= 500),
  attested_by uuid not null,
  attested_at timestamptz not null default now()
);

alter table public.voiceup_fc_row_collector_attestations enable row level security;
revoke all on public.voiceup_fc_row_collector_attestations from public, anon, authenticated;

create or replace function public.voiceup_fc_record_row_attestation_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_row_id uuid,
  p_consent jsonb,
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
  k text;
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_actor is null or not coalesce((v_auth ->> 'authorized')::boolean, false)
     or (not coalesce((v_auth ->> 'canCapture')::boolean, false)
         and not coalesce((v_auth ->> 'canReview')::boolean, false)) then
    raise exception using errcode = '42501', message = 'fc_attestation_forbidden';
  end if;
  v_role := coalesce(v_auth ->> 'operationalRole', 'none');

  if p_consent is null or jsonb_typeof(p_consent) <> 'object' then
    raise exception using errcode = '22023', message = 'fc_attestation_invalid';
  end if;
  for k in select jsonb_object_keys(p_consent) loop
    if k not in ('paperConsentRecorded', 'smsConsent', 'whatsappConsent', 'noOngoingCommunications')
       or jsonb_typeof(p_consent -> k) <> 'boolean' then
      raise exception using errcode = '22023', message = 'fc_attestation_invalid';
    end if;
  end loop;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception using errcode = '22023', message = 'fc_attestation_invalid';
  end if;

  select * into v_row from public.voiceup_field_collection_rows r
  where r.row_id = p_row_id and r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id
  for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'fc_row_not_found';
  end if;
  if v_row.review_status in ('approved', 'rejected', 'duplicate_blocked') then
    raise exception using errcode = '55000', message = 'fc_attestation_row_closed';
  end if;

  if v_role in ('collector', 'volunteer') and v_row.collector_user_id is distinct from v_actor then
    raise exception using errcode = '42501', message = 'fc_cross_collector_write_forbidden';
  end if;
  v_actor_jur := array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb)));
  if not coalesce((v_auth ->> 'campaignWide')::boolean, false)
     and (v_role in ('coordinator', 'reviewer') or coalesce(cardinality(v_actor_jur), 0) > 0) then
    if coalesce(cardinality(v_row.jurisdiction_path), 0) = 0
       or public.voiceup_organise_path_contains(v_actor_jur, v_row.jurisdiction_path) is not true then
      raise exception using errcode = '42501', message = 'fc_cross_jurisdiction_write_forbidden';
    end if;
  end if;

  insert into public.voiceup_fc_row_collector_attestations as a (
    row_id, workspace_id, campaign_id, paper_consent_recorded, sms_consent, whatsapp_consent,
    no_ongoing_communications, collector_note, attested_by, attested_at
  ) values (
    p_row_id, p_workspace_id, p_campaign_id,
    coalesce((p_consent ->> 'paperConsentRecorded')::boolean, false),
    coalesce((p_consent ->> 'smsConsent')::boolean, false),
    coalesce((p_consent ->> 'whatsappConsent')::boolean, false),
    coalesce((p_consent ->> 'noOngoingCommunications')::boolean, false),
    v_note, v_actor, now()
  )
  on conflict (row_id) do update set
    paper_consent_recorded = excluded.paper_consent_recorded,
    sms_consent = excluded.sms_consent,
    whatsapp_consent = excluded.whatsapp_consent,
    no_ongoing_communications = excluded.no_ongoing_communications,
    collector_note = excluded.collector_note,
    attested_by = excluded.attested_by,
    attested_at = excluded.attested_at;

  return jsonb_build_object('rowId', p_row_id, 'attestedBy', v_actor, 'recorded', true);
end;
$$;

-- Collector flow convenience: the client knows (sheet, row index) right after saving, not the row id.
-- Resolution is scoped to workspace/campaign; all authorization happens inside the delegated function.
create or replace function public.voiceup_fc_record_sheet_row_attestation_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_sheet_id uuid,
  p_sheet_row_index integer,
  p_consent jsonb,
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row_id uuid;
begin
  select r.row_id into v_row_id
  from public.voiceup_field_collection_rows r
  where r.sheet_id = p_sheet_id and r.sheet_row_index = p_sheet_row_index
    and r.workspace_id = p_workspace_id and r.campaign_id = p_campaign_id;
  if v_row_id is null then
    raise exception using errcode = 'P0002', message = 'fc_row_not_found';
  end if;
  return public.voiceup_fc_record_row_attestation_v1(p_workspace_id, p_campaign_id, v_row_id, p_consent, p_note);
end;
$$;

-- Reviewers (and the collector) read the attestation to prefill the review screen.
create or replace function public.voiceup_fc_get_row_attestations_v1(
  p_workspace_id text,
  p_campaign_id text,
  p_row_ids uuid[]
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
begin
  v_auth := public.voiceup_fc_actor_authorization(p_workspace_id, p_campaign_id);
  if v_actor is null or not coalesce((v_auth ->> 'authorized')::boolean, false) then
    raise exception using errcode = '42501', message = 'fc_attestation_forbidden';
  end if;
  v_role := coalesce(v_auth ->> 'operationalRole', 'none');
  if coalesce(array_length(p_row_ids, 1), 0) > 500 then
    raise exception using errcode = '22023', message = 'fc_attestation_invalid';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'rowId', a.row_id,
      'paperConsentRecorded', a.paper_consent_recorded,
      'smsConsent', a.sms_consent,
      'whatsappConsent', a.whatsapp_consent,
      'noOngoingCommunications', a.no_ongoing_communications,
      'collectorNote', a.collector_note,
      'attestedAt', a.attested_at))
    from public.voiceup_fc_row_collector_attestations a
    join public.voiceup_field_collection_rows r on r.row_id = a.row_id
    where a.row_id = any(p_row_ids)
      and a.workspace_id = p_workspace_id and a.campaign_id = p_campaign_id
      and (
        coalesce((v_auth ->> 'campaignWide')::boolean, false)
        or (v_role in ('collector', 'volunteer') and r.collector_user_id = v_actor)
        or (v_role in ('coordinator', 'reviewer')
            and public.voiceup_organise_path_contains(
              array(select jsonb_array_elements_text(coalesce(v_auth -> 'jurisdictionPath', '[]'::jsonb))),
              r.jurisdiction_path) is true)
      )
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.voiceup_fc_record_row_attestation_v1(text, text, uuid, jsonb, text) from public, anon;
revoke all on function public.voiceup_fc_get_row_attestations_v1(text, text, uuid[]) from public, anon;
revoke all on function public.voiceup_fc_record_sheet_row_attestation_v1(text, text, uuid, integer, jsonb, text) from public, anon;
grant execute on function public.voiceup_fc_record_sheet_row_attestation_v1(text, text, uuid, integer, jsonb, text) to authenticated;
grant execute on function public.voiceup_fc_record_row_attestation_v1(text, text, uuid, jsonb, text) to authenticated;
grant execute on function public.voiceup_fc_get_row_attestations_v1(text, text, uuid[]) to authenticated;

commit;
