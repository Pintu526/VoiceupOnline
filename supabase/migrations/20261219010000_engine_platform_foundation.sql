-- VoiceUp Engine platform foundation (FW1-FW3).
-- FW1: persistent capability registry, applications, server drafts with expected revisions, immutable DNA releases.
-- FW2: tenant installations, idempotent provisioning runs, audited activation and rollback, runtime resolution.
-- FW3: installation memberships, scoped role-action authorization, deny-by-default isolation.
--
-- Tables live in the private schema "engine" and are never granted to anon or authenticated. Every read and write goes
-- through public.voiceup_engine_* functions with a fixed search_path. Functions taking p_actor are executable only by
-- service_role: they are called by the voiceup-engine Edge Function after it has verified the caller's JWT and compiled
-- the DNA with the shared src/engine kernel. Existing CampaignOS objects are not altered; existing
-- voiceup_engine_applications rows are copied into engine.application and the legacy table keeps working.

begin;

create schema if not exists engine;
revoke all on schema engine from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on schema engine from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on schema engine from authenticated'; end if;
end $$;

-- Stable error helper. SQLSTATE class "EN" carries the HTTP-like status used by the client (EN400 ... EN503).
create function engine.fail(p_status text, p_code text, p_detail text default null)
returns void language plpgsql volatile set search_path = pg_catalog as $$
begin
  raise exception using errcode = 'EN' || p_status, message = p_code, detail = coalesce(p_detail, '');
end $$;

-- ---------------------------------------------------------------- registry (FW1)

create table engine.application_type (
  type_key text primary key check (type_key ~ '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$' and length(type_key) <= 128),
  offerings text[] not null default '{}' check (offerings <@ array['product', 'service']::text[]),
  registered_at timestamptz not null default now()
);

create table engine.capability_release (
  contract_key text primary key
    check (contract_key ~ '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*@(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$'
           and length(contract_key) <= 128),
  kind text not null check (kind in ('capability', 'service', 'component')),
  contract jsonb not null check (jsonb_typeof(contract) = 'object' and contract ->> 'key' = contract_key),
  declared_readiness text not null
    check (declared_readiness in ('READY', 'PARTIAL', 'MISSING', 'DISABLED', 'DEPRECATED', 'SUSPENDED')),
  dependencies text[] not null default '{}',
  services text[] not null default '{}',
  actions text[] not null default '{}',
  certification text not null default 'uncertified' check (certification in ('uncertified', 'certified', 'revoked')),
  evidence_sha256 text check (evidence_sha256 ~ '^[0-9a-f]{64}$'),
  certified_at timestamptz,
  certified_by uuid,
  registered_by uuid,
  registered_at timestamptz not null default now(),
  check (certification <> 'certified' or (evidence_sha256 is not null and certified_at is not null and declared_readiness = 'READY'))
);

-- Registered contracts are immutable; only the certification columns may change.
create function engine.release_guard() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if tg_op = 'DELETE' then perform engine.fail('409', 'release_immutable'); end if;
  if new.contract_key <> old.contract_key or new.kind <> old.kind or new.contract <> old.contract
     or new.declared_readiness <> old.declared_readiness or new.dependencies <> old.dependencies
     or new.services <> old.services or new.actions <> old.actions then
    perform engine.fail('409', 'release_immutable');
  end if;
  return new;
end $$;
create trigger capability_release_guard before update or delete on engine.capability_release
  for each row execute function engine.release_guard();

-- ---------------------------------------------------------------- applications, drafts, versions (FW1)

create table engine.application (
  application_id uuid primary key default gen_random_uuid(),
  application_key text not null unique check (application_key ~ '^[a-z][a-z0-9_-]{0,63}$'),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  status text not null default 'draft' check (status in ('draft', 'active', 'suspended', 'archived')),
  legacy_engine_application_id uuid unique,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table engine.application_draft (
  application_id uuid primary key references engine.application(application_id) on delete restrict,
  revision bigint not null check (revision > 0),
  dna jsonb not null check (jsonb_typeof(dna) = 'object'),
  dna_sha256 text not null check (dna_sha256 ~ '^[0-9a-f]{64}$'),
  issues jsonb not null default '[]' check (jsonb_typeof(issues) = 'array'),
  updated_by uuid not null,
  updated_at timestamptz not null default now()
);

create table engine.application_version (
  application_id uuid not null references engine.application(application_id) on delete restrict,
  version integer not null check (version > 0),
  schema_version text not null check (schema_version = 'engine.config/v1'),
  dna jsonb not null check (jsonb_typeof(dna) = 'object'),
  dna_sha256 text not null check (dna_sha256 ~ '^[0-9a-f]{64}$'),
  pins text[] not null,
  roles jsonb not null check (jsonb_typeof(roles) = 'object'),
  actions text[] not null,
  readiness jsonb not null check (jsonb_typeof(readiness) = 'array'),
  source_draft_revision bigint not null,
  approval jsonb not null default '{}' check (jsonb_typeof(approval) = 'object'),
  published_by uuid not null,
  published_at timestamptz not null default now(),
  primary key (application_id, version),
  unique (application_id, dna_sha256)
);

create function engine.version_immutable() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  perform engine.fail('409', 'release_immutable');
  return null;
end $$;
create trigger application_version_immutable before update or delete on engine.application_version
  for each row execute function engine.version_immutable();

-- ---------------------------------------------------------------- installations (FW2)

create table engine.installation (
  installation_id uuid primary key default gen_random_uuid(),
  application_id uuid not null references engine.application(application_id) on delete restrict,
  workspace_id text not null references public.voiceup_workspaces(id) on delete restrict,
  slug text not null check (slug ~ '^[a-z][a-z0-9-]{1,62}[a-z0-9]$' and slug !~ '--'),
  status text not null default 'provisioning'
    check (status in ('provisioning', 'active', 'suspended', 'archived', 'failed')),
  release_class text not null default 'preview' check (release_class in ('preview', 'production')),
  active_version integer,
  data_plane text not null default 'primary' check (data_plane ~ '^[a-z][a-z0-9-]{0,31}$'),
  creation_idempotency_key text not null check (char_length(creation_idempotency_key) between 8 and 128),
  row_version bigint not null default 1,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (application_id, active_version) references engine.application_version(application_id, version),
  unique (workspace_id, creation_idempotency_key),
  check (status not in ('active', 'suspended') or active_version is not null)
);
-- A failed provisioning keeps its audit record but releases the slug.
create unique index installation_slug_live_idx on engine.installation (slug) where status <> 'failed';
create index installation_workspace_idx on engine.installation (workspace_id, status);

create table engine.provisioning_run (
  run_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.installation(installation_id) on delete restrict,
  purpose text not null check (purpose in ('provision', 'activate')),
  version integer not null,
  release_class text not null check (release_class in ('preview', 'production')),
  status text not null check (status in ('running', 'passed', 'failed')),
  checks jsonb not null default '[]' check (jsonb_typeof(checks) = 'array'),
  requested_by uuid not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index provisioning_run_installation_idx on engine.provisioning_run (installation_id, version, status);

create table engine.installation_domain (
  hostname text primary key
    check (hostname ~ '^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$'),
  installation_id uuid not null references engine.installation(installation_id) on delete restrict,
  verified_at timestamptz,
  registered_by uuid not null,
  created_at timestamptz not null default now()
);

create table engine.deployment_event (
  event_id bigint generated always as identity primary key,
  installation_id uuid not null references engine.installation(installation_id) on delete restrict,
  from_status text, to_status text not null,
  from_version integer, to_version integer,
  reason text not null check (char_length(btrim(reason)) between 1 and 500),
  actor uuid not null,
  created_at timestamptz not null default now()
);

-- Activation is a database constraint, not an application convention: an installation becomes or stays active only with
-- a passed run for exactly that version and release class; production additionally needs every pin certified now.
create function engine.installation_guard() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare pinned text[];
begin
  if tg_op = 'INSERT' and new.status <> 'provisioning' then perform engine.fail('422', 'installation_must_start_provisioning'); end if;
  if tg_op = 'UPDATE' and (new.installation_id <> old.installation_id or new.application_id <> old.application_id
      or new.workspace_id <> old.workspace_id or new.created_by <> old.created_by
      or new.creation_idempotency_key <> old.creation_idempotency_key) then
    perform engine.fail('409', 'installation_identity_immutable');
  end if;
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active'
      or old.active_version is distinct from new.active_version or old.release_class is distinct from new.release_class) then
    if not exists (select 1 from engine.provisioning_run r where r.installation_id = new.installation_id
        and r.version = new.active_version and r.release_class = new.release_class and r.status = 'passed') then
      perform engine.fail('422', 'activation_requires_passed_run');
    end if;
    if new.release_class = 'production' then
      select v.pins into pinned from engine.application_version v
        where v.application_id = new.application_id and v.version = new.active_version;
      if exists (select 1 from unnest(pinned) p left join engine.capability_release c on c.contract_key = p
                 where c.contract_key is null or c.certification <> 'certified') then
        perform engine.fail('422', 'production_requires_certified_capabilities');
      end if;
    end if;
  end if;
  if tg_op = 'UPDATE' then new.row_version := old.row_version + 1; new.updated_at := now(); end if;
  return new;
end $$;
create trigger installation_guard before insert or update on engine.installation
  for each row execute function engine.installation_guard();

-- ---------------------------------------------------------------- memberships and audit (FW3)

create table engine.membership (
  membership_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.installation(installation_id) on delete restrict,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  role_key text not null check (role_key ~ '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$' and length(role_key) <= 48),
  scope_path text[] not null default '{}' check (cardinality(scope_path) <= 8),
  status text not null default 'active' check (status in ('active', 'suspended', 'revoked')),
  granted_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (installation_id, membership_id),
  unique (installation_id, account_id, role_key, scope_path)
);
create index membership_account_idx on engine.membership (account_id, status);

create table engine.audit_event (
  event_id bigint generated always as identity primary key,
  installation_id uuid references engine.installation(installation_id) on delete restrict,
  application_id uuid references engine.application(application_id) on delete restrict,
  actor uuid,
  action text not null,
  subject text,
  detail jsonb not null default '{}' check (jsonb_typeof(detail) = 'object'),
  created_at timestamptz not null default now()
);

create function engine.append_only() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin perform engine.fail('409', 'append_only'); return null; end $$;
create trigger deployment_event_append_only before update or delete on engine.deployment_event
  for each row execute function engine.append_only();
create trigger audit_event_append_only before update or delete on engine.audit_event
  for each row execute function engine.append_only();

-- Deny by default: RLS on, no policies, no grants to API roles.
do $$ declare t text; begin
  foreach t in array array['application_type', 'capability_release', 'application', 'application_draft',
    'application_version', 'installation', 'provisioning_run', 'installation_domain', 'deployment_event',
    'membership', 'audit_event'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('alter table engine.%I force row level security', t);
    execute format('revoke all on engine.%I from public', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on engine.%I from anon', t); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on engine.%I from authenticated', t); end if;
  end loop;
end $$;

-- ---------------------------------------------------------------- internal helpers

-- Canonical JSON (sorted keys, compact) and its SHA-256: the release identity and the preview hash.
create function engine.canonical_json(p jsonb) returns text language sql immutable set search_path = pg_catalog as $$
  select case jsonb_typeof(p)
    when 'object' then '{' || coalesce((select string_agg(to_json(k)::text || ':' || engine.canonical_json(p -> k), ',' order by k collate "C")
                                        from jsonb_object_keys(p) k), '') || '}'
    when 'array' then '[' || coalesce((select string_agg(engine.canonical_json(e), ',' order by i)
                                       from jsonb_array_elements(p) with ordinality a(e, i)), '') || ']'
    else p::text end
$$;
create function engine.sha256(p jsonb) returns text language sql immutable set search_path = pg_catalog, extensions as $$
  select encode(extensions.digest(convert_to(engine.canonical_json(p), 'UTF8'), 'sha256'), 'hex')
$$;

create function engine.actor_account(p_user uuid) returns uuid language sql stable set search_path = pg_catalog, public as $$
  select a.account_id from public.voiceup_accounts a where a.auth_user_id = p_user and a.status = 'active'
$$;

-- Authorization reuses the existing Business OS admission functions, which evaluate auth.uid(). Service-role commands
-- first bind the actor verified by the voiceup-engine Edge Function as this transaction's identity.
create function engine.bind_actor(p_actor uuid) returns void language plpgsql set search_path = pg_catalog, engine as $$
begin
  if p_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if auth.uid() is not null and auth.uid() <> p_actor then perform engine.fail('403', 'actor_mismatch'); end if;
  perform set_config('request.jwt.claim.sub', p_actor::text, true);
end $$;
create function engine.is_platform_admin() returns boolean language sql stable set search_path = pg_catalog, public as $$
  select auth.uid() is not null and coalesce(public.voiceup_is_platform_admin(), false)
$$;
create function engine.is_application_admin(p_application_key text) returns boolean language sql stable
set search_path = pg_catalog, public as $$
  select engine.is_platform_admin() or coalesce(public.voiceup_governance_is_application_admin(p_application_key), false)
$$;
create function engine.actor_is_workspace_admin(p_user uuid, p_workspace_id text) returns boolean language sql stable
set search_path = pg_catalog, public as $$
  select exists (select 1 from public.voiceup_workspace_members m where m.user_id = p_user
                 and m.workspace_id = p_workspace_id and m.role in ('platform_owner', 'workspace_admin'))
$$;

create function engine.audit(p_installation uuid, p_application uuid, p_actor uuid, p_action text, p_subject text, p_detail jsonb)
returns void language sql set search_path = pg_catalog, engine as $$
  insert into engine.audit_event (installation_id, application_id, actor, action, subject, detail)
  values (p_installation, p_application, p_actor, p_action, p_subject, coalesce(p_detail, '{}'::jsonb))
$$;

-- Effective readiness, mirroring src/engine/registry.ts resolveCapabilities: a READY capability is PARTIAL when any
-- dependency is not effectively READY or any of its services is unpinned or not READY.
create function engine.effective_readiness(p_pins text[]) returns jsonb language plpgsql stable
set search_path = pg_catalog, engine as $$
declare
  result jsonb := '{}';
  pending text[];
  cap record;
  blocked text[];
  progressed boolean;
begin
  select coalesce(array_agg(p order by p), '{}') into pending
    from unnest(p_pins) p join engine.capability_release c on c.contract_key = p and c.kind = 'capability';
  loop
    progressed := false;
    for cap in select c.* from engine.capability_release c where c.contract_key = any(pending) order by c.contract_key loop
      if exists (select 1 from unnest(cap.dependencies) d where d = any(pending)) then continue; end if;
      select coalesce(array_agg(x order by x), '{}') into blocked from (
        select d as x from unnest(cap.dependencies) d where coalesce(result -> d ->> 'effective', 'MISSING') <> 'READY'
        union
        select s from unnest(cap.services) s left join engine.capability_release r on r.contract_key = s
          where not (s = any(p_pins)) or coalesce(r.declared_readiness, 'MISSING') <> 'READY') b;
      result := result || jsonb_build_object(cap.contract_key, jsonb_build_object(
        'key', cap.contract_key, 'declared', cap.declared_readiness,
        'effective', case when cap.declared_readiness = 'READY' and cardinality(blocked) > 0 then 'PARTIAL' else cap.declared_readiness end,
        'blockedBy', to_jsonb(blocked), 'certification', cap.certification));
      pending := array_remove(pending, cap.contract_key);
      progressed := true;
    end loop;
    exit when cardinality(pending) = 0 or not progressed;
  end loop;
  return coalesce((select jsonb_agg(v order by k) from jsonb_each(result) e(k, v)), '[]');
end $$;

-- Role-action authorization. installation-admin holds every core and pinned action; other roles hold what the active
-- release grants them. A membership with an empty scope covers the installation; otherwise its path must prefix the
-- requested path.
create function engine.can(p_user uuid, p_installation uuid, p_action text, p_scope text[] default '{}')
returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select exists (
    select 1
    from engine.installation i
    join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version
    join engine.membership m on m.installation_id = i.installation_id and m.status = 'active'
    where i.installation_id = p_installation and i.status = 'active'
      and m.account_id = engine.actor_account(p_user)
      and m.scope_path = (coalesce(p_scope, '{}'::text[]))[1:cardinality(m.scope_path)]
      and cardinality(m.scope_path) <= cardinality(coalesce(p_scope, '{}'))
      and (case when m.role_key = 'installation-admin'
                then p_action = any(v.actions)
                else coalesce(v.roles -> m.role_key, '[]'::jsonb) ? p_action end))
$$;

-- Same, for installation administrators who must act while an installation is not active (suspended or failed).
create function engine.is_installation_admin_any_state(p_user uuid, p_installation uuid) returns boolean language sql stable
set search_path = pg_catalog, engine as $$
  select exists (select 1 from engine.membership m where m.installation_id = p_installation and m.status = 'active'
                 and m.role_key = 'installation-admin' and m.scope_path = '{}' and m.account_id = engine.actor_account(p_user))
$$;

-- Validation of a release for a given installation and class; used by provisioning and activation runs.
create function engine.release_checks(p_application_id uuid, p_version integer, p_class text)
returns jsonb language plpgsql stable set search_path = pg_catalog, engine as $$
declare v engine.application_version; checks jsonb := '[]'; missing text[]; uncertified text[]; not_ready text[];
begin
  select * into v from engine.application_version where application_id = p_application_id and version = p_version;
  if not found then
    return jsonb_build_array(jsonb_build_object('check', 'version_published', 'passed', false));
  end if;
  checks := checks || jsonb_build_object('check', 'version_published', 'passed', true, 'sha256', v.dna_sha256);
  select coalesce(array_agg(p), '{}') into missing from unnest(v.pins) p
    left join engine.capability_release c on c.contract_key = p where c.contract_key is null or c.certification = 'revoked';
  checks := checks || jsonb_build_object('check', 'pins_registered', 'passed', cardinality(missing) = 0, 'failing', to_jsonb(missing));
  if p_class = 'production' then
    select coalesce(array_agg(p), '{}') into uncertified from unnest(v.pins) p
      left join engine.capability_release c on c.contract_key = p where c.certification is distinct from 'certified';
    checks := checks || jsonb_build_object('check', 'pins_certified', 'passed', cardinality(uncertified) = 0, 'failing', to_jsonb(uncertified));
    select coalesce(array_agg(e ->> 'key'), '{}') into not_ready from jsonb_array_elements(engine.effective_readiness(v.pins)) e
      where e ->> 'effective' <> 'READY';
    checks := checks || jsonb_build_object('check', 'capabilities_ready', 'passed', cardinality(not_ready) = 0, 'failing', to_jsonb(not_ready));
  end if;
  return checks;
end $$;

create function engine.checks_passed(p_checks jsonb) returns boolean language sql immutable set search_path = pg_catalog as $$
  select not exists (select 1 from jsonb_array_elements(p_checks) c where (c ->> 'passed')::boolean is not true)
$$;

-- ---------------------------------------------------------------- FW1 commands (service_role, via voiceup-engine)

create function public.voiceup_engine_register_release(p_actor uuid, p_kind text, p_contract jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_key text := p_contract ->> 'key'; v_deps text[]; v_services text[]; v_actions text[]; v_existing engine.capability_release;
begin
  perform engine.bind_actor(p_actor);
  if not engine.is_platform_admin() then perform engine.fail('403', 'platform_admin_required'); end if;
  if p_kind not in ('capability', 'service', 'component') or jsonb_typeof(p_contract) <> 'object' or v_key is null then
    perform engine.fail('400', 'invalid_contract');
  end if;
  v_deps := case p_kind when 'capability' then array(select jsonb_array_elements_text(coalesce(p_contract -> 'dependencies', '[]')))
                        when 'component' then array(select jsonb_array_elements_text(coalesce(p_contract -> 'capabilities', '[]')))
                        else '{}' end;
  v_services := case p_kind when 'capability' then array(select jsonb_array_elements_text(coalesce(p_contract -> 'services', '[]')))
                            when 'component' then array(select distinct value from jsonb_each_text(coalesce(p_contract -> 'events', '{}')))
                            else '{}' end;
  v_actions := case p_kind when 'service' then array(select jsonb_array_elements_text(coalesce(p_contract -> 'requiredActions', '[]'))) else '{}' end;
  -- Dependencies must already be registered, so the immutable registry can never contain a cycle.
  if exists (select 1 from unnest(v_deps || v_services) d left join engine.capability_release c on c.contract_key = d
             where c.contract_key is null) then
    perform engine.fail('422', 'unregistered_dependency');
  end if;
  select * into v_existing from engine.capability_release where contract_key = v_key;
  if found then
    if v_existing.contract = p_contract and v_existing.kind = p_kind then
      return jsonb_build_object('contractKey', v_key, 'created', false);
    end if;
    perform engine.fail('409', 'release_immutable', v_key);
  end if;
  insert into engine.capability_release (contract_key, kind, contract, declared_readiness, dependencies, services, actions, registered_by)
  values (v_key, p_kind, p_contract, coalesce(p_contract ->> 'readiness', 'READY'), v_deps, v_services, v_actions, p_actor);
  perform engine.audit(null, null, p_actor, 'registry.release_registered', v_key, jsonb_build_object('kind', p_kind));
  return jsonb_build_object('contractKey', v_key, 'created', true);
end $$;

create function public.voiceup_engine_register_application_type(p_actor uuid, p_type_key text, p_offerings text[])
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.bind_actor(p_actor);
  if not engine.is_platform_admin() then perform engine.fail('403', 'platform_admin_required'); end if;
  insert into engine.application_type (type_key, offerings) values (p_type_key, coalesce(p_offerings, '{}'))
  on conflict (type_key) do nothing;
  if not exists (select 1 from engine.application_type where type_key = p_type_key and offerings = coalesce(p_offerings, '{}')) then
    perform engine.fail('409', 'application_type_conflict');
  end if;
  return jsonb_build_object('typeKey', p_type_key);
end $$;

create function public.voiceup_engine_certify_release(p_actor uuid, p_contract_key text, p_evidence_sha256 text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.capability_release;
begin
  perform engine.bind_actor(p_actor);
  if not engine.is_platform_admin() then perform engine.fail('403', 'platform_admin_required'); end if;
  select * into r from engine.capability_release where contract_key = p_contract_key for update;
  if not found then perform engine.fail('404', 'release_not_found'); end if;
  if r.declared_readiness <> 'READY' then perform engine.fail('422', 'release_not_ready'); end if;
  if exists (select 1 from unnest(r.dependencies || r.services) d join engine.capability_release c on c.contract_key = d
             where c.certification <> 'certified') then
    perform engine.fail('422', 'dependencies_not_certified');
  end if;
  update engine.capability_release set certification = 'certified', evidence_sha256 = p_evidence_sha256,
    certified_at = now(), certified_by = p_actor where contract_key = p_contract_key;
  perform engine.audit(null, null, p_actor, 'registry.release_certified', p_contract_key,
    jsonb_build_object('evidenceSha256', p_evidence_sha256));
  return jsonb_build_object('contractKey', p_contract_key, 'certification', 'certified');
end $$;

create function public.voiceup_engine_create_application(p_actor uuid, p_application_key text, p_name text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_id uuid;
begin
  perform engine.bind_actor(p_actor);
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  insert into engine.application (application_key, name, created_by) values (p_application_key, btrim(p_name), p_actor)
  on conflict (application_key) do nothing returning application_id into v_id;
  if v_id is null then perform engine.fail('409', 'application_exists'); end if;
  perform engine.audit(null, v_id, p_actor, 'application.created', p_application_key, '{}');
  return jsonb_build_object('applicationId', v_id, 'applicationKey', p_application_key);
end $$;

-- Saves a draft at the expected revision (null creates the first revision). Drafts may carry kernel issues; publication
-- requires none. Stale saves fail with EN409 and the client keeps its edits (specification QA-04).
create function public.voiceup_engine_save_draft(p_actor uuid, p_application_key text, p_expected_revision bigint,
  p_dna jsonb, p_issues jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare app engine.application; cur engine.application_draft; v_sha text; v_revision bigint;
begin
  perform engine.bind_actor(p_actor);
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  if jsonb_typeof(p_dna) <> 'object' or octet_length(p_dna::text) > 262144 then perform engine.fail('400', 'invalid_dna'); end if;
  if jsonb_typeof(coalesce(p_issues, '[]')) <> 'array' then perform engine.fail('400', 'invalid_issues'); end if;
  if p_dna ? 'scope' then perform engine.fail('400', 'scope_is_server_derived'); end if;
  select * into app from engine.application where application_key = p_application_key;
  if not found then perform engine.fail('404', 'application_not_found'); end if;
  if p_dna ->> 'key' is distinct from p_application_key then perform engine.fail('422', 'dna_key_mismatch'); end if;
  select * into cur from engine.application_draft where application_id = app.application_id for update;
  if (found and cur.revision is distinct from p_expected_revision) or (not found and p_expected_revision is not null) then
    perform engine.fail('409', 'draft_revision_conflict', coalesce(cur.revision::text, 'none'));
  end if;
  v_sha := engine.sha256(p_dna);
  v_revision := coalesce(cur.revision, 0) + 1;
  insert into engine.application_draft (application_id, revision, dna, dna_sha256, issues, updated_by)
  values (app.application_id, v_revision, p_dna, v_sha, coalesce(p_issues, '[]'), p_actor)
  on conflict (application_id) do update set revision = excluded.revision, dna = excluded.dna,
    dna_sha256 = excluded.dna_sha256, issues = excluded.issues, updated_by = excluded.updated_by, updated_at = now();
  return jsonb_build_object('revision', v_revision, 'sha256', v_sha, 'issueCount', jsonb_array_length(coalesce(p_issues, '[]')));
end $$;

-- Publishes the current draft as an immutable version. The caller passes the hash it previewed and the expected draft
-- revision; any change since the preview fails (QA-08). The compiled summary from the kernel is re-checked here.
create function public.voiceup_engine_publish_version(p_actor uuid, p_application_key text, p_expected_draft_revision bigint,
  p_preview_sha256 text, p_compiled jsonb, p_approval jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare app engine.application; d engine.application_draft; v_pins text[]; v_actions text[]; v_roles jsonb;
  v_version integer; v_missing text[]; v_closure text[];
begin
  perform engine.bind_actor(p_actor);
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  select * into app from engine.application where application_key = p_application_key for update;
  if not found then perform engine.fail('404', 'application_not_found'); end if;
  select * into d from engine.application_draft where application_id = app.application_id;
  if not found then perform engine.fail('404', 'draft_not_found'); end if;
  if d.revision <> p_expected_draft_revision then perform engine.fail('409', 'draft_revision_conflict', d.revision::text); end if;
  if d.dna_sha256 <> p_preview_sha256 then perform engine.fail('409', 'preview_hash_mismatch'); end if;
  if jsonb_array_length(d.issues) > 0 then perform engine.fail('422', 'draft_has_issues'); end if;
  if jsonb_typeof(p_compiled -> 'pins') <> 'array' or jsonb_typeof(p_compiled -> 'roles') <> 'object' then
    perform engine.fail('400', 'invalid_compiled_summary');
  end if;
  v_pins := array(select distinct jsonb_array_elements_text(p_compiled -> 'pins') order by 1);
  v_roles := p_compiled -> 'roles';
  -- Every pin registered and not revoked.
  select coalesce(array_agg(p), '{}') into v_missing from unnest(v_pins) p
    left join engine.capability_release c on c.contract_key = p where c.contract_key is null or c.certification = 'revoked';
  if cardinality(v_missing) > 0 then perform engine.fail('422', 'unregistered_pin', array_to_string(v_missing, ',')); end if;
  -- Pins must be exactly what the stored DNA declares (capabilities, services, components).
  if v_pins is distinct from array(select distinct k from (
       select e ->> 'key' k from jsonb_array_elements(d.dna -> 'capabilities') e
       union all select e ->> 'key' from jsonb_array_elements(d.dna -> 'services') e
       union all select c ->> 'key' from jsonb_array_elements(d.dna -> 'pages') pg, jsonb_array_elements(pg -> 'components') c) x order by 1) then
    perform engine.fail('422', 'pins_do_not_match_dna');
  end if;
  -- Dependency closure: every dependency and service of a pinned capability or component is pinned.
  select coalesce(array_agg(distinct d2), '{}') into v_closure from engine.capability_release c,
    unnest(c.dependencies || c.services) d2 where c.contract_key = any(v_pins) and not (d2 = any(v_pins));
  if cardinality(v_closure) > 0 then perform engine.fail('422', 'unpinned_dependency', array_to_string(v_closure, ',')); end if;
  -- Roles: reserved role absent, every granted action is core or required by a pinned service.
  v_actions := array['engine.installation.read', 'engine.installation.manage', 'engine.members.read', 'engine.members.manage']
    || coalesce((select array_agg(distinct a) from engine.capability_release c, unnest(c.actions) a where c.contract_key = any(v_pins)), '{}');
  if v_roles ? 'installation-admin' then perform engine.fail('422', 'reserved_role'); end if;
  if exists (select 1 from jsonb_each(v_roles) r, jsonb_array_elements_text(r.value) a where not (a = any(v_actions)))
     or exists (select 1 from jsonb_each(v_roles) r where jsonb_typeof(r.value) <> 'array') then
    perform engine.fail('422', 'role_action_not_provided');
  end if;
  if v_roles is distinct from coalesce((select jsonb_object_agg(r ->> 'key', r -> 'permissions')
       from jsonb_array_elements(coalesce(d.dna -> 'access' -> 'roles', '[]')) r), '{}'::jsonb) then
    perform engine.fail('422', 'roles_do_not_match_dna');
  end if;
  if exists (select 1 from engine.application_version where application_id = app.application_id and dna_sha256 = d.dna_sha256) then
    perform engine.fail('409', 'version_already_published');
  end if;
  select coalesce(max(version), 0) + 1 into v_version from engine.application_version where application_id = app.application_id;
  insert into engine.application_version (application_id, version, schema_version, dna, dna_sha256, pins, roles, actions,
    readiness, source_draft_revision, approval, published_by)
  values (app.application_id, v_version, d.dna ->> 'schemaVersion', d.dna, d.dna_sha256, v_pins, v_roles,
    array(select distinct a from unnest(v_actions) a order by 1), engine.effective_readiness(v_pins), d.revision,
    coalesce(p_approval, '{}'), p_actor);
  update engine.application set status = 'active', updated_at = now() where application_id = app.application_id and status = 'draft';
  perform engine.audit(null, app.application_id, p_actor, 'application.version_published', v_version::text,
    jsonb_build_object('sha256', d.dna_sha256, 'draftRevision', d.revision));
  return jsonb_build_object('version', v_version, 'sha256', d.dna_sha256,
    'readiness', engine.effective_readiness(v_pins));
end $$;

-- ---------------------------------------------------------------- FW1 reads (authenticated)

create function public.voiceup_engine_registry_snapshot()
returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select jsonb_build_object(
    'applicationTypes', coalesce((select jsonb_agg(jsonb_build_object('key', type_key, 'offerings', to_jsonb(offerings)) order by type_key)
                                  from engine.application_type), '[]'),
    'capabilities', coalesce((select jsonb_agg(contract order by contract_key) from engine.capability_release
                              where kind = 'capability' and certification <> 'revoked'), '[]'),
    'services', coalesce((select jsonb_agg(contract order by contract_key) from engine.capability_release
                          where kind = 'service' and certification <> 'revoked'), '[]'),
    'components', coalesce((select jsonb_agg(contract order by contract_key) from engine.capability_release
                            where kind = 'component' and certification <> 'revoked'), '[]'),
    'certification', coalesce((select jsonb_object_agg(contract_key, certification) from engine.capability_release), '{}'))
$$;

create function public.voiceup_engine_get_draft(p_application_key text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare r record;
begin
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  select a.application_id, a.application_key, a.name, a.status, d.revision, d.dna, d.dna_sha256, d.issues, d.updated_at
    into r from engine.application a left join engine.application_draft d using (application_id)
    where a.application_key = p_application_key;
  if not found then perform engine.fail('404', 'application_not_found'); end if;
  return jsonb_build_object('applicationId', r.application_id, 'applicationKey', r.application_key, 'name', r.name,
    'status', r.status, 'revision', r.revision, 'dna', r.dna, 'sha256', r.dna_sha256, 'issues', coalesce(r.issues, '[]'),
    'updatedAt', r.updated_at);
end $$;

create function public.voiceup_engine_list_versions(p_application_key text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('version', v.version, 'sha256', v.dna_sha256, 'pins', to_jsonb(v.pins),
      'readiness', v.readiness, 'publishedAt', v.published_at) order by v.version desc)
    from engine.application_version v join engine.application a using (application_id) where a.application_key = p_application_key), '[]');
end $$;

-- ---------------------------------------------------------------- FW2 commands (authenticated)

-- Idempotent provisioning: the same (workspace, idempotency key) always returns the same installation; concurrent
-- duplicates serialise on the unique key. A failed run keeps its audit record and leaves no membership behind.
create function public.voiceup_engine_provision_installation(p_application_key text, p_version integer, p_workspace_id text,
  p_slug text, p_release_class text, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, engine as $$
declare v_actor uuid := auth.uid(); v_account uuid; app engine.application; inst engine.installation; v_run uuid;
  v_checks jsonb; -- Reserved: Engine owner routes under /engine/<slug> and infrastructure names under <slug>.voiceup.live.
    v_reserved text[] := array['admin', 'api', 'app', 'apps', 'assets', 'create', 'dev', 'docs', 'engine', 'login',
    'mail', 'manufacture', 'static', 'staging', 'status', 'support', 'www', 'account', 'campaign', 'campaignos',
    'voiceup', 'gaumata'];
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_release_class not in ('preview', 'production') then perform engine.fail('400', 'invalid_release_class'); end if;
  if p_slug is null or p_slug = any(v_reserved) or p_slug !~ '^[a-z][a-z0-9-]{1,62}[a-z0-9]$' or p_slug ~ '--' then
    perform engine.fail('400', 'invalid_slug');
  end if;
  select * into app from engine.application where application_key = p_application_key;
  if not found then perform engine.fail('404', 'application_not_found'); end if;
  if not engine.is_application_admin(p_application_key) or not engine.actor_is_workspace_admin(v_actor, p_workspace_id) then
    perform engine.fail('403', 'provisioning_forbidden');
  end if;
  v_account := engine.actor_account(v_actor);
  if v_account is null then perform engine.fail('422', 'actor_account_required'); end if;

  begin
    insert into engine.installation (application_id, workspace_id, slug, release_class, creation_idempotency_key, created_by)
    values (app.application_id, p_workspace_id, p_slug, p_release_class, p_idempotency_key, v_actor)
    on conflict (workspace_id, creation_idempotency_key) do nothing returning * into inst;
  exception when unique_violation then
    perform engine.fail('409', 'slug_taken');
  end;
  if inst.installation_id is null then
    select * into inst from engine.installation where workspace_id = p_workspace_id and creation_idempotency_key = p_idempotency_key;
    if inst.application_id <> app.application_id or inst.slug <> p_slug or inst.release_class <> p_release_class then
      perform engine.fail('409', 'idempotency_key_reused');
    end if;
    return jsonb_build_object('installationId', inst.installation_id, 'status', inst.status, 'activeVersion', inst.active_version,
      'replayed', true);
  end if;

  v_checks := engine.release_checks(app.application_id, p_version, p_release_class);
  insert into engine.provisioning_run (installation_id, purpose, version, release_class, status, checks, requested_by)
  values (inst.installation_id, 'provision', p_version, p_release_class, 'running', v_checks, v_actor) returning run_id into v_run;
  if engine.checks_passed(v_checks) then
    insert into engine.membership (installation_id, account_id, role_key, granted_by)
    values (inst.installation_id, v_account, 'installation-admin', v_actor);
    update engine.provisioning_run set status = 'passed', finished_at = now() where run_id = v_run;
    update engine.installation set status = 'active', active_version = p_version where installation_id = inst.installation_id;
    insert into engine.deployment_event (installation_id, from_status, to_status, from_version, to_version, reason, actor)
    values (inst.installation_id, 'provisioning', 'active', null, p_version, 'provisioned', v_actor);
  else
    update engine.provisioning_run set status = 'failed', finished_at = now() where run_id = v_run;
    update engine.installation set status = 'failed' where installation_id = inst.installation_id;
  end if;
  perform engine.audit(inst.installation_id, app.application_id, v_actor, 'installation.provisioned', p_slug,
    jsonb_build_object('runId', v_run, 'passed', engine.checks_passed(v_checks), 'version', p_version, 'class', p_release_class));
  select * into inst from engine.installation where installation_id = inst.installation_id;
  return jsonb_build_object('installationId', inst.installation_id, 'status', inst.status, 'activeVersion', inst.active_version,
    'runId', v_run, 'checks', v_checks, 'replayed', false);
end $$;

-- Moves the active release pointer (upgrade or rollback) after a fresh activation run; optimistic on the current version.
create function public.voiceup_engine_set_active_version(p_installation_id uuid, p_version integer, p_expected_version integer,
  p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); inst engine.installation; v_checks jsonb; v_run uuid;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.can(v_actor, p_installation_id, 'engine.installation.manage') then perform engine.fail('404', 'installation_not_found'); end if;
  select * into inst from engine.installation where installation_id = p_installation_id for update;
  if inst.active_version is distinct from p_expected_version then perform engine.fail('409', 'active_version_conflict', inst.active_version::text); end if;
  if p_reason is null or char_length(btrim(p_reason)) = 0 then perform engine.fail('400', 'reason_required'); end if;
  v_checks := engine.release_checks(inst.application_id, p_version, inst.release_class);
  insert into engine.provisioning_run (installation_id, purpose, version, release_class, status, checks, requested_by, finished_at)
  values (p_installation_id, 'activate', p_version, inst.release_class,
          case when engine.checks_passed(v_checks) then 'passed' else 'failed' end, v_checks, v_actor, now())
  returning run_id into v_run;
  if not engine.checks_passed(v_checks) then
    perform engine.audit(p_installation_id, inst.application_id, v_actor, 'installation.activation_refused', p_version::text,
      jsonb_build_object('runId', v_run));
    return jsonb_build_object('installationId', p_installation_id, 'activeVersion', inst.active_version, 'runId', v_run,
      'checks', v_checks, 'changed', false);
  end if;
  update engine.installation set active_version = p_version where installation_id = p_installation_id;
  insert into engine.deployment_event (installation_id, from_status, to_status, from_version, to_version, reason, actor)
  values (p_installation_id, inst.status, inst.status, inst.active_version, p_version, btrim(p_reason), v_actor);
  perform engine.audit(p_installation_id, inst.application_id, v_actor, 'installation.version_changed', p_version::text,
    jsonb_build_object('from', inst.active_version, 'runId', v_run));
  return jsonb_build_object('installationId', p_installation_id, 'activeVersion', p_version, 'runId', v_run, 'checks', v_checks,
    'changed', true);
end $$;

create function public.voiceup_engine_set_installation_status(p_installation_id uuid, p_status text, p_expected_status text,
  p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); inst engine.installation;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_status not in ('active', 'suspended', 'archived') then perform engine.fail('400', 'invalid_status'); end if;
  if not (engine.is_installation_admin_any_state(v_actor, p_installation_id) or engine.is_platform_admin()) then
    perform engine.fail('404', 'installation_not_found');
  end if;
  select * into inst from engine.installation where installation_id = p_installation_id for update;
  if not found then perform engine.fail('404', 'installation_not_found'); end if;
  if inst.status <> p_expected_status then perform engine.fail('409', 'installation_status_conflict', inst.status); end if;
  if inst.status = 'failed' or inst.status = 'archived' then perform engine.fail('422', 'installation_not_transitionable'); end if;
  if p_reason is null or char_length(btrim(p_reason)) = 0 then perform engine.fail('400', 'reason_required'); end if;
  update engine.installation set status = p_status where installation_id = p_installation_id;
  insert into engine.deployment_event (installation_id, from_status, to_status, from_version, to_version, reason, actor)
  values (p_installation_id, inst.status, p_status, inst.active_version, inst.active_version, btrim(p_reason), v_actor);
  perform engine.audit(p_installation_id, inst.application_id, v_actor, 'installation.status_changed', p_status,
    jsonb_build_object('from', inst.status));
  return jsonb_build_object('installationId', p_installation_id, 'status', p_status);
end $$;

create function public.voiceup_engine_register_domain(p_installation_id uuid, p_hostname text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid();
begin
  -- Ownership verification of the DNS name is a platform operation recorded by the platform administrator.
  if not engine.is_platform_admin() then perform engine.fail('403', 'platform_admin_required'); end if;
  if not exists (select 1 from engine.installation where installation_id = p_installation_id and status in ('active', 'suspended')) then
    perform engine.fail('404', 'installation_not_found');
  end if;
  insert into engine.installation_domain (hostname, installation_id, verified_at, registered_by)
  values (lower(p_hostname), p_installation_id, now(), v_actor);
  perform engine.audit(p_installation_id, null, v_actor, 'installation.domain_registered', lower(p_hostname), '{}');
  return jsonb_build_object('hostname', lower(p_hostname), 'installationId', p_installation_id);
end $$;

-- Public-safe runtime projection by verified host name or slug. Configuration values, access rules and identities of
-- members are not exposed. The ETag is the release hash.
create function public.voiceup_engine_runtime(p_slug text default null, p_host text default null)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare inst engine.installation; v engine.application_version; app engine.application;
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
  select * into v from engine.application_version where application_id = inst.application_id and version = inst.active_version;
  select * into app from engine.application where application_id = inst.application_id;
  return jsonb_build_object(
    'installationId', inst.installation_id, 'slug', inst.slug, 'releaseClass', inst.release_class,
    'readinessLabel', case when inst.release_class = 'production' then 'production_certified' else 'persistent_application' end,
    'application', jsonb_build_object('key', app.application_key, 'name', app.name),
    'version', v.version, 'etag', v.dna_sha256,
    'configuration', jsonb_build_object('schemaVersion', v.dna -> 'schemaVersion', 'key', v.dna -> 'key',
      'applicationType', v.dna -> 'applicationType', 'defaultLocale', v.dna -> 'defaultLocale',
      'locales', v.dna -> 'locales', 'pages', v.dna -> 'pages',
      'capabilities', (select coalesce(jsonb_agg(e -> 'key'), '[]') from jsonb_array_elements(v.dna -> 'capabilities') e)));
end $$;

-- ---------------------------------------------------------------- FW3 access (authenticated)

create function public.voiceup_engine_can(p_installation_id uuid, p_action text, p_scope_path text[] default '{}')
returns boolean language sql stable security definer set search_path = pg_catalog, engine as $$
  select auth.uid() is not null and engine.can(auth.uid(), p_installation_id, p_action, coalesce(p_scope_path, '{}'))
$$;

create function public.voiceup_engine_my_installations()
returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('installationId', i.installation_id, 'slug', i.slug, 'status', i.status,
      'releaseClass', i.release_class, 'activeVersion', i.active_version, 'application', a.application_key,
      'roles', r.roles) order by i.created_at), '[]')
  from engine.installation i join engine.application a using (application_id)
  join lateral (select jsonb_agg(jsonb_build_object('role', m.role_key, 'scope', to_jsonb(m.scope_path)) order by m.role_key) roles
                from engine.membership m where m.installation_id = i.installation_id and m.status = 'active'
                  and m.account_id = engine.actor_account(auth.uid())) r on r.roles is not null
  where auth.uid() is not null and i.status <> 'failed'
$$;

create function public.voiceup_engine_installation(p_installation_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare inst engine.installation; app engine.application;
begin
  if not engine.can(auth.uid(), p_installation_id, 'engine.installation.read') then perform engine.fail('404', 'installation_not_found'); end if;
  select * into inst from engine.installation where installation_id = p_installation_id;
  select * into app from engine.application where application_id = inst.application_id;
  return jsonb_build_object('installationId', inst.installation_id, 'workspaceId', inst.workspace_id, 'slug', inst.slug,
    'status', inst.status, 'releaseClass', inst.release_class, 'activeVersion', inst.active_version, 'dataPlane', inst.data_plane,
    'application', jsonb_build_object('key', app.application_key, 'name', app.name),
    'deployments', coalesce((select jsonb_agg(jsonb_build_object('fromVersion', e.from_version, 'toVersion', e.to_version,
        'fromStatus', e.from_status, 'toStatus', e.to_status, 'reason', e.reason, 'at', e.created_at) order by e.event_id desc)
      from engine.deployment_event e where e.installation_id = p_installation_id), '[]'));
end $$;

create function public.voiceup_engine_list_members(p_installation_id uuid)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.can(auth.uid(), p_installation_id, 'engine.members.read') then perform engine.fail('404', 'installation_not_found'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('membershipId', m.membership_id, 'accountId', m.account_id,
      'role', m.role_key, 'scope', to_jsonb(m.scope_path), 'status', m.status) order by m.created_at)
    from engine.membership m where m.installation_id = p_installation_id), '[]');
end $$;

-- Grants a role. Only a whole-installation administrator grants installation-admin; anyone else must hold
-- engine.members.manage and every permission of the granted role, both covering the target scope (no escalation).
create function public.voiceup_engine_grant_membership(p_installation_id uuid, p_account_id uuid, p_role_key text,
  p_scope_path text[] default '{}')
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, engine as $$
declare v_actor uuid := auth.uid(); inst engine.installation; v engine.application_version; v_perm text; v_id uuid;
  v_scope text[] := coalesce(p_scope_path, '{}');
begin
  if not engine.can(v_actor, p_installation_id, 'engine.members.manage', v_scope) then perform engine.fail('404', 'installation_not_found'); end if;
  select * into inst from engine.installation where installation_id = p_installation_id;
  select * into v from engine.application_version where application_id = inst.application_id and version = inst.active_version;
  if not exists (select 1 from public.voiceup_accounts a where a.account_id = p_account_id and a.status = 'active') then
    perform engine.fail('422', 'account_not_active');
  end if;
  if exists (select 1 from unnest(v_scope) s where s !~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$') then perform engine.fail('400', 'invalid_scope'); end if;
  if p_role_key = 'installation-admin' then
    if cardinality(v_scope) > 0 or not engine.is_installation_admin_any_state(v_actor, p_installation_id) then
      perform engine.fail('403', 'role_escalation_forbidden');
    end if;
  else
    if not v.roles ? p_role_key then perform engine.fail('422', 'role_not_defined'); end if;
    for v_perm in select jsonb_array_elements_text(v.roles -> p_role_key) loop
      if not engine.can(v_actor, p_installation_id, v_perm, v_scope) then perform engine.fail('403', 'role_escalation_forbidden', v_perm); end if;
    end loop;
  end if;
  insert into engine.membership (installation_id, account_id, role_key, scope_path, granted_by)
  values (p_installation_id, p_account_id, p_role_key, v_scope, v_actor)
  on conflict (installation_id, account_id, role_key, scope_path) do update set status = 'active', updated_at = now()
  returning membership_id into v_id;
  perform engine.audit(p_installation_id, inst.application_id, v_actor, 'membership.granted', v_id::text,
    jsonb_build_object('account', p_account_id, 'role', p_role_key, 'scope', to_jsonb(v_scope)));
  return jsonb_build_object('membershipId', v_id, 'role', p_role_key, 'scope', to_jsonb(v_scope));
end $$;

create function public.voiceup_engine_revoke_membership(p_installation_id uuid, p_membership_id uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); m engine.membership; inst engine.installation;
begin
  select * into m from engine.membership where membership_id = p_membership_id and installation_id = p_installation_id for update;
  if not found or not engine.can(v_actor, p_installation_id, 'engine.members.manage', m.scope_path) then
    perform engine.fail('404', 'membership_not_found');
  end if;
  if m.role_key = 'installation-admin' then
    if not engine.is_installation_admin_any_state(v_actor, p_installation_id) then perform engine.fail('403', 'role_escalation_forbidden'); end if;
    if (select count(*) from engine.membership where installation_id = p_installation_id and role_key = 'installation-admin'
        and status = 'active' and scope_path = '{}') <= 1 then
      perform engine.fail('422', 'last_installation_admin');
    end if;
  end if;
  update engine.membership set status = 'revoked', updated_at = now() where membership_id = p_membership_id;
  select * into inst from engine.installation where installation_id = p_installation_id;
  perform engine.audit(p_installation_id, inst.application_id, v_actor, 'membership.revoked', p_membership_id::text, '{}');
  return jsonb_build_object('membershipId', p_membership_id, 'status', 'revoked');
end $$;

-- ---------------------------------------------------------------- grants

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where (n.nspname = 'public' and p.proname like 'voiceup\_engine\_%' and p.proname not in ('voiceup_engine_applications', 'voiceup_engine_save_application'))
              or n.nspname = 'engine' loop
    execute format('revoke all on function %s from public', f.sig);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on function %s from anon', f.sig); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on function %s from authenticated', f.sig); end if;
  end loop;
end $$;

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function
      public.voiceup_engine_register_release(uuid, text, jsonb),
      public.voiceup_engine_register_application_type(uuid, text, text[]),
      public.voiceup_engine_certify_release(uuid, text, text),
      public.voiceup_engine_create_application(uuid, text, text),
      public.voiceup_engine_save_draft(uuid, text, bigint, jsonb, jsonb),
      public.voiceup_engine_publish_version(uuid, text, bigint, text, jsonb, jsonb),
      public.voiceup_engine_registry_snapshot()
    to service_role;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function
      public.voiceup_engine_registry_snapshot(),
      public.voiceup_engine_get_draft(text),
      public.voiceup_engine_list_versions(text),
      public.voiceup_engine_provision_installation(text, integer, text, text, text, text),
      public.voiceup_engine_set_active_version(uuid, integer, integer, text),
      public.voiceup_engine_set_installation_status(uuid, text, text, text),
      public.voiceup_engine_register_domain(uuid, text),
      public.voiceup_engine_can(uuid, text, text[]),
      public.voiceup_engine_my_installations(),
      public.voiceup_engine_installation(uuid),
      public.voiceup_engine_list_members(uuid),
      public.voiceup_engine_grant_membership(uuid, uuid, text, text[]),
      public.voiceup_engine_revoke_membership(uuid, uuid),
      public.voiceup_engine_runtime(text, text)
    to authenticated;
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    grant execute on function public.voiceup_engine_runtime(text, text) to anon;
  end if;
end $$;

-- ---------------------------------------------------------------- legacy applications

-- Copy existing governance-managed Engine applications; the legacy table and its functions remain unchanged.
insert into engine.application (application_key, name, status, legacy_engine_application_id, created_by, created_at)
select l.application_key, l.name, l.status, l.id, l.created_by, l.created_at from public.voiceup_engine_applications l
on conflict (application_key) do nothing;

commit;
