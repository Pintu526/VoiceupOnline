-- Reverses 20261222030000 (Development only). Restores the 20261219010000 certification and provisioning functions,
-- which contain the ENG-IR-007 and ENG-IR-008 gaps. Evidence and request records are dropped (export them first).
begin;
create or replace function public.voiceup_engine_certify_release(p_actor uuid, p_contract_key text, p_evidence_sha256 text)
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

create or replace function public.voiceup_engine_provision_installation(p_application_key text, p_version integer, p_workspace_id text,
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
drop function public.voiceup_engine_submit_certification_evidence(uuid, text, jsonb);
drop table engine.provisioning_request;
drop table engine.certification_evidence;
drop table engine.release_acceptance_requirement;
drop table engine.automation_actor;
drop function engine.mandatory_cases(text);
commit;
