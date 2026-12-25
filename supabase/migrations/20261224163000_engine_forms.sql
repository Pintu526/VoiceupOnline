-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): fields a marketplace owner adds without code, for listings and for buyers'
-- requests, by category. Extends 20261224162000. Isolated: not in the active migrations folder, not applied to any hosted database.
--
-- A form is data checked here: typed fields, limits, choices and simple conditions. It holds no code, HTML or SQL. src/engine/forms/model.ts
-- holds the same rules for the screens; engineForms.test.mjs runs both on the same cases. Earlier versions are kept and can be put back.
begin;

create table engine.field_form (
  form_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  entity text not null check (entity in ('listing', 'request')),
  category text[] not null check (cardinality(category) <= 6),
  live_version integer not null default 0,
  latest_version integer not null default 0,
  updated_at timestamptz not null default now(),
  unique (installation_id, entity, category)
);
create table engine.field_form_version (
  form_id uuid not null references engine.field_form(form_id) on delete restrict,
  version integer not null check (version > 0),
  fields jsonb not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (form_id, version)
);
create trigger field_form_version_append_only before update or delete on engine.field_form_version for each row execute function engine.append_only();
create table engine.field_answer (
  subject_id uuid primary key,
  entity text not null check (entity in ('listing', 'request')),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  answers jsonb not null check (jsonb_typeof(answers) = 'object'),
  updated_at timestamptz not null default now()
);
do $$ declare t text; r text; begin
  foreach t in array array['field_form', 'field_form_version', 'field_answer'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

create function engine.form_label_ok(p jsonb, p_max integer) returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(jsonb_typeof(p) = 'object' and p ? 'en' and not exists (select 1 from jsonb_each(p) where key not in ('en', 'hi', 'or') or jsonb_typeof(value) <> 'string' or char_length(value #>> '{}') > p_max) and p ->> 'en' ~ '\S', false)
$$;
-- The first thing wrong with a form, or null.
create function engine.form_problem(p jsonb) returns text language plpgsql immutable set search_path = pg_catalog, engine as $$
declare f jsonb; o jsonb; i integer := 0; k text; x text; v_type text; v_seen jsonb := '{}'; v_keys text[]; v_lo numeric; v_hi numeric; v_choices text[];
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) > 40 then return 'fields'; end if;
  for f in select * from jsonb_array_elements(p) loop
    x := 'fields[' || i || ']'; i := i + 1;
    if jsonb_typeof(f) <> 'object' then return x; end if;
    v_type := case when jsonb_typeof(f -> 'type') = 'string' then f ->> 'type' end; k := case when jsonb_typeof(f -> 'key') = 'string' then f ->> 'key' end;
    if v_type is null or v_type not in ('text', 'number', 'choice', 'choices', 'yesno', 'date') then return x || '.type'; end if;
    v_keys := array['key', 'type', 'label', 'help', 'required', 'showWhen'] || case v_type when 'text' then array['max'] when 'number' then array['min', 'max', 'unit', 'whole'] when 'choice' then array['options'] when 'choices' then array['options'] else '{}' end;
    if exists (select 1 from jsonb_object_keys(f) q where q <> all(v_keys)) then return x || '.unknown'; end if;
    if k is null or k !~ '^[a-z][a-z0-9_]{0,39}$' then return x || '.key'; end if;
    if v_seen ? k then return x || '.duplicate'; end if;
    if not engine.form_label_ok(f -> 'label', 80) then return x || '.label'; end if;
    if f ? 'help' and not engine.form_label_ok(f -> 'help', 200) then return x || '.help'; end if;
    if f ? 'required' and jsonb_typeof(f -> 'required') <> 'boolean' then return x || '.required'; end if;
    if v_type = 'text' and f ? 'max' and not engine.workflow_whole(f -> 'max', 1, 2000) then return x || '.max'; end if;
    if v_type = 'number' then
      if (f ? 'min' and jsonb_typeof(f -> 'min') <> 'number') or (f ? 'max' and jsonb_typeof(f -> 'max') <> 'number') or (f ? 'whole' and jsonb_typeof(f -> 'whole') <> 'boolean') or (f ? 'unit' and (jsonb_typeof(f -> 'unit') <> 'string' or char_length(f ->> 'unit') > 12)) then return x || '.number'; end if;
      v_lo := coalesce((f -> 'min')::text::numeric, -1e12); v_hi := coalesce((f -> 'max')::text::numeric, 1e12);
      if v_lo > v_hi or abs(v_lo) > 1e12 or abs(v_hi) > 1e12 then return x || '.range'; end if;
    end if;
    if v_type in ('choice', 'choices') then
      if jsonb_typeof(f -> 'options') is distinct from 'array' or jsonb_array_length(f -> 'options') not between 1 and 50 then return x || '.options'; end if;
      v_choices := '{}';
      for o in select * from jsonb_array_elements(f -> 'options') loop
        if jsonb_typeof(o) <> 'object' or (select array_agg(q order by q) from jsonb_object_keys(o) q) is distinct from array['label', 'value'] or jsonb_typeof(o -> 'value') <> 'string' or o ->> 'value' !~ '^[a-z0-9][a-z0-9_-]{0,39}$' or o ->> 'value' = any(v_choices) or not engine.form_label_ok(o -> 'label', 80) then return x || '.options'; end if;
        v_choices := v_choices || (o ->> 'value');
      end loop;
    end if;
    -- A condition may only look at a field above it, so conditions can never go in a circle.
    if f ? 'showWhen' then
      o := f -> 'showWhen';
      if jsonb_typeof(o) <> 'object' or (select array_agg(q order by q) from jsonb_object_keys(o) q) is distinct from array['field', 'is', 'value'] or jsonb_typeof(o -> 'field') <> 'string' or not v_seen ? (o ->> 'field') or o -> 'is' not in ('"="', '"!="') then return x || '.showWhen'; end if;
      if not coalesce(case v_seen -> (o ->> 'field') ->> 'type' when 'yesno' then jsonb_typeof(o -> 'value') = 'boolean' when 'choice' then exists (select 1 from jsonb_array_elements(v_seen -> (o ->> 'field') -> 'options') q where q -> 'value' = o -> 'value') end, false) then return x || '.showWhen'; end if;
    end if;
    v_seen := v_seen || jsonb_build_object(k, f);
  end loop;
  return null;
end $$;
-- Checks answers against the fields. Returns {"answers": ...} with only shown fields kept, or {"problem": key}.
create function engine.form_check(p_fields jsonb, p_answers jsonb) returns jsonb language plpgsql immutable set search_path = pg_catalog, engine as $$
declare f jsonb; a jsonb; v jsonb := '{}'; w jsonb; k text; v_ok boolean; n numeric;
begin
  if jsonb_typeof(p_answers) is distinct from 'object' then return '{"problem": ""}'; end if;
  select key into k from jsonb_each(p_answers) where not exists (select 1 from jsonb_array_elements(p_fields) q where q ->> 'key' = key) order by key collate "C" limit 1;
  if k is not null then return jsonb_build_object('problem', k); end if;
  for f in select * from jsonb_array_elements(p_fields) loop
    k := f ->> 'key'; a := p_answers -> k; w := f -> 'showWhen';
    if w is not null and (coalesce(v -> (w ->> 'field') = w -> 'value', false)) <> (w ->> 'is' = '=') then continue; end if;
    if a is null or a = 'null' or a = '""' or a = '[]' then
      if f -> 'required' = 'true' then return jsonb_build_object('problem', k); end if; continue;
    end if;
    n := case when jsonb_typeof(a) = 'number' then a::text::numeric end;
    v_ok := case f ->> 'type'
      when 'text' then jsonb_typeof(a) = 'string' and a #>> '{}' ~ '\S' and char_length(a #>> '{}') <= coalesce((f ->> 'max')::integer, 200)
      when 'number' then n is not null and n between coalesce((f -> 'min')::text::numeric, -1e12) and coalesce((f -> 'max')::text::numeric, 1e12) and (f -> 'whole' is distinct from 'true' or n = trunc(n))
      when 'yesno' then jsonb_typeof(a) = 'boolean'
      when 'date' then jsonb_typeof(a) = 'string' and a #>> '{}' ~ '^\d{4}-\d{2}-\d{2}$' and engine.is_date(a #>> '{}')
      when 'choice' then jsonb_typeof(a) = 'string' and exists (select 1 from jsonb_array_elements(f -> 'options') o where o -> 'value' = a)
      when 'choices' then jsonb_typeof(a) = 'array' and not exists (select 1 from jsonb_array_elements(a) c where not exists (select 1 from jsonb_array_elements(f -> 'options') o where o -> 'value' = c)) and (select count(*) = count(distinct c) from jsonb_array_elements(a) c) end;
    if not coalesce(v_ok, false) then return jsonb_build_object('problem', k); end if;
    v := v || jsonb_build_object(k, a);
  end loop;
  return jsonb_build_object('answers', v);
end $$;
create function engine.is_date(p text) returns boolean language plpgsql immutable set search_path = pg_catalog as $$ begin return to_char(p::date, 'YYYY-MM-DD') = p; exception when others then return false; end $$;

-- The fields that apply to a category: those for everything first, then those of each level down to it.
create function engine.form_fields(p_installation uuid, p_entity text, p_category text[]) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(x.f order by cardinality(q.category), x.n), '[]') from engine.field_form q join engine.field_form_version v on v.form_id = q.form_id and v.version = q.live_version, jsonb_array_elements(v.fields) with ordinality x(f, n)
  where q.installation_id = p_installation and q.entity = p_entity and engine.covers(q.category, p_category)
$$;

create function public.voiceup_engine_market_save_form(p_installation_id uuid, p_entity text, p_category jsonb, p_fields jsonb, p_expected_version integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_category text[]; q engine.field_form; v_problem text; v_key text;
begin
  perform engine.require_operator(p_installation_id);
  if p_entity is null or p_entity not in ('listing', 'request') then perform engine.fail('400', 'invalid_input'); end if;
  v_category := case when p_category = '[]' then '{}' else engine.text_path(p_category) end;
  if cardinality(v_category) > 0 and not exists (select 1 from engine.marketplace m join engine.saas_category c using (business_id) where m.installation_id = p_installation_id and c.path = v_category) then perform engine.fail('422', 'category_not_offered'); end if;
  v_problem := engine.form_problem(p_fields);
  if v_problem is not null then perform engine.fail('422', 'form_invalid', v_problem); end if;
  perform pg_advisory_xact_lock(hashtextextended('form:' || p_installation_id || p_entity, 0));
  -- A key may mean only one thing along any path of categories.
  select f ->> 'key' into v_key from jsonb_array_elements(p_fields) f where exists (select 1 from engine.field_form o join engine.field_form_version v on v.form_id = o.form_id and v.version = o.live_version, jsonb_array_elements(v.fields) g
    where o.installation_id = p_installation_id and o.entity = p_entity and o.category <> v_category and engine.overlaps(o.category, v_category) and g ->> 'key' = f ->> 'key') limit 1;
  if v_key is not null then perform engine.fail('422', 'field_used_elsewhere', v_key); end if;
  insert into engine.field_form (installation_id, entity, category) values (p_installation_id, p_entity, v_category) on conflict do nothing;
  select * into q from engine.field_form where installation_id = p_installation_id and entity = p_entity and category = v_category for update;
  if q.latest_version is distinct from coalesce(p_expected_version, 0) then perform engine.fail('409', 'form_version_conflict', q.latest_version::text); end if;
  insert into engine.field_form_version (form_id, version, fields, created_by) values (q.form_id, q.latest_version + 1, p_fields, auth.uid());
  update engine.field_form set latest_version = latest_version + 1, live_version = latest_version + 1, updated_at = now() where form_id = q.form_id;
  return jsonb_build_object('formId', q.form_id, 'version', q.latest_version + 1);
end $$;
create function public.voiceup_engine_market_forms(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id);
  return coalesce((select jsonb_agg(jsonb_build_object('formId', q.form_id, 'entity', q.entity, 'category', to_jsonb(q.category), 'version', q.latest_version, 'versions', (select jsonb_agg(jsonb_build_object('version', v.version, 'at', v.created_at, 'fields', v.fields) order by v.version desc) from (select * from engine.field_form_version where form_id = q.form_id order by version desc limit 20) v)) order by q.entity, q.category)
    from engine.field_form q where q.installation_id = p_installation_id), '[]');
end $$;
-- Public, like browsing: the questions are not secret, the answers have their own rule.
create function public.voiceup_engine_market_fields(p_installation_id uuid, p_entity text, p_category jsonb) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.marketplace_live(p_installation_id) then return '[]'; end if;
  return engine.form_fields(p_installation_id, p_entity, engine.text_path(p_category));
end $$;

create function engine.keep_answers(p_entity text, p_subject uuid, p_installation uuid, p_category text[], p_answers jsonb) returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare v jsonb := engine.form_check(engine.form_fields(p_installation, p_entity, p_category), p_answers);
begin
  if v ? 'problem' then perform engine.fail('422', 'answer_needed', v ->> 'problem'); end if;
  insert into engine.field_answer (subject_id, entity, installation_id, answers) values (p_subject, p_entity, p_installation, v -> 'answers') on conflict (subject_id) do update set answers = excluded.answers, updated_at = now();
  return v -> 'answers';
end $$;
-- A listing with new answers goes back for approval, like any other change to it.
create function public.voiceup_engine_market_answer_listing(p_listing_id uuid, p_expected_revision integer, p_answers jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, p_expected_revision);
begin
  if p_expected_revision is null then perform engine.fail('409', 'listing_revision_conflict', l.revision::text); end if;
  perform engine.keep_answers('listing', p_listing_id, l.installation_id, l.category, p_answers);
  update engine.listing set status = 'pending', review_note = null, revision = revision + 1, updated_at = now() where listing_id = p_listing_id returning * into l;
  perform engine.log_trade(l.installation_id, 'listing', p_listing_id, 'details_changed');
  return jsonb_build_object('listingId', p_listing_id, 'status', l.status, 'revision', l.revision);
end $$;
-- The request and its answers are saved together or not at all.
create function public.voiceup_engine_market_post_request(p_installation_id uuid, p_input jsonb, p_answers jsonb, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v jsonb := public.voiceup_engine_market_post_requirement(p_installation_id, p_input, p_idempotency_key); r engine.buyer_requirement;
begin
  select * into r from engine.buyer_requirement where requirement_id = (v ->> 'requirementId')::uuid;
  if not exists (select 1 from engine.field_answer where subject_id = r.requirement_id) then perform engine.keep_answers('request', r.requirement_id, p_installation_id, r.category, coalesce(p_answers, '{}')); end if;
  return v;
end $$;
-- Answers are seen by whoever may see the thing they belong to.
create function public.voiceup_engine_market_answers(p_subject_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare a engine.field_answer; l engine.listing; r engine.buyer_requirement; v_operator boolean; v_category text[];
begin
  select * into a from engine.field_answer where subject_id = p_subject_id;
  if not found then return '[]'; end if;
  v_operator := auth.uid() is not null and engine.can(auth.uid(), a.installation_id, 'engine.installation.manage');
  if a.entity = 'listing' then
    select * into l from engine.listing where listing_id = p_subject_id; v_category := l.category;
    if not (v_operator or engine.owns_membership(l.membership_id) or (l.status = 'published' and engine.marketplace_live(l.installation_id))) then return '[]'; end if;
  else
    select * into r from engine.buyer_requirement where requirement_id = p_subject_id; v_category := r.category;
    if auth.uid() is null or not (v_operator or r.buyer_account = engine.actor_account(auth.uid()) or engine.eligible_supplier(r) is not null) then return '[]'; end if;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('field', f, 'answer', a.answers -> (f ->> 'key')) order by n) from jsonb_array_elements(engine.form_fields(a.installation_id, a.entity, v_category)) with ordinality x(f, n) where a.answers ? (f ->> 'key')), '[]');
end $$;
-- A listing cannot be published while a required answer is missing.
create function engine.listing_answers_complete() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare v jsonb := engine.form_fields(new.installation_id, 'listing', new.category); c jsonb;
begin
  if v = '[]' then return new; end if;
  -- Answers to questions that were taken away since do not stand in the way.
  c := engine.form_check(v, coalesce((select jsonb_object_agg(key, value) from engine.field_answer a, jsonb_each(a.answers) where a.subject_id = new.listing_id and exists (select 1 from jsonb_array_elements(v) f where f ->> 'key' = key)), '{}'));
  if c ? 'problem' then perform engine.fail('422', 'answer_needed', c ->> 'problem'); end if;
  return new;
end $$;
create trigger listing_answers_complete before update of status on engine.listing for each row when (new.status = 'published' and old.status <> 'published') execute function engine.listing_answers_complete();

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_form', 'voiceup_engine_market_forms', 'voiceup_engine_market_fields', 'voiceup_engine_market_answer_listing', 'voiceup_engine_market_post_request', 'voiceup_engine_market_answers']))
        or (n.nspname = 'engine' and p.proname in ('form_label_ok', 'form_problem', 'form_check', 'is_date', 'form_fields', 'keep_answers', 'listing_answers_complete')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_fields', 'voiceup_engine_market_answers') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
