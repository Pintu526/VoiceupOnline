-- Reverses 20261222010000 (Development only): restores the 20261219010000 activation (no acknowledgement rule).
begin;
drop function public.voiceup_engine_set_active_version(uuid, integer, integer, text, text);
create or replace function public.voiceup_engine_set_active_version(p_installation_id uuid, p_version integer, p_expected_version integer,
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
drop function engine.set_active_version(uuid, integer, integer, text, text);
drop function public.voiceup_engine_upgrade_impact(uuid, integer);
drop function engine.activation_acknowledgement(uuid, integer, integer);
drop function engine.release_impact(uuid, integer, integer);
commit;
