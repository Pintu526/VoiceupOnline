-- Reverses 20261222130000 (Development only): restores the 20261222030000 provisioning and 20261222110000 portal and publication
-- functions, which contain the ENG-IR-011, 012 and 013 gaps. Portal confirmations are removed; their audit events stay.
begin;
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

create or replace function engine.portal_access(p_user uuid, p_installation uuid, p_portal text)
returns table (role_key text, scope_path text[]) language sql stable set search_path = pg_catalog, engine as $$
  select m.role_key, m.scope_path
  from engine.installation i
  join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version
  join engine.membership m on m.installation_id = i.installation_id and m.status = 'active'
  where i.installation_id = p_installation and i.status = 'active' and m.account_id = engine.actor_account(p_user)
    and engine.portal_action(p_portal) is not null
    and (p_portal <> 'admin' or cardinality(m.scope_path) = 0)
    and (m.role_key = 'installation-admin'
      or coalesce(v.roles -> m.role_key, '[]'::jsonb) ? engine.portal_action(p_portal)
      or (p_portal <> 'admin' and m.role_key = p_portal and v.roles ? m.role_key
          and not exists (select 1 from jsonb_each(v.roles) r, jsonb_array_elements_text(r.value) a where a like 'engine.portal.%')))
$$;

create or replace function public.voiceup_engine_publish_version(p_actor uuid, p_application_key text, p_expected_draft_revision bigint,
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
  v_actions := array['engine.installation.read', 'engine.installation.manage', 'engine.members.read', 'engine.members.manage',
      'engine.portal.customer.access', 'engine.portal.seller.access', 'engine.portal.provider.access']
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

drop function public.voiceup_engine_confirm_portal_access(uuid, uuid, text, boolean, text);
drop function public.voiceup_engine_portal_review(uuid);
drop trigger membership_end_portal_confirmations on engine.membership;
drop function engine.end_portal_confirmations();
drop table engine.portal_confirmation;
drop function engine.role_predates_portals(uuid, integer, text);
drop function engine.recorded_provision_version(uuid);
commit;
