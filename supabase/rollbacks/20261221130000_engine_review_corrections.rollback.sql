-- Reverses 20261221130000 (Development only). Restores the 20261221110000 owner-draft functions, which contain the
-- ENG-IR-001 race; use only if review requires backing out, and re-apply a correction afterwards.
begin;
drop trigger application_version_approval on engine.application_version;
drop function engine.application_version_approval();
create or replace function public.voiceup_engine_save_owner_draft(p_application_key text, p_expected_revision bigint, p_source jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); app engine.application; cur engine.owner_draft; v_revision bigint;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  if jsonb_typeof(p_source) is distinct from 'object' or octet_length(p_source::text) > 16384 then perform engine.fail('400', 'invalid_draft'); end if;
  if 'draft-' || (p_source ->> 'id') is distinct from p_application_key then perform engine.fail('422', 'draft_key_mismatch'); end if;
  select * into app from engine.application where application_key = p_application_key;
  if not found then perform engine.fail('404', 'application_not_found'); end if;
  select * into cur from engine.owner_draft where application_id = app.application_id for update;
  if (found and cur.revision is distinct from p_expected_revision) or (not found and p_expected_revision is not null) then
    perform engine.fail('409', 'draft_revision_conflict', coalesce(cur.revision::text, 'none'));
  end if;
  v_revision := coalesce(cur.revision, 0) + 1;
  insert into engine.owner_draft (application_id, revision, source, updated_by) values (app.application_id, v_revision, p_source, v_actor)
  on conflict (application_id) do update set revision = excluded.revision, source = excluded.source,
    updated_by = excluded.updated_by, updated_at = now();
  perform engine.audit(null, app.application_id, v_actor, 'owner_draft.saved', p_application_key, jsonb_build_object('revision', v_revision));
  return jsonb_build_object('applicationKey', p_application_key, 'revision', v_revision);
end $$;

create or replace function public.voiceup_engine_delete_owner_draft(p_application_key text, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); app engine.application; cur engine.owner_draft;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  select * into app from engine.application where application_key = p_application_key;
  if not found then perform engine.fail('404', 'application_not_found'); end if;
  select * into cur from engine.owner_draft where application_id = app.application_id for update;
  if not found or cur.revision is distinct from p_expected_revision then
    perform engine.fail('409', 'draft_revision_conflict', coalesce(cur.revision::text, 'none'));
  end if;
  delete from engine.owner_draft where application_id = app.application_id;
  perform engine.audit(null, app.application_id, v_actor, 'owner_draft.deleted', p_application_key, jsonb_build_object('revision', cur.revision));
  return jsonb_build_object('applicationKey', p_application_key, 'deleted', true);
end $$;

drop table engine.owner_draft_revision_floor;
commit;
