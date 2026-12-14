begin;

-- Provisioned principals enter this workflow through a trusted provider adapter.
-- Existing verified contact accounts cannot be converted into dependents.
create function public.voiceup_prepare_dependent_account(
  p_auth_user_id uuid, p_chosen_id text, p_referrer_account_id uuid
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare
  v_account public.voiceup_accounts%rowtype;
  v_chosen_id text := public.voiceup_normalize_universal_identifier('chosen_user_id', p_chosen_id);
begin
  if coalesce(auth.role(), '') <> 'service_role' or v_chosen_id is null then
    raise exception using errcode = '42501', message = 'voiceup:dependent_registration_denied';
  end if;
  perform 1 from public.voiceup_accounts r
  where r.account_id = p_referrer_account_id and r.status = 'active' and r.auth_user_id <> p_auth_user_id
    and (r.referrer_approval_status = 'approved'
         or (r.referrer_approval_status = 'not_required'
             and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  for share;
  if not found then raise exception using errcode = '42501', message = 'voiceup:dependent_registration_denied'; end if;

  select a.* into v_account from public.voiceup_accounts a join auth.users u on u.id = a.auth_user_id
  where a.auth_user_id = p_auth_user_id and u.deleted_at is null
    and u.raw_app_meta_data -> 'voiceup_dependent_principal' = 'true'::jsonb
  for update of a;
  if not found then raise exception using errcode = '42501', message = 'voiceup:dependent_registration_denied'; end if;

  if v_account.referrer_account_id = p_referrer_account_id and v_account.referrer_association_permanent
     and exists (select 1 from public.voiceup_account_identifiers i where i.account_id = v_account.account_id
       and i.identifier_kind = 'chosen_user_id' and i.normalized_value = v_chosen_id and i.active) then
    return v_account.account_id;
  end if;
  if v_account.referrer_account_id is not null or v_account.status <> 'active'
     or v_account.referrer_approval_status <> 'not_required'
     or v_account.promotion_eligible or v_account.gaupoints_eligible or v_account.certificate_download_eligible
     or exists (select 1 from public.voiceup_account_identifiers where account_id = v_account.account_id)
     or exists (select 1 from public.voiceup_account_supporter_links where account_id = v_account.account_id)
     or exists (select 1 from public.voiceup_supporter_accounts where auth_user_id = p_auth_user_id) then
    raise exception using errcode = '42501', message = 'voiceup:dependent_registration_denied';
  end if;

  insert into public.voiceup_account_identifiers(account_id, identifier_kind, normalized_value)
  values (v_account.account_id, 'chosen_user_id', v_chosen_id);
  update public.voiceup_accounts set referrer_account_id = p_referrer_account_id, referrer_association_permanent = true,
    referrer_approval_status = 'pending', status = 'suspended', updated_at = clock_timestamp()
  where account_id = v_account.account_id;
  return v_account.account_id;
end;
$$;

create function public.voiceup_decide_dependent_activation(p_dependent_id uuid, p_decision text)
returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_existing text;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null
     or p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception using errcode = '42501', message = 'voiceup:dependent_decision_denied';
  end if;
  select d.referrer_approval_status into v_existing
  from public.voiceup_accounts d join public.voiceup_accounts r on r.account_id = d.referrer_account_id
  where d.account_id = p_dependent_id and d.referrer_association_permanent
    and d.auth_user_id <> auth.uid() and r.auth_user_id = auth.uid() and r.status = 'active'
    and (r.referrer_approval_status = 'approved'
         or (r.referrer_approval_status = 'not_required'
             and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  for update of d for share of r;
  if not found or v_existing not in ('pending', p_decision) then
    raise exception using errcode = '42501', message = 'voiceup:dependent_decision_denied';
  end if;
  if v_existing = 'pending' then
    update public.voiceup_accounts set referrer_approval_status = p_decision,
      status = case when p_decision = 'approved' then 'active' else 'closed' end,
      updated_at = clock_timestamp() where account_id = p_dependent_id;
  end if;
  return p_decision;
end;
$$;

create table public.voiceup_dependent_participations (
  participation_id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null references public.voiceup_campaign_identity_registry(campaign_id) on delete restrict,
  consent_text text not null,
  submitted_at timestamptz not null default clock_timestamp(),
  decision text not null default 'pending' check (decision in ('pending', 'approved', 'rejected')),
  decided_at timestamptz,
  unique (account_id, workspace_id, campaign_id),
  check ((decision = 'pending') = (decided_at is null))
);
alter table public.voiceup_dependent_participations enable row level security;
revoke all on public.voiceup_dependent_participations from public, anon, authenticated, service_role;

-- Until the contact-free verification adapter is available, only campaigns
-- explicitly permitting direct participation without a required contact can queue.
create function public.voiceup_submit_dependent_participation(
  p_workspace_id text, p_campaign_id text, p_consent_text text, p_consent_granted boolean
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_account_id uuid; v_consent text; v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null or p_consent_granted is distinct from true then
    raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied';
  end if;
  select a.account_id into v_account_id from public.voiceup_accounts a
  where a.auth_user_id = auth.uid() and a.status = 'active' and a.referrer_approval_status = 'approved'
    and a.referrer_association_permanent
  for share;
  if not found then raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied'; end if;

  select i.campaign ->> 'consentText' into v_consent
  from public.voiceup_campaign_identity_registry c join public.voiceup_public_campaign_index i
    on i.campaign_id = c.campaign_id and i.workspace_id = c.workspace_id and lower(btrim(i.slug)) = c.normalized_slug
  where c.campaign_id = p_campaign_id and c.workspace_id = p_workspace_id
    and i.status = 'Published' and i.campaign -> 'screenOtpEnabled' = 'false'::jsonb
    and i.campaign -> 'smsOtpEnabled' = 'false'::jsonb
    and jsonb_typeof(i.campaign -> 'requiredFields') = 'array'
    and not ((i.campaign -> 'requiredFields') ?| array['phone', 'email']);
  if nullif(btrim(v_consent), '') is null or v_consent is distinct from p_consent_text then
    raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied';
  end if;

  insert into public.voiceup_dependent_participations (account_id, workspace_id, campaign_id, consent_text)
  values (v_account_id, p_workspace_id, p_campaign_id, v_consent)
  on conflict (account_id, workspace_id, campaign_id) do nothing;
  select participation_id into v_id from public.voiceup_dependent_participations
  where account_id = v_account_id and workspace_id = p_workspace_id and campaign_id = p_campaign_id and consent_text = v_consent;
  if not found then raise exception using errcode = '42501', message = 'voiceup:dependent_participation_denied'; end if;
  return v_id;
end;
$$;

create function public.voiceup_decide_dependent_participation(
  p_participation_id uuid, p_workspace_id text, p_campaign_id text, p_decision text
) returns text
language plpgsql security definer set search_path = pg_catalog, public
as $$
declare v_existing text;
begin
  if coalesce(auth.role(), '') <> 'authenticated' or auth.uid() is null
     or p_decision is null or p_decision not in ('approved', 'rejected') then
    raise exception using errcode = '42501', message = 'voiceup:dependent_decision_denied';
  end if;
  select p.decision into v_existing
  from public.voiceup_dependent_participations p
  join public.voiceup_accounts d on d.account_id = p.account_id
  join public.voiceup_accounts r on r.account_id = d.referrer_account_id
  where p.participation_id = p_participation_id and p.workspace_id = p_workspace_id and p.campaign_id = p_campaign_id
    and d.status = 'active' and d.referrer_approval_status = 'approved' and d.referrer_association_permanent
    and d.auth_user_id <> auth.uid() and r.auth_user_id = auth.uid() and r.status = 'active'
    and (r.referrer_approval_status = 'approved'
         or (r.referrer_approval_status = 'not_required'
             and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  for update of p for share of d, r;
  if not found or v_existing not in ('pending', p_decision) then
    raise exception using errcode = '42501', message = 'voiceup:dependent_decision_denied';
  end if;
  if v_existing = 'pending' then
    update public.voiceup_dependent_participations set decision = p_decision, decided_at = clock_timestamp()
    where participation_id = p_participation_id;
  end if;
  return p_decision;
end;
$$;

-- A referrer decision never creates a signature, assigns its ownership, or
-- enables benefits. A verified canonical signer and the existing flags are
-- required before a consumer can rely on eligibility for an individual benefit.
create function public.voiceup_get_dependent_participation_eligibility(p_workspace_id text, p_campaign_id text)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public
as $$
  select coalesce((
    select jsonb_build_object('promotion',a.promotion_eligible,'gauPoints',a.gaupoints_eligible,
      'certificate',a.certificate_download_eligible)
    from public.voiceup_accounts a join public.voiceup_dependent_participations p on p.account_id = a.account_id
    where auth.role() = 'authenticated' and a.auth_user_id = auth.uid() and a.status = 'active'
      and a.referrer_approval_status = 'approved' and a.profile_completion_status = 'complete'
      and p.workspace_id = p_workspace_id and p.campaign_id = p_campaign_id and p.decision = 'approved'
      and exists (select 1 from public.voiceup_account_supporter_links l
        join public.voiceup_workspaces w on w.id = l.workspace_id
        cross join lateral jsonb_array_elements(coalesce(w.data -> 'signers','[]'::jsonb)) s
        where l.account_id = a.account_id and l.workspace_id = p.workspace_id and l.campaign_id = p.campaign_id
          and s ->> 'id' = l.supporter_id and s ->> 'campaignId' = l.campaign_id and s ->> 'status' = 'verified')
  ), '{"promotion":false,"gauPoints":false,"certificate":false}'::jsonb);
$$;

-- A queue exposes the chosen ID and public campaign scope needed for review.
-- It never returns the Auth principal, contact, profile, or consent contents.
create function public.voiceup_list_dependent_reviews(p_expected_auth_user_id uuid)
returns jsonb
language sql stable security definer set search_path = pg_catalog, public
as $$
  with referrer as (
    select r.account_id from public.voiceup_accounts r
    where auth.role() = 'authenticated' and r.auth_user_id = auth.uid()
      and r.auth_user_id = p_expected_auth_user_id and r.status = 'active'
      and (r.referrer_approval_status = 'approved'
           or (r.referrer_approval_status = 'not_required'
               and public.voiceup_has_confirmed_login_identifier(r.auth_user_id)))
  ),
  dependents as (
    select d.account_id, d.referrer_approval_status, d.status, i.normalized_value as chosen_id
    from referrer r join public.voiceup_accounts d on d.referrer_account_id = r.account_id
    join public.voiceup_account_identifiers i on i.account_id = d.account_id and i.identifier_kind = 'chosen_user_id' and i.active
    where d.referrer_association_permanent
  )
  select jsonb_build_object('activations', coalesce((
    select jsonb_agg(x.item order by x.chosen_id) from (
      select d.chosen_id, jsonb_build_object('accountId', d.account_id, 'chosenId', d.chosen_id) as item
      from dependents d where d.referrer_approval_status = 'pending' order by d.chosen_id limit 50
    ) x
  ), '[]'::jsonb), 'participations', coalesce((
    select jsonb_agg(x.item order by x.submitted_at, x.participation_id) from (
      select p.submitted_at, p.participation_id, jsonb_build_object(
        'id', p.participation_id, 'chosenId', d.chosen_id, 'workspaceId', p.workspace_id,
        'campaignId', p.campaign_id, 'campaignTitle', coalesce(i.campaign ->> 'title', p.campaign_id)) as item
      from dependents d join public.voiceup_dependent_participations p on p.account_id = d.account_id
      left join public.voiceup_public_campaign_index i on i.workspace_id = p.workspace_id and i.campaign_id = p.campaign_id
      where d.status = 'active' and d.referrer_approval_status = 'approved' and p.decision = 'pending'
      order by p.submitted_at, p.participation_id limit 50
    ) x
  ), '[]'::jsonb));
$$;

revoke all on function public.voiceup_prepare_dependent_account(uuid,text,uuid) from public, anon, authenticated;
grant execute on function public.voiceup_prepare_dependent_account(uuid,text,uuid) to service_role;
revoke all on function public.voiceup_decide_dependent_activation(uuid,text),
  public.voiceup_submit_dependent_participation(text,text,text,boolean),
  public.voiceup_decide_dependent_participation(uuid,text,text,text),
  public.voiceup_get_dependent_participation_eligibility(text,text),
  public.voiceup_list_dependent_reviews(uuid) from public, anon, service_role;
grant execute on function public.voiceup_decide_dependent_activation(uuid,text),
  public.voiceup_submit_dependent_participation(text,text,text,boolean),
  public.voiceup_decide_dependent_participation(uuid,text,text,text),
  public.voiceup_get_dependent_participation_eligibility(text,text),
  public.voiceup_list_dependent_reviews(uuid) to authenticated;

notify pgrst, 'reload schema';
commit;
