-- VoiceUp Engine forward migration (24 Dec 2026): commercial hierarchy. Earlier migrations unchanged.
--
-- Until now an installation belonged directly to a VoiceUp application: only a VoiceUp application administrator could
-- create one, its creator became its administrator, and nothing recorded who may sell what to whom. This adds the missing
-- level: a customer-owned SaaS business that licenses the same release to many independent marketplace owners.
--
--   Level 1 platform  --engine plan-->      Level 2 saas_business
--   Level 2 business  --marketplace plan--> Level 3 marketplace (an engine.installation)
--   Level 3 owner     --participant plan--> Level 4 seller, provider or partner (an engine.membership)
--
-- One set of tables (plan, subscription, grant, event) serves all three relationships. Rights are paths: territory uses
-- canonical location node ids below an ISO country code, category uses the business's own tree; an empty path is
-- everything. A right counts only while every level above it is live and still covers it, so a change upstream takes
-- effect at once and deletes nothing. No payment is taken here: periods are activated and renewed by the issuer, who may
-- record an external payment reference.
begin;

-- ---------------------------------------------------------------- tables

-- First-level regions that can be licensed before their full canonical dataset is loaded (today only Odisha is loaded below
-- the country). Ids and names are those of the shared geography engine (IndiaAdministrativeHierarchy.ts), so they are the
-- same nodes once a state's dataset is released. Everything below a region must be a canonical location node.
create table engine.territory_region (
  node_id text primary key check (node_id ~ '^[a-z0-9][a-z0-9-]{1,95}$'),
  country text not null check (country ~ '^[a-z]{2}$'),
  name text not null
);
insert into engine.territory_region (node_id, country, name) values
  ('in-state-andhra-pradesh', 'in', 'Andhra Pradesh'), ('in-state-arunachal-pradesh', 'in', 'Arunachal Pradesh'), ('in-state-assam', 'in', 'Assam'),
  ('in-state-bihar', 'in', 'Bihar'), ('in-state-chhattisgarh', 'in', 'Chhattisgarh'), ('in-state-goa', 'in', 'Goa'),
  ('in-state-gujarat', 'in', 'Gujarat'), ('in-state-haryana', 'in', 'Haryana'), ('in-state-himachal-pradesh', 'in', 'Himachal Pradesh'),
  ('in-state-jharkhand', 'in', 'Jharkhand'), ('in-state-karnataka', 'in', 'Karnataka'), ('in-state-kerala', 'in', 'Kerala'),
  ('in-state-madhya-pradesh', 'in', 'Madhya Pradesh'), ('in-state-maharashtra', 'in', 'Maharashtra'), ('in-state-manipur', 'in', 'Manipur'),
  ('in-state-meghalaya', 'in', 'Meghalaya'), ('in-state-mizoram', 'in', 'Mizoram'), ('in-state-nagaland', 'in', 'Nagaland'),
  ('in-state-odisha', 'in', 'Odisha'), ('in-state-punjab', 'in', 'Punjab'), ('in-state-rajasthan', 'in', 'Rajasthan'),
  ('in-state-sikkim', 'in', 'Sikkim'), ('in-state-tamil-nadu', 'in', 'Tamil Nadu'), ('in-state-telangana', 'in', 'Telangana'),
  ('in-state-tripura', 'in', 'Tripura'), ('in-state-uttar-pradesh', 'in', 'Uttar Pradesh'), ('in-state-uttarakhand', 'in', 'Uttarakhand'),
  ('in-state-west-bengal', 'in', 'West Bengal'), ('in-state-andaman-and-nicobar-islands', 'in', 'Andaman and Nicobar Islands'), ('in-state-chandigarh', 'in', 'Chandigarh'),
  ('in-state-dadra-and-nagar-haveli-and-daman-and-diu', 'in', 'Dadra and Nagar Haveli and Daman and Diu'), ('in-state-delhi', 'in', 'Delhi'), ('in-state-jammu-and-kashmir', 'in', 'Jammu and Kashmir'),
  ('in-state-ladakh', 'in', 'Ladakh'), ('in-state-lakshadweep', 'in', 'Lakshadweep'), ('in-state-puducherry', 'in', 'Puducherry');

-- A published application release that customers may start a SaaS business from.
create table engine.saas_blueprint (
  application_id uuid primary key references engine.application(application_id) on delete restrict,
  industry text not null check (char_length(btrim(industry)) between 1 and 80),
  categories jsonb not null check (jsonb_typeof(categories) = 'array'),
  enabled boolean not null default true,
  updated_by uuid not null,
  updated_at timestamptz not null default now()
);

create table engine.saas_business (
  business_id uuid primary key default gen_random_uuid(),
  application_id uuid not null references engine.application(application_id) on delete restrict,
  release_version integer not null,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  slug text not null unique check (slug ~ '^[a-z][a-z0-9-]{1,62}[a-z0-9]$' and slug !~ '--'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  branding jsonb not null default '{}' check (jsonb_typeof(branding) = 'object'),
  status text not null default 'active' check (status in ('active', 'suspended', 'archived')),
  creation_key text not null check (char_length(creation_key) between 8 and 128),
  request_sha256 text not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, creation_key),
  foreign key (application_id, release_version) references engine.application_version(application_id, version)
);

create table engine.saas_member (
  business_id uuid not null references engine.saas_business(business_id) on delete restrict,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  role_key text not null check (role_key in ('owner', 'admin', 'finance', 'support')),
  status text not null default 'active' check (status in ('active', 'revoked')),
  granted_by uuid not null,
  updated_at timestamptz not null default now(),
  primary key (business_id, account_id)
);
create index saas_member_account_idx on engine.saas_member (account_id) where status = 'active';

create table engine.saas_category (
  business_id uuid not null references engine.saas_business(business_id) on delete restrict,
  path text[] not null check (cardinality(path) between 1 and 6),
  labels jsonb not null check (jsonb_typeof(labels) = 'object' and labels ? 'en'),
  primary key (business_id, path)
);

-- Terms are immutable: a price or limit change is a new revision, so existing agreements keep what was sold.
create table engine.commercial_plan (
  plan_id uuid primary key default gen_random_uuid(),
  issuer_type text not null check (issuer_type in ('platform', 'saas_business', 'marketplace')),
  issuer_id uuid,
  subject_type text not null check (subject_type in ('saas_business', 'marketplace', 'participant')),
  plan_key text not null check (plan_key ~ '^[a-z][a-z0-9-]{0,47}$'),
  revision integer not null check (revision > 0),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  price_minor bigint not null check (price_minor >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  billing_interval text not null check (billing_interval in ('month', 'year', 'once')),
  trial_days integer not null default 0 check (trial_days between 0 and 365),
  grace_days integer not null default 0 check (grace_days between 0 and 90),
  commission_bps integer not null default 0 check (commission_bps between 0 and 10000),
  limits jsonb not null check (jsonb_typeof(limits) = 'object'),
  features text[] not null default '{}',
  exclusive_allowed boolean not null default false,
  self_serve boolean not null default false,
  status text not null default 'active' check (status in ('active', 'retired')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check ((issuer_type = 'platform') = (issuer_id is null)),
  check ((issuer_type, subject_type) in (('platform', 'saas_business'), ('saas_business', 'marketplace'), ('marketplace', 'participant')))
);
create unique index commercial_plan_revision_idx on engine.commercial_plan
  (issuer_type, coalesce(issuer_id, '00000000-0000-0000-0000-000000000000'), plan_key, revision);

-- Level 3: an installation operated under a SaaS business.
create table engine.marketplace (
  installation_id uuid primary key references engine.installation(installation_id) on delete restrict,
  business_id uuid not null references engine.saas_business(business_id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  branding jsonb not null default '{}' check (jsonb_typeof(branding) = 'object'),
  creation_key text not null check (char_length(creation_key) between 8 and 120),
  request_sha256 text not null,
  created_at timestamptz not null default now(),
  unique (business_id, creation_key),
  unique (business_id, installation_id)
);

create table engine.commercial_subscription (
  subscription_id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references engine.commercial_plan(plan_id) on delete restrict,
  subject_type text not null check (subject_type in ('saas_business', 'marketplace', 'participant')),
  business_id uuid references engine.saas_business(business_id) on delete restrict,
  installation_id uuid references engine.marketplace(installation_id) on delete restrict,
  membership_id uuid,
  status text not null check (status in ('pending', 'trial', 'active', 'suspended', 'cancelled')),
  resume_status text check (resume_status in ('pending', 'trial', 'active')),
  period_start timestamptz not null default now(),
  period_end timestamptz,
  agreed_price_minor bigint not null check (agreed_price_minor >= 0),
  add_ons jsonb not null default '{}' check (jsonb_typeof(add_ons) = 'object'),
  version integer not null default 1,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  foreign key (installation_id, membership_id) references engine.membership(installation_id, membership_id) on delete restrict,
  check (case subject_type when 'saas_business' then business_id is not null and installation_id is null and membership_id is null
    when 'marketplace' then business_id is null and installation_id is not null and membership_id is null
    else business_id is null and installation_id is not null and membership_id is not null end),
  check ((status = 'suspended') = (resume_status is not null))
);
create unique index commercial_subscription_business_idx on engine.commercial_subscription (business_id)
  where subject_type = 'saas_business' and status <> 'cancelled';
create unique index commercial_subscription_marketplace_idx on engine.commercial_subscription (installation_id)
  where subject_type = 'marketplace' and status <> 'cancelled';
create unique index commercial_subscription_participant_idx on engine.commercial_subscription (membership_id)
  where subject_type = 'participant' and status <> 'cancelled';

-- Commercial rights of a marketplace (membership_id null) or of one participant inside it.
create table engine.licence_grant (
  grant_id uuid primary key default gen_random_uuid(),
  business_id uuid not null,
  installation_id uuid not null,
  membership_id uuid,
  territory text[] not null check (cardinality(territory) <= 7),
  category text[] not null check (cardinality(category) <= 6),
  exclusive boolean not null default false,
  status text not null default 'active' check (status in ('active', 'revoked')),
  granted_by uuid not null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  foreign key (business_id, installation_id) references engine.marketplace(business_id, installation_id) on delete restrict,
  foreign key (installation_id, membership_id) references engine.membership(installation_id, membership_id) on delete restrict,
  check (membership_id is null or not exclusive),
  check ((status = 'revoked') = (revoked_at is not null))
);
create index licence_grant_marketplace_idx on engine.licence_grant (installation_id, membership_id) where status = 'active';
create index licence_grant_business_idx on engine.licence_grant (business_id) where status = 'active' and membership_id is null;

create table engine.commercial_event (
  event_id bigint generated always as identity primary key,
  business_id uuid references engine.saas_business(business_id) on delete restrict,
  installation_id uuid references engine.installation(installation_id) on delete restrict,
  subscription_id uuid references engine.commercial_subscription(subscription_id) on delete restrict,
  actor uuid not null,
  action text not null,
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object'),
  created_at timestamptz not null default now()
);
create index commercial_event_business_idx on engine.commercial_event (business_id, event_id desc);

-- Marketplace owners and SaaS staff join by accepting an invitation with their own verified email address. The inviter
-- learns nothing about whether an account exists and never chooses an account for someone else.
create table engine.commercial_invitation (
  invitation_id uuid primary key default gen_random_uuid(),
  business_id uuid not null references engine.saas_business(business_id) on delete restrict,
  installation_id uuid references engine.marketplace(installation_id) on delete restrict,
  role_key text not null check (role_key in ('installation-admin', 'admin', 'finance', 'support')),
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'withdrawn')),
  invited_by uuid not null,
  invited_at timestamptz not null default now(),
  accepted_by uuid,
  accepted_at timestamptz,
  check ((installation_id is not null) = (role_key = 'installation-admin')),
  check ((status = 'accepted') = (accepted_by is not null))
);
create unique index commercial_invitation_pending_idx on engine.commercial_invitation
  (business_id, coalesce(installation_id, '00000000-0000-0000-0000-000000000000'), email) where status = 'pending';

create function engine.commercial_plan_guard() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if tg_op = 'DELETE' or (to_jsonb(new) - 'status') is distinct from (to_jsonb(old) - 'status') then
    raise exception 'commercial plan terms are immutable; publish a new revision' using errcode = '55000';
  end if;
  return new;
end $$;
create trigger commercial_plan_immutable before update or delete on engine.commercial_plan
  for each row execute function engine.commercial_plan_guard();
create trigger commercial_event_append_only before update or delete on engine.commercial_event
  for each row execute function engine.append_only();

do $$ declare t text; r text; begin
  foreach t in array array['territory_region', 'saas_blueprint', 'saas_business', 'saas_member', 'saas_category', 'commercial_plan', 'marketplace',
      'commercial_subscription', 'licence_grant', 'commercial_event', 'commercial_invitation'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------- rules

create function engine.covers(p_right text[], p_target text[]) returns boolean language sql immutable set search_path = pg_catalog as $$
  select p_right = (coalesce(p_target, '{}'::text[]))[1:cardinality(p_right)]
$$;
create function engine.overlaps(p_a text[], p_b text[]) returns boolean language sql immutable set search_path = pg_catalog, engine as $$
  select engine.covers(p_a, p_b) or engine.covers(p_b, p_a)
$$;

create function engine.only_keys(p_input jsonb, p_keys text[]) returns void language plpgsql immutable set search_path = pg_catalog, engine as $$
declare v_extra text;
begin
  if p_input is null or jsonb_typeof(p_input) <> 'object' then perform engine.fail('400', 'invalid_input'); end if;
  select string_agg(k, ',' order by k) into v_extra from jsonb_object_keys(p_input) k where k <> all(p_keys);
  if v_extra is not null then perform engine.fail('400', 'invalid_input', 'unexpected:' || v_extra); end if;
end $$;

create function engine.text_path(p_value jsonb) returns text[] language plpgsql immutable set search_path = pg_catalog, engine as $$
begin
  if p_value is null or jsonb_typeof(p_value) <> 'array'
     or exists (select 1 from jsonb_array_elements(p_value) e where jsonb_typeof(e) <> 'string') then
    perform engine.fail('400', 'invalid_path');
  end if;
  return array(select e from jsonb_array_elements_text(p_value) with ordinality x(e, n) order by n);
end $$;

-- A territory is worldwide ({}), a country (ISO 3166-1 alpha-2, lower case), one of its regions, or canonical location
-- nodes below it. Every step must descend from the one before; nothing is accepted on the caller's word.
create function engine.territory_valid(p_path text[]) returns boolean language plpgsql stable set search_path = pg_catalog, engine as $$
declare v_ok boolean; v_from integer := 2;
begin
  if cardinality(p_path) = 0 then return true; end if;
  if p_path[1] !~ '^[a-z]{2}$' then return false; end if;
  if cardinality(p_path) = 1 then return true; end if;
  if exists (select 1 from engine.territory_region where node_id = p_path[2] and country = p_path[1]) then
    if cardinality(p_path) = 2 then return true; end if;
    v_from := 3;
  end if;
  if to_regclass('location.lineage') is null then return false; end if;
  execute $q$ select exists (
      select 1 from location.dataset_releases r where r.is_active and not exists (
        select 1 from generate_subscripts($1, 1) i where i >= $2 and not exists (
          select 1 from location.nodes n join location.lineage l on l.dataset_id = n.dataset_id and l.descendant_node_id = n.node_id
          where n.dataset_id = r.dataset_id and n.active and n.node_id = $1[i] and l.ancestor_node_id = $1[i - 1]))) $q$
    into v_ok using p_path, v_from;
  return v_ok;
end $$;

create function engine.subscription_state(s engine.commercial_subscription) returns text language sql stable
set search_path = pg_catalog, engine as $$
  select case when s.status in ('pending', 'suspended', 'cancelled') then s.status
    when s.period_end is null or now() < s.period_end then s.status
    when s.status = 'active' and now() < s.period_end + make_interval(days => (select grace_days from engine.commercial_plan p where p.plan_id = s.plan_id)) then 'grace'
    else 'expired' end
$$;
create function engine.subscription_live(s engine.commercial_subscription) returns boolean language sql stable
set search_path = pg_catalog, engine as $$ select coalesce(engine.subscription_state(s) in ('trial', 'active', 'grace'), false) $$;

create function engine.business_live(p_business uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select exists (select 1 from engine.saas_business b join engine.commercial_subscription s on s.business_id = b.business_id
    where b.business_id = p_business and b.status = 'active' and s.subject_type = 'saas_business' and engine.subscription_live(s))
$$;
-- True for an installation outside the hierarchy (unchanged behaviour) and for a marketplace whose whole chain is live.
create function engine.marketplace_live(p_installation uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select not exists (select 1 from engine.marketplace m where m.installation_id = p_installation)
    or exists (select 1 from engine.marketplace m join engine.commercial_subscription s on s.installation_id = m.installation_id
      where m.installation_id = p_installation and s.subject_type = 'marketplace' and engine.subscription_live(s) and engine.business_live(m.business_id))
$$;

-- A limit absent from the plan is 0 (not sold); an explicit null is unlimited. Add-ons raise a finite limit.
create function engine.subscription_limit(p_subscription uuid, p_key text) returns bigint language sql stable set search_path = pg_catalog, engine as $$
  select case when not p.limits ? p_key then coalesce((s.add_ons ->> p_key)::bigint, 0)
    else (p.limits ->> p_key)::bigint + coalesce((s.add_ons ->> p_key)::bigint, 0) end
  from engine.commercial_subscription s join engine.commercial_plan p using (plan_id) where s.subscription_id = p_subscription
$$;

create function engine.saas_can(p_user uuid, p_business uuid, p_action text) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select exists (select 1 from engine.saas_member m where m.business_id = p_business and m.status = 'active'
    and m.account_id = engine.actor_account(p_user)
    and case p_action when 'read' then true when 'commerce' then m.role_key in ('owner', 'admin', 'finance')
      when 'manage' then m.role_key in ('owner', 'admin') when 'own' then m.role_key = 'owner' else false end)
$$;

-- Who may issue and change agreements under a plan issuer.
create function engine.can_issue(p_user uuid, p_type text, p_id uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select case p_type when 'platform' then engine.is_platform_admin()
    when 'saas_business' then engine.saas_can(p_user, p_id, 'commerce')
    when 'marketplace' then exists (select 1 from engine.marketplace where installation_id = p_id) and engine.is_installation_admin_any_state(p_user, p_id)
    else false end
$$;

-- A feature is available only while both the marketplace's plan and the business's Engine plan include it.
create function engine.marketplace_feature(p_installation uuid, p_feature text) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select exists (select 1 from engine.marketplace m
    join engine.commercial_subscription s on s.installation_id = m.installation_id and s.subject_type = 'marketplace' and s.status <> 'cancelled'
    join engine.commercial_plan p on p.plan_id = s.plan_id
    join engine.commercial_subscription bs on bs.business_id = m.business_id and bs.subject_type = 'saas_business' and bs.status <> 'cancelled'
    join engine.commercial_plan bp on bp.plan_id = bs.plan_id
    where m.installation_id = p_installation and p_feature = any(p.features) and p_feature = any(bp.features)
      and engine.marketplace_live(m.installation_id))
$$;

create function engine.marketplace_covers(p_installation uuid, p_territory text[], p_category text[]) returns boolean language sql stable
set search_path = pg_catalog, engine as $$
  select engine.marketplace_live(p_installation) and exists (select 1 from engine.licence_grant g where g.installation_id = p_installation
    and g.membership_id is null and g.status = 'active' and engine.covers(g.territory, p_territory) and engine.covers(g.category, p_category))
$$;

-- A participant without a subscription holds the marketplace's own rights unless the marketplace sells participant plans.
create function engine.participant_covers(p_installation uuid, p_membership uuid, p_territory text[], p_category text[]) returns boolean
language sql stable set search_path = pg_catalog, engine as $$
  select engine.marketplace_covers(p_installation, p_territory, p_category) and case
    when exists (select 1 from engine.commercial_subscription s where s.membership_id = p_membership and s.subject_type = 'participant' and s.status <> 'cancelled') then
      exists (select 1 from engine.commercial_subscription s join engine.licence_grant g on g.membership_id = s.membership_id and g.status = 'active'
        where s.membership_id = p_membership and engine.subscription_live(s)
          and engine.covers(g.territory, p_territory) and engine.covers(g.category, p_category))
    else not exists (select 1 from engine.commercial_plan p where p.issuer_type = 'marketplace' and p.issuer_id = p_installation and p.status = 'active') end
$$;

create function engine.business_lock(p_business uuid) returns void language sql set search_path = pg_catalog as $$
  select pg_advisory_xact_lock(hashtextextended('engine.saas:' || p_business::text, 0))
$$;

-- Exclusive rights exclude every overlapping right held by another marketplace of the same business. Expired and cancelled
-- agreements stop blocking; renewing one checks again, so exclusivity is never sold twice. Caller holds business_lock.
create function engine.require_no_conflict(p_business uuid, p_installation uuid) returns void language plpgsql stable set search_path = pg_catalog, engine as $$
declare v_other record;
begin
  select m.name, g.territory, g.category into v_other
  from engine.licence_grant mine
  join engine.licence_grant g on g.business_id = mine.business_id and g.installation_id <> mine.installation_id and g.membership_id is null
    and g.status = 'active' and (g.exclusive or mine.exclusive)
    and engine.overlaps(g.territory, mine.territory) and engine.overlaps(g.category, mine.category)
  join engine.marketplace m on m.installation_id = g.installation_id
  join engine.installation i on i.installation_id = g.installation_id and i.status not in ('failed', 'archived')
  join engine.commercial_subscription s on s.installation_id = g.installation_id and s.subject_type = 'marketplace'
    and engine.subscription_state(s) not in ('cancelled', 'expired')
  where mine.business_id = p_business and mine.installation_id = p_installation and mine.membership_id is null and mine.status = 'active' limit 1;
  if found then
    perform engine.fail('409', 'exclusive_rights_conflict', jsonb_build_object('marketplace', v_other.name, 'territory', to_jsonb(v_other.territory),
      'category', to_jsonb(v_other.category))::text);
  end if;
end $$;

create function engine.log_commerce(p_business uuid, p_installation uuid, p_subscription uuid, p_action text, p_detail jsonb) returns void
language sql set search_path = pg_catalog, engine as $$
  insert into engine.commercial_event (business_id, installation_id, subscription_id, actor, action, detail)
  values (p_business, p_installation, p_subscription, auth.uid(), p_action, coalesce(p_detail, '{}'))
$$;

create function engine.check_branding(p_value jsonb) returns jsonb language plpgsql immutable set search_path = pg_catalog, engine as $$
begin
  if p_value is null then return '{}'; end if;
  perform engine.only_keys(p_value, array['color', 'tagline']);
  if p_value ? 'color' and coalesce(p_value ->> 'color', '') !~ '^#[0-9a-fA-F]{6}$' then perform engine.fail('400', 'invalid_branding', 'color'); end if;
  if char_length(coalesce(p_value ->> 'tagline', '')) > 160 then perform engine.fail('400', 'invalid_branding', 'tagline'); end if;
  return jsonb_strip_nulls(p_value);
end $$;

-- Validates a category tree: [{ "path": ["furniture", "sofas"], "labels": { "en": "Sofas" } }], parents included.
create function engine.check_categories(p_value jsonb) returns void language plpgsql immutable set search_path = pg_catalog, engine as $$
declare e jsonb; v_path text[]; v_seen text[] := '{}';
begin
  if p_value is null or jsonb_typeof(p_value) <> 'array' or jsonb_array_length(p_value) not between 1 and 500 then perform engine.fail('400', 'invalid_categories'); end if;
  for e in select x from jsonb_array_elements(p_value) x order by jsonb_array_length(case when jsonb_typeof(x -> 'path') = 'array' then x -> 'path' else '[]' end) loop
    perform engine.only_keys(e, array['path', 'labels']);
    v_path := engine.text_path(e -> 'path');
    if cardinality(v_path) not between 1 and 6 or exists (select 1 from unnest(v_path) p where p !~ '^[a-z0-9][a-z0-9-]{0,47}$')
       or coalesce(char_length(btrim(e -> 'labels' ->> 'en')), 0) not between 1 and 80
       or array_to_string(v_path, '/') = any(v_seen)
       or (cardinality(v_path) > 1 and not array_to_string(v_path[1:cardinality(v_path) - 1], '/') = any(v_seen)) then
      perform engine.fail('400', 'invalid_categories', array_to_string(v_path, '/'));
    end if;
    v_seen := v_seen || array_to_string(v_path, '/');
  end loop;
end $$;

-- Replaces the active rights of a marketplace, or of one participant, with the given set. Unchanged rights keep their record.
create function engine.apply_grants(p_business uuid, p_installation uuid, p_membership uuid, p_grants jsonb, p_exclusive_allowed boolean)
returns void language plpgsql set search_path = pg_catalog, engine as $$
declare e jsonb; v_territory text[]; v_category text[]; v_exclusive boolean; v_keep uuid[] := '{}'; v_id uuid;
begin
  if p_grants is null or jsonb_typeof(p_grants) <> 'array' or jsonb_array_length(p_grants) not between 1 and 200 then perform engine.fail('400', 'rights_required'); end if;
  for e in select x from jsonb_array_elements(p_grants) x loop
    perform engine.only_keys(e, array['territory', 'category', 'exclusive']);
    v_territory := engine.text_path(e -> 'territory'); v_category := engine.text_path(e -> 'category');
    if e ? 'exclusive' and jsonb_typeof(e -> 'exclusive') <> 'boolean' then perform engine.fail('400', 'invalid_rights', 'exclusive'); end if;
    v_exclusive := coalesce((e ->> 'exclusive')::boolean, false);
    if not engine.territory_valid(v_territory) then perform engine.fail('422', 'territory_not_recognised', array_to_string(v_territory, '/')); end if;
    if cardinality(v_category) > 0 and not exists (select 1 from engine.saas_category c where c.business_id = p_business and c.path = v_category) then
      perform engine.fail('422', 'category_not_offered', array_to_string(v_category, '/'));
    end if;
    if v_exclusive and not p_exclusive_allowed then perform engine.fail('422', 'plan_does_not_allow_exclusive'); end if;
    if p_membership is not null and not engine.marketplace_covers(p_installation, v_territory, v_category) then
      perform engine.fail('403', 'outside_marketplace_rights', array_to_string(v_territory, '/') || ' ' || array_to_string(v_category, '/'));
    end if;
    select grant_id into v_id from engine.licence_grant where installation_id = p_installation and membership_id is not distinct from p_membership
      and status = 'active' and territory = v_territory and category = v_category and exclusive = v_exclusive limit 1;
    if v_id is null then
      insert into engine.licence_grant (business_id, installation_id, membership_id, territory, category, exclusive, granted_by)
      values (p_business, p_installation, p_membership, v_territory, v_category, v_exclusive, auth.uid()) returning grant_id into v_id;
    end if;
    v_keep := v_keep || v_id;
  end loop;
  update engine.licence_grant set status = 'revoked', revoked_at = now()
    where installation_id = p_installation and membership_id is not distinct from p_membership and status = 'active' and grant_id <> all(v_keep);
  if p_membership is null then perform engine.require_no_conflict(p_business, p_installation); end if;
end $$;

-- Seats: each marketplace plan limits administrators, sellers and providers. Enforced on the membership itself, so every
-- path that adds a member is covered, and serialised per marketplace so concurrent grants cannot pass the limit together.
create function engine.portal_holders(p_installation uuid, p_portal text, p_except uuid) returns bigint language sql stable set search_path = pg_catalog, engine as $$
  select count(distinct m.account_id) from engine.membership m
  join engine.installation i on i.installation_id = m.installation_id
  join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version
  where m.installation_id = p_installation and m.status = 'active' and m.account_id is distinct from p_except
    and case p_portal when 'admin' then m.role_key = 'installation-admin'
      else m.role_key <> 'installation-admin' and coalesce(v.roles -> m.role_key, '[]') ? engine.portal_action(p_portal) end
$$;
create function engine.enforce_seats() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare v_sub uuid; v_limit bigint; v_portal text; v_key text; v_roles jsonb;
begin
  if new.status <> 'active' or (tg_op = 'UPDATE' and old.status = 'active' and old.role_key = new.role_key) then return new; end if;
  if not exists (select 1 from engine.marketplace where installation_id = new.installation_id) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended('engine.seats:' || new.installation_id::text, 0));
  select subscription_id into v_sub from engine.commercial_subscription where installation_id = new.installation_id and subject_type = 'marketplace' and status <> 'cancelled';
  select v.roles into v_roles from engine.installation i join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version
    where i.installation_id = new.installation_id;
  foreach v_portal in array array['admin', 'seller', 'provider'] loop
    if (case v_portal when 'admin' then new.role_key = 'installation-admin'
         else new.role_key <> 'installation-admin' and coalesce(v_roles -> new.role_key, '[]') ? engine.portal_action(v_portal) end) then
      v_key := v_portal || 's';
      if v_portal <> 'admin' and not engine.marketplace_live(new.installation_id) then perform engine.fail('503', 'marketplace_licence_inactive'); end if;
      v_limit := engine.subscription_limit(v_sub, v_key);
      if v_sub is null or (v_limit is not null and engine.portal_holders(new.installation_id, v_portal, new.account_id) + 1 > v_limit) then
        perform engine.fail('403', 'plan_limit_reached', v_key);
      end if;
    end if;
  end loop;
  return new;
end $$;
create trigger membership_seats before insert or update on engine.membership for each row execute function engine.enforce_seats();

create function engine.marketplace_usage(p_installation uuid) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('admins', engine.portal_holders(p_installation, 'admin', null), 'sellers', engine.portal_holders(p_installation, 'seller', null),
    'providers', engine.portal_holders(p_installation, 'provider', null))
$$;

create function engine.plan_json(p engine.commercial_plan) returns jsonb language sql stable set search_path = pg_catalog as $$
  select jsonb_build_object('planId', p.plan_id, 'key', p.plan_key, 'revision', p.revision, 'name', p.name, 'priceMinor', p.price_minor,
    'currency', p.currency, 'interval', p.billing_interval, 'trialDays', p.trial_days, 'graceDays', p.grace_days, 'commissionBps', p.commission_bps,
    'limits', p.limits, 'features', to_jsonb(p.features), 'exclusiveAllowed', p.exclusive_allowed, 'selfServe', p.self_serve, 'status', p.status)
$$;
create function engine.subscription_json(s engine.commercial_subscription) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('subscriptionId', s.subscription_id, 'state', engine.subscription_state(s), 'periodStart', s.period_start,
    'periodEnd', s.period_end, 'agreedPriceMinor', s.agreed_price_minor, 'addOns', s.add_ons, 'version', s.version,
    'plan', (select engine.plan_json(p) from engine.commercial_plan p where p.plan_id = s.plan_id))
$$;
create function engine.grants_json(p_installation uuid, p_membership uuid) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('territory', to_jsonb(territory), 'category', to_jsonb(category), 'exclusive', exclusive)
    order by territory, category), '[]') from engine.licence_grant
  where installation_id = p_installation and membership_id is not distinct from p_membership and status = 'active'
$$;

-- Starts a subscription. 'trial' needs trial days, 'pending' waits for the issuer to activate it.
create function engine.start_subscription(p engine.commercial_plan, p_business uuid, p_installation uuid, p_membership uuid, p_start text, p_price bigint)
returns uuid language plpgsql set search_path = pg_catalog, engine as $$
declare v_id uuid; v_end timestamptz;
begin
  if p_start not in ('pending', 'trial', 'active') then perform engine.fail('400', 'invalid_start'); end if;
  if p_start = 'trial' and p.trial_days = 0 then perform engine.fail('422', 'plan_has_no_trial'); end if;
  v_end := case when p_start = 'trial' then now() + make_interval(days => p.trial_days) when p_start = 'pending' then null
    when p.billing_interval = 'month' then now() + interval '1 month' when p.billing_interval = 'year' then now() + interval '1 year' end;
  insert into engine.commercial_subscription (plan_id, subject_type, business_id, installation_id, membership_id, status, period_end, agreed_price_minor, created_by)
  values (p.plan_id, p.subject_type, p_business, p_installation, p_membership, p_start, v_end, coalesce(p_price, p.price_minor), auth.uid())
  returning subscription_id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------- Level 1: platform and blueprints

-- Offers an application's releases as a blueprint customers can start a SaaS business from.
create function public.voiceup_engine_saas_offer_blueprint(p_application_key text, p_industry text, p_categories jsonb, p_enabled boolean)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); app engine.application;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  select * into app from engine.application where application_key = p_application_key;
  if not found or not exists (select 1 from engine.application_version where application_id = app.application_id) then perform engine.fail('404', 'release_not_found'); end if;
  perform engine.check_categories(p_categories);
  insert into engine.saas_blueprint (application_id, industry, categories, enabled, updated_by)
  values (app.application_id, btrim(p_industry), p_categories, coalesce(p_enabled, true), v_actor)
  on conflict (application_id) do update set industry = excluded.industry, categories = excluded.categories, enabled = excluded.enabled,
    updated_by = excluded.updated_by, updated_at = now();
  perform engine.audit(null, app.application_id, v_actor, 'blueprint.offered', p_application_key, jsonb_build_object('enabled', coalesce(p_enabled, true)));
  return jsonb_build_object('blueprint', p_application_key, 'enabled', coalesce(p_enabled, true));
end $$;

create function public.voiceup_engine_saas_catalogue() returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select case when auth.uid() is null then null else jsonb_build_object(
    'blueprints', coalesce((select jsonb_agg(jsonb_build_object('blueprint', a.application_key, 'name', a.name, 'industry', b.industry, 'categories', b.categories,
        'version', (select max(version) from engine.application_version v where v.application_id = a.application_id)) order by b.industry, a.name)
      from engine.saas_blueprint b join engine.application a using (application_id) where b.enabled and a.status = 'active'), '[]'),
    'plans', coalesce((select jsonb_agg(engine.plan_json(p) order by p.price_minor) from engine.commercial_plan p
      where p.issuer_type = 'platform' and p.status = 'active' and (p.self_serve or engine.is_platform_admin())), '[]')) end
$$;

-- Territories below a node, for choosing rights: canonical nodes plus the regions above. Null lists the countries that have
-- anything below them; every other country can still be licensed as a whole.
create function public.voiceup_engine_territories(p_parent text default null) returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, engine as $$
declare v jsonb := '[]'; r jsonb;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if to_regclass('location.nodes') is not null then
    execute $q$ select coalesce(jsonb_agg(jsonb_build_object('id', x.node_id, 'name', x.display_name, 'level', x.level)), '[]')
      from (select distinct on (n.node_id) n.node_id, n.display_name, n.level from location.dataset_releases r
        join location.nodes n on n.dataset_id = r.dataset_id and n.active
        where r.is_active and case when $1 is null then n.level = 'country' else exists (select 1 from location.lineage l
          where l.dataset_id = n.dataset_id and l.descendant_node_id = n.node_id and l.ancestor_node_id = $1 and l.depth = 1) end
        order by n.node_id limit 2000) x $q$ into v using p_parent;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', node_id, 'name', name, 'level', 'state')), '[]') into r from engine.territory_region
    where country = p_parent and not exists (select 1 from jsonb_array_elements(v) e where e ->> 'id' = node_id);
  return (select coalesce(jsonb_agg(e order by e ->> 'name'), '[]') from jsonb_array_elements(v || r) e);
end $$;

-- ---------------------------------------------------------------- plans (all levels)

create function public.voiceup_engine_commercial_create_plan(p_issuer_type text, p_issuer_id uuid, p_input jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); p engine.commercial_plan; v_keys text[]; v_revision integer; v_bad text; v_features text[];
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.can_issue(v_actor, p_issuer_type, p_issuer_id) then perform engine.fail('404', 'issuer_not_found'); end if;
  perform engine.only_keys(p_input, array['key', 'name', 'priceMinor', 'currency', 'interval', 'trialDays', 'graceDays', 'commissionBps', 'limits',
    'features', 'exclusiveAllowed', 'selfServe']);
  v_keys := case p_issuer_type when 'platform' then array['marketplaces'] when 'saas_business' then array['admins', 'sellers', 'providers', 'listings']
    else array['listings'] end;
  if jsonb_typeof(p_input -> 'limits') is distinct from 'object' then perform engine.fail('400', 'invalid_limits'); end if;
  select string_agg(k, ',') into v_bad from jsonb_each(p_input -> 'limits') e(k, v)
    where k <> all(v_keys) or not (jsonb_typeof(v) = 'null' or (jsonb_typeof(v) = 'number' and v::text ~ '^[0-9]{1,9}$'));
  if v_bad is not null then perform engine.fail('400', 'invalid_limits', v_bad); end if;
  if p_input ? 'features' and jsonb_typeof(p_input -> 'features') <> 'array' then perform engine.fail('400', 'invalid_features'); end if;
  v_features := array(select distinct f from jsonb_array_elements_text(coalesce(p_input -> 'features', '[]')) f order by 1);
  -- Only features the server enforces can be sold.
  if exists (select 1 from unnest(v_features) f where f <> all(array['listings', 'reverse-marketplace', 'participant-plans'])) then perform engine.fail('400', 'invalid_features'); end if;
  if coalesce((p_input ->> 'selfServe')::boolean, false) and p_issuer_type <> 'platform' then perform engine.fail('400', 'self_serve_not_supported'); end if;
  perform pg_advisory_xact_lock(hashtextextended('engine.plan:' || p_issuer_type || coalesce(p_issuer_id::text, ''), 0));
  select coalesce(max(revision), 0) + 1 into v_revision from engine.commercial_plan where issuer_type = p_issuer_type
    and issuer_id is not distinct from p_issuer_id and plan_key = p_input ->> 'key';
  update engine.commercial_plan set status = 'retired' where issuer_type = p_issuer_type and issuer_id is not distinct from p_issuer_id
    and plan_key = p_input ->> 'key' and status = 'active';
  begin
    insert into engine.commercial_plan (issuer_type, issuer_id, subject_type, plan_key, revision, name, price_minor, currency, billing_interval,
      trial_days, grace_days, commission_bps, limits, features, exclusive_allowed, self_serve, created_by)
    values (p_issuer_type, p_issuer_id, case p_issuer_type when 'platform' then 'saas_business' when 'saas_business' then 'marketplace' else 'participant' end,
      p_input ->> 'key', v_revision, btrim(p_input ->> 'name'), (p_input ->> 'priceMinor')::bigint, p_input ->> 'currency', p_input ->> 'interval',
      coalesce((p_input ->> 'trialDays')::integer, 0), coalesce((p_input ->> 'graceDays')::integer, 0), coalesce((p_input ->> 'commissionBps')::integer, 0),
      p_input -> 'limits', v_features, coalesce((p_input ->> 'exclusiveAllowed')::boolean, false), coalesce((p_input ->> 'selfServe')::boolean, false), v_actor)
    returning * into p;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    perform engine.fail('400', 'invalid_plan');
  end;
  perform engine.log_commerce(case when p_issuer_type = 'saas_business' then p_issuer_id
      when p_issuer_type = 'marketplace' then (select business_id from engine.marketplace where installation_id = p_issuer_id) end,
    case when p_issuer_type = 'marketplace' then p_issuer_id end, null, 'plan.published', jsonb_build_object('planId', p.plan_id, 'key', p.plan_key, 'revision', v_revision));
  return engine.plan_json(p);
end $$;

create function public.voiceup_engine_commercial_retire_plan(p_plan_id uuid) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare p engine.commercial_plan;
begin
  select * into p from engine.commercial_plan where plan_id = p_plan_id;
  if not found or not engine.can_issue(auth.uid(), p.issuer_type, p.issuer_id) then perform engine.fail('404', 'plan_not_found'); end if;
  update engine.commercial_plan set status = 'retired' where plan_id = p_plan_id;
  return jsonb_build_object('planId', p_plan_id, 'status', 'retired');
end $$;

-- ---------------------------------------------------------------- Level 2: SaaS businesses

create function public.voiceup_engine_saas_create_business(p_input jsonb, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, engine as $$
declare v_actor uuid := auth.uid(); v_account uuid; b engine.saas_business; p engine.commercial_plan; bp engine.saas_blueprint; v_version integer;
  v_sha text; v_start text; v_sub uuid; v_workspace text := p_input ->> 'workspaceId'; v_categories jsonb; app engine.application;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  perform engine.only_keys(p_input, array['blueprint', 'name', 'slug', 'workspaceId', 'planId', 'branding', 'categories']);
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if v_workspace is null or not engine.actor_is_workspace_admin(v_actor, v_workspace) then perform engine.fail('403', 'workspace_admin_required'); end if;
  v_account := engine.actor_account(v_actor);
  if v_account is null then perform engine.fail('422', 'actor_account_required'); end if;
  v_sha := engine.sha256(p_input || jsonb_build_object('actor', v_actor));
  -- One business at a time per workspace: serialises retries and the single self-serve trial.
  perform pg_advisory_xact_lock(hashtextextended('engine.saas-create:' || v_workspace, 0));
  select * into b from engine.saas_business where workspace_id = v_workspace and creation_key = p_idempotency_key;
  if found then
    if b.request_sha256 <> v_sha then perform engine.fail('409', 'idempotency_key_reused'); end if;
    return jsonb_build_object('businessId', b.business_id, 'slug', b.slug, 'replayed', true);
  end if;
  select * into app from engine.application where application_key = p_input ->> 'blueprint' and status = 'active';
  select * into bp from engine.saas_blueprint where application_id = app.application_id and enabled;
  if not found then perform engine.fail('404', 'blueprint_not_found'); end if;
  begin select * into p from engine.commercial_plan where plan_id = (p_input ->> 'planId')::uuid and issuer_type = 'platform' and status = 'active';
  exception when invalid_text_representation then perform engine.fail('400', 'invalid_plan'); end;
  if p.plan_id is null or not (p.self_serve or engine.is_platform_admin()) then perform engine.fail('404', 'plan_not_found'); end if;
  -- One free trial per workspace. Otherwise a paid plan waits for VoiceUp to confirm the commercial agreement.
  v_start := case when p.trial_days > 0 and not exists (select 1 from engine.saas_business x where x.workspace_id = v_workspace) then 'trial'
    when p.price_minor = 0 and p.trial_days = 0 then 'active' else 'pending' end;
  v_categories := coalesce(p_input -> 'categories', bp.categories);
  perform engine.check_categories(v_categories);
  select max(version) into v_version from engine.application_version where application_id = app.application_id;
  begin
    insert into engine.saas_business (application_id, release_version, workspace_id, slug, name, branding, creation_key, request_sha256, created_by)
    values (app.application_id, v_version, v_workspace, p_input ->> 'slug', btrim(p_input ->> 'name'), engine.check_branding(p_input -> 'branding'),
      p_idempotency_key, v_sha, v_actor) returning * into b;
  exception when unique_violation then perform engine.fail('409', 'slug_taken');
    when check_violation or not_null_violation then perform engine.fail('400', 'invalid_business'); end;
  insert into engine.saas_category (business_id, path, labels)
    select b.business_id, engine.text_path(c -> 'path'), c -> 'labels' from jsonb_array_elements(v_categories) c;
  insert into engine.saas_member (business_id, account_id, role_key, granted_by) values (b.business_id, v_account, 'owner', v_actor);
  v_sub := engine.start_subscription(p, b.business_id, null, null, v_start, null);
  perform engine.log_commerce(b.business_id, null, v_sub, 'business.created', jsonb_build_object('planId', p.plan_id, 'start', v_start, 'release', v_version));
  perform engine.audit(null, app.application_id, v_actor, 'saas_business.created', b.business_id::text, jsonb_build_object('slug', b.slug));
  return jsonb_build_object('businessId', b.business_id, 'slug', b.slug, 'state', v_start, 'replayed', false);
end $$;

create function public.voiceup_engine_saas_my_businesses() returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('businessId', b.business_id, 'slug', b.slug, 'name', b.name, 'role', m.role_key,
      'live', engine.business_live(b.business_id)) order by b.created_at), '[]')
  from engine.saas_member m join engine.saas_business b using (business_id)
  where m.status = 'active' and auth.uid() is not null and m.account_id = engine.actor_account(auth.uid())
$$;

-- What the SaaS Super Admin sees. Commercial records and counts only: marketplace owners' business data is not exposed.
-- "contracted" is the agreed recurring price of paying agreements per month, not money received.
create function public.voiceup_engine_saas_console(p_business_id uuid) returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, engine as $$
declare b engine.saas_business; s engine.commercial_subscription; v_role text;
begin
  if not engine.saas_can(auth.uid(), p_business_id, 'read') then perform engine.fail('404', 'business_not_found'); end if;
  select * into b from engine.saas_business where business_id = p_business_id;
  select * into s from engine.commercial_subscription where business_id = p_business_id and status <> 'cancelled';
  select role_key into v_role from engine.saas_member where business_id = p_business_id and account_id = engine.actor_account(auth.uid());
  return jsonb_build_object(
    'business', jsonb_build_object('businessId', b.business_id, 'slug', b.slug, 'name', b.name, 'branding', b.branding, 'status', b.status,
      'release', b.release_version, 'releases', (select jsonb_agg(version order by version desc) from engine.application_version where application_id = b.application_id),
      'live', engine.business_live(b.business_id), 'role', v_role),
    'licence', case when s.subscription_id is not null then engine.subscription_json(s) || jsonb_build_object('marketplaceLimit', engine.subscription_limit(s.subscription_id, 'marketplaces')) end,
    'categories', coalesce((select jsonb_agg(jsonb_build_object('path', to_jsonb(path), 'labels', labels) order by path) from engine.saas_category where business_id = b.business_id), '[]'),
    'plans', coalesce((select jsonb_agg(engine.plan_json(p) order by p.status, p.price_minor, p.plan_key, p.revision desc) from engine.commercial_plan p
      where p.issuer_type = 'saas_business' and p.issuer_id = b.business_id), '[]'),
    'marketplaces', coalesce((select jsonb_agg(jsonb_build_object('installationId', m.installation_id, 'name', m.name, 'slug', i.slug, 'branding', m.branding,
        'installationStatus', i.status, 'release', i.active_version, 'live', engine.marketplace_live(m.installation_id) and i.status = 'active',
        'licence', (select engine.subscription_json(x) from engine.commercial_subscription x where x.installation_id = m.installation_id and x.subject_type = 'marketplace'
          order by x.status = 'cancelled', x.created_at desc limit 1),
        'rights', engine.grants_json(m.installation_id, null), 'usage', engine.marketplace_usage(m.installation_id),
        'ownerInvitation', (select jsonb_build_object('invitationId', v.invitation_id, 'email', v.email, 'status', v.status) from engine.commercial_invitation v
          where v.installation_id = m.installation_id order by v.invited_at desc limit 1)) order by m.created_at)
      from engine.marketplace m join engine.installation i using (installation_id) where m.business_id = b.business_id and i.status not in ('failed', 'archived')), '[]'),
    'team', case when v_role = 'owner' then coalesce((select jsonb_agg(x order by x ->> 'status', x ->> 'email') from (
        select jsonb_build_object('accountId', k.account_id, 'role', k.role_key, 'status', 'active', 'email', u.email) x from engine.saas_member k
          join public.voiceup_accounts a using (account_id) left join auth.users u on u.id = a.auth_user_id where k.business_id = b.business_id and k.status = 'active'
        union all select jsonb_build_object('invitationId', v.invitation_id, 'role', v.role_key, 'status', 'invited', 'email', v.email) from engine.commercial_invitation v
          where v.business_id = b.business_id and v.installation_id is null and v.status = 'pending') q), '[]') end,
    'contracted', coalesce((select jsonb_agg(jsonb_build_object('currency', c.currency, 'monthlyMinor', c.monthly, 'agreements', c.n) order by c.currency) from (
        select p.currency, count(*) n, sum(case p.billing_interval when 'month' then x.agreed_price_minor when 'year' then round(x.agreed_price_minor / 12.0) else 0 end)::bigint monthly
        from engine.commercial_subscription x join engine.marketplace m on m.installation_id = x.installation_id join engine.commercial_plan p on p.plan_id = x.plan_id
        where m.business_id = b.business_id and x.subject_type = 'marketplace' and engine.subscription_state(x) in ('active', 'grace') group by p.currency) c), '[]'),
    'events', coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'action', e.action, 'installationId', e.installation_id, 'detail', e.detail) order by e.event_id desc)
      from (select * from engine.commercial_event where business_id = b.business_id order by event_id desc limit 50) e), '[]'));
end $$;

create function engine.invite(p_business uuid, p_installation uuid, p_role text, p_email text) returns uuid language plpgsql
set search_path = pg_catalog, engine as $$
declare v_id uuid;
begin
  begin
    insert into engine.commercial_invitation (business_id, installation_id, role_key, email, invited_by)
    values (p_business, p_installation, p_role, lower(btrim(p_email)), auth.uid()) returning invitation_id into v_id;
  exception when unique_violation then perform engine.fail('409', 'invitation_pending');
    when check_violation or not_null_violation then perform engine.fail('400', 'invalid_email'); end;
  return v_id;
end $$;

create function public.voiceup_engine_saas_invite_staff(p_business_id uuid, p_email text, p_role text) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare v_id uuid;
begin
  if not engine.saas_can(auth.uid(), p_business_id, 'own') then perform engine.fail('404', 'business_not_found'); end if;
  if p_role is null or p_role not in ('admin', 'finance', 'support') then perform engine.fail('400', 'invalid_role'); end if;
  v_id := engine.invite(p_business_id, null, p_role, p_email);
  perform engine.log_commerce(p_business_id, null, null, 'staff.invited', jsonb_build_object('role', p_role));
  return jsonb_build_object('invitationId', v_id, 'status', 'pending');
end $$;

create function public.voiceup_engine_saas_remove_staff(p_business_id uuid, p_account_id uuid) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
begin
  if not engine.saas_can(auth.uid(), p_business_id, 'own') then perform engine.fail('404', 'business_not_found'); end if;
  update engine.saas_member set status = 'revoked', updated_at = now() where business_id = p_business_id and account_id = p_account_id and role_key <> 'owner' and status = 'active';
  if not found then perform engine.fail('404', 'member_not_found'); end if;
  perform engine.log_commerce(p_business_id, null, null, 'staff.removed', jsonb_build_object('accountId', p_account_id));
  return jsonb_build_object('accountId', p_account_id, 'status', 'revoked');
end $$;

-- A mistyped address must not keep a standing offer of access.
create function public.voiceup_engine_saas_withdraw_invitation(p_invitation_id uuid) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare v engine.commercial_invitation;
begin
  select * into v from engine.commercial_invitation where invitation_id = p_invitation_id for update;
  if not found or not engine.saas_can(auth.uid(), v.business_id, case when v.installation_id is null then 'own' else 'manage' end) then perform engine.fail('404', 'invitation_not_found'); end if;
  if v.status <> 'pending' then perform engine.fail('422', 'invitation_not_pending', v.status); end if;
  update engine.commercial_invitation set status = 'withdrawn' where invitation_id = p_invitation_id;
  perform engine.log_commerce(v.business_id, v.installation_id, null, 'invitation.withdrawn', jsonb_build_object('role', v.role_key));
  return jsonb_build_object('invitationId', p_invitation_id, 'status', 'withdrawn');
end $$;

-- Invitations addressed to the caller's own verified email address.
create function engine.my_verified_email() returns text language sql stable security definer set search_path = pg_catalog as $$
  select lower(btrim(u.email)) from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null and coalesce(u.email, '') <> ''
$$;
create function public.voiceup_engine_saas_my_invitations() returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('invitationId', v.invitation_id, 'role', v.role_key, 'business', b.name, 'marketplace', m.name) order by v.invited_at), '[]')
  from engine.commercial_invitation v join engine.saas_business b using (business_id) left join engine.marketplace m on m.installation_id = v.installation_id
  where v.status = 'pending' and v.email = engine.my_verified_email()
$$;
create function public.voiceup_engine_saas_accept_invitation(p_invitation_id uuid) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare v engine.commercial_invitation; v_account uuid;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into v from engine.commercial_invitation where invitation_id = p_invitation_id and status = 'pending' and email = engine.my_verified_email() for update;
  if not found then perform engine.fail('404', 'invitation_not_found'); end if;
  v_account := engine.actor_account(auth.uid());
  if v_account is null then perform engine.fail('422', 'actor_account_required'); end if;
  if v.installation_id is not null then
    insert into engine.membership (installation_id, account_id, role_key, granted_by) values (v.installation_id, v_account, 'installation-admin', v.invited_by)
    on conflict (installation_id, account_id, role_key, scope_path) do update set status = 'active', updated_at = now();
  else
    insert into engine.saas_member (business_id, account_id, role_key, granted_by) values (v.business_id, v_account, v.role_key, v.invited_by)
    on conflict (business_id, account_id) do update set role_key = excluded.role_key, status = 'active', granted_by = excluded.granted_by, updated_at = now()
      where engine.saas_member.role_key <> 'owner';
  end if;
  update engine.commercial_invitation set status = 'accepted', accepted_by = auth.uid(), accepted_at = now() where invitation_id = p_invitation_id;
  perform engine.log_commerce(v.business_id, v.installation_id, null, 'invitation.accepted', jsonb_build_object('role', v.role_key));
  return jsonb_build_object('role', v.role_key, 'installationId', v.installation_id, 'slug', (select slug from engine.installation where installation_id = v.installation_id));
end $$;

-- ---------------------------------------------------------------- Level 3: marketplaces

-- The number of licensed marketplaces an Engine plan allows. Caller holds business_lock.
create function engine.require_marketplace_slot(p_business uuid) returns void language plpgsql stable set search_path = pg_catalog, engine as $$
declare v_limit bigint; v_used bigint;
begin
  select engine.subscription_limit(subscription_id, 'marketplaces') into v_limit from engine.commercial_subscription where business_id = p_business and status <> 'cancelled';
  select count(*) into v_used from engine.marketplace x join engine.installation i using (installation_id) where x.business_id = p_business
    and i.status not in ('failed', 'archived') and exists (select 1 from engine.commercial_subscription s where s.installation_id = x.installation_id
      and s.subject_type = 'marketplace' and s.status <> 'cancelled');
  if v_limit is not null and v_used >= v_limit then perform engine.fail('403', 'plan_limit_reached', 'marketplaces'); end if;
end $$;

create function public.voiceup_engine_saas_provision_marketplace(p_business_id uuid, p_input jsonb, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, engine as $$
declare v_actor uuid := auth.uid(); b engine.saas_business; p engine.commercial_plan; m engine.marketplace;
  v_sha text; v_slug text := p_input ->> 'slug'; v_inst uuid; v_run uuid; v_checks jsonb; v_sub uuid; v_invitation uuid;
  -- The addresses reserved by voiceup_engine_provision_installation.
  v_reserved text[] := array['admin', 'api', 'app', 'apps', 'assets', 'create', 'dev', 'docs', 'engine', 'login', 'mail', 'manufacture', 'static', 'staging',
    'status', 'support', 'www', 'account', 'campaign', 'campaignos', 'voiceup', 'gaumata'];
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.saas_can(v_actor, p_business_id, 'manage') then perform engine.fail('404', 'business_not_found'); end if;
  perform engine.only_keys(p_input, array['name', 'slug', 'ownerEmail', 'planId', 'agreedPriceMinor', 'start', 'rights', 'branding']);
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 120 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if v_slug is null or v_slug = any(v_reserved) or v_slug !~ '^[a-z][a-z0-9-]{1,62}[a-z0-9]$' or v_slug ~ '--' then perform engine.fail('400', 'invalid_slug'); end if;
  if char_length(btrim(coalesce(p_input ->> 'name', ''))) not between 1 and 120 then perform engine.fail('400', 'invalid_name'); end if;
  if p_input ? 'agreedPriceMinor' and coalesce(p_input ->> 'agreedPriceMinor', '') !~ '^[0-9]{1,15}$' then perform engine.fail('400', 'invalid_price'); end if;
  v_sha := engine.sha256(p_input);
  perform engine.business_lock(p_business_id);
  select * into m from engine.marketplace where business_id = p_business_id and creation_key = p_idempotency_key;
  if found then
    if m.request_sha256 <> v_sha then perform engine.fail('409', 'idempotency_key_reused'); end if;
    return jsonb_build_object('installationId', m.installation_id, 'slug', (select slug from engine.installation where installation_id = m.installation_id), 'replayed', true);
  end if;
  if not engine.business_live(p_business_id) then perform engine.fail('403', 'engine_licence_inactive'); end if;
  select * into b from engine.saas_business where business_id = p_business_id;
  perform engine.require_marketplace_slot(p_business_id);
  begin select * into p from engine.commercial_plan where plan_id = (p_input ->> 'planId')::uuid and issuer_type = 'saas_business' and issuer_id = p_business_id and status = 'active';
  exception when invalid_text_representation then perform engine.fail('400', 'invalid_plan'); end;
  if p.plan_id is null then perform engine.fail('404', 'plan_not_found'); end if;

  -- Same evidence as any other installation: checks, a recorded run, then activation.
  begin
    insert into engine.installation (application_id, workspace_id, slug, release_class, creation_idempotency_key, created_by)
    values (b.application_id, b.workspace_id, v_slug, 'preview', 'saas:' || left(engine.sha256(jsonb_build_array(p_business_id, p_idempotency_key)), 64), v_actor)
    returning installation_id into v_inst;
  exception when unique_violation then perform engine.fail('409', 'slug_taken'); end;
  v_checks := engine.release_checks(b.application_id, b.release_version, 'preview');
  if not engine.checks_passed(v_checks) then perform engine.fail('422', 'release_checks_failed', v_checks::text); end if;
  insert into engine.provisioning_run (installation_id, purpose, version, release_class, status, checks, requested_by, finished_at)
  values (v_inst, 'provision', b.release_version, 'preview', 'passed', v_checks, v_actor, now()) returning run_id into v_run;
  update engine.installation set status = 'active', active_version = b.release_version where installation_id = v_inst;
  insert into engine.deployment_event (installation_id, from_status, to_status, from_version, to_version, reason, actor)
  values (v_inst, 'provisioning', 'active', null, b.release_version, 'provisioned', v_actor);
  insert into engine.marketplace (installation_id, business_id, name, branding, creation_key, request_sha256)
  values (v_inst, p_business_id, btrim(p_input ->> 'name'), engine.check_branding(p_input -> 'branding'), p_idempotency_key, v_sha);
  v_sub := engine.start_subscription(p, null, v_inst, null, coalesce(p_input ->> 'start', 'active'), (p_input ->> 'agreedPriceMinor')::bigint);
  perform engine.apply_grants(p_business_id, v_inst, null, p_input -> 'rights', p.exclusive_allowed);
  v_invitation := engine.invite(p_business_id, v_inst, 'installation-admin', p_input ->> 'ownerEmail');
  perform engine.log_commerce(p_business_id, v_inst, v_sub, 'marketplace.provisioned', jsonb_build_object('planId', p.plan_id, 'release', b.release_version, 'rights', p_input -> 'rights'));
  perform engine.audit(v_inst, b.application_id, v_actor, 'installation.provisioned', v_slug, jsonb_build_object('runId', v_run, 'businessId', p_business_id, 'version', b.release_version));
  return jsonb_build_object('installationId', v_inst, 'slug', v_slug, 'status', 'active', 'invitationId', v_invitation, 'replayed', false);
end $$;

-- Sells a new agreement for a marketplace whose last one was cancelled. The owner, members and records are the same.
create function public.voiceup_engine_saas_relicense_marketplace(p_installation_id uuid, p_plan_id uuid, p_rights jsonb, p_start text default 'active')
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_business uuid; p engine.commercial_plan; v_sub uuid;
begin
  select business_id into v_business from engine.marketplace where installation_id = p_installation_id;
  if not found or not engine.saas_can(auth.uid(), v_business, 'manage') then perform engine.fail('404', 'marketplace_not_found'); end if;
  perform engine.business_lock(v_business);
  if not engine.business_live(v_business) then perform engine.fail('403', 'engine_licence_inactive'); end if;
  if exists (select 1 from engine.commercial_subscription where installation_id = p_installation_id and subject_type = 'marketplace' and status <> 'cancelled') then
    perform engine.fail('409', 'marketplace_already_licensed');
  end if;
  perform engine.require_marketplace_slot(v_business);
  select * into p from engine.commercial_plan where plan_id = p_plan_id and issuer_type = 'saas_business' and issuer_id = v_business and status = 'active';
  if not found then perform engine.fail('404', 'plan_not_found'); end if;
  v_sub := engine.start_subscription(p, null, p_installation_id, null, p_start, null);
  perform engine.apply_grants(v_business, p_installation_id, null, p_rights, p.exclusive_allowed);
  perform engine.log_commerce(v_business, p_installation_id, v_sub, 'marketplace.relicensed', jsonb_build_object('planId', p_plan_id));
  return jsonb_build_object('subscriptionId', v_sub, 'rights', engine.grants_json(p_installation_id, null));
end $$;

create function public.voiceup_engine_saas_invite_owner(p_installation_id uuid, p_email text) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare v_business uuid; v_id uuid;
begin
  select business_id into v_business from engine.marketplace where installation_id = p_installation_id;
  if not found or not engine.saas_can(auth.uid(), v_business, 'manage') then perform engine.fail('404', 'marketplace_not_found'); end if;
  -- Once an owner has accepted, only that owner may add administrators; the SaaS business cannot take the marketplace over.
  if engine.portal_holders(p_installation_id, 'admin', null) > 0 then perform engine.fail('409', 'marketplace_already_owned'); end if;
  update engine.commercial_invitation set status = 'withdrawn' where installation_id = p_installation_id and status = 'pending';
  v_id := engine.invite(v_business, p_installation_id, 'installation-admin', p_email);
  perform engine.log_commerce(v_business, p_installation_id, null, 'owner.invited', '{}');
  return jsonb_build_object('invitationId', v_id, 'status', 'pending');
end $$;

create function public.voiceup_engine_saas_set_rights(p_installation_id uuid, p_rights jsonb, p_expected_version integer, p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_business uuid; s engine.commercial_subscription; p engine.commercial_plan; v_before jsonb;
begin
  select business_id into v_business from engine.marketplace where installation_id = p_installation_id;
  if not found or not engine.saas_can(auth.uid(), v_business, 'manage') then perform engine.fail('404', 'marketplace_not_found'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  perform engine.business_lock(v_business);
  if not engine.business_live(v_business) then perform engine.fail('403', 'engine_licence_inactive'); end if;
  select * into s from engine.commercial_subscription where installation_id = p_installation_id and subject_type = 'marketplace' and status <> 'cancelled' for update;
  if not found then perform engine.fail('422', 'licence_cancelled'); end if;
  if s.version is distinct from p_expected_version then perform engine.fail('409', 'licence_version_conflict', s.version::text); end if;
  select * into p from engine.commercial_plan where plan_id = s.plan_id;
  v_before := engine.grants_json(p_installation_id, null);
  perform engine.apply_grants(v_business, p_installation_id, null, p_rights, p.exclusive_allowed);
  update engine.commercial_subscription set version = version + 1 where subscription_id = s.subscription_id;
  perform engine.log_commerce(v_business, p_installation_id, s.subscription_id, 'rights.changed', jsonb_build_object('from', v_before,
    'to', engine.grants_json(p_installation_id, null), 'reason', btrim(p_reason)));
  return jsonb_build_object('rights', engine.grants_json(p_installation_id, null), 'version', s.version + 1);
end $$;

-- ---------------------------------------------------------------- Level 4: participants

create function public.voiceup_engine_commercial_subscribe_participant(p_installation_id uuid, p_membership_id uuid, p_plan_id uuid, p_rights jsonb, p_start text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.commercial_plan; v_business uuid; v_sub uuid;
begin
  if not engine.can_issue(auth.uid(), 'marketplace', p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  if not engine.marketplace_feature(p_installation_id, 'participant-plans') then perform engine.fail('403', 'feature_not_licensed', 'participant-plans'); end if;
  if not exists (select 1 from engine.membership where installation_id = p_installation_id and membership_id = p_membership_id and status = 'active' and role_key <> 'installation-admin') then
    perform engine.fail('404', 'membership_not_found');
  end if;
  select * into p from engine.commercial_plan where plan_id = p_plan_id and issuer_type = 'marketplace' and issuer_id = p_installation_id and status = 'active';
  if not found then perform engine.fail('404', 'plan_not_found'); end if;
  select business_id into v_business from engine.marketplace where installation_id = p_installation_id;
  begin v_sub := engine.start_subscription(p, null, p_installation_id, p_membership_id, coalesce(p_start, 'active'), null);
  exception when unique_violation then perform engine.fail('409', 'participant_already_subscribed'); end;
  perform engine.apply_grants(v_business, p_installation_id, p_membership_id, p_rights, false);
  perform engine.log_commerce(null, p_installation_id, v_sub, 'participant.subscribed', jsonb_build_object('planId', p_plan_id, 'membershipId', p_membership_id));
  return jsonb_build_object('subscriptionId', v_sub, 'rights', engine.grants_json(p_installation_id, p_membership_id));
end $$;

-- ---------------------------------------------------------------- agreement lifecycle (all levels)

-- Issuer-side changes. Nothing here deletes a business record: limits and rights gate new work, history stays readable.
create function public.voiceup_engine_commercial_change(p_subscription_id uuid, p_action text, p_input jsonb, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.commercial_subscription; p engine.commercial_plan; n engine.commercial_plan; v_business uuid; v_state text; v_periods integer; v_base timestamptz; v_step interval;
  v_bad text;
begin
  select * into s from engine.commercial_subscription where subscription_id = p_subscription_id;
  if found then select * into p from engine.commercial_plan where plan_id = s.plan_id; end if;
  if p.plan_id is null or not engine.can_issue(auth.uid(), p.issuer_type, p.issuer_id) then perform engine.fail('404', 'agreement_not_found'); end if;
  v_business := coalesce(s.business_id, (select business_id from engine.marketplace where installation_id = s.installation_id));
  perform engine.business_lock(v_business);
  select * into s from engine.commercial_subscription where subscription_id = p_subscription_id for update;
  select * into p from engine.commercial_plan where plan_id = s.plan_id;
  if s.version is distinct from p_expected_version then perform engine.fail('409', 'licence_version_conflict', s.version::text); end if;
  if s.status = 'cancelled' then perform engine.fail('422', 'licence_cancelled'); end if;
  p_input := coalesce(p_input, '{}');
  perform engine.only_keys(p_input, case p_action when 'activate' then array['reference'] when 'renew' then array['periods', 'reference']
    when 'change_plan' then array['planId', 'agreedPriceMinor'] when 'add_ons' then array['addOns'] else array['reason'] end);
  -- An issuer whose own licence has lapsed can wind agreements down but cannot sell or extend them.
  if p_action in ('activate', 'renew', 'change_plan', 'add_ons', 'reactivate') and p.issuer_type <> 'platform' then
    if (p.issuer_type = 'saas_business' and not engine.business_live(p.issuer_id)) or (p.issuer_type = 'marketplace' and not engine.marketplace_live(p.issuer_id)) then
      perform engine.fail('403', 'issuer_licence_inactive');
    end if;
  end if;
  v_state := engine.subscription_state(s);
  v_step := case p.billing_interval when 'month' then interval '1 month' when 'year' then interval '1 year' end;
  if p_action = 'activate' then
    if s.status not in ('pending', 'trial') then perform engine.fail('422', 'licence_not_activatable', v_state); end if;
    s.status := 'active'; s.period_start := now(); s.period_end := now() + v_step;
  elsif p_action = 'renew' then
    if s.status <> 'active' or v_step is null then perform engine.fail('422', 'licence_not_renewable', v_state); end if;
    if coalesce(p_input ->> 'periods', '1') !~ '^[0-9]{1,2}$' or coalesce(p_input ->> 'periods', '1')::integer not between 1 and 36 then perform engine.fail('400', 'invalid_periods'); end if;
    v_periods := coalesce(p_input ->> 'periods', '1')::integer;
    v_base := case when v_state = 'expired' then now() else s.period_end end;
    if v_state = 'expired' then s.period_start := now(); end if;
    s.period_end := v_base + v_step * v_periods;
  elsif p_action = 'change_plan' then
    begin select * into n from engine.commercial_plan where plan_id = (p_input ->> 'planId')::uuid and issuer_type = p.issuer_type and issuer_id is not distinct from p.issuer_id and status = 'active';
    exception when invalid_text_representation then perform engine.fail('400', 'invalid_plan'); end;
    if n.plan_id is null then perform engine.fail('404', 'plan_not_found'); end if;
    if not n.exclusive_allowed and exists (select 1 from engine.licence_grant g where g.installation_id = s.installation_id and g.membership_id is null and s.subject_type = 'marketplace'
        and g.status = 'active' and g.exclusive) then perform engine.fail('422', 'plan_does_not_allow_exclusive'); end if;
    if p_input ? 'agreedPriceMinor' and coalesce(p_input ->> 'agreedPriceMinor', '') !~ '^[0-9]{1,15}$' then perform engine.fail('400', 'invalid_price'); end if;
    s.plan_id := n.plan_id; s.agreed_price_minor := coalesce((p_input ->> 'agreedPriceMinor')::bigint, n.price_minor);
  elsif p_action = 'add_ons' then
    if jsonb_typeof(p_input -> 'addOns') is distinct from 'object' then perform engine.fail('400', 'invalid_add_ons'); end if;
    select string_agg(k, ',') into v_bad from jsonb_each(p_input -> 'addOns') e(k, v)
      where k <> all(array['marketplaces', 'admins', 'sellers', 'providers', 'listings']) or jsonb_typeof(v) <> 'number' or v::text !~ '^[0-9]{1,9}$';
    if v_bad is not null then perform engine.fail('400', 'invalid_add_ons', v_bad); end if;
    s.add_ons := p_input -> 'addOns';
  elsif p_action = 'suspend' then
    if s.status = 'suspended' then perform engine.fail('422', 'already_suspended'); end if;
    s.resume_status := s.status; s.status := 'suspended';
  elsif p_action = 'reactivate' then
    if s.status <> 'suspended' then perform engine.fail('422', 'not_suspended'); end if;
    s.status := s.resume_status; s.resume_status := null;
  elsif p_action = 'cancel' then
    s.status := 'cancelled'; s.resume_status := null;
  else perform engine.fail('400', 'invalid_action'); end if;
  if p_action in ('suspend', 'reactivate', 'cancel') and char_length(btrim(coalesce(p_input ->> 'reason', ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  if char_length(coalesce(p_input ->> 'reference', '')) > 120 then perform engine.fail('400', 'invalid_reference'); end if;
  update engine.commercial_subscription set plan_id = s.plan_id, status = s.status, resume_status = s.resume_status, period_start = s.period_start,
    period_end = s.period_end, agreed_price_minor = s.agreed_price_minor, add_ons = s.add_ons, version = version + 1 where subscription_id = s.subscription_id returning * into s;
  -- Exclusive rights may have been sold to someone else while this agreement was expired.
  if s.subject_type = 'marketplace' and p_action in ('activate', 'renew', 'reactivate') then perform engine.require_no_conflict(v_business, s.installation_id); end if;
  perform engine.log_commerce(case when s.subject_type <> 'participant' then v_business end, s.installation_id, s.subscription_id, 'licence.' || p_action,
    p_input || jsonb_build_object('from', v_state, 'to', engine.subscription_state(s)));
  return engine.subscription_json(s);
end $$;

-- A marketplace owner's own view of what they are licensed for.
create function public.voiceup_engine_marketplace_licence(p_installation_id uuid) returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, engine as $$
declare s engine.commercial_subscription; m engine.marketplace;
begin
  select * into m from engine.marketplace where installation_id = p_installation_id;
  if not found or not engine.is_installation_admin_any_state(auth.uid(), p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  select * into s from engine.commercial_subscription where installation_id = p_installation_id and subject_type = 'marketplace' order by status = 'cancelled', created_at desc limit 1;
  return jsonb_build_object('name', m.name, 'provider', (select name from engine.saas_business where business_id = m.business_id), 'live', engine.marketplace_live(p_installation_id),
    'licence', engine.subscription_json(s), 'rights', engine.grants_json(p_installation_id, null), 'usage', engine.marketplace_usage(p_installation_id),
    'features', (select coalesce(jsonb_agg(f order by f), '[]') from engine.commercial_plan p, unnest(p.features) f where p.plan_id = s.plan_id and engine.marketplace_feature(p_installation_id, f)),
    'plans', coalesce((select jsonb_agg(engine.plan_json(p) order by p.price_minor) from engine.commercial_plan p where p.issuer_type = 'marketplace' and p.issuer_id = p_installation_id and p.status = 'active'), '[]'));
end $$;

-- ---------------------------------------------------------------- shared upgrades

-- Moves the business and every marketplace on its previous release to another release of the same application, or back.
-- All or nothing. A breaking move needs the acknowledgement of exactly this move, as for a single installation.
create function public.voiceup_engine_saas_set_release(p_business_id uuid, p_version integer, p_expected_version integer, p_reason text, p_acknowledgement text default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); b engine.saas_business; i record; v_impact jsonb; v_checks jsonb; v_run uuid; v_moved integer := 0; v_skipped integer := 0;
begin
  if not engine.saas_can(v_actor, p_business_id, 'manage') then perform engine.fail('404', 'business_not_found'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  perform engine.business_lock(p_business_id);
  select * into b from engine.saas_business where business_id = p_business_id for update;
  if b.release_version is distinct from p_expected_version then perform engine.fail('409', 'active_version_conflict', b.release_version::text); end if;
  if not exists (select 1 from engine.application_version where application_id = b.application_id and version = p_version) then perform engine.fail('404', 'version_not_found'); end if;
  v_impact := engine.release_impact(b.application_id, b.release_version, p_version);
  if (v_impact ->> 'breaking')::boolean and p_acknowledgement is distinct from engine.activation_acknowledgement(b.application_id, b.release_version, p_version) then
    perform engine.fail('409', case when p_acknowledgement is null then 'breaking_change_unacknowledged' else 'acknowledgement_mismatch' end,
      (v_impact || jsonb_build_object('acknowledgement', engine.activation_acknowledgement(b.application_id, b.release_version, p_version)))::text);
  end if;
  v_checks := engine.release_checks(b.application_id, p_version, 'preview');
  if not engine.checks_passed(v_checks) then perform engine.fail('422', 'release_checks_failed', v_checks::text); end if;
  for i in select x.* from engine.installation x join engine.marketplace m using (installation_id) where m.business_id = p_business_id and x.status in ('active', 'suspended')
      order by x.installation_id for update of x loop
    if i.active_version <> b.release_version or i.release_class <> 'preview' then v_skipped := v_skipped + 1; continue; end if;
    insert into engine.provisioning_run (installation_id, purpose, version, release_class, status, checks, requested_by, finished_at)
    values (i.installation_id, 'activate', p_version, i.release_class, 'passed', v_checks, v_actor, now()) returning run_id into v_run;
    update engine.installation set active_version = p_version where installation_id = i.installation_id;
    insert into engine.deployment_event (installation_id, from_status, to_status, from_version, to_version, reason, actor)
    values (i.installation_id, i.status, i.status, i.active_version, p_version, btrim(p_reason), v_actor);
    v_moved := v_moved + 1;
  end loop;
  update engine.saas_business set release_version = p_version where business_id = p_business_id;
  perform engine.log_commerce(p_business_id, null, null, 'release.changed', jsonb_build_object('from', b.release_version, 'to', p_version, 'moved', v_moved, 'skipped', v_skipped, 'reason', btrim(p_reason)));
  return jsonb_build_object('release', p_version, 'moved', v_moved, 'skipped', v_skipped);
end $$;

-- Platform view of customers and their Engine licences (no marketplace detail).
create function public.voiceup_engine_saas_platform_overview() returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.is_platform_admin() then perform engine.fail('403', 'platform_admin_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('businessId', b.business_id, 'name', b.name, 'slug', b.slug, 'status', b.status,
      'marketplaces', (select count(*) from engine.marketplace m where m.business_id = b.business_id),
      'licence', (select engine.subscription_json(s) from engine.commercial_subscription s where s.business_id = b.business_id order by s.status = 'cancelled', s.created_at desc limit 1))
    order by b.created_at) from engine.saas_business b), '[]');
end $$;
create function public.voiceup_engine_saas_set_business_status(p_business_id uuid, p_status text, p_expected_status text, p_reason text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_status text;
begin
  if not engine.is_platform_admin() then perform engine.fail('403', 'platform_admin_required'); end if;
  if p_status is null or p_status not in ('active', 'suspended') then perform engine.fail('400', 'invalid_status'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  select status into v_status from engine.saas_business where business_id = p_business_id for update;
  if not found then perform engine.fail('404', 'business_not_found'); end if;
  if v_status is distinct from p_expected_status then perform engine.fail('409', 'business_status_conflict', v_status); end if;
  update engine.saas_business set status = p_status where business_id = p_business_id;
  perform engine.log_commerce(p_business_id, null, null, 'business.' || p_status, jsonb_build_object('reason', btrim(p_reason)));
  return jsonb_build_object('businessId', p_business_id, 'status', p_status);
end $$;

-- ---------------------------------------------------------------- runtime and portals follow the licence

create or replace function public.voiceup_engine_runtime(p_slug text default null, p_host text default null)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare inst engine.installation; v engine.application_version; app engine.application;
  v_result jsonb; v_etag text; v_match text; v_tag text; v_hit boolean := false;
begin
  if p_host is not null then
    select i.* into inst from engine.installation_domain d join engine.installation i using (installation_id)
      where d.hostname = lower(p_host) and d.verified_at is not null;
  elsif p_slug is not null then
    select * into inst from engine.installation where slug = lower(p_slug) and status <> 'failed';
  end if;
  if inst.installation_id is null or inst.status in ('provisioning', 'failed', 'archived') then
    perform engine.fail('404', 'installation_not_found');
  end if;
  if inst.status = 'suspended' then perform engine.fail('503', 'installation_unavailable'); end if;
  if not engine.marketplace_live(inst.installation_id) then perform engine.fail('503', 'installation_unavailable'); end if;
  select * into v from engine.application_version where application_id = inst.application_id and version = inst.active_version;
  select * into app from engine.application where application_id = inst.application_id;
  v_result := jsonb_build_object(
    'installationId', inst.installation_id, 'slug', inst.slug, 'releaseClass', inst.release_class,
    'readinessLabel', case when inst.release_class = 'production' then 'production_certified' else 'persistent_application' end,
    'application', jsonb_build_object('key', app.application_key, 'name', app.name),
    'version', v.version,
    'configuration', jsonb_build_object('schemaVersion', v.dna -> 'schemaVersion', 'key', v.dna -> 'key',
      'applicationType', v.dna -> 'applicationType', 'defaultLocale', v.dna -> 'defaultLocale',
      'locales', v.dna -> 'locales', 'pages', v.dna -> 'pages',
      'capabilities', (select coalesce(jsonb_agg(e -> 'key'), '[]') from jsonb_array_elements(v.dna -> 'capabilities') e),
      'capabilityConfiguration', engine.public_configuration(v.dna -> 'capabilities'),
      'serviceConfiguration', engine.public_configuration(v.dna -> 'services')),
    'contracts', jsonb_build_object(
      'applicationTypes', coalesce((select jsonb_agg(jsonb_build_object('key', t.type_key, 'offerings', to_jsonb(t.offerings))
        order by t.type_key) from engine.application_type t), '[]'),
      'capabilities', coalesce((select jsonb_agg(engine.public_contract(c.contract) order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'capability'), '[]'),
      'services', coalesce((select jsonb_agg(engine.public_contract(c.contract) order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'service'), '[]'),
      'components', coalesce((select jsonb_agg(engine.public_contract(c.contract) order by c.contract_key) from engine.capability_release c
        where c.contract_key = any(v.pins) and c.kind = 'component'), '[]')));
  -- Digest of public content only: the release's DNA hash would let callers test guesses of private configuration.
  -- A marketplace shows its owner's brand; other installations keep the application name and the same projection as before.
  v_result := v_result || coalesce((select jsonb_build_object('marketplace', jsonb_build_object('name', m.name, 'branding', m.branding)) from engine.marketplace m
    where m.installation_id = inst.installation_id), '{}');
  v_result := v_result || jsonb_build_object('etag', engine.sha256(v_result));
  -- The ETag covers the whole projection, including the installation identity, so it never matches another tenant's.
  v_etag := '"' || engine.sha256(v_result) || '"';
  v_match := nullif(current_setting('request.headers', true), '')::jsonb ->> 'if-none-match';
  if v_match is not null then
    foreach v_tag in array string_to_array(v_match, ',') loop
      v_tag := btrim(v_tag);
      if v_tag = '*' or regexp_replace(v_tag, '^W/', '') = v_etag then v_hit := true; end if;
    end loop;
  end if;
  perform set_config('response.headers', jsonb_build_array(jsonb_build_object('ETag', v_etag),
    jsonb_build_object('Cache-Control', 'private, no-cache')) ::text, true);
  if v_hit then
    perform set_config('response.status', '304', true);
    return null;
  end if;
  return v_result;
end $$;

create or replace function public.voiceup_engine_portal(p_installation_id uuid, p_portal text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_access jsonb;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if engine.portal_action(p_portal) is null then perform engine.fail('400', 'invalid_portal'); end if;
  select jsonb_agg(jsonb_build_object('role', a.role_key, 'scope', to_jsonb(a.scope_path)) order by a.role_key, a.scope_path)
    into v_access from engine.portal_access(auth.uid(), p_installation_id, p_portal) a;
  if v_access is null then perform engine.fail('403', 'portal_forbidden'); end if;
  -- The administrator keeps access to a lapsed marketplace to see and renew its licence; trading areas close.
  if p_portal <> 'admin' and not engine.marketplace_live(p_installation_id) then perform engine.fail('503', 'installation_unavailable'); end if;
  if p_portal in ('seller', 'provider') and not exists (
      select 1 from engine.installation i
      join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version
      join engine.application_type t on t.type_key = v.dna ->> 'applicationType'
      where i.installation_id = p_installation_id
        and case p_portal when 'seller' then 'product' else 'service' end = any(t.offerings)) then
    perform engine.fail('404', 'portal_not_offered');
  end if;
  return jsonb_build_object('installationId', p_installation_id, 'portal', p_portal, 'access', v_access);
end $$;

-- ---------------------------------------------------------------- grants

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and (p.proname like 'voiceup\_engine\_saas\_%' or p.proname like 'voiceup\_engine\_commercial\_%'
        or p.proname in ('voiceup_engine_territories', 'voiceup_engine_marketplace_licence')))
      or (n.nspname = 'engine' and p.proname = any(array['commercial_plan_guard', 'covers', 'overlaps', 'only_keys', 'text_path', 'territory_valid', 'subscription_state',
        'subscription_live', 'business_live', 'marketplace_live', 'subscription_limit', 'saas_can', 'can_issue', 'marketplace_feature', 'marketplace_covers', 'participant_covers',
        'business_lock', 'require_no_conflict', 'log_commerce', 'check_branding', 'check_categories', 'apply_grants', 'portal_holders', 'enforce_seats', 'marketplace_usage',
        'plan_json', 'subscription_json', 'grants_json', 'start_subscription', 'invite', 'my_verified_email', 'require_marketplace_slot'])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.sig::text !~ '^engine\.' and exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;

commit;
