-- VoiceUp Engine forward migration (22 Dec 2026): independent review corrections part B. Earlier migrations unchanged.
--
-- ENG-IR-007 (P1, certification evidence contract): certification required only an evidence hash. Now verification
-- evidence is an immutable record bound to the exact capability release and its contract hash, with per-case acceptance
-- results and the submitting actor. voiceup_engine_certify_release (same signature and grants) certifies only when the
-- hash names the latest evidence for that release, the contract hash matches, every mandatory case passed, the evidence
-- is fresh, and the reviewer is a platform administrator who is neither the submitter nor a registered automation actor.
-- Dependency certification is still required. Certification gates only production releases; preview work needs none.
--
-- ENG-IR-008 (P1, provisioning idempotency): the idempotency key compared application, slug and class but not the
-- requested version. Each key is now bound to an immutable record of the original request (application, version,
-- workspace, slug, class) and its original result; identical retries replay that result, any difference is EN409, and
-- requests on one key are serialized. Existing installations are backfilled from their first provisioning run.
begin;

-- ---------------------------------------------------------------- ENG-IR-007

-- Accounts that run automation (CI, agents). They may submit evidence; they can never certify.
create table engine.automation_actor (
  user_id uuid primary key,
  label text not null check (char_length(btrim(label)) between 1 and 120),
  registered_by uuid not null,
  registered_at timestamptz not null default now()
);

-- Release-specific mandatory cases in addition to the generic ones (populated with the release's acceptance criteria,
-- for example R3 requirement case IDs "<ID>/AC<n>").
create table engine.release_acceptance_requirement (
  contract_key text not null references engine.capability_release(contract_key) on delete restrict,
  case_id text not null check (case_id ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$'),
  primary key (contract_key, case_id)
);

create table engine.certification_evidence (
  evidence_id uuid primary key default gen_random_uuid(),
  contract_key text not null references engine.capability_release(contract_key) on delete restrict,
  contract_sha256 text not null check (contract_sha256 ~ '^[0-9a-f]{64}$'),
  report jsonb not null check (jsonb_typeof(report) = 'object' and octet_length(report::text) <= 262144),
  report_sha256 text not null unique check (report_sha256 ~ '^[0-9a-f]{64}$'),
  mandatory_cases text[] not null,
  all_passed boolean not null,
  submitted_by uuid not null,
  submitted_at timestamptz not null default now()
);
create index certification_evidence_release_idx on engine.certification_evidence (contract_key, submitted_at desc);

-- engine.append_only() is the foundation's append-only guard (deployment and audit events).
create trigger certification_evidence_append_only before update or delete on engine.certification_evidence
  for each row execute function engine.append_only();

create function engine.mandatory_cases(p_contract_key text) returns text[] language sql stable set search_path = pg_catalog, engine as $$
  select array(select c from unnest(array['contract.validation', 'authorization.negative', 'tenant.isolation']) c
    union select case_id from engine.release_acceptance_requirement where contract_key = p_contract_key order by 1)
$$;

-- Records verification evidence for one release. The report states the release and contract hash it verified and one
-- result per case. Failed evidence is recorded too (it blocks certification and supersedes earlier evidence).
create function public.voiceup_engine_submit_certification_evidence(p_actor uuid, p_contract_key text, p_report jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.capability_release; v_mandatory text[]; v_passed boolean; v_sha text; v_bad text;
begin
  perform engine.bind_actor(p_actor);
  if not engine.is_platform_admin() and not exists (select 1 from engine.automation_actor where user_id = p_actor) then
    perform engine.fail('403', 'evidence_submitter_required');
  end if;
  select * into r from engine.capability_release where contract_key = p_contract_key;
  if not found then perform engine.fail('404', 'release_not_found'); end if;
  if jsonb_typeof(p_report) is distinct from 'object' or p_report ->> 'contractKey' is distinct from p_contract_key
     or coalesce(p_report ->> 'contractSha256', '') !~ '^[0-9a-f]{64}$' or coalesce(p_report ->> 'suite', '') = ''
     or coalesce(p_report ->> 'runId', '') = '' or jsonb_typeof(p_report -> 'results') is distinct from 'array'
     or jsonb_array_length(p_report -> 'results') = 0 then
    perform engine.fail('400', 'invalid_evidence_report');
  end if;
  select string_agg(coalesce(e ->> 'caseId', '?'), ',') into v_bad from jsonb_array_elements(p_report -> 'results') e
    where coalesce(e ->> 'caseId', '') !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$' or coalesce(e ->> 'status', '') not in ('passed', 'failed', 'skipped');
  if v_bad is not null then perform engine.fail('400', 'invalid_evidence_report', v_bad); end if;
  if (select count(*) from jsonb_array_elements(p_report -> 'results')) <> (select count(distinct e ->> 'caseId') from jsonb_array_elements(p_report -> 'results') e) then
    perform engine.fail('400', 'invalid_evidence_report', 'duplicate_case');
  end if;
  v_mandatory := engine.mandatory_cases(p_contract_key);
  v_passed := not exists (select 1 from jsonb_array_elements(p_report -> 'results') e where e ->> 'status' = 'failed')
    and not exists (select 1 from unnest(v_mandatory) m where not exists (
      select 1 from jsonb_array_elements(p_report -> 'results') e where e ->> 'caseId' = m and e ->> 'status' = 'passed'));
  v_sha := engine.sha256(p_report);
  insert into engine.certification_evidence (contract_key, contract_sha256, report, report_sha256, mandatory_cases, all_passed, submitted_by)
  values (p_contract_key, p_report ->> 'contractSha256', p_report, v_sha, v_mandatory, v_passed, p_actor);
  perform engine.audit(null, null, p_actor, 'registry.evidence_submitted', p_contract_key,
    jsonb_build_object('reportSha256', v_sha, 'allPassed', v_passed));
  return jsonb_build_object('contractKey', p_contract_key, 'reportSha256', v_sha, 'allPassed', v_passed, 'mandatoryCases', to_jsonb(v_mandatory));
end $$;

create or replace function public.voiceup_engine_certify_release(p_actor uuid, p_contract_key text, p_evidence_sha256 text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.capability_release; ev engine.certification_evidence; v_latest uuid; v_missing text[];
begin
  perform engine.bind_actor(p_actor);
  if not engine.is_platform_admin() then perform engine.fail('403', 'platform_admin_required'); end if;
  if exists (select 1 from engine.automation_actor where user_id = p_actor) then perform engine.fail('403', 'automated_reviewer'); end if;
  select * into r from engine.capability_release where contract_key = p_contract_key for update;
  if not found then perform engine.fail('404', 'release_not_found'); end if;
  if r.declared_readiness <> 'READY' then perform engine.fail('422', 'release_not_ready'); end if;
  select * into ev from engine.certification_evidence where report_sha256 = p_evidence_sha256;
  if not found or ev.contract_key <> p_contract_key then perform engine.fail('422', 'evidence_not_found'); end if;
  if ev.contract_sha256 <> engine.sha256(r.contract) then perform engine.fail('422', 'evidence_contract_mismatch'); end if;
  select evidence_id into v_latest from engine.certification_evidence where contract_key = p_contract_key
    order by submitted_at desc, evidence_id desc limit 1;
  if v_latest <> ev.evidence_id or ev.submitted_at < now() - interval '30 days' then perform engine.fail('422', 'evidence_stale'); end if;
  -- Mandatory cases are re-evaluated now, so requirements added after submission are enforced too.
  v_missing := array(select m from unnest(engine.mandatory_cases(p_contract_key)) m where not exists (
    select 1 from jsonb_array_elements(ev.report -> 'results') e where e ->> 'caseId' = m and e ->> 'status' = 'passed'));
  if not ev.all_passed or cardinality(v_missing) > 0 then
    perform engine.fail('422', 'acceptance_not_passed', array_to_string(v_missing, ','));
  end if;
  if ev.submitted_by = p_actor then perform engine.fail('403', 'self_certification'); end if;
  if exists (select 1 from unnest(r.dependencies || r.services) d join engine.capability_release c on c.contract_key = d
             where c.certification <> 'certified') then
    perform engine.fail('422', 'dependencies_not_certified');
  end if;
  update engine.capability_release set certification = 'certified', evidence_sha256 = p_evidence_sha256,
    certified_at = now(), certified_by = p_actor where contract_key = p_contract_key;
  perform engine.audit(null, null, p_actor, 'registry.release_certified', p_contract_key,
    jsonb_build_object('evidenceSha256', p_evidence_sha256, 'evidenceId', ev.evidence_id, 'submittedBy', ev.submitted_by,
      'contractSha256', ev.contract_sha256, 'mandatoryCases', to_jsonb(engine.mandatory_cases(p_contract_key))));
  return jsonb_build_object('contractKey', p_contract_key, 'certification', 'certified', 'evidenceId', ev.evidence_id);
end $$;

-- ---------------------------------------------------------------- ENG-IR-008

create table engine.provisioning_request (
  workspace_id text not null,
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 128),
  request jsonb not null check (jsonb_typeof(request) = 'object'),
  request_sha256 text not null check (request_sha256 ~ '^[0-9a-f]{64}$'),
  installation_id uuid not null references engine.installation(installation_id) on delete restrict,
  result jsonb not null check (jsonb_typeof(result) = 'object'),
  -- True when the original requested version could not be recovered (no provisioning run): such a key replays only a
  -- request identical in every other field, whatever version is asked for, never a different application, slug or class.
  legacy boolean not null default false,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, idempotency_key)
);
create trigger provisioning_request_append_only before update or delete on engine.provisioning_request
  for each row execute function engine.append_only();

-- Backfill: the original requested version is the version of the installation's first provisioning run.
insert into engine.provisioning_request (workspace_id, idempotency_key, request, request_sha256, installation_id, result, legacy, created_by, created_at)
select i.workspace_id, i.creation_idempotency_key, q.request, engine.sha256(q.request), i.installation_id,
  jsonb_build_object('installationId', i.installation_id, 'status', case when run.status = 'passed' then 'active' when run.status is null then i.status else 'failed' end,
    'activeVersion', case when run.status = 'passed' then run.version end, 'runId', run.run_id, 'checks', coalesce(run.checks, '[]')),
  run.run_id is null, i.created_by, i.created_at
from engine.installation i
left join lateral (select * from engine.provisioning_run pr where pr.installation_id = i.installation_id and pr.purpose = 'provision'
  order by pr.started_at, pr.run_id limit 1) run on true
cross join lateral (select jsonb_strip_nulls(jsonb_build_object('applicationId', i.application_id, 'version', run.version,
  'workspaceId', i.workspace_id, 'slug', i.slug, 'releaseClass', coalesce(run.release_class, i.release_class))) request) q;

create or replace function public.voiceup_engine_provision_installation(p_application_key text, p_version integer, p_workspace_id text,
  p_slug text, p_release_class text, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public, engine as $$
declare v_actor uuid := auth.uid(); v_account uuid; app engine.application; inst engine.installation; v_run uuid;
  req engine.provisioning_request; v_request jsonb; v_result jsonb;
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

  -- ENG-IR-008: the key is bound to the immutable original request. Serialize per (workspace, key), then replay an
  -- identical request with its original result or refuse any difference, before anything is created.
  perform pg_advisory_xact_lock(hashtextextended('engine.provision:' || p_workspace_id || ':' || coalesce(p_idempotency_key, ''), 0));
  v_request := jsonb_build_object('applicationId', app.application_id, 'version', p_version, 'workspaceId', p_workspace_id,
    'slug', p_slug, 'releaseClass', p_release_class);
  select * into req from engine.provisioning_request where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key;
  if found then
    if req.request_sha256 is distinct from engine.sha256(v_request)
       and not (req.legacy and req.request ->> 'version' is null and (req.request - 'version') = (v_request - 'version')) then
      perform engine.fail('409', 'idempotency_key_reused');
    end if;
    select * into inst from engine.installation where installation_id = req.installation_id;
    return req.result || jsonb_build_object('replayed', true, 'currentStatus', inst.status, 'currentVersion', inst.active_version);
  end if;

  begin
    insert into engine.installation (application_id, workspace_id, slug, release_class, creation_idempotency_key, created_by)
    values (app.application_id, p_workspace_id, p_slug, p_release_class, p_idempotency_key, v_actor)
    on conflict (workspace_id, creation_idempotency_key) do nothing returning * into inst;
  exception when unique_violation then
    perform engine.fail('409', 'slug_taken');
  end;
  if inst.installation_id is null then
    select * into inst from engine.installation where workspace_id = p_workspace_id and creation_idempotency_key = p_idempotency_key;
    -- Unreachable after the backfill below (every installation has a request row); kept as a strict fallback.
    perform engine.fail('409', 'idempotency_key_reused');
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
  v_result := jsonb_build_object('installationId', inst.installation_id, 'status', inst.status, 'activeVersion', inst.active_version,
    'runId', v_run, 'checks', v_checks);
  insert into engine.provisioning_request (workspace_id, idempotency_key, request, request_sha256, installation_id, result, legacy, created_by)
  values (p_workspace_id, p_idempotency_key, v_request, engine.sha256(v_request), inst.installation_id, v_result, false, v_actor);
  return v_result || jsonb_build_object('replayed', false);
end $$;

do $$ declare t text; begin
  foreach t in array array['automation_actor', 'release_acceptance_requirement', 'certification_evidence', 'provisioning_request'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('alter table engine.%I force row level security', t);
    execute format('revoke all on engine.%I from public', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on engine.%I from anon', t); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on engine.%I from authenticated', t); end if;
  end loop;
end $$;
revoke all on function engine.mandatory_cases(text) from public;
revoke all on function public.voiceup_engine_submit_certification_evidence(uuid, text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.voiceup_engine_submit_certification_evidence(uuid, text, jsonb) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on function public.voiceup_engine_submit_certification_evidence(uuid, text, jsonb) from authenticated; end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.voiceup_engine_submit_certification_evidence(uuid, text, jsonb) to service_role; end if;
end $$;

commit;
