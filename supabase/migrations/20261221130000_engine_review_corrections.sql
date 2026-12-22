-- VoiceUp Engine forward migration (21 Dec 2026): independent review corrections. Earlier migrations unchanged.
--
-- ENG-IR-001 (P0, data integrity): voiceup_engine_save_owner_draft locked only an existing owner_draft row, so two
-- concurrent first saves could both see "no draft", both compute revision 1 and the second silently overwrote the first.
-- Saves and deletes now lock the parent engine.application row first, then re-read the draft and check the expected
-- revision under that lock. Revisions are never reused: engine.owner_draft_revision_floor keeps the last revision of a
-- deleted draft, so a client holding a revision from before deletion always gets EN409.
--
-- ENG-IR-002 (P0, audit integrity): release approval metadata came from the command layer with caller-supplied fields
-- spread last. The database now owns it: approvedBy is the publishing actor (published_by, bound to the verified caller)
-- and approvedAt is database time; only allowlisted caller fields are kept, anything else is refused.
begin;

create table engine.owner_draft_revision_floor (
  application_id uuid primary key references engine.application(application_id) on delete cascade,
  last_revision bigint not null check (last_revision > 0)
);
alter table engine.owner_draft_revision_floor enable row level security;
alter table engine.owner_draft_revision_floor force row level security;
revoke all on engine.owner_draft_revision_floor from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on engine.owner_draft_revision_floor from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on engine.owner_draft_revision_floor from authenticated'; end if;
end $$;

create or replace function public.voiceup_engine_save_owner_draft(p_application_key text, p_expected_revision bigint, p_source jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); app engine.application; cur engine.owner_draft; v_floor bigint; v_revision bigint;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  if jsonb_typeof(p_source) is distinct from 'object' or octet_length(p_source::text) > 16384 then perform engine.fail('400', 'invalid_draft'); end if;
  if 'draft-' || (p_source ->> 'id') is distinct from p_application_key then perform engine.fail('422', 'draft_key_mismatch'); end if;
  -- Serialize every save and delete of this application's draft on the parent row, which exists before any draft does.
  select * into app from engine.application where application_key = p_application_key for update;
  if not found then perform engine.fail('404', 'application_not_found'); end if;
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  select * into cur from engine.owner_draft where application_id = app.application_id;
  if (cur.application_id is not null and cur.revision is distinct from p_expected_revision)
     or (cur.application_id is null and p_expected_revision is not null) then
    perform engine.fail('409', 'draft_revision_conflict', coalesce(cur.revision::text, 'none'));
  end if;
  select last_revision into v_floor from engine.owner_draft_revision_floor where application_id = app.application_id;
  v_revision := greatest(coalesce(cur.revision, 0), coalesce(v_floor, 0)) + 1;
  if cur.application_id is null then
    insert into engine.owner_draft (application_id, revision, source, updated_by) values (app.application_id, v_revision, p_source, v_actor);
  else
    update engine.owner_draft set revision = v_revision, source = p_source, updated_by = v_actor, updated_at = now()
      where application_id = app.application_id;
  end if;
  perform engine.audit(null, app.application_id, v_actor, 'owner_draft.saved', p_application_key, jsonb_build_object('revision', v_revision));
  return jsonb_build_object('applicationKey', p_application_key, 'revision', v_revision);
end $$;

create or replace function public.voiceup_engine_delete_owner_draft(p_application_key text, p_expected_revision bigint)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); app engine.application; cur engine.owner_draft;
begin
  if v_actor is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.is_application_admin(p_application_key) then perform engine.fail('403', 'application_admin_required'); end if;
  select * into app from engine.application where application_key = p_application_key for update;
  if not found then perform engine.fail('404', 'application_not_found'); end if;
  select * into cur from engine.owner_draft where application_id = app.application_id;
  if cur.application_id is null or cur.revision is distinct from p_expected_revision then
    perform engine.fail('409', 'draft_revision_conflict', coalesce(cur.revision::text, 'none'));
  end if;
  insert into engine.owner_draft_revision_floor (application_id, last_revision) values (app.application_id, cur.revision)
  on conflict (application_id) do update set last_revision = greatest(engine.owner_draft_revision_floor.last_revision, excluded.last_revision);
  delete from engine.owner_draft where application_id = app.application_id;
  perform engine.audit(null, app.application_id, v_actor, 'owner_draft.deleted', p_application_key, jsonb_build_object('revision', cur.revision));
  return jsonb_build_object('applicationKey', p_application_key, 'deleted', true);
end $$;

-- Authoritative approval metadata for every release, whatever the caller sent.
create function engine.application_version_approval() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare v_extra text[]; v_note jsonb := new.approval -> 'note'; v_req jsonb := new.approval -> 'requirementsSha256';
begin
  if jsonb_typeof(coalesce(new.approval, '{}')) <> 'object' then perform engine.fail('400', 'invalid_approval'); end if;
  select array_agg(k order by k) into v_extra from jsonb_object_keys(coalesce(new.approval, '{}')) k
    where k not in ('approvedBy', 'approvedAt', 'note', 'requirementsSha256');
  if v_extra is not null then perform engine.fail('400', 'invalid_approval', array_to_string(v_extra, ',')); end if;
  if v_note is not null and (jsonb_typeof(v_note) <> 'string' or char_length(v_note #>> '{}') > 500) then
    perform engine.fail('400', 'invalid_approval', 'note');
  end if;
  if v_req is not null and (jsonb_typeof(v_req) <> 'string' or (v_req #>> '{}') !~ '^[0-9a-f]{64}$') then
    perform engine.fail('400', 'invalid_approval', 'requirementsSha256');
  end if;
  new.approval := jsonb_strip_nulls(jsonb_build_object('note', v_note, 'requirementsSha256', v_req))
    || jsonb_build_object('approvedBy', new.published_by, 'approvedAt', to_jsonb(now()));
  return new;
end $$;
revoke all on function engine.application_version_approval() from public;
create trigger application_version_approval before insert on engine.application_version
  for each row execute function engine.application_version_approval();

commit;
