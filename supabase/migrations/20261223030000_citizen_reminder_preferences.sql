-- CampaignOS P0: Opt-In Citizen Reminder Preferences (Consent-Controlled, Frequency-Capped)
-- Stores explicit per-campaign, per-channel reminder preferences. Automated external
-- delivery remains disabled unless authorized provider credentials are enabled (INR 0).
-- Timestamp strictly above 20261223020000.

begin;

create table if not exists public.voiceup_citizen_reminder_preferences (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  campaign_id text not null check (char_length(btrim(campaign_id)) between 1 and 160),
  user_id uuid not null references auth.users(id) on delete cascade,
  channel text not null check (channel in ('email', 'whatsapp', 'sms')),
  frequency text not null default 'off' check (frequency in ('off', 'daily', 'weekly', 'monthly')),
  purpose text not null default 'campaign_updates' check (char_length(purpose) <= 120),
  max_per_month integer not null default 0 check (max_per_month between 0 and 31),
  consent_version text not null default 'reminder-v1',
  opted_in_at timestamptz,
  opted_out_at timestamptz,
  revision integer not null default 1 check (revision >= 1),
  updated_at timestamptz not null default clock_timestamp(),
  unique (workspace_id, campaign_id, user_id, channel)
);

alter table public.voiceup_citizen_reminder_preferences enable row level security;
revoke all on public.voiceup_citizen_reminder_preferences from public, anon, authenticated;

create or replace function public.voiceup_get_my_reminder_preferences(
  p_workspace_id text,
  p_campaign_id text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_rows jsonb;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'reminder_auth_required';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'channel', r.channel,
    'frequency', r.frequency,
    'purpose', r.purpose,
    'maxPerMonth', r.max_per_month,
    'consentVersion', r.consent_version,
    'optedInAt', r.opted_in_at,
    'optedOutAt', r.opted_out_at,
    'revision', r.revision,
    'updatedAt', r.updated_at
  ) order by r.channel), '[]'::jsonb)
  into v_rows
  from public.voiceup_citizen_reminder_preferences r
  where r.workspace_id = p_workspace_id
    and r.campaign_id = p_campaign_id
    and r.user_id = auth.uid();

  return jsonb_build_object(
    'automatedDeliveryEnabled', false,
    'preferences', v_rows
  );
end;
$$;

revoke all on function public.voiceup_get_my_reminder_preferences(text, text) from public, anon;
grant execute on function public.voiceup_get_my_reminder_preferences(text, text) to authenticated;

create or replace function public.voiceup_save_my_reminder_preference(
  p_workspace_id text,
  p_campaign_id text,
  p_channel text,
  p_frequency text,
  p_explicit_opt_in boolean,
  p_expected_revision integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_existing public.voiceup_citizen_reminder_preferences%rowtype;
  v_row public.voiceup_citizen_reminder_preferences%rowtype;
  v_cap integer;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'reminder_auth_required';
  end if;
  if p_channel not in ('email', 'whatsapp', 'sms')
     or p_frequency not in ('off', 'daily', 'weekly', 'monthly') then
    raise exception using errcode = '22023', message = 'reminder_preference_invalid';
  end if;
  if p_frequency <> 'off' and coalesce(p_explicit_opt_in, false) is not true then
    raise exception using errcode = '42501', message = 'reminder_explicit_opt_in_required';
  end if;

  v_cap := case p_frequency
    when 'daily' then 31
    when 'weekly' then 5
    when 'monthly' then 1
    else 0
  end;

  select * into v_existing
  from public.voiceup_citizen_reminder_preferences
  where workspace_id = p_workspace_id and campaign_id = p_campaign_id
    and user_id = auth.uid() and channel = p_channel
  for update;

  if not found then
    if coalesce(p_expected_revision, 0) <> 0 then
      raise exception using errcode = '40001', message = 'reminder_revision_conflict';
    end if;
    insert into public.voiceup_citizen_reminder_preferences (
      workspace_id, campaign_id, user_id, channel, frequency, max_per_month,
      opted_in_at, opted_out_at, revision
    ) values (
      p_workspace_id, p_campaign_id, auth.uid(), p_channel, p_frequency, v_cap,
      case when p_frequency <> 'off' then clock_timestamp() else null end,
      case when p_frequency = 'off' then clock_timestamp() else null end,
      1
    ) returning * into v_row;
  else
    if v_existing.revision <> coalesce(p_expected_revision, v_existing.revision) then
      raise exception using errcode = '40001', message = 'reminder_revision_conflict';
    end if;
    update public.voiceup_citizen_reminder_preferences
    set frequency = p_frequency,
        max_per_month = v_cap,
        opted_in_at = case when p_frequency <> 'off' then clock_timestamp() else opted_in_at end,
        opted_out_at = case when p_frequency = 'off' then clock_timestamp() else null end,
        revision = revision + 1,
        updated_at = clock_timestamp()
    where id = v_existing.id
    returning * into v_row;
  end if;

  return jsonb_build_object(
    'automatedDeliveryEnabled', false,
    'channel', v_row.channel,
    'frequency', v_row.frequency,
    'maxPerMonth', v_row.max_per_month,
    'revision', v_row.revision,
    'optedInAt', v_row.opted_in_at,
    'optedOutAt', v_row.opted_out_at
  );
end;
$$;

revoke all on function public.voiceup_save_my_reminder_preference(text, text, text, text, boolean, integer) from public, anon;
grant execute on function public.voiceup_save_my_reminder_preference(text, text, text, text, boolean, integer) to authenticated;

commit;
