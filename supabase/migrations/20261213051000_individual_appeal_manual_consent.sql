-- Durable authorization for supporter-managed letters. This is an evidence
-- record, not an outbox, and never admits a provider delivery job.
begin;

create table public.voiceup_individual_appeals (
  id uuid primary key default gen_random_uuid(),
  ownership_link_id uuid not null references public.voiceup_account_supporter_links(link_id) on delete restrict,
  request_id uuid not null,
  recipient_id text not null,
  recipient_snapshot jsonb not null,
  reviewed_title text not null check (char_length(reviewed_title) between 1 and 500),
  reviewed_appeal text not null check (char_length(reviewed_appeal) between 1 and 12000),
  shared_name text,
  locale text not null check (locale in ('en','hi','or')),
  consent_version text not null check (consent_version = 'individual-letter-v1'),
  consented_at timestamptz not null default clock_timestamp(),
  self_reported_submitted_at timestamptz,
  withdrawn_at timestamptz,
  unique (ownership_link_id, request_id)
);
create unique index voiceup_individual_appeals_one_active
  on public.voiceup_individual_appeals (ownership_link_id) where withdrawn_at is null;
alter table public.voiceup_individual_appeals enable row level security;
revoke all on public.voiceup_individual_appeals from public,anon,authenticated;

create function public.voiceup_individual_appeal_json(p_row public.voiceup_individual_appeals)
returns jsonb language sql immutable set search_path=pg_catalog as $$
  select jsonb_build_object(
    'id',p_row.id,'recipientId',p_row.recipient_id,'recipient',p_row.recipient_snapshot,
    'campaignTitle',p_row.reviewed_title,'appeal',p_row.reviewed_appeal,'includedName',p_row.shared_name,
    'locale',p_row.locale,'consentVersion',p_row.consent_version,'consentedAt',p_row.consented_at,
    'selfReportedSubmittedAt',p_row.self_reported_submitted_at,'withdrawnAt',p_row.withdrawn_at
  )
$$;
revoke all on function public.voiceup_individual_appeal_json(public.voiceup_individual_appeals) from public,anon,authenticated;

create function public.voiceup_manage_individual_appeal(
  p_expected_user_id uuid, p_campaign_id text, p_supporter_id text, p_action text,
  p_record_id uuid default null, p_request_id uuid default null, p_review jsonb default null
)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
  v_link public.voiceup_account_supporter_links%rowtype;
  v_row public.voiceup_individual_appeals%rowtype;
  v_workspace jsonb;
  v_signer jsonb;
  v_authority jsonb;
  v_recipient jsonb;
  v_recipient_id text;
  v_name text;
  v_title text;
  v_appeal text;
  v_locale text;
  v_history jsonb;
begin
  if auth.uid() is null or auth.uid() is distinct from p_expected_user_id
     or p_action is null or p_action not in ('list','consent','withdraw','report_submission') then
    raise exception using errcode='42501',message='individual_appeal_denied';
  end if;

  -- Ownership is resolved from the caller's permanent link, not identifier matches
  -- or a workspace id in the request. Lock the link to serialize all its changes.
  select l.* into strict v_link
    from public.voiceup_account_supporter_links l
    join public.voiceup_accounts a on a.account_id=l.account_id
    join auth.users u on u.id=a.auth_user_id
    where a.auth_user_id=auth.uid() and u.deleted_at is null
      and (p_action in ('list','withdraw')
           or (a.status='active' and a.referrer_approval_status in ('approved','not_required')))
      and l.campaign_id=p_campaign_id and l.supporter_id=p_supporter_id
    for update of l for share of a,u;

  if p_action='list' then
    if p_record_id is not null then
      select * into strict v_row from public.voiceup_individual_appeals
        where id=p_record_id and ownership_link_id=v_link.link_id;
    end if;
    select coalesce(jsonb_agg(public.voiceup_individual_appeal_json(h.stored) order by h.consented_at desc,h.id desc),'[]'::jsonb)
      into v_history
      from (select a as stored,a.consented_at,a.id
            from public.voiceup_individual_appeals a where a.ownership_link_id=v_link.link_id
            and (p_record_id is null or (a.consented_at,a.id)<(v_row.consented_at,v_row.id))
            order by a.consented_at desc,a.id desc limit 20) h;
    return v_history;
  end if;

  if p_action in ('withdraw','report_submission') then
    select * into strict v_row from public.voiceup_individual_appeals
      where id=p_record_id and ownership_link_id=v_link.link_id;
    if p_action='withdraw' and v_row.withdrawn_at is null then
      update public.voiceup_individual_appeals set withdrawn_at=clock_timestamp()
        where id=v_row.id returning * into v_row;
    elsif p_action='report_submission' and v_row.self_reported_submitted_at is null then
      if v_row.withdrawn_at is not null then
        raise exception using errcode='42501',message='individual_appeal_withdrawn';
      end if;
      update public.voiceup_individual_appeals set self_reported_submitted_at=clock_timestamp()
        where id=v_row.id returning * into v_row;
    end if;
    return public.voiceup_individual_appeal_json(v_row);
  end if;

  v_title := btrim(p_review->>'campaignTitle');
  v_appeal := btrim(p_review->>'appeal');
  v_locale := p_review->>'locale';
  v_name := nullif(btrim(p_review->>'includedName'),'');
  if p_request_id is null or p_review->>'consentVersion' is distinct from 'individual-letter-v1'
     or coalesce(char_length(v_title),0) not between 1 and 500
     or coalesce(char_length(v_appeal),0) not between 1 and 12000
     or coalesce(char_length(v_name),0)>500 or coalesce(v_locale,'') not in ('en','hi','or') then
    raise exception using errcode='22023',message='individual_appeal_invalid';
  end if;

  select * into v_row from public.voiceup_individual_appeals
    where ownership_link_id=v_link.link_id and request_id=p_request_id;
  if found then
    if v_row.reviewed_title is distinct from v_title or v_row.reviewed_appeal is distinct from v_appeal
       or v_row.shared_name is distinct from v_name or v_row.locale is distinct from v_locale
       or v_row.recipient_id is distinct from p_review->>'recipientId'
       or v_row.recipient_snapshot is distinct from p_review->'recipient' then
      raise exception using errcode='22023',message='individual_appeal_replay_mismatch';
    end if;
    return public.voiceup_individual_appeal_json(v_row);
  end if;

  select data into strict v_workspace from public.voiceup_workspaces
    where id=v_link.workspace_id;
  select value into strict v_signer from jsonb_array_elements(v_workspace->'signers')
    where value->>'campaignId'=v_link.campaign_id and value->>'id'=v_link.supporter_id
      and value->>'status'='verified';
  v_recipient_id := nullif(v_signer->>'selectedAuthorityId','');
  select a.value into strict v_authority from public.voiceup_public_campaign_index c
    cross join lateral jsonb_array_elements(c.authorities) a
    where c.workspace_id=v_link.workspace_id and c.campaign_id=v_link.campaign_id
      and c.status='Published' and a.value->>'id'=v_recipient_id;
  v_recipient := jsonb_build_object(
    'name',v_authority->>'name',
    'department',coalesce(v_authority->>'department',''),
    'position',coalesce(v_authority->>'position','')
  );
  if nullif(btrim(v_authority->>'name'),'') is null or v_authority->>'name'='New Authority'
     or v_recipient_id is distinct from p_review->>'recipientId'
     or v_recipient is distinct from p_review->'recipient'
     or (v_name is not null and v_name is distinct from btrim(v_signer->>'name')) then
    raise exception using errcode='42501',message='individual_appeal_review_changed';
  end if;

  insert into public.voiceup_individual_appeals
    (ownership_link_id,request_id,recipient_id,recipient_snapshot,reviewed_title,reviewed_appeal,shared_name,locale,consent_version)
    values (v_link.link_id,p_request_id,v_recipient_id,v_recipient,v_title,v_appeal,v_name,v_locale,'individual-letter-v1')
    returning * into v_row;
  return public.voiceup_individual_appeal_json(v_row);
exception when no_data_found or too_many_rows then
  raise exception using errcode='42501',message='individual_appeal_denied';
end;
$$;
revoke all on function public.voiceup_manage_individual_appeal(uuid,text,text,text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.voiceup_manage_individual_appeal(uuid,text,text,text,uuid,uuid,jsonb) to authenticated;

commit;
