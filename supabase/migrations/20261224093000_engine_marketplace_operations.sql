-- VoiceUp Engine forward migration (24 Dec 2026): marketplace operations. Earlier migrations unchanged.
--
-- The trading core every marketplace shares, whatever its industry: participant profiles, listings with operator approval,
-- public browsing, buyer requirements with confidential quotations (reverse marketplace) and orders. Each command checks
-- the licensed territory, category, feature and quantity (20261224090000) at the moment it runs.
-- No payment is taken or implied: an order records what was agreed and the commission that agreement accrues.
begin;

create table engine.participant_profile (
  installation_id uuid not null,
  membership_id uuid primary key,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 120),
  about text not null default '' check (char_length(about) <= 1000),
  verified_by uuid,
  verified_at timestamptz,
  updated_at timestamptz not null default now(),
  foreign key (installation_id, membership_id) references engine.membership(installation_id, membership_id) on delete restrict,
  check ((verified_by is null) = (verified_at is null))
);

-- Self-registration: a person applies to sell or serve; the marketplace owner decides. Nobody is added without both.
create table engine.participant_application (
  application_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  kind text not null check (kind in ('product', 'service')),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 120),
  about text not null default '' check (char_length(about) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decision_note text,
  decided_by uuid,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  check ((status = 'pending') = (decided_by is null))
);
create unique index participant_application_pending_idx on engine.participant_application (installation_id, account_id, kind) where status = 'pending';

create table engine.listing (
  listing_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict,
  kind text not null check (kind in ('product', 'service')),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  description text not null default '' check (char_length(description) <= 4000),
  category text[] not null check (cardinality(category) between 1 and 6),
  territory text[] not null check (cardinality(territory) <= 7),
  price_minor bigint not null check (price_minor between 0 and 1000000000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  stock integer check (stock >= 0),
  status text not null default 'pending' check (status in ('pending', 'published', 'rejected', 'withdrawn')),
  review_note text,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind = 'service' or stock is not null)
);
create index listing_browse_idx on engine.listing (installation_id, status, price_minor);
create index listing_member_idx on engine.listing (membership_id);

create table engine.buyer_requirement (
  requirement_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  buyer_account uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  details text not null default '' check (char_length(details) <= 4000),
  category text[] not null check (cardinality(category) between 1 and 6),
  territory text[] not null check (cardinality(territory) between 1 and 7),
  quantity integer not null check (quantity between 1 and 1000000),
  budget_minor bigint check (budget_minor > 0),
  share_budget boolean not null default false,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  needed_by date,
  expires_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'awarded', 'cancelled')),
  creation_key text not null check (char_length(creation_key) between 8 and 128),
  created_at timestamptz not null default now(),
  unique (installation_id, buyer_account, creation_key)
);
create index buyer_requirement_open_idx on engine.buyer_requirement (installation_id, expires_at) where status = 'open';

create table engine.quotation (
  quotation_id uuid primary key default gen_random_uuid(),
  requirement_id uuid not null references engine.buyer_requirement(requirement_id) on delete restrict,
  membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict,
  price_minor bigint not null check (price_minor between 0 and 1000000000000),
  lead_days integer not null check (lead_days between 0 and 730),
  note text not null default '' check (char_length(note) <= 2000),
  status text not null default 'submitted' check (status in ('submitted', 'withdrawn', 'accepted', 'declined')),
  revision integer not null default 1,
  updated_at timestamptz not null default now(),
  unique (requirement_id, membership_id)
);

create table engine.trade_order (
  order_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  buyer_account uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict,
  listing_id uuid references engine.listing(listing_id) on delete restrict,
  quotation_id uuid unique references engine.quotation(quotation_id) on delete restrict,
  title text not null,
  quantity integer not null check (quantity between 1 and 1000000),
  amount_minor bigint not null check (amount_minor >= 0),
  currency text not null,
  territory text[] not null,
  scheduled_for timestamptz,
  marketplace_commission_minor bigint not null check (marketplace_commission_minor >= 0),
  saas_commission_minor bigint not null check (saas_commission_minor >= 0),
  status text not null default 'placed' check (status in ('placed', 'accepted', 'fulfilled', 'completed', 'cancelled')),
  creation_key text not null check (char_length(creation_key) between 8 and 128),
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (installation_id, buyer_account, creation_key),
  check ((listing_id is null) <> (quotation_id is null))
);
create index trade_order_member_idx on engine.trade_order (membership_id, created_at desc);

create table engine.trade_event (
  event_id bigint generated always as identity primary key,
  installation_id uuid not null references engine.installation(installation_id) on delete restrict,
  subject_type text not null check (subject_type in ('application', 'profile', 'listing', 'requirement', 'quotation', 'order')),
  subject_id uuid not null,
  actor uuid not null,
  action text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index trade_event_subject_idx on engine.trade_event (subject_id, event_id);
create trigger trade_event_append_only before update or delete on engine.trade_event for each row execute function engine.append_only();

do $$ declare t text; r text; begin
  foreach t in array array['participant_profile', 'participant_application', 'listing', 'buyer_requirement', 'quotation', 'trade_order', 'trade_event'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------- rules

create function engine.log_trade(p_installation uuid, p_type text, p_id uuid, p_action text, p_detail jsonb default '{}') returns void language sql
set search_path = pg_catalog, engine as $$
  insert into engine.trade_event (installation_id, subject_type, subject_id, actor, action, detail) values (p_installation, p_type, p_id, auth.uid(), p_action, coalesce(p_detail, '{}'))
$$;

-- The caller's own selling membership: 'seller' for products, 'provider' for services. A regional scope is respected.
create function engine.my_selling_membership(p_installation uuid, p_kind text) returns uuid language sql stable set search_path = pg_catalog, engine as $$
  select m.membership_id from engine.membership m
  join engine.installation i on i.installation_id = m.installation_id and i.status = 'active'
  join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version
  where m.installation_id = p_installation and m.status = 'active' and m.account_id = engine.actor_account(auth.uid())
    and m.role_key <> 'installation-admin'
    and coalesce(v.roles -> m.role_key, '[]') ? engine.portal_action(case p_kind when 'product' then 'seller' when 'service' then 'provider' end)
  order by m.created_at limit 1
$$;
-- The release's own role for selling products or offering services, by portal permission rather than by name.
create function engine.selling_role(p_installation uuid, p_kind text) returns text language sql stable set search_path = pg_catalog, engine as $$
  select r.key from engine.installation i join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version, jsonb_each(v.roles) r
  where i.installation_id = p_installation and r.value ? engine.portal_action(case p_kind when 'product' then 'seller' when 'service' then 'provider' end) order by r.key limit 1
$$;
create function engine.owns_membership(p_membership uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select exists (select 1 from engine.membership where membership_id = p_membership and status = 'active' and account_id = engine.actor_account(auth.uid()))
$$;
create function engine.membership_scope_covers(p_membership uuid, p_territory text[]) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select exists (select 1 from engine.membership where membership_id = p_membership and status = 'active' and engine.covers(scope_path, p_territory))
$$;

create function engine.require_trading(p_installation uuid, p_feature text) returns void language plpgsql stable set search_path = pg_catalog, engine as $$
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if not exists (select 1 from engine.marketplace m join engine.installation i using (installation_id) where m.installation_id = p_installation and i.status = 'active') then
    perform engine.fail('404', 'marketplace_not_found');
  end if;
  if not engine.marketplace_live(p_installation) then perform engine.fail('503', 'installation_unavailable'); end if;
  if not engine.marketplace_feature(p_installation, p_feature) then perform engine.fail('403', 'feature_not_licensed', p_feature); end if;
end $$;

create function engine.require_right(p_installation uuid, p_membership uuid, p_territory text[], p_category text[]) returns void language plpgsql stable
set search_path = pg_catalog, engine as $$
begin
  if not engine.territory_valid(p_territory) then perform engine.fail('422', 'territory_not_recognised'); end if;
  if not exists (select 1 from engine.marketplace m join engine.saas_category c on c.business_id = m.business_id where m.installation_id = p_installation and c.path = p_category) then
    perform engine.fail('422', 'category_not_offered');
  end if;
  if not engine.marketplace_covers(p_installation, p_territory, p_category) then perform engine.fail('403', 'outside_marketplace_rights'); end if;
  if p_membership is not null and not (engine.participant_covers(p_installation, p_membership, p_territory, p_category) and engine.membership_scope_covers(p_membership, p_territory)) then
    perform engine.fail('403', 'outside_participant_rights');
  end if;
end $$;

create or replace function engine.marketplace_usage(p_installation uuid) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('admins', engine.portal_holders(p_installation, 'admin', null), 'sellers', engine.portal_holders(p_installation, 'seller', null),
    'providers', engine.portal_holders(p_installation, 'provider', null),
    'listings', (select count(*) from engine.listing where installation_id = p_installation and status in ('pending', 'published')))
$$;

-- ---------------------------------------------------------------- participants and listings

create function public.voiceup_engine_market_apply(p_installation_id uuid, p_kind text, p_display_name text, p_about text default '')
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_account uuid := engine.actor_account(auth.uid()); v_id uuid;
begin
  perform engine.require_trading(p_installation_id, 'listings');
  if v_account is null then perform engine.fail('422', 'actor_account_required'); end if;
  if p_kind is null or p_kind not in ('product', 'service') or engine.selling_role(p_installation_id, p_kind) is null then perform engine.fail('422', 'portal_not_offered'); end if;
  if engine.my_selling_membership(p_installation_id, p_kind) is not null then perform engine.fail('409', 'already_participant'); end if;
  if (select count(*) from engine.participant_application where account_id = v_account and created_at > now() - interval '1 day') >= 20 then perform engine.fail('429', 'too_many_applications'); end if;
  begin
    insert into engine.participant_application (installation_id, account_id, kind, display_name, about) values (p_installation_id, v_account, p_kind, btrim(p_display_name), coalesce(p_about, '')) returning application_id into v_id;
  exception when unique_violation then perform engine.fail('409', 'application_pending'); when check_violation or not_null_violation then perform engine.fail('400', 'invalid_profile'); end;
  perform engine.log_trade(p_installation_id, 'application', v_id, 'submitted');
  return jsonb_build_object('applicationId', v_id, 'status', 'pending');
end $$;

-- Applicants see their own; the marketplace administrator sees all, waiting ones first.
create function public.voiceup_engine_market_applications(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('applicationId', a.application_id, 'kind', a.kind, 'name', a.display_name, 'about', a.about, 'status', a.status, 'note', a.decision_note, 'at', a.created_at,
      'mine', a.account_id = engine.actor_account(auth.uid())) order by a.status <> 'pending', a.created_at desc)
    from engine.participant_application a where a.installation_id = p_installation_id and (v_admin or a.account_id = engine.actor_account(auth.uid()))), '[]');
end $$;

-- Who sells or serves here, on which plan. The owner sees everyone; a seller or provider sees only their own agreement.
create function public.voiceup_engine_market_participants(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('membershipId', m.membership_id, 'role', m.role_key, 'name', f.display_name, 'verified', f.verified_at is not null,
      'mine', m.account_id = engine.actor_account(auth.uid()), 'licence', (select engine.subscription_json(s) from engine.commercial_subscription s
        where s.membership_id = m.membership_id and s.status <> 'cancelled'), 'rights', engine.grants_json(m.installation_id, m.membership_id)) order by f.display_name, m.membership_id)
    from engine.membership m left join engine.participant_profile f using (membership_id)
    where m.installation_id = p_installation_id and m.status = 'active' and m.role_key <> 'installation-admin'
      and exists (select 1 from engine.participant_profile x where x.membership_id = m.membership_id)
      and (v_admin or m.account_id = engine.actor_account(auth.uid()))), '[]');
end $$;

-- Approval creates the membership and profile together; seats and licence are enforced by the membership itself.
create function public.voiceup_engine_market_review_application(p_application_id uuid, p_approve boolean, p_note text) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare a engine.participant_application; v_member uuid;
begin
  select * into a from engine.participant_application where application_id = p_application_id for update;
  if not found or not engine.can(auth.uid(), a.installation_id, 'engine.installation.manage') then perform engine.fail('404', 'application_not_found'); end if;
  if a.status <> 'pending' or p_approve is null then perform engine.fail('422', 'application_decided', a.status); end if;
  if not p_approve and char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  if p_approve then
    insert into engine.membership (installation_id, account_id, role_key, granted_by) values (a.installation_id, a.account_id, engine.selling_role(a.installation_id, a.kind), auth.uid())
    on conflict (installation_id, account_id, role_key, scope_path) do update set status = 'active', updated_at = now() returning membership_id into v_member;
    insert into engine.participant_profile (installation_id, membership_id, display_name, about) values (a.installation_id, v_member, a.display_name, a.about)
    on conflict (membership_id) do update set display_name = excluded.display_name, about = excluded.about, updated_at = now(), verified_by = null, verified_at = null;
  end if;
  update engine.participant_application set status = case when p_approve then 'approved' else 'rejected' end, decision_note = nullif(btrim(coalesce(p_note, '')), ''), decided_by = auth.uid(), decided_at = now()
    where application_id = p_application_id;
  perform engine.log_trade(a.installation_id, 'application', p_application_id, case when p_approve then 'approved' else 'rejected' end, jsonb_build_object('membershipId', v_member));
  return jsonb_build_object('applicationId', p_application_id, 'status', case when p_approve then 'approved' else 'rejected' end, 'membershipId', v_member);
end $$;

create function public.voiceup_engine_market_save_profile(p_installation_id uuid, p_kind text, p_display_name text, p_about text default '')
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_member uuid; v_changed boolean;
begin
  perform engine.require_trading(p_installation_id, 'listings');
  v_member := engine.my_selling_membership(p_installation_id, p_kind);
  if v_member is null then perform engine.fail('403', 'selling_role_required'); end if;
  if char_length(btrim(coalesce(p_display_name, ''))) not between 1 and 120 or char_length(coalesce(p_about, '')) > 1000 then perform engine.fail('400', 'invalid_profile'); end if;
  -- A changed name must be verified again; the operator verified a name, not an account.
  insert into engine.participant_profile (installation_id, membership_id, display_name, about) values (p_installation_id, v_member, btrim(p_display_name), coalesce(p_about, ''))
  on conflict (membership_id) do update set about = excluded.about, updated_at = now(),
    verified_by = case when engine.participant_profile.display_name = excluded.display_name then engine.participant_profile.verified_by end,
    verified_at = case when engine.participant_profile.display_name = excluded.display_name then engine.participant_profile.verified_at end,
    display_name = excluded.display_name
  returning verified_at is not null into v_changed;
  perform engine.log_trade(p_installation_id, 'profile', v_member, 'saved');
  return jsonb_build_object('membershipId', v_member, 'verified', v_changed);
end $$;

create function public.voiceup_engine_market_verify_participant(p_installation_id uuid, p_membership_id uuid, p_verified boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.can(auth.uid(), p_installation_id, 'engine.installation.manage') then perform engine.fail('404', 'marketplace_not_found'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  update engine.participant_profile set verified_by = case when p_verified then auth.uid() end, verified_at = case when p_verified then now() end
    where installation_id = p_installation_id and membership_id = p_membership_id;
  if not found then perform engine.fail('404', 'participant_not_found'); end if;
  perform engine.log_trade(p_installation_id, 'profile', p_membership_id, case when p_verified then 'verified' else 'verification_removed' end, jsonb_build_object('reason', btrim(p_reason)));
  return jsonb_build_object('membershipId', p_membership_id, 'verified', coalesce(p_verified, false));
end $$;

-- Creates or edits a listing. Every change waits for the marketplace operator's approval before buyers see it.
create function public.voiceup_engine_market_save_listing(p_installation_id uuid, p_listing_id uuid, p_input jsonb, p_expected_revision integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_member uuid; l engine.listing; v_kind text := p_input ->> 'kind'; v_category text[]; v_territory text[]; v_limit bigint; v_sub uuid;
begin
  perform engine.require_trading(p_installation_id, 'listings');
  perform engine.only_keys(p_input, array['kind', 'title', 'description', 'category', 'territory', 'priceMinor', 'currency', 'stock']);
  if v_kind is null or v_kind not in ('product', 'service') then perform engine.fail('400', 'invalid_listing', 'kind'); end if;
  v_member := engine.my_selling_membership(p_installation_id, v_kind);
  if v_member is null then perform engine.fail('403', 'selling_role_required'); end if;
  if not exists (select 1 from engine.participant_profile where membership_id = v_member) then perform engine.fail('422', 'profile_required'); end if;
  v_category := engine.text_path(p_input -> 'category'); v_territory := engine.text_path(p_input -> 'territory');
  perform engine.require_right(p_installation_id, v_member, v_territory, v_category);
  -- Limits are checked one listing at a time per marketplace.
  perform pg_advisory_xact_lock(hashtextextended('engine.listings:' || p_installation_id::text, 0));
  if p_listing_id is not null then
    select * into l from engine.listing where listing_id = p_listing_id and installation_id = p_installation_id and membership_id = v_member for update;
    if not found then perform engine.fail('404', 'listing_not_found'); end if;
    if l.revision is distinct from p_expected_revision then perform engine.fail('409', 'listing_revision_conflict', l.revision::text); end if;
    if l.kind <> v_kind then perform engine.fail('400', 'invalid_listing', 'kind'); end if;
  end if;
  if l.listing_id is null or l.status not in ('pending', 'published') then
    select engine.subscription_limit(subscription_id, 'listings') into v_limit from engine.commercial_subscription where installation_id = p_installation_id and subject_type = 'marketplace' and status <> 'cancelled';
    if v_limit is not null and (select count(*) from engine.listing where installation_id = p_installation_id and status in ('pending', 'published')) >= v_limit then
      perform engine.fail('403', 'plan_limit_reached', 'listings');
    end if;
    select subscription_id into v_sub from engine.commercial_subscription where membership_id = v_member and subject_type = 'participant' and status <> 'cancelled';
    v_limit := engine.subscription_limit(v_sub, 'listings');
    if v_sub is not null and v_limit is not null and (select count(*) from engine.listing where membership_id = v_member and status in ('pending', 'published')) >= v_limit then
      perform engine.fail('403', 'participant_limit_reached', 'listings');
    end if;
  end if;
  begin
    if l.listing_id is null then
      insert into engine.listing (installation_id, membership_id, kind, title, description, category, territory, price_minor, currency, stock)
      values (p_installation_id, v_member, v_kind, btrim(p_input ->> 'title'), coalesce(p_input ->> 'description', ''), v_category, v_territory,
        (p_input ->> 'priceMinor')::bigint, p_input ->> 'currency', (p_input ->> 'stock')::integer) returning * into l;
    else
      update engine.listing set title = btrim(p_input ->> 'title'), description = coalesce(p_input ->> 'description', ''), category = v_category, territory = v_territory,
        price_minor = (p_input ->> 'priceMinor')::bigint, currency = p_input ->> 'currency', stock = (p_input ->> 'stock')::integer, status = 'pending', review_note = null,
        revision = revision + 1, updated_at = now() where listing_id = l.listing_id returning * into l;
    end if;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_listing'); end;
  perform engine.log_trade(p_installation_id, 'listing', l.listing_id, 'submitted', jsonb_build_object('revision', l.revision, 'priceMinor', l.price_minor));
  return jsonb_build_object('listingId', l.listing_id, 'status', l.status, 'revision', l.revision);
end $$;

create function public.voiceup_engine_market_withdraw_listing(p_listing_id uuid, p_expected_revision integer) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare l engine.listing;
begin
  select * into l from engine.listing where listing_id = p_listing_id for update;
  if not found or not engine.owns_membership(l.membership_id) then perform engine.fail('404', 'listing_not_found'); end if;
  if l.revision is distinct from p_expected_revision then perform engine.fail('409', 'listing_revision_conflict', l.revision::text); end if;
  update engine.listing set status = 'withdrawn', revision = revision + 1, updated_at = now() where listing_id = p_listing_id;
  perform engine.log_trade(l.installation_id, 'listing', p_listing_id, 'withdrawn');
  return jsonb_build_object('listingId', p_listing_id, 'status', 'withdrawn', 'revision', l.revision + 1);
end $$;

create function public.voiceup_engine_market_review_listing(p_listing_id uuid, p_expected_revision integer, p_publish boolean, p_note text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; v_status text := case when p_publish then 'published' else 'rejected' end;
begin
  select * into l from engine.listing where listing_id = p_listing_id for update;
  if not found or not engine.can(auth.uid(), l.installation_id, 'engine.installation.manage') then perform engine.fail('404', 'listing_not_found'); end if;
  if l.revision is distinct from p_expected_revision then perform engine.fail('409', 'listing_revision_conflict', l.revision::text); end if;
  if l.status not in ('pending', 'published') or p_publish is null then perform engine.fail('422', 'listing_not_reviewable', l.status); end if;
  if not p_publish and char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  if p_publish then
    perform engine.require_trading(l.installation_id, 'listings');
    perform engine.require_right(l.installation_id, l.membership_id, l.territory, l.category);
  end if;
  update engine.listing set status = v_status, review_note = nullif(btrim(coalesce(p_note, '')), ''), revision = revision + 1, updated_at = now() where listing_id = p_listing_id;
  perform engine.log_trade(l.installation_id, 'listing', p_listing_id, v_status, jsonb_build_object('note', p_note));
  return jsonb_build_object('listingId', p_listing_id, 'status', v_status, 'revision', l.revision + 1);
end $$;

-- A participant sees their own listings; the marketplace administrator sees all of them.
create function public.voiceup_engine_market_listings(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'membershipId', l.membership_id, 'seller', p.display_name, 'verified', p.verified_at is not null,
      'kind', l.kind, 'title', l.title, 'description', l.description, 'category', to_jsonb(l.category), 'territory', to_jsonb(l.territory), 'priceMinor', l.price_minor,
      'currency', l.currency, 'stock', l.stock, 'status', l.status, 'reviewNote', l.review_note, 'revision', l.revision) order by l.status = 'pending' desc, l.updated_at desc)
    from engine.listing l join engine.participant_profile p using (membership_id)
    where l.installation_id = p_installation_id and (v_admin or engine.owns_membership(l.membership_id))), '[]');
end $$;

-- Public browsing. A listing shows only while its marketplace, its seller and the rights of both are in force.
-- p_filter: q, category, territory (where the buyer is), kind, minPriceMinor, maxPriceMinor, sort (new, price-asc, price-desc), offset.
create function public.voiceup_engine_market_browse(p_slug text, p_filter jsonb default '{}') returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, engine as $$
declare v_inst uuid; v_category text[]; v_territory text[]; v_q text; v_rows jsonb; v_total bigint; v_offset integer; v_min bigint; v_max bigint;
begin
  select i.installation_id into v_inst from engine.installation i join engine.marketplace m using (installation_id) where i.slug = lower(p_slug) and i.status = 'active';
  if v_inst is null then perform engine.fail('404', 'marketplace_not_found'); end if;
  if not engine.marketplace_live(v_inst) then perform engine.fail('503', 'installation_unavailable'); end if;
  perform engine.only_keys(p_filter, array['q', 'category', 'territory', 'kind', 'minPriceMinor', 'maxPriceMinor', 'sort', 'offset']);
  v_category := case when p_filter ? 'category' then engine.text_path(p_filter -> 'category') else '{}' end;
  v_territory := case when p_filter ? 'territory' then engine.text_path(p_filter -> 'territory') end;
  v_q := nullif(btrim(left(coalesce(p_filter ->> 'q', ''), 100)), '');
  begin v_offset := least(greatest(coalesce((p_filter ->> 'offset')::integer, 0), 0), 10000); v_min := (p_filter ->> 'minPriceMinor')::bigint; v_max := (p_filter ->> 'maxPriceMinor')::bigint;
  exception when invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_filter'); end;
  with visible as (
    select l.*, p.display_name, p.verified_at from engine.listing l join engine.participant_profile p using (membership_id) join engine.membership m using (membership_id)
    where l.installation_id = v_inst and l.status = 'published' and m.status = 'active' and engine.covers(v_category, l.category)
      and (v_territory is null or engine.covers(l.territory, v_territory)) and (p_filter ->> 'kind' is null or l.kind = p_filter ->> 'kind')
      and (v_min is null or l.price_minor >= v_min) and (v_max is null or l.price_minor <= v_max)
      and (v_q is null or position(lower(v_q) in lower(l.title || ' ' || l.description || ' ' || p.display_name)) > 0)
      and engine.marketplace_feature(v_inst, 'listings') and engine.participant_covers(v_inst, l.membership_id, l.territory, l.category)),
  page as (select * from visible order by case when p_filter ->> 'sort' = 'price-asc' then price_minor end asc, case when p_filter ->> 'sort' = 'price-desc' then price_minor end desc, updated_at desc, listing_id
    limit 24 offset v_offset)
  select (select count(*) from visible), coalesce((select jsonb_agg(jsonb_build_object('listingId', listing_id, 'kind', kind, 'title', title, 'description', description, 'category', to_jsonb(category),
      'territory', to_jsonb(territory), 'priceMinor', price_minor, 'currency', currency, 'available', kind = 'service' or stock > 0, 'seller', display_name, 'verified', verified_at is not null)) from page), '[]')
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'listings', v_rows, 'installationId', v_inst, 'reverse', engine.marketplace_feature(v_inst, 'reverse-marketplace'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('path', to_jsonb(c.path), 'labels', c.labels) order by c.path) from engine.marketplace m join engine.saas_category c using (business_id)
      where m.installation_id = v_inst and exists (select 1 from engine.licence_grant g where g.installation_id = v_inst and g.membership_id is null and g.status = 'active' and engine.overlaps(g.category, c.path))), '[]'));
end $$;

-- ---------------------------------------------------------------- orders

-- Commission accrued by an order: the marketplace's from the participant plan, the SaaS business's from the marketplace plan.
create function engine.create_order(p_installation uuid, p_buyer uuid, p_membership uuid, p_listing uuid, p_quotation uuid, p_title text, p_quantity integer, p_amount bigint, p_currency text,
  p_territory text[], p_scheduled timestamptz, p_key text) returns engine.trade_order language plpgsql set search_path = pg_catalog, engine as $$
declare o engine.trade_order; v_market integer; v_saas integer;
begin
  select p.commission_bps into v_market from engine.commercial_subscription s join engine.commercial_plan p using (plan_id) where s.membership_id = p_membership and s.subject_type = 'participant' and s.status <> 'cancelled';
  select p.commission_bps into v_saas from engine.commercial_subscription s join engine.commercial_plan p using (plan_id) where s.installation_id = p_installation and s.subject_type = 'marketplace' and s.status <> 'cancelled';
  insert into engine.trade_order (installation_id, buyer_account, membership_id, listing_id, quotation_id, title, quantity, amount_minor, currency, territory, scheduled_for,
    marketplace_commission_minor, saas_commission_minor, creation_key)
  values (p_installation, p_buyer, p_membership, p_listing, p_quotation, p_title, p_quantity, p_amount, p_currency, p_territory, p_scheduled,
    round(p_amount * coalesce(v_market, 0) / 10000.0), round(p_amount * coalesce(v_saas, 0) / 10000.0), p_key) returning * into o;
  perform engine.log_trade(p_installation, 'order', o.order_id, 'placed', jsonb_build_object('amountMinor', p_amount, 'currency', p_currency, 'quantity', p_quantity));
  return o;
end $$;

-- The price is the listing's price now, taken on the server; the caller states the price they saw so a change is never silent.
create function public.voiceup_engine_market_place_order(p_listing_id uuid, p_quantity integer, p_seen_price_minor bigint, p_territory jsonb, p_scheduled_for timestamptz, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_buyer uuid := engine.actor_account(auth.uid()); l engine.listing; o engine.trade_order; v_territory text[];
begin
  if v_buyer is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if p_quantity is null or p_quantity not between 1 and 100000 then perform engine.fail('400', 'invalid_quantity'); end if;
  -- The listing row lock orders concurrent buyers, so the last unit is sold once.
  select * into l from engine.listing where listing_id = p_listing_id for update;
  if not found then perform engine.fail('404', 'listing_not_found'); end if;
  select * into o from engine.trade_order where installation_id = l.installation_id and buyer_account = v_buyer and creation_key = p_idempotency_key;
  if found then
    if o.listing_id is distinct from p_listing_id or o.quantity <> p_quantity then perform engine.fail('409', 'idempotency_key_reused'); end if;
    return jsonb_build_object('orderId', o.order_id, 'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'replayed', true);
  end if;
  if l.status <> 'published' then perform engine.fail('404', 'listing_not_found'); end if;
  perform engine.require_trading(l.installation_id, 'listings');
  if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if;
  v_territory := engine.text_path(p_territory);
  if not engine.covers(l.territory, v_territory) then perform engine.fail('422', 'not_delivered_here'); end if;
  perform engine.require_right(l.installation_id, l.membership_id, v_territory, l.category);
  if l.price_minor is distinct from p_seen_price_minor then perform engine.fail('409', 'price_changed', l.price_minor::text); end if;
  if p_scheduled_for is not null and (l.kind <> 'service' or p_scheduled_for < now()) then perform engine.fail('400', 'invalid_schedule'); end if;
  if l.stock is not null then
    if l.stock < p_quantity then perform engine.fail('409', 'insufficient_stock', l.stock::text); end if;
    update engine.listing set stock = stock - p_quantity where listing_id = p_listing_id;
  end if;
  o := engine.create_order(l.installation_id, v_buyer, l.membership_id, l.listing_id, null, l.title, p_quantity, l.price_minor * p_quantity, l.currency, v_territory, p_scheduled_for, p_idempotency_key);
  return jsonb_build_object('orderId', o.order_id, 'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'replayed', false);
end $$;

-- Seller: accepted, fulfilled. Buyer: completed. Either may cancel before fulfilment; cancelling returns reserved stock.
create function public.voiceup_engine_market_update_order(p_order_id uuid, p_status text, p_expected_revision integer) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare o engine.trade_order; v_seller boolean; v_buyer boolean;
begin
  select * into o from engine.trade_order where order_id = p_order_id for update;
  v_seller := engine.owns_membership(o.membership_id); v_buyer := o.buyer_account = engine.actor_account(auth.uid());
  if o.order_id is null or not (coalesce(v_seller, false) or coalesce(v_buyer, false)) then perform engine.fail('404', 'order_not_found'); end if;
  if o.revision is distinct from p_expected_revision then perform engine.fail('409', 'order_revision_conflict', o.revision::text); end if;
  if not ((v_seller and ((o.status = 'placed' and p_status = 'accepted') or (o.status = 'accepted' and p_status = 'fulfilled')))
      or (v_buyer and o.status = 'fulfilled' and p_status = 'completed') or (o.status in ('placed', 'accepted') and p_status = 'cancelled')) then
    perform engine.fail('422', 'order_step_not_allowed', o.status || ' -> ' || coalesce(p_status, ''));
  end if;
  update engine.trade_order set status = p_status, revision = revision + 1, updated_at = now() where order_id = p_order_id;
  if p_status = 'cancelled' and o.listing_id is not null then update engine.listing set stock = stock + o.quantity where listing_id = o.listing_id and stock is not null; end if;
  perform engine.log_trade(o.installation_id, 'order', p_order_id, p_status, jsonb_build_object('from', o.status));
  return jsonb_build_object('orderId', p_order_id, 'status', p_status, 'revision', o.revision + 1);
end $$;

create function public.voiceup_engine_market_orders(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage'); v_me uuid := engine.actor_account(auth.uid());
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(x.j order by x.created_at desc) from (select o.created_at, jsonb_build_object('orderId', o.order_id, 'title', o.title, 'seller', p.display_name, 'quantity', o.quantity,
      'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'revision', o.revision, 'scheduledFor', o.scheduled_for, 'fromQuotation', o.quotation_id is not null, 'at', o.created_at,
      'my', case when o.buyer_account = v_me then 'buyer' when engine.owns_membership(o.membership_id) then 'seller' else 'admin' end)
      || case when v_admin or engine.owns_membership(o.membership_id) then jsonb_build_object('commissionMinor', o.marketplace_commission_minor) else '{}' end j
    from engine.trade_order o join engine.participant_profile p using (membership_id)
    where o.installation_id = p_installation_id and (v_admin or o.buyer_account = v_me or engine.owns_membership(o.membership_id)) order by o.created_at desc limit 200) x), '[]');
end $$;

-- ---------------------------------------------------------------- reverse marketplace

create function public.voiceup_engine_market_post_requirement(p_installation_id uuid, p_input jsonb, p_idempotency_key text) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare v_buyer uuid := engine.actor_account(auth.uid()); r engine.buyer_requirement; v_category text[]; v_territory text[]; v_days integer;
begin
  perform engine.require_trading(p_installation_id, 'reverse-marketplace');
  if v_buyer is null then perform engine.fail('422', 'actor_account_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  perform engine.only_keys(p_input, array['title', 'details', 'category', 'territory', 'quantity', 'budgetMinor', 'shareBudget', 'currency', 'neededBy', 'openDays']);
  perform pg_advisory_xact_lock(hashtextextended('engine.requirement:' || p_installation_id::text || v_buyer::text, 0));
  select * into r from engine.buyer_requirement where installation_id = p_installation_id and buyer_account = v_buyer and creation_key = p_idempotency_key;
  if found then return jsonb_build_object('requirementId', r.requirement_id, 'replayed', true); end if;
  if (select count(*) from engine.buyer_requirement where installation_id = p_installation_id and buyer_account = v_buyer and status = 'open' and expires_at > now()) >= 20 then
    perform engine.fail('429', 'too_many_open_requirements');
  end if;
  v_category := engine.text_path(p_input -> 'category'); v_territory := engine.text_path(p_input -> 'territory');
  perform engine.require_right(p_installation_id, null, v_territory, v_category);
  begin
    v_days := coalesce((p_input ->> 'openDays')::integer, 14);
    if v_days not between 1 and 90 then perform engine.fail('400', 'invalid_requirement', 'openDays'); end if;
    insert into engine.buyer_requirement (installation_id, buyer_account, title, details, category, territory, quantity, budget_minor, share_budget, currency, needed_by, expires_at, creation_key)
    values (p_installation_id, v_buyer, btrim(p_input ->> 'title'), coalesce(p_input ->> 'details', ''), v_category, v_territory, (p_input ->> 'quantity')::integer, (p_input ->> 'budgetMinor')::bigint,
      coalesce((p_input ->> 'shareBudget')::boolean, false), p_input ->> 'currency', (p_input ->> 'neededBy')::date, now() + make_interval(days => v_days), p_idempotency_key) returning * into r;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then
    perform engine.fail('400', 'invalid_requirement'); end;
  perform engine.log_trade(p_installation_id, 'requirement', r.requirement_id, 'posted');
  return jsonb_build_object('requirementId', r.requirement_id, 'expiresAt', r.expires_at, 'replayed', false);
end $$;

-- A supplier is eligible with a selling role and rights that cover the requirement's place and category.
create function engine.eligible_supplier(r engine.buyer_requirement) returns uuid language sql stable set search_path = pg_catalog, engine as $$
  select m from unnest(array[engine.my_selling_membership(r.installation_id, 'product'), engine.my_selling_membership(r.installation_id, 'service')]) m
  where m is not null and r.buyer_account <> engine.actor_account(auth.uid()) and engine.participant_covers(r.installation_id, m, r.territory, r.category)
    and engine.membership_scope_covers(m, r.territory) limit 1
$$;

-- Buyers see their own requirements with every quotation. Suppliers see the open requirements they may answer, never who
-- else quoted or how much, and the budget only when the buyer chose to share it. Administrators see activity, not prices.
create function public.voiceup_engine_market_requirements(p_installation_id uuid, p_view text) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid());
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_view = 'admin' and not engine.can(auth.uid(), p_installation_id, 'engine.installation.manage') then perform engine.fail('404', 'marketplace_not_found'); end if;
  if p_view is null or p_view not in ('mine', 'supplier', 'admin') then perform engine.fail('400', 'invalid_view'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('requirementId', r.requirement_id, 'title', r.title, 'details', r.details, 'category', to_jsonb(r.category), 'territory', to_jsonb(r.territory),
      'quantity', r.quantity, 'currency', r.currency, 'neededBy', r.needed_by, 'expiresAt', r.expires_at, 'status', case when r.status = 'open' and r.expires_at <= now() then 'expired' else r.status end)
      || case p_view
        when 'mine' then jsonb_build_object('budgetMinor', r.budget_minor, 'quotations', coalesce((select jsonb_agg(jsonb_build_object('quotationId', q.quotation_id, 'supplier', p.display_name, 'verified', p.verified_at is not null,
            'priceMinor', q.price_minor, 'leadDays', q.lead_days, 'note', q.note, 'status', q.status, 'revision', q.revision) order by q.price_minor)
          from engine.quotation q join engine.participant_profile p using (membership_id) where q.requirement_id = r.requirement_id and q.status <> 'withdrawn'), '[]'))
        when 'supplier' then jsonb_build_object('budgetMinor', case when r.share_budget then r.budget_minor end, 'myQuotation', (select jsonb_build_object('quotationId', q.quotation_id, 'priceMinor', q.price_minor,
            'leadDays', q.lead_days, 'note', q.note, 'status', q.status, 'revision', q.revision) from engine.quotation q where q.requirement_id = r.requirement_id and engine.owns_membership(q.membership_id) limit 1))
        else jsonb_build_object('quotationCount', (select count(*) from engine.quotation q where q.requirement_id = r.requirement_id and q.status <> 'withdrawn')) end order by r.created_at desc)
    from engine.buyer_requirement r where r.installation_id = p_installation_id and case p_view when 'mine' then r.buyer_account = v_me when 'admin' then true
      else exists (select 1 from engine.quotation q where q.requirement_id = r.requirement_id and engine.owns_membership(q.membership_id))
        or (r.status = 'open' and r.expires_at > now() and engine.marketplace_feature(p_installation_id, 'reverse-marketplace') and engine.eligible_supplier(r) is not null) end), '[]');
end $$;

create function public.voiceup_engine_market_quote(p_requirement_id uuid, p_price_minor bigint, p_lead_days integer, p_note text, p_expected_revision integer default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.buyer_requirement; q engine.quotation; v_member uuid;
begin
  -- Shares the requirement row with the award, so no quotation changes after the buyer has chosen.
  select * into r from engine.buyer_requirement where requirement_id = p_requirement_id for update;
  if found then v_member := engine.eligible_supplier(r); end if;
  if v_member is null then perform engine.fail('404', 'requirement_not_found'); end if;
  perform engine.require_trading(r.installation_id, 'reverse-marketplace');
  if r.status <> 'open' or r.expires_at <= now() then perform engine.fail('422', 'requirement_closed'); end if;
  if not exists (select 1 from engine.participant_profile where membership_id = v_member) then perform engine.fail('422', 'profile_required'); end if;
  select * into q from engine.quotation where requirement_id = p_requirement_id and membership_id = v_member;
  if q.revision is distinct from p_expected_revision then perform engine.fail('409', 'quotation_revision_conflict', q.revision::text); end if;
  begin
    insert into engine.quotation (requirement_id, membership_id, price_minor, lead_days, note) values (p_requirement_id, v_member, p_price_minor, p_lead_days, coalesce(p_note, ''))
    on conflict (requirement_id, membership_id) do update set price_minor = excluded.price_minor, lead_days = excluded.lead_days, note = excluded.note, status = 'submitted', revision = engine.quotation.revision + 1, updated_at = now()
    returning * into q;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_quotation'); end;
  perform engine.log_trade(r.installation_id, 'quotation', q.quotation_id, 'submitted', jsonb_build_object('revision', q.revision, 'priceMinor', q.price_minor));
  return jsonb_build_object('quotationId', q.quotation_id, 'revision', q.revision, 'status', q.status);
end $$;

create function public.voiceup_engine_market_withdraw_quotation(p_quotation_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare q engine.quotation; v_inst uuid;
begin
  select r.installation_id into v_inst from engine.quotation x join engine.buyer_requirement r using (requirement_id) where x.quotation_id = p_quotation_id for update of r;
  select * into q from engine.quotation where quotation_id = p_quotation_id for update;
  if not found or not engine.owns_membership(q.membership_id) then perform engine.fail('404', 'quotation_not_found'); end if;
  if q.status <> 'submitted' then perform engine.fail('422', 'quotation_closed', q.status); end if;
  update engine.quotation set status = 'withdrawn', revision = revision + 1, updated_at = now() where quotation_id = p_quotation_id;
  perform engine.log_trade(v_inst, 'quotation', p_quotation_id, 'withdrawn');
  return jsonb_build_object('quotationId', p_quotation_id, 'status', 'withdrawn', 'revision', q.revision + 1);
end $$;

-- The buyer chooses the exact quotation they read (revision); it becomes an order and the others are declined.
create function public.voiceup_engine_market_award(p_requirement_id uuid, p_quotation_id uuid, p_quotation_revision integer) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare r engine.buyer_requirement; q engine.quotation; o engine.trade_order;
begin
  select * into r from engine.buyer_requirement where requirement_id = p_requirement_id for update;
  if not found or r.buyer_account is distinct from engine.actor_account(auth.uid()) then perform engine.fail('404', 'requirement_not_found'); end if;
  perform engine.require_trading(r.installation_id, 'reverse-marketplace');
  if r.status <> 'open' then perform engine.fail('422', 'requirement_closed', r.status); end if;
  select * into q from engine.quotation where quotation_id = p_quotation_id and requirement_id = p_requirement_id and status = 'submitted' for update;
  if not found then perform engine.fail('404', 'quotation_not_found'); end if;
  if q.revision is distinct from p_quotation_revision then perform engine.fail('409', 'quotation_revision_conflict', q.revision::text); end if;
  perform engine.require_right(r.installation_id, q.membership_id, r.territory, r.category);
  update engine.quotation set status = case when quotation_id = p_quotation_id then 'accepted' else 'declined' end, updated_at = now() where requirement_id = p_requirement_id and status = 'submitted';
  update engine.buyer_requirement set status = 'awarded' where requirement_id = p_requirement_id;
  o := engine.create_order(r.installation_id, r.buyer_account, q.membership_id, null, q.quotation_id, r.title, r.quantity, q.price_minor, r.currency, r.territory, null, 'award:' || q.quotation_id::text);
  perform engine.log_trade(r.installation_id, 'requirement', p_requirement_id, 'awarded', jsonb_build_object('quotationId', p_quotation_id, 'orderId', o.order_id));
  return jsonb_build_object('orderId', o.order_id, 'status', 'awarded');
end $$;

create function public.voiceup_engine_market_cancel_requirement(p_requirement_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.buyer_requirement;
begin
  select * into r from engine.buyer_requirement where requirement_id = p_requirement_id for update;
  if not found or r.buyer_account is distinct from engine.actor_account(auth.uid()) then perform engine.fail('404', 'requirement_not_found'); end if;
  if r.status <> 'open' then perform engine.fail('422', 'requirement_closed', r.status); end if;
  update engine.buyer_requirement set status = 'cancelled' where requirement_id = p_requirement_id;
  update engine.quotation set status = 'declined', updated_at = now() where requirement_id = p_requirement_id and status = 'submitted';
  perform engine.log_trade(r.installation_id, 'requirement', p_requirement_id, 'cancelled');
  return jsonb_build_object('requirementId', p_requirement_id, 'status', 'cancelled');
end $$;

-- ---------------------------------------------------------------- grants

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname like 'voiceup\_engine\_market\_%')
        or (n.nspname = 'engine' and p.proname = any(array['log_trade', 'selling_role', 'my_selling_membership', 'owns_membership', 'membership_scope_covers', 'require_trading', 'require_right', 'create_order', 'eligible_supplier'])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.proname like 'voiceup%' and exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.proname = 'voiceup_engine_market_browse' and exists (select 1 from pg_roles where rolname = 'anon') then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end $$;

commit;
