-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): the marketplace owner's own kinds of records (collections, linked to each other)
-- and own pages, built from a closed list of parts. Extends 20261224169000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
--
-- Pages are data, never code: no HTML, no scripts, no styles, only known parts with plain text in up to three languages. The screens hold the
-- same rules (src/engine/pages/model.ts) and are tested against these functions; the database decides.
begin;

create table engine.collection (
  collection_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  key text not null check (key ~ '^[a-z][a-z0-9-]{0,39}$'), live_version integer not null default 1, active boolean not null default true,
  created_at timestamptz not null default now(), unique (installation_id, key)
);
create table engine.collection_version (
  collection_id uuid not null references engine.collection(collection_id) on delete restrict, version integer not null check (version > 0),
  definition jsonb not null, by_account uuid not null, at timestamptz not null default now(), primary key (collection_id, version)
);
create table engine.collection_item (
  item_id uuid primary key default gen_random_uuid(),
  collection_id uuid not null references engine.collection(collection_id) on delete restrict,
  account_id uuid references public.voiceup_accounts(account_id) on delete restrict,
  title text not null, answers jsonb not null, version integer not null,
  status text not null check (status in ('waiting', 'shown', 'hidden')), revision integer not null default 1,
  created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default now()
);
create index collection_item_list_idx on engine.collection_item (collection_id, status, created_at desc, item_id);
create index collection_item_author_idx on engine.collection_item (account_id, created_at desc) where account_id is not null;
create table engine.collection_link (
  item_id uuid not null references engine.collection_item(item_id) on delete cascade, key text not null, place integer not null,
  to_item uuid not null references engine.collection_item(item_id) on delete restrict, primary key (item_id, key, to_item)
);
create index collection_link_to_idx on engine.collection_link (to_item);
create table engine.site_page (
  page_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  slug text not null check (slug ~ '^[a-z][a-z0-9-]{0,62}$' and slug not in ('public', 'account', 'seller', 'provider', 'admin', 'shop')),
  draft jsonb not null, revision integer not null default 1, live_version integer, menu_place integer,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(), unique (installation_id, slug)
);
create table engine.site_page_version (
  page_id uuid not null references engine.site_page(page_id) on delete restrict, version integer not null, content jsonb not null,
  by_account uuid not null, at timestamptz not null default now(), primary key (page_id, version)
);
create table engine.site_image (
  image_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 120), mime text not null check (mime in ('image/png', 'image/jpeg', 'image/webp')),
  size integer not null check (size between 1 and 524288), sha256 text not null, content bytea not null, added_at timestamptz not null default now(), unique (installation_id, sha256)
);
do $$ declare t text; r text; begin
  foreach t in array array['collection_version', 'site_page_version'] loop execute format('create trigger %I before update or delete on engine.%I for each row execute function engine.append_only()', t || '_append_only', t); end loop;
  foreach t in array array['collection', 'collection_version', 'collection_item', 'collection_link', 'site_page', 'site_page_version', 'site_image'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------- the rules of collections and pages

create function engine.only_these(p jsonb, p_must text[], p_may text[]) returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(jsonb_typeof(p) = 'object' and p ?& p_must and not exists (select 1 from jsonb_object_keys(p) k where k <> all(p_must || p_may)), false)
$$;
-- The first thing wrong with a collection, or null.
create function engine.collection_problem(p jsonb) returns text language plpgsql immutable set search_path = pg_catalog, engine as $$
declare l jsonb; v text; v_keys text[]; v_links text[] := '{}';
begin
  if not engine.only_these(p, array['name', 'fields', 'title', 'readers', 'writers'], array['hidden', 'review', 'links']) then return 'shape'; end if;
  if not engine.form_label_ok(p -> 'name', 80) then return 'name'; end if;
  v := engine.form_problem(p -> 'fields'); if v is not null then return v; end if;
  v_keys := array(select f ->> 'key' from jsonb_array_elements(p -> 'fields') f);
  -- The title is what a record is called everywhere, so it must always be there.
  if jsonb_typeof(p -> 'title') <> 'string' or not exists (select 1 from jsonb_array_elements(p -> 'fields') f where f -> 'key' = p -> 'title' and f ->> 'type' = 'text' and f -> 'required' = 'true' and not f ? 'showWhen') then return 'title'; end if;
  if p -> 'readers' not in ('"everyone"', '"signed_in"', '"sellers"', '"owner"') then return 'readers'; end if;
  if p -> 'writers' not in ('"signed_in"', '"sellers"', '"owner"') then return 'writers'; end if;
  if p ? 'review' and jsonb_typeof(p -> 'review') <> 'boolean' then return 'review'; end if;
  if p ? 'hidden' and (jsonb_typeof(p -> 'hidden') <> 'array' or exists (select 1 from jsonb_array_elements(p -> 'hidden') h where jsonb_typeof(h) <> 'string' or h #>> '{}' <> all(v_keys) or h = p -> 'title')) then return 'hidden'; end if;
  if p ? 'links' then
    if jsonb_typeof(p -> 'links') <> 'array' or jsonb_array_length(p -> 'links') > 5 then return 'links'; end if;
    for l in select * from jsonb_array_elements(p -> 'links') loop
      if not engine.only_these(l, array['key', 'label', 'to'], array['many', 'required']) or jsonb_typeof(l -> 'key') <> 'string' or l ->> 'key' !~ '^[a-z][a-z0-9_]{0,39}$' or l ->> 'key' = any(v_keys || v_links) or not engine.form_label_ok(l -> 'label', 80) or jsonb_typeof(l -> 'to') <> 'string' or l ->> 'to' !~ '^[a-z][a-z0-9-]{0,39}$' or (l ? 'many' and jsonb_typeof(l -> 'many') <> 'boolean') or (l ? 'required' and jsonb_typeof(l -> 'required') <> 'boolean') then return 'links'; end if;
      v_links := v_links || (l ->> 'key');
    end loop;
  end if;
  return null;
end $$;
create function engine.page_link_ok(p jsonb) returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(jsonb_typeof(p) = 'object' and (select count(*) from jsonb_object_keys(p)) = 1 and case
    when p ? 'page' then jsonb_typeof(p -> 'page') = 'string' and p ->> 'page' ~ '^[a-z][a-z0-9-]{0,62}$'
    when p ? 'area' then p -> 'area' in ('"home"', '"account"', '"seller"', '"provider"')
    -- Only ordinary web addresses: nothing that runs, and no name or password hidden before the host.
    when p ? 'url' then jsonb_typeof(p -> 'url') = 'string' and char_length(p ->> 'url') <= 500 and p ->> 'url' ~ '^https://[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?(:[0-9]{1,5})?([/?#][^[:space:]"''<>\\]*)?$' end, false)
$$;
-- The first thing wrong with the parts of a page, or null. Columns hold parts, but never other columns.
create function engine.page_problem(p jsonb, p_inside boolean default false) returns text language plpgsql immutable set search_path = pg_catalog, engine as $$
declare b jsonb; x jsonb; v text; v_ok boolean; v_type text; v_ids jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) > (case when p_inside then 10 else 60 end) or (not p_inside and octet_length(p::text) > 300000) then return 'page'; end if;
  for b in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(b) <> 'object' or jsonb_typeof(b -> 'id') is distinct from 'string' or b ->> 'id' !~ '^[a-z0-9]{4,12}$' then return 'id'; end if;
    v := b ->> 'id'; v_type := case when jsonb_typeof(b -> 'type') = 'string' then b ->> 'type' end;
    if b ? 'show' and b -> 'show' not in ('"signed_in"', '"signed_out"') then return v; end if;
    v_ok := case v_type
      when 'heading' then engine.only_these(b, array['id', 'type', 'text', 'level'], array['show']) and engine.form_label_ok(b -> 'text', 160) and b -> 'level' in ('2', '3')
      when 'text' then engine.only_these(b, array['id', 'type', 'text'], array['show']) and engine.form_label_ok(b -> 'text', 5000)
      when 'notice' then engine.only_these(b, array['id', 'type', 'text', 'tone'], array['show']) and engine.form_label_ok(b -> 'text', 500) and b -> 'tone' in ('"info"', '"good"', '"warn"')
      when 'button' then engine.only_these(b, array['id', 'type', 'label', 'to'], array['show', 'strong']) and engine.form_label_ok(b -> 'label', 60) and engine.page_link_ok(b -> 'to') and jsonb_typeof(coalesce(b -> 'strong', 'true')) = 'boolean'
      when 'image' then engine.only_these(b, array['id', 'type', 'image', 'alt'], array['show']) and jsonb_typeof(b -> 'image') = 'string' and b ->> 'image' ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and engine.form_label_ok(b -> 'alt', 200)
      when 'faq' then engine.only_these(b, array['id', 'type', 'items'], array['show']) and jsonb_typeof(b -> 'items') = 'array' and jsonb_array_length(b -> 'items') between 1 and 20 and not exists (select 1 from jsonb_array_elements(b -> 'items') i where not (engine.only_these(i, array['q', 'a'], '{}') and engine.form_label_ok(i -> 'q', 200) and engine.form_label_ok(i -> 'a', 2000)))
      when 'facts' then engine.only_these(b, array['id', 'type', 'items'], array['show']) and jsonb_typeof(b -> 'items') = 'array' and jsonb_array_length(b -> 'items') between 1 and 6 and not exists (select 1 from jsonb_array_elements(b -> 'items') i where not (engine.only_these(i, array['value', 'label'], '{}') and engine.form_label_ok(i -> 'value', 30) and engine.form_label_ok(i -> 'label', 100)))
      when 'line' then engine.only_these(b, array['id', 'type'], array['show'])
      when 'goods' then engine.only_these(b, array['id', 'type', 'most'], array['show', 'category', 'words']) and engine.workflow_whole(b -> 'most', 1, 12) and (not b ? 'category' or (jsonb_typeof(b -> 'category') = 'array' and jsonb_array_length(b -> 'category') <= 6 and not exists (select 1 from jsonb_array_elements(b -> 'category') c where jsonb_typeof(c) <> 'string' or char_length(c #>> '{}') > 80))) and (not b ? 'words' or (jsonb_typeof(b -> 'words') = 'string' and char_length(b ->> 'words') <= 80))
      when 'records' then engine.only_these(b, array['id', 'type', 'collection', 'most'], array['show', 'search', 'sort', 'down']) and jsonb_typeof(b -> 'collection') = 'string' and b ->> 'collection' ~ '^[a-z][a-z0-9-]{0,39}$' and engine.workflow_whole(b -> 'most', 1, 24) and jsonb_typeof(coalesce(b -> 'search', 'true')) = 'boolean' and jsonb_typeof(coalesce(b -> 'down', 'true')) = 'boolean' and (not b ? 'sort' or (jsonb_typeof(b -> 'sort') = 'string' and b ->> 'sort' ~ '^[a-z][a-z0-9_]{0,39}$'))
      when 'entry' then engine.only_these(b, array['id', 'type', 'collection'], array['show']) and jsonb_typeof(b -> 'collection') = 'string' and b ->> 'collection' ~ '^[a-z][a-z0-9-]{0,39}$'
      when 'shop' then not p_inside and engine.only_these(b, array['id', 'type'], '{}')
      when 'columns' then not p_inside and engine.only_these(b, array['id', 'type', 'columns'], array['show']) and jsonb_typeof(b -> 'columns') = 'array' and jsonb_array_length(b -> 'columns') between 2 and 3
      else false end;
    if not coalesce(v_ok, false) then return v; end if;
    if v_type = 'columns' then for x in select * from jsonb_array_elements(b -> 'columns') loop v := engine.page_problem(x, true); if v is not null then return case when v = 'page' then b ->> 'id' else v end; end if; end loop; end if;
  end loop;
  if not p_inside then
    select jsonb_agg(i) into v_ids from (select e -> 'id' i from jsonb_array_elements(p) e union all select e -> 'id' from jsonb_array_elements(p) c, jsonb_array_elements(case when c ->> 'type' = 'columns' then c -> 'columns' else '[]' end) l, jsonb_array_elements(l) e) q;
    if (select count(*) <> count(distinct i) from jsonb_array_elements(coalesce(v_ids, '[]')) i) then return 'id'; end if;
    if (select count(*) from jsonb_array_elements(p) e where e ->> 'type' = 'shop') > 1 then return 'page'; end if;
  end if;
  return null;
end $$;
create function engine.page_parts(p jsonb) returns setof jsonb language sql immutable set search_path = pg_catalog as $$
  select e from jsonb_array_elements(p) e union all select e from jsonb_array_elements(p) c, jsonb_array_elements(case when c ->> 'type' = 'columns' then c -> 'columns' else '[]' end) l, jsonb_array_elements(l) e
$$;

-- ---------------------------------------------------------------- collections

create function engine.is_operator(p_installation uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$ select auth.uid() is not null and engine.can(auth.uid(), p_installation, 'engine.installation.manage') $$;
create function engine.among(p_installation uuid, p_who text) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select engine.is_operator(p_installation) or case p_who when 'everyone' then true when 'signed_in' then auth.uid() is not null
    when 'sellers' then auth.uid() is not null and exists (select 1 from engine.membership m join engine.participant_profile p using (membership_id) where m.installation_id = p_installation and m.status = 'active' and m.account_id = engine.actor_account(auth.uid())) else false end
$$;
create function engine.the_collection(p_installation uuid, p_key text) returns table (c engine.collection, d jsonb) language plpgsql stable set search_path = pg_catalog, engine as $$
begin
  return query select q, v.definition from engine.collection q join engine.collection_version v on v.collection_id = q.collection_id and v.version = q.live_version where q.installation_id = p_installation and q.key = p_key and q.active and engine.marketplace_live(p_installation);
  if not found then perform engine.fail('404', 'collection_not_found', p_key); end if;
end $$;
create function public.voiceup_engine_market_save_collection(p_installation_id uuid, p_key text, p_definition jsonb, p_expected_version integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare c engine.collection; v text; v_old jsonb; f jsonb;
begin
  perform engine.require_operator(p_installation_id); perform engine.require_trading(p_installation_id, 'listings');
  if p_key is null or p_key !~ '^[a-z][a-z0-9-]{0,39}$' then perform engine.fail('422', 'collection_invalid', 'key'); end if;
  v := engine.collection_problem(p_definition); if v is not null then perform engine.fail('422', 'collection_invalid', v); end if;
  perform 1 from engine.marketplace where installation_id = p_installation_id for update;
  select q ->> 'to' into v from jsonb_array_elements(coalesce(p_definition -> 'links', '[]')) q where q ->> 'to' <> p_key and not exists (select 1 from engine.collection o where o.installation_id = p_installation_id and o.key = q ->> 'to' and o.active) limit 1;
  if v is not null then perform engine.fail('422', 'collection_not_found', v); end if;
  select * into c from engine.collection where installation_id = p_installation_id and key = p_key;
  if coalesce(c.live_version, 0) is distinct from p_expected_version then perform engine.fail('409', 'collection_version_conflict', coalesce(c.live_version, 0)::text); end if;
  if c.collection_id is null then
    if (select count(*) from engine.collection where installation_id = p_installation_id) >= 50 then perform engine.fail('429', 'too_many_collections'); end if;
    insert into engine.collection (installation_id, key) values (p_installation_id, p_key) returning * into c;
  else
    -- A field keeps its kind while records use it, so old records always stay readable.
    select definition into v_old from engine.collection_version where collection_id = c.collection_id and version = c.live_version;
    for f in select * from jsonb_array_elements(p_definition -> 'fields') loop
      if exists (select 1 from engine.collection_version o, jsonb_array_elements(o.definition -> 'fields') q where o.collection_id = c.collection_id and q ->> 'key' = f ->> 'key' and q ->> 'type' <> f ->> 'type') and exists (select 1 from engine.collection_item i where i.collection_id = c.collection_id and i.answers ? (f ->> 'key')) then perform engine.fail('422', 'field_in_use', f ->> 'key'); end if;
    end loop;
    if v_old = p_definition and c.active then return jsonb_build_object('key', p_key, 'version', c.live_version); end if;
    update engine.collection set live_version = live_version + 1, active = true where collection_id = c.collection_id returning * into c;
  end if;
  insert into engine.collection_version (collection_id, version, definition, by_account) values (c.collection_id, c.live_version, p_definition, engine.actor_account(auth.uid()));
  return jsonb_build_object('key', p_key, 'version', c.live_version);
end $$;
create function public.voiceup_engine_market_collections(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('key', c.key, 'version', c.live_version, 'canAdd', auth.uid() is not null and engine.among(p_installation_id, v.definition ->> 'writers'), -- Whoever may write also needs the private questions; other readers do not even learn that they exist.
      'definition', case when engine.is_operator(p_installation_id) or (auth.uid() is not null and engine.among(p_installation_id, v.definition ->> 'writers')) then v.definition else v.definition || jsonb_build_object('hidden', '[]'::jsonb, 'fields', (select jsonb_agg(f) from jsonb_array_elements(v.definition -> 'fields') f where not coalesce(v.definition -> 'hidden', '[]') ? (f ->> 'key'))) end)
      || case when engine.is_operator(p_installation_id) then jsonb_build_object('waiting', (select count(*) from engine.collection_item i where i.collection_id = c.collection_id and i.status = 'waiting'), 'records', (select count(*) from engine.collection_item i where i.collection_id = c.collection_id)) else '{}' end order by c.created_at), '[]')
  from engine.collection c join engine.collection_version v on v.collection_id = c.collection_id and v.version = c.live_version
  where c.installation_id = p_installation_id and c.active and engine.marketplace_live(p_installation_id) and (engine.among(p_installation_id, v.definition ->> 'readers') or (auth.uid() is not null and engine.among(p_installation_id, v.definition ->> 'writers')))
$$;
create function engine.item_json(i engine.collection_item, d jsonb, p_operator boolean) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('itemId', i.item_id, 'title', i.title, 'status', i.status, 'revision', i.revision, 'at', i.created_at, 'mine', q.mine,
    -- Fields marked private reach only the owner and the person who wrote them.
    'answers', coalesce((select jsonb_object_agg(a.key, a.value) from jsonb_each(i.answers) a where exists (select 1 from jsonb_array_elements(d -> 'fields') f where f ->> 'key' = a.key) and (p_operator or q.mine or not coalesce(d -> 'hidden', '[]') ? a.key)), '{}'),
    'links', coalesce((select jsonb_object_agg(k, r) from (select l.key k, jsonb_agg(jsonb_build_object('itemId', t.item_id, 'title', t.title) order by l.place) r from engine.collection_link l join engine.collection_item t on t.item_id = l.to_item join engine.collection tc on tc.collection_id = t.collection_id join engine.collection_version tv on tv.collection_id = tc.collection_id and tv.version = tc.live_version
      where l.item_id = i.item_id and exists (select 1 from jsonb_array_elements(coalesce(d -> 'links', '[]')) x where x ->> 'key' = l.key) and (p_operator or (t.status = 'shown' and engine.among(tc.installation_id, tv.definition ->> 'readers'))) group by l.key) z), '{}'))
  from (select coalesce(auth.uid() is not null and i.account_id = engine.actor_account(auth.uid()), false) mine) q
$$;
create function public.voiceup_engine_market_records(p_installation_id uuid, p_key text, p_input jsonb) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare q record; v_op boolean := engine.is_operator(p_installation_id); v_me uuid := case when auth.uid() is not null then engine.actor_account(auth.uid()) end; v_words text; v_most integer; v_skip integer; v_sort jsonb; v_hidden jsonb; v_where jsonb; v_only_mine boolean; w record; f jsonb; v_rows jsonb; v_total integer;
begin
  select * into q from engine.the_collection(p_installation_id, p_key); perform engine.only_keys(coalesce(p_input, '{}'), array['words', 'where', 'sort', 'down', 'most', 'skip', 'mine', 'status', 'item']);
  v_only_mine := coalesce(p_input -> 'mine' = 'true', false); v_hidden := case when v_op then '[]' else coalesce(q.d -> 'hidden', '[]') end; v_where := coalesce(p_input -> 'where', '{}');
  if v_only_mine and v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if not v_only_mine and not engine.among(p_installation_id, q.d ->> 'readers') then perform engine.fail('404', 'collection_not_found', p_key); end if;
  begin v_most := coalesce((p_input ->> 'most')::integer, 24); v_skip := coalesce((p_input ->> 'skip')::integer, 0); exception when others then perform engine.fail('400', 'invalid_filter'); end;
  if v_most not between 1 and 50 or v_skip not between 0 and 10000 or char_length(coalesce(p_input ->> 'words', '')) > 80 or jsonb_typeof(v_where) <> 'object' then perform engine.fail('400', 'invalid_filter'); end if;
  if p_input ->> 'sort' is not null then select x into v_sort from jsonb_array_elements(q.d -> 'fields') x where x ->> 'key' = p_input ->> 'sort' and not v_hidden ? (x ->> 'key'); if v_sort is null then perform engine.fail('400', 'invalid_filter', 'sort'); end if; end if;
  -- Only visible fields may be asked about; otherwise a filter would give a private answer away.
  for w in select * from jsonb_each(v_where) loop
    select x into f from jsonb_array_elements(q.d -> 'fields') x where x ->> 'key' = w.key and not v_hidden ? w.key;
    if f is null or not (case when f ->> 'type' in ('number', 'date') then jsonb_typeof(w.value) = 'object' and not exists (select 1 from jsonb_each(w.value) e where e.key not in ('min', 'max') or jsonb_typeof(e.value) <> case f ->> 'type' when 'number' then 'number' else 'string' end) else jsonb_typeof(w.value) in ('string', 'boolean') end) then perform engine.fail('400', 'invalid_filter', w.key); end if;
  end loop;
  v_words := lower(btrim(coalesce(p_input ->> 'words', '')));
  with found_items as (select i from engine.collection_item i where i.collection_id = (q.c).collection_id and (p_input ->> 'item' is null or i.item_id::text = p_input ->> 'item')
      and case when v_only_mine then i.account_id = v_me when v_op then i.status = coalesce(p_input ->> 'status', i.status) else i.status = 'shown' end
      and (v_words = '' or exists (select 1 from jsonb_each_text(i.answers) a where not v_hidden ? a.key and position(v_words in lower(a.value)) > 0))
      and not exists (select 1 from jsonb_each(v_where) x join lateral (select g ->> 'type' type from jsonb_array_elements(q.d -> 'fields') g where g ->> 'key' = x.key) g on true
        where not coalesce(case g.type when 'number' then (i.answers -> x.key)::text::numeric between coalesce((x.value -> 'min')::text::numeric, -1e13) and coalesce((x.value -> 'max')::text::numeric, 1e13) when 'date' then i.answers ->> x.key between coalesce(x.value ->> 'min', '0000') and coalesce(x.value ->> 'max', '9999') when 'choices' then i.answers -> x.key @> x.value when 'text' then lower(i.answers ->> x.key) = lower(x.value #>> '{}') else i.answers -> x.key = x.value end, false))),
    page as (select i, row_number() over (order by case when v_sort ->> 'type' = 'number' and p_input -> 'down' is distinct from 'true' then ((i).answers -> (v_sort ->> 'key'))::text::numeric end nulls last, case when v_sort ->> 'type' = 'number' and p_input -> 'down' = 'true' then ((i).answers -> (v_sort ->> 'key'))::text::numeric end desc nulls last,
        case when v_sort is not null and v_sort ->> 'type' <> 'number' and p_input -> 'down' is distinct from 'true' then lower((i).answers ->> (v_sort ->> 'key')) end nulls last, case when v_sort is not null and v_sort ->> 'type' <> 'number' and p_input -> 'down' = 'true' then lower((i).answers ->> (v_sort ->> 'key')) end desc nulls last, (i).created_at desc, (i).item_id) n from found_items)
  select (select count(*) from found_items), coalesce(jsonb_agg(engine.item_json(i, q.d, v_op) order by n), '[]') into v_total, v_rows from page where n > v_skip and n <= v_skip + v_most;
  return jsonb_build_object('total', v_total, 'records', v_rows);
end $$;
create function public.voiceup_engine_market_save_record(p_installation_id uuid, p_key text, p_item_id uuid, p_answers jsonb, p_links jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare q record; i engine.collection_item; v_me uuid := engine.actor_account(auth.uid()); v_op boolean := engine.is_operator(p_installation_id); r jsonb; l jsonb; v_to uuid; n integer; v_status text; v_links jsonb := coalesce(p_links, '{}');
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into q from engine.the_collection(p_installation_id, p_key); perform engine.require_trading(p_installation_id, 'listings');
  if not engine.among(p_installation_id, q.d ->> 'writers') then perform engine.fail('403', 'may_not_add'); end if;
  r := engine.form_check(q.d -> 'fields', p_answers); if r ? 'problem' then perform engine.fail('422', 'answer_needed', r ->> 'problem'); end if; r := r -> 'answers';
  if jsonb_typeof(v_links) <> 'object' or exists (select 1 from jsonb_each(v_links) e where jsonb_typeof(e.value) <> 'array' or not exists (select 1 from jsonb_array_elements(coalesce(q.d -> 'links', '[]')) x where x ->> 'key' = e.key)) then perform engine.fail('422', 'link_invalid'); end if;
  v_status := case when coalesce(q.d -> 'review' = 'true', false) and not v_op then 'waiting' else 'shown' end;
  if p_item_id is null then
    -- A new record of a person: a daily limit keeps one account from filling a marketplace.
    perform pg_advisory_xact_lock(hashtextextended('collection:' || v_me, 0));
    if not v_op and (select count(*) from engine.collection_item where account_id = v_me and created_at > now() - interval '1 day') >= 100 then perform engine.fail('429', 'too_many_records'); end if;
    insert into engine.collection_item (collection_id, account_id, title, answers, version, status) values ((q.c).collection_id, v_me, r ->> (q.d ->> 'title'), r, (q.c).live_version, v_status) returning * into i;
  else
    select * into i from engine.collection_item where item_id = p_item_id and collection_id = (q.c).collection_id and (account_id = v_me or v_op) for update;
    if not found then perform engine.fail('404', 'record_not_found'); end if; if i.revision is distinct from p_expected_revision then perform engine.fail('409', 'record_revision_conflict', i.revision::text); end if;
    update engine.collection_item set title = r ->> (q.d ->> 'title'), answers = r, version = (q.c).live_version, status = case when v_op then status else v_status end, revision = revision + 1, updated_at = now() where item_id = p_item_id returning * into i;
    delete from engine.collection_link where item_id = p_item_id;
  end if;
  for l in select * from jsonb_array_elements(coalesce(q.d -> 'links', '[]')) loop
    n := 0;
    for v_to in select distinct on (o) case when e ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then e::uuid end from jsonb_array_elements_text(coalesce(v_links -> (l ->> 'key'), '[]')) with ordinality x(e, o) order by o loop
      n := n + 1;
      if n > (case when l -> 'many' = 'true' then 50 else 1 end) or v_to is null or not exists (select 1 from engine.collection_item t join engine.collection tc using (collection_id) join engine.collection_version tv on tv.collection_id = tc.collection_id and tv.version = tc.live_version where t.item_id = v_to and tc.installation_id = p_installation_id and tc.key = l ->> 'to' and (v_op or t.account_id = v_me or (t.status = 'shown' and engine.among(p_installation_id, tv.definition ->> 'readers')))) then perform engine.fail('422', 'link_invalid', l ->> 'key'); end if;
      insert into engine.collection_link (item_id, key, place, to_item) values (i.item_id, l ->> 'key', n, v_to) on conflict do nothing;
    end loop;
    if n = 0 and l -> 'required' = 'true' then perform engine.fail('422', 'answer_needed', l ->> 'key'); end if;
  end loop;
  if v_status = 'waiting' and i.status = 'waiting' then perform engine.tell_operators(p_installation_id, 'record_waiting', i.item_id, i.title); end if;
  return engine.item_json(i, q.d, v_op);
end $$;
create function public.voiceup_engine_market_record_step(p_item_id uuid, p_step text, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare i engine.collection_item; c engine.collection; v_op boolean;
begin
  select * into i from engine.collection_item where item_id = p_item_id for update; select * into c from engine.collection where collection_id = i.collection_id; v_op := engine.is_operator(c.installation_id);
  if i.item_id is null or auth.uid() is null or not (v_op or (p_step = 'remove' and i.account_id = engine.actor_account(auth.uid()))) then perform engine.fail('404', 'record_not_found'); end if;
  if i.revision is distinct from p_expected_revision then perform engine.fail('409', 'record_revision_conflict', i.revision::text); end if;
  if p_step = 'remove' then
    if exists (select 1 from engine.collection_link where to_item = p_item_id and item_id <> p_item_id) then perform engine.fail('422', 'record_in_use'); end if;
    delete from engine.collection_item where item_id = p_item_id; return jsonb_build_object('removed', true);
  elsif p_step in ('shown', 'hidden') then
    update engine.collection_item set status = p_step, revision = revision + 1 where item_id = p_item_id returning * into i;
    if i.account_id is not null then perform engine.tell(i.account_id, c.installation_id, 'record_' || p_step, p_item_id, i.title); end if;
  else perform engine.fail('400', 'invalid_step'); end if;
  return jsonb_build_object('status', i.status, 'revision', i.revision);
end $$;

-- ---------------------------------------------------------------- pages

create function engine.my_page(p_page uuid, p_expected_revision integer) returns engine.site_page language plpgsql set search_path = pg_catalog, engine as $$
declare s engine.site_page;
begin
  select * into s from engine.site_page where page_id = p_page for update;
  if not found or not engine.is_operator(s.installation_id) then perform engine.fail('404', 'page_not_found'); end if;
  if s.revision is distinct from p_expected_revision then perform engine.fail('409', 'page_revision_conflict', s.revision::text); end if;
  return s;
end $$;
-- A draft may be unfinished, but never contain anything a page cannot hold.
create function public.voiceup_engine_market_save_page(p_installation_id uuid, p_page_id uuid, p_slug text, p_draft jsonb, p_menu_place integer, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.site_page; v text;
begin
  if p_page_id is null then perform engine.require_operator(p_installation_id); else s := engine.my_page(p_page_id, p_expected_revision); if s.installation_id is distinct from p_installation_id then perform engine.fail('404', 'page_not_found'); end if; end if;
  perform engine.require_trading(p_installation_id, 'listings');
  if not engine.only_these(p_draft, array['title', 'for', 'parts'], array['about']) or not engine.form_label_ok(p_draft -> 'title', 120) or (p_draft ? 'about' and not engine.form_label_ok(p_draft -> 'about', 300)) or p_draft -> 'for' not in ('"everyone"', '"signed_in"', '"sellers"', '"owner"') then perform engine.fail('422', 'page_invalid', 'title'); end if;
  v := engine.page_problem(p_draft -> 'parts'); if v is not null then perform engine.fail('422', 'page_invalid', v); end if;
  begin
    if p_page_id is null then
      if (select count(*) from engine.site_page where installation_id = p_installation_id) >= 100 then perform engine.fail('429', 'too_many_pages'); end if;
      insert into engine.site_page (installation_id, slug, draft, menu_place) values (p_installation_id, p_slug, p_draft, p_menu_place) returning * into s;
    else
      if s.live_version is not null and s.slug is distinct from p_slug then perform engine.fail('422', 'page_is_live'); end if;
      update engine.site_page set slug = p_slug, draft = p_draft, menu_place = p_menu_place, revision = revision + 1, updated_at = now() where page_id = p_page_id returning * into s;
    end if;
  exception when unique_violation then perform engine.fail('409', 'address_taken'); when check_violation or not_null_violation then perform engine.fail('422', 'page_invalid', 'address'); end;
  return jsonb_build_object('pageId', s.page_id, 'revision', s.revision);
end $$;
create function public.voiceup_engine_market_publish_page(p_page_id uuid, p_live boolean, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.site_page := engine.my_page(p_page_id, p_expected_revision); b jsonb; v text; n integer;
begin
  perform engine.require_trading(s.installation_id, 'listings');
  if not p_live then update engine.site_page set live_version = null, revision = revision + 1 where page_id = p_page_id returning * into s; return jsonb_build_object('revision', s.revision, 'version', null); end if;
  if jsonb_array_length(s.draft -> 'parts') = 0 then perform engine.fail('422', 'page_empty'); end if;
  -- The home page is where people come to buy, so it always holds the shop and is open to all.
  if s.slug = 'home' and (s.draft ->> 'for' <> 'everyone' or not exists (select 1 from jsonb_array_elements(s.draft -> 'parts') e where e ->> 'type' = 'shop')) then perform engine.fail('422', 'home_needs_shop'); end if;
  for b in select * from engine.page_parts(s.draft -> 'parts') loop
    v := case when b ->> 'type' in ('records', 'entry') and not exists (select 1 from engine.collection c where c.installation_id = s.installation_id and c.key = b ->> 'collection' and c.active) then b ->> 'collection'
      when b ->> 'type' = 'image' and not exists (select 1 from engine.site_image m where m.installation_id = s.installation_id and m.image_id::text = b ->> 'image') then 'image'
      when b ->> 'type' = 'button' and b -> 'to' ? 'page' and b -> 'to' ->> 'page' <> s.slug and not exists (select 1 from engine.site_page o where o.installation_id = s.installation_id and o.slug = b -> 'to' ->> 'page' and o.live_version is not null) then b -> 'to' ->> 'page' end;
    if v is not null then perform engine.fail('422', 'part_points_nowhere', b ->> 'id' || ':' || v); end if;
  end loop;
  select coalesce(max(version), 0) + 1 into n from engine.site_page_version where page_id = p_page_id;
  insert into engine.site_page_version (page_id, version, content, by_account) values (p_page_id, n, s.draft, engine.actor_account(auth.uid()));
  update engine.site_page set live_version = n, revision = revision + 1 where page_id = p_page_id returning * into s; return jsonb_build_object('revision', s.revision, 'version', n);
end $$;
create function public.voiceup_engine_market_pages(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id);
  return jsonb_build_object('pages', coalesce((select jsonb_agg(jsonb_build_object('pageId', s.page_id, 'slug', s.slug, 'draft', s.draft, 'revision', s.revision, 'live', s.live_version, 'menuPlace', s.menu_place, 'changed', s.live_version is null or s.draft is distinct from (select content from engine.site_page_version v where v.page_id = s.page_id and v.version = s.live_version),
      'versions', coalesce((select jsonb_agg(jsonb_build_object('version', v.version, 'at', v.at) order by v.version desc) from engine.site_page_version v where v.page_id = s.page_id), '[]')) order by s.slug <> 'home', s.menu_place nulls last, s.slug) from engine.site_page s where s.installation_id = p_installation_id), '[]'),
    'images', coalesce((select jsonb_agg(jsonb_build_object('imageId', image_id, 'name', name, 'size', size) order by added_at desc) from engine.site_image where installation_id = p_installation_id), '[]'));
end $$;
create function public.voiceup_engine_market_page_version(p_page_id uuid, p_version integer) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v jsonb;
begin
  select o.content into v from engine.site_page_version o join engine.site_page s using (page_id) where o.page_id = p_page_id and o.version = p_version and engine.is_operator(s.installation_id);
  if v is null then perform engine.fail('404', 'page_not_found'); end if; return v;
end $$;
-- What a visitor gets: the menu, and one page if it is theirs to read.
create function public.voiceup_engine_market_site(p_installation_id uuid, p_slug text) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  with live as (select s.slug, s.menu_place, v.content, v.version from engine.site_page s join engine.site_page_version v on v.page_id = s.page_id and v.version = s.live_version where s.installation_id = p_installation_id and engine.marketplace_live(p_installation_id) and engine.among(p_installation_id, v.content ->> 'for'))
  select jsonb_build_object('menu', coalesce((select jsonb_agg(jsonb_build_object('slug', slug, 'title', content -> 'title') order by menu_place, slug) from live where menu_place is not null and slug <> 'home'), '[]'), 'signedIn', auth.uid() is not null,
    'page', (select content || jsonb_build_object('slug', slug, 'version', version) from live where slug = p_slug))
$$;
create function public.voiceup_engine_market_add_image(p_installation_id uuid, p_name text, p_mime text, p_content text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v bytea; v_id uuid;
begin
  perform engine.require_operator(p_installation_id); perform engine.require_trading(p_installation_id, 'listings');
  if length(coalesce(p_content, '')) > 720000 then perform engine.fail('413', 'image_too_large'); end if;
  begin v := decode(p_content, 'base64'); exception when others then perform engine.fail('400', 'invalid_image'); end;
  if not coalesce(case p_mime when 'image/png' then substr(v, 1, 8) = '\x89504e470d0a1a0a'::bytea when 'image/jpeg' then substr(v, 1, 3) = '\xffd8ff'::bytea when 'image/webp' then substr(v, 1, 4) = 'RIFF'::bytea and substr(v, 9, 4) = 'WEBP'::bytea end, false) then perform engine.fail('400', 'invalid_image'); end if;
  if (select count(*) from engine.site_image where installation_id = p_installation_id) >= 200 then perform engine.fail('429', 'too_many_images'); end if;
  begin insert into engine.site_image (installation_id, name, mime, size, sha256, content) values (p_installation_id, btrim(p_name), p_mime, length(v), encode(sha256(v), 'hex'), v) on conflict (installation_id, sha256) do update set name = excluded.name returning image_id into v_id;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_image'); end;
  return jsonb_build_object('imageId', v_id);
end $$;
create function public.voiceup_engine_market_image(p_image_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select jsonb_build_object('mime', mime, 'content', encode(content, 'base64')) from engine.site_image where image_id = p_image_id and engine.marketplace_live(installation_id)
$$;
create function public.voiceup_engine_market_remove_image(p_image_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare m engine.site_image;
begin
  select * into m from engine.site_image where image_id = p_image_id; if not found or not engine.is_operator(m.installation_id) then perform engine.fail('404', 'image_not_found'); end if;
  if exists (select 1 from engine.site_page s left join engine.site_page_version v on v.page_id = s.page_id and v.version = s.live_version, engine.page_parts((s.draft -> 'parts') || coalesce(v.content -> 'parts', '[]')) b where s.installation_id = m.installation_id and b ->> 'image' = p_image_id::text) then perform engine.fail('422', 'image_in_use'); end if;
  delete from engine.site_image where image_id = p_image_id; return jsonb_build_object('removed', true);
end $$;

create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks', 'forms', 'listingAnswers', 'products', 'manufacturers', 'offers', 'synonyms', 'rentals', 'memberPlans', 'collections', 'records', 'pages', 'pageImages']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules', 'listingAnswers', 'quotationHistory', 'agreements', 'warehouses', 'stockLots', 'stockLedger', 'offers', 'digitalGoods', 'digitalKeys', 'rentals', 'memberPlans', 'planMembers']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved', 'requestAnswers', 'teams', 'teamBudgets', 'teamRequests', 'teamAgreements', 'purchaseOrders', 'savedSearches', 'rentals', 'memberships', 'repeatOrders', 'records']
    when 'business' then array['business', 'categories', 'team', 'plans', 'marketplaces', 'licences', 'subscriptions', 'events'] end
$$;
create or replace function engine.export_extra(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select '(select membership_id from engine.membership where installation_id = $1 and account_id = $2)' mine, '(select m.team_id from engine.buying_member m join engine.buying_team t using (team_id) where t.installation_id = $1 and m.account_id = $2 and m.active and m.role = ''admin'')' teams)
  select case p_section
    when 'forms' then 'select v.form_id::text || lpad(v.version::text, 6, ''0''), engine.camel(to_jsonb(v) - ''created_by'') || jsonb_build_object(''entity'', f.entity, ''category'', f.category, ''live'', f.live_version = v.version) from engine.field_form_version v join engine.field_form f using (form_id) where f.installation_id = $1'
    when 'listingAnswers' then 'select a.subject_id::text, jsonb_build_object(''listingId'', a.subject_id, ''answers'', a.answers) from engine.field_answer a join engine.listing l on l.listing_id = a.subject_id where a.installation_id = $1' || case p_scope when 'seller' then ' and l.membership_id in ' || s.mine else '' end
    when 'warehouses' then 'select w.warehouse_id::text, engine.camel(to_jsonb(w)) from engine.warehouse w where w.membership_id in ' || s.mine
    when 'stockLots' then 'select b.lot_id::text, engine.camel(to_jsonb(b)) from engine.stock_lot b join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'stockLedger' then 'select lpad(n.entry_id::text, 20, ''0''), engine.camel(to_jsonb(n) - ''actor'' - ''source_key'') from engine.stock_entry n join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'products' then 'select p.product_id::text, engine.camel(to_jsonb(p) - ''proposed_by'') || jsonb_build_object(''brand'', (select name from engine.brand b where b.brand_id = p.brand_id)) from engine.product p where p.installation_id = $1'
    when 'manufacturers' then 'select m.manufacturer_id::text, engine.camel(to_jsonb(m)) || jsonb_build_object(''brands'', coalesce((select jsonb_agg(b.name order by b.name) from engine.brand b where b.manufacturer_id = m.manufacturer_id), ''[]'')) from engine.manufacturer m where m.installation_id = $1'
    when 'offers' then 'select o.listing_id::text, engine.camel(to_jsonb(o)) from engine.product_offer o join engine.listing l using (listing_id) where l.installation_id = $1' || case p_scope when 'seller' then ' and l.membership_id in ' || s.mine else '' end
    when 'synonyms' then 'select y.synonym_id::text, engine.camel(to_jsonb(y)) from engine.search_synonym y where y.installation_id = $1'
    when 'collections' then 'select c.key || lpad(v.version::text, 6, ''0''), jsonb_build_object(''key'', c.key, ''version'', v.version, ''live'', v.version = c.live_version, ''definition'', v.definition, ''at'', v.at) from engine.collection_version v join engine.collection c using (collection_id) where c.installation_id = $1'
    when 'records' then 'select i.item_id::text, jsonb_build_object(''itemId'', i.item_id, ''collection'', c.key, ''answers'', i.answers, ''status'', i.status, ''at'', i.created_at, ''links'', coalesce((select jsonb_agg(jsonb_build_object(''key'', l.key, ''to'', l.to_item) order by l.key, l.place) from engine.collection_link l where l.item_id = i.item_id), ''[]'')) from engine.collection_item i join engine.collection c using (collection_id) where c.installation_id = $1' || case p_scope when 'buyer' then ' and i.account_id = $2' else '' end
    when 'pages' then 'select s.page_id::text, jsonb_build_object(''slug'', s.slug, ''menuPlace'', s.menu_place, ''live'', s.live_version is not null, ''draft'', s.draft, ''content'', (select v.content from engine.site_page_version v where v.page_id = s.page_id and v.version = s.live_version)) from engine.site_page s where s.installation_id = $1'
    when 'pageImages' then 'select m.image_id::text, jsonb_build_object(''imageId'', m.image_id, ''name'', m.name, ''mime'', m.mime, ''sha256'', m.sha256, ''content'', encode(m.content, ''base64'')) from engine.site_image m where m.installation_id = $1'
    when 'digitalGoods' then 'select d.listing_id::text, engine.camel(to_jsonb(d)) || jsonb_build_object(''files'', coalesce((select jsonb_agg(jsonb_build_object(''name'', f.name, ''mime'', f.mime, ''size'', f.size, ''sha256'', f.sha256, ''content'', encode(f.content, ''base64'')) order by f.name) from engine.digital_file f where f.listing_id = d.listing_id), ''[]'')) from engine.digital_item d join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'digitalKeys' then 'select k.key_id::text, engine.camel(to_jsonb(k)) from engine.digital_key k join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'rentals' then 'select h.order_id::text, engine.camel(to_jsonb(h)) from engine.rental h join engine.trade_order o using (order_id) where o.installation_id = $1' || case p_scope when 'seller' then ' and o.membership_id in ' || s.mine when 'buyer' then ' and o.buyer_account = $2' else '' end
    when 'memberPlans' then 'select p.plan_id::text, engine.camel(to_jsonb(p)) from engine.member_plan p where p.installation_id = $1' || case p_scope when 'seller' then ' and p.membership_id in ' || s.mine else '' end
    when 'planMembers' then 'select m.member_id::text, engine.camel(to_jsonb(m) - ''account_id'') || jsonb_build_object(''buyer'', engine.export_label($5, m.account_id)) from engine.member m join engine.member_plan p using (plan_id) where p.membership_id in ' || s.mine
    when 'memberships' then 'select m.member_id::text, engine.camel(to_jsonb(m) - ''account_id'') || jsonb_build_object(''plan'', p.name) from engine.member m join engine.member_plan p using (plan_id) where p.installation_id = $1 and m.account_id = $2'
    when 'repeatOrders' then 'select r.repeat_id::text, engine.camel(to_jsonb(r) - ''account_id'') from engine.repeat_order r where r.installation_id = $1 and r.account_id = $2'
    when 'savedSearches' then 'select v.saved_id::text, engine.camel(to_jsonb(v) - ''account_id'') from engine.saved_search v where v.installation_id = $1 and v.account_id = $2'
    when 'requestAnswers' then 'select a.subject_id::text, jsonb_build_object(''requirementId'', a.subject_id, ''answers'', a.answers) from engine.field_answer a join engine.buyer_requirement r on r.requirement_id = a.subject_id where a.installation_id = $1 and r.buyer_account = $2'
    when 'quotationHistory' then 'select lpad(h.entry_id::text, 20, ''0''), engine.camel(to_jsonb(h)) from engine.quotation_history h join engine.quotation q using (quotation_id) where q.membership_id in ' || s.mine
    when 'agreements' then 'select a.agreement_id::text, engine.agreement_json(a) from engine.supply_agreement a where a.membership_id in ' || s.mine
    when 'teams' then 'select t.team_id::text, engine.camel(to_jsonb(t) - ''created_by'') from engine.buying_team t where t.team_id in ' || s.teams
    when 'teamBudgets' then 'select b.budget_id::text, engine.camel(to_jsonb(b)) from engine.buying_budget b where b.team_id in ' || s.teams
    when 'teamRequests' then 'select x.requisition_id::text, engine.camel(to_jsonb(x) - ''requester'' - ''creation_key'') || jsonb_build_object(''history'', (select jsonb_agg(jsonb_build_object(''action'', e.action, ''amountMinor'', e.amount_minor, ''note'', e.note, ''at'', e.at) order by e.event_id) from engine.requisition_event e where e.requisition_id = x.requisition_id)) from engine.requisition x where x.team_id in ' || s.teams
    when 'teamAgreements' then 'select a.agreement_id::text, engine.agreement_json(a) from engine.supply_agreement a where a.team_id in ' || s.teams
    when 'purchaseOrders' then 'select p.order_id::text, p.document || jsonb_build_object(''orderId'', p.order_id) from engine.purchase_order p where p.team_id in ' || s.teams end from s
$$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_collection', 'voiceup_engine_market_collections', 'voiceup_engine_market_records', 'voiceup_engine_market_save_record', 'voiceup_engine_market_record_step', 'voiceup_engine_market_save_page', 'voiceup_engine_market_publish_page', 'voiceup_engine_market_pages', 'voiceup_engine_market_page_version', 'voiceup_engine_market_site', 'voiceup_engine_market_add_image', 'voiceup_engine_market_image', 'voiceup_engine_market_remove_image'])) or (n.nspname = 'engine' and p.proname in ('only_these', 'collection_problem', 'page_link_ok', 'page_problem', 'page_parts', 'is_operator', 'among', 'the_collection', 'item_json', 'my_page', 'export_sections', 'export_extra')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_collections', 'voiceup_engine_market_records', 'voiceup_engine_market_site', 'voiceup_engine_market_image') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
