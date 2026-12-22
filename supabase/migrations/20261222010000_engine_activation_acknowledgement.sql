-- VoiceUp Engine forward migration (22 Dec 2026): ENG-IR-005 server-side breaking-change acknowledgement.
-- Earlier migrations unchanged. Activation (upgrade or rollback) of a release that removes a pinned contract, or moves a
-- contract to another major version, now requires an acknowledgement bound to the exact current and target immutable
-- releases (version and DNA hash). The browser's confirmation is no longer the only guard: direct RPC calls are held to
-- the same rule. Non-breaking moves are unchanged. Only the active-release pointer moves; no customer data is touched.
begin;

-- Breaking = some contract pinned by the current release has no pin with the same name and major version in the target.
create function engine.release_impact(p_application_id uuid, p_from integer, p_to integer)
returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  with f as (select unnest(pins) k from engine.application_version where application_id = p_application_id and version = p_from),
       t as (select unnest(pins) k from engine.application_version where application_id = p_application_id and version = p_to),
       fp as (select k, split_part(k, '@', 1) n, split_part(split_part(k, '@', 2), '.', 1) m from f),
       tp as (select k, split_part(k, '@', 1) n, split_part(split_part(k, '@', 2), '.', 1) m from t),
       lost as (select fp.k, exists (select 1 from tp where tp.n = fp.n) renamed from fp
                where not exists (select 1 from tp where tp.n = fp.n and tp.m = fp.m))
  select jsonb_build_object(
    'breaking', exists (select 1 from lost),
    'removed', coalesce((select jsonb_agg(k order by k) from lost where not renamed), '[]'),
    'majorChanged', coalesce((select jsonb_agg(k order by k) from lost where renamed), '[]'))
$$;

-- The acknowledgement text for one move: binds both version numbers and both immutable DNA hashes.
create function engine.activation_acknowledgement(p_application_id uuid, p_from integer, p_to integer)
returns text language sql stable set search_path = pg_catalog, engine as $$
  select 'v' || p_from || ':' || f.dna_sha256 || '>v' || p_to || ':' || t.dna_sha256
  from engine.application_version f, engine.application_version t
  where f.application_id = p_application_id and f.version = p_from and t.application_id = p_application_id and t.version = p_to
$$;

-- Impact of moving an installation from its active release to p_version, readable by installation managers.
create function public.voiceup_engine_upgrade_impact(p_installation_id uuid, p_version integer)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare inst engine.installation; v_impact jsonb;
begin
  if not engine.can(auth.uid(), p_installation_id, 'engine.installation.manage') then perform engine.fail('404', 'installation_not_found'); end if;
  select * into inst from engine.installation where installation_id = p_installation_id;
  if not exists (select 1 from engine.application_version where application_id = inst.application_id and version = p_version) then
    perform engine.fail('404', 'version_not_found');
  end if;
  v_impact := engine.release_impact(inst.application_id, inst.active_version, p_version);
  return v_impact || jsonb_build_object('fromVersion', inst.active_version, 'toVersion', p_version,
    'acknowledgement', case when (v_impact ->> 'breaking')::boolean
      then engine.activation_acknowledgement(inst.application_id, inst.active_version, p_version) end);
end $$;

-- Shared implementation of the 20261219010000 activation, plus the acknowledgement rule.
create function engine.set_active_version(p_installation_id uuid, p_version integer, p_expected_version integer,
  p_reason text, p_acknowledgement text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); inst engine.installation; v_checks jsonb; v_run uuid; v_impact jsonb; v_ack text;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.can(v_actor, p_installation_id, 'engine.installation.manage') then perform engine.fail('404', 'installation_not_found'); end if;
  select * into inst from engine.installation where installation_id = p_installation_id for update;
  if inst.active_version is distinct from p_expected_version then perform engine.fail('409', 'active_version_conflict', inst.active_version::text); end if;
  if p_reason is null or char_length(btrim(p_reason)) = 0 then perform engine.fail('400', 'reason_required'); end if;
  if not exists (select 1 from engine.application_version where application_id = inst.application_id and version = p_version) then
    perform engine.fail('404', 'version_not_found');
  end if;
  -- Checked under the installation row lock, against the version that is active now.
  v_impact := engine.release_impact(inst.application_id, inst.active_version, p_version);
  if (v_impact ->> 'breaking')::boolean then
    v_ack := engine.activation_acknowledgement(inst.application_id, inst.active_version, p_version);
    if p_acknowledgement is null then perform engine.fail('409', 'breaking_change_unacknowledged', v_impact::text); end if;
    if p_acknowledgement is distinct from v_ack then perform engine.fail('409', 'acknowledgement_mismatch'); end if;
  end if;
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
    jsonb_build_object('from', inst.active_version, 'runId', v_run, 'breaking', (v_impact ->> 'breaking')::boolean,
      'acknowledgement', case when (v_impact ->> 'breaking')::boolean then p_acknowledgement end));
  return jsonb_build_object('installationId', p_installation_id, 'activeVersion', p_version, 'runId', v_run, 'checks', v_checks,
    'changed', true, 'breaking', (v_impact ->> 'breaking')::boolean);
end $$;

-- Existing signature (same grants): non-breaking moves as before; breaking moves are refused without acknowledgement.
create or replace function public.voiceup_engine_set_active_version(p_installation_id uuid, p_version integer, p_expected_version integer,
  p_reason text)
returns jsonb language sql security definer set search_path = pg_catalog, engine as $$
  select engine.set_active_version(p_installation_id, p_version, p_expected_version, p_reason, null)
$$;

create function public.voiceup_engine_set_active_version(p_installation_id uuid, p_version integer, p_expected_version integer,
  p_reason text, p_acknowledgement text)
returns jsonb language sql security definer set search_path = pg_catalog, engine as $$
  select engine.set_active_version(p_installation_id, p_version, p_expected_version, p_reason, p_acknowledgement)
$$;

revoke all on function engine.release_impact(uuid, integer, integer), engine.activation_acknowledgement(uuid, integer, integer),
  engine.set_active_version(uuid, integer, integer, text, text),
  public.voiceup_engine_upgrade_impact(uuid, integer),
  public.voiceup_engine_set_active_version(uuid, integer, integer, text, text) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on function public.voiceup_engine_upgrade_impact(uuid, integer),
      public.voiceup_engine_set_active_version(uuid, integer, integer, text, text) from anon;
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    grant execute on function public.voiceup_engine_upgrade_impact(uuid, integer),
      public.voiceup_engine_set_active_version(uuid, integer, integer, text, text) to authenticated;
  end if;
end $$;

commit;
