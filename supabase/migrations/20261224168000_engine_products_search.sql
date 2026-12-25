-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): one record per product with its manufacturer and brand, many sellers' offers of
-- it, and a better search: spelling help, words that mean the same, filters by the marketplace's own questions, counts beside each filter,
-- suggestions, popular and related goods, saved searches, and a report of what people looked for and did not find. Extends 20261224167000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
--
-- It also replaces voiceup_engine_market_browse. The earlier version asked every listing separately whether its seller may sell it, which took
-- 13 seconds with 20,000 listings; now that is asked once for each seller, area and category. All earlier filters and refusals are kept.
-- Searches are counted by their words and day only, never by person.
begin;

create table engine.manufacturer (
  manufacturer_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  country text check (country ~ '^[A-Z]{2}$'),
  website text check (website ~ '^https://[^\s<>"]+$' and length(website) <= 300),
  note text not null default '' check (char_length(note) <= 1000),
  verified_at timestamptz,
  revision integer not null default 1
);
create unique index manufacturer_name_idx on engine.manufacturer (installation_id, lower(name));
create table engine.brand (
  brand_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  manufacturer_id uuid references engine.manufacturer(manufacturer_id) on delete restrict
);
create unique index brand_name_idx on engine.brand (installation_id, lower(name));
create table engine.product (
  product_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  description text not null default '' check (char_length(description) <= 4000),
  category text[] not null check (cardinality(category) between 1 and 6),
  brand_id uuid references engine.brand(brand_id) on delete restrict,
  model text not null default '' check (char_length(model) <= 80),
  code text check (code ~ '^\d{8,14}$'),
  facts jsonb not null default '[]' check (jsonb_typeof(facts) = 'array'),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'refused', 'retired', 'merged')),
  merged_into uuid references engine.product(product_id) on delete restrict,
  note text, proposed_by uuid not null, revision integer not null default 1,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check ((status = 'merged') = (merged_into is not null))
);
create unique index product_code_idx on engine.product (installation_id, code) where code is not null and status in ('proposed', 'approved');
create index product_place_idx on engine.product (installation_id, status, lower(title));
create table engine.product_offer (
  listing_id uuid primary key references engine.listing(listing_id) on delete restrict,
  product_id uuid not null references engine.product(product_id) on delete restrict,
  condition text not null default 'new' check (condition in ('new', 'used', 'refurbished'))
);
create index product_offer_product_idx on engine.product_offer (product_id);
create table engine.search_term (
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  term text not null check (char_length(term) between 3 and 30),
  keys text[] not null, uses integer not null default 1,
  primary key (installation_id, term)
);
create index search_term_keys_idx on engine.search_term using gin (keys);
create table engine.search_synonym (
  synonym_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  words text[] not null check (cardinality(words) between 2 and 12)
);
create table engine.search_count (
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  day date not null default current_date, words text not null check (char_length(words) <= 100),
  times integer not null default 1, found integer not null,
  primary key (installation_id, day, words)
);
create table engine.saved_search (
  saved_id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  filter jsonb not null, seen_at timestamptz not null default now(), created_at timestamptz not null default now()
);
create index saved_search_account_idx on engine.saved_search (account_id, installation_id);
create index listing_place_idx on engine.listing (installation_id, membership_id) where status = 'published';
do $$ declare t text; r text; begin
  foreach t in array array['manufacturer', 'brand', 'product', 'product_offer', 'search_term', 'search_synonym', 'search_count', 'saved_search'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------- words

create function engine.search_words(p_text text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select coalesce(array_agg(w order by n), '{}') from (select w, min(n) n from regexp_split_to_table(lower(btrim(left(coalesce(p_text, ''), 200))), '[\s,;:!?()"“”/|]+') with ordinality x(w, n) where w <> '' group by w order by min(n) limit 8) q
$$;
-- A word and what is left of it when one letter is taken away. Two words that share one of these differ by a slip of one letter.
create function engine.near_keys(p_word text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select array_agg(distinct k) from (select p_word k union all select left(p_word, i - 1) || substr(p_word, i + 1) from generate_series(1, char_length(p_word)) i) q
$$;
create function engine.learn_words() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if new.status = 'published' and (tg_op = 'INSERT' or old.status <> 'published') then
    insert into engine.search_term (installation_id, term, keys) select new.installation_id, w, engine.near_keys(w) from unnest(engine.search_words(new.title)) w where char_length(w) between 3 and 30 order by w
    on conflict (installation_id, term) do update set uses = engine.search_term.uses + 1;
  end if;
  return null;
end $$;
create trigger listing_words_learned after insert or update of status on engine.listing for each row execute function engine.learn_words();
insert into engine.search_term (installation_id, term, keys, uses) select l.installation_id, w, engine.near_keys(w), count(*) from engine.listing l, unnest(engine.search_words(l.title)) w where l.status = 'published' and char_length(w) between 3 and 30 group by 1, 2;

-- For each word asked: the word itself and those that mean the same here. With p_correct, an unknown word also stands for the nearest known ones.
create function engine.search_groups(p_installation uuid, p_text text, p_correct boolean) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg((select jsonb_agg(distinct a) from (
      select w a union all select y from engine.search_synonym s, unnest(s.words) y where s.installation_id = p_installation and w = any(s.words)
      union all select t.term from (select term from engine.search_term t where p_correct and char_length(w) > 3 and t.installation_id = p_installation and t.keys && engine.near_keys(w) and abs(char_length(t.term) - char_length(w)) <= 1 order by uses desc, term limit 3) t) q) order by n), '[]')
  from unnest(engine.search_words(p_text)) with ordinality x(w, n)
$$;
create function engine.browse_place(p_slug text) returns uuid language plpgsql stable set search_path = pg_catalog, engine as $$
declare v uuid;
begin
  select i.installation_id into v from engine.installation i join engine.marketplace m using (installation_id) where i.slug = lower(p_slug) and i.status = 'active';
  if v is null then perform engine.fail('404', 'marketplace_not_found'); end if;
  if not engine.marketplace_live(v) then perform engine.fail('503', 'installation_unavailable'); end if;
  return v;
end $$;

-- Every published listing that a filter lets through, with how well it answers the words. Everything that lists goods goes through here.
create function engine.find_listings(p_installation uuid, p_filter jsonb, p_groups jsonb) returns table (listing_id uuid, score integer, rating numeric, reviews bigint) language plpgsql stable set search_path = pg_catalog, engine as $$
declare v_category text[]; v_territory text[]; v_min bigint; v_max bigint; v_rating numeric; v_fields jsonb := coalesce(p_filter -> 'fields', '{}');
begin
  perform engine.only_keys(p_filter, array['q', 'category', 'territory', 'kind', 'minPriceMinor', 'maxPriceMinor', 'sort', 'offset', 'minRating', 'available', 'verified', 'seller', 'brand', 'product', 'condition', 'fields', 'since', 'exact']);
  v_category := case when p_filter ? 'category' then engine.text_path(p_filter -> 'category') else '{}' end;
  v_territory := case when p_filter ? 'territory' then engine.text_path(p_filter -> 'territory') end;
  if jsonb_typeof(v_fields) <> 'object' or (select count(*) from jsonb_object_keys(v_fields)) > 10 then perform engine.fail('400', 'invalid_filter'); end if;
  begin v_min := (p_filter ->> 'minPriceMinor')::bigint; v_max := (p_filter ->> 'maxPriceMinor')::bigint; v_rating := (p_filter ->> 'minRating')::numeric; perform (p_filter ->> 'offset')::integer, (p_filter ->> 'since')::timestamptz, (p_filter ->> 'product')::uuid,
    (select count(*) from jsonb_each(v_fields) f where jsonb_typeof(f.value) = 'object' and ((f.value ->> 'min')::numeric > 0 or (f.value ->> 'max')::numeric > 0));
  exception when invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_filter'); end;
  if not engine.marketplace_feature(p_installation, 'listings') then return; end if;
  return query
  -- Two steps on purpose: in one, the planner asks for every listing again whether its seller may sell it.
  with kinds as materialized (select distinct l.membership_id, l.territory, l.category from engine.listing l where l.installation_id = p_installation and l.status = 'published'),
    place as materialized (select x.membership_id, x.territory, x.category from kinds x
      where engine.covers(v_category, x.category) and (v_territory is null or engine.covers(x.territory, v_territory)) and engine.participant_covers(p_installation, x.membership_id, x.territory, x.category)),
    stars as materialized (select v.listing_id, round(avg(v.rating), 1) rating, count(*) n from engine.review v join engine.listing l using (listing_id) where l.installation_id = p_installation and v.status = 'published' group by v.listing_id)
  select l.listing_id, case when p_groups = '[]' then 0 else (select sum(case when exists (select 1 from jsonb_array_elements_text(g) w where lower(l.title) like replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%') then 4 when exists (select 1 from jsonb_array_elements_text(g) w where position(w in lower(l.title)) > 0) then 3 when exists (select 1 from jsonb_array_elements_text(g) w where position(w in lower(coalesce(b.name, '') || ' ' || coalesce(q.model, '') || ' ' || coalesce(q.code, ''))) > 0) then 3 else 1 end)::integer from jsonb_array_elements(p_groups) g) end, r.rating, coalesce(r.n, 0)
  from engine.listing l join place c on c.membership_id = l.membership_id and c.territory = l.territory and c.category = l.category join engine.participant_profile p on p.membership_id = l.membership_id join engine.membership m on m.membership_id = l.membership_id
    left join stars r on r.listing_id = l.listing_id left join engine.product_offer o on o.listing_id = l.listing_id left join engine.product q on q.product_id = o.product_id and q.status = 'approved' left join engine.brand b on b.brand_id = q.brand_id
  where l.installation_id = p_installation and l.status = 'published' and m.status = 'active' and (p_filter ->> 'kind' is null or l.kind = p_filter ->> 'kind')
    and (v_min is null or l.price_minor >= v_min) and (v_max is null or l.price_minor <= v_max) and (v_rating is null or r.rating >= v_rating)
    and (p_filter ->> 'available' is distinct from 'true' or l.stock is null or l.stock > 0) and (p_filter ->> 'verified' is distinct from 'true' or p.verified_at is not null)
    and (p_filter ->> 'seller' is null or p.display_name = p_filter ->> 'seller') and (p_filter ->> 'brand' is null or lower(b.name) = lower(p_filter ->> 'brand')) and (p_filter ->> 'product' is null or o.product_id = (p_filter ->> 'product')::uuid)
    and (p_filter ->> 'condition' is null or coalesce(o.condition, 'new') = p_filter ->> 'condition') and (p_filter ->> 'since' is null or l.updated_at > (p_filter ->> 'since')::timestamptz)
    and not exists (select 1 from jsonb_array_elements(p_groups) g where not exists (select 1 from jsonb_array_elements_text(g) w where position(w in lower(l.title || ' ' || l.description || ' ' || p.display_name || ' ' || coalesce(b.name, '') || ' ' || coalesce(q.model, '') || ' ' || coalesce(q.code, ''))) > 0))
    and (v_fields = '{}' or not exists (select 1 from jsonb_each(v_fields) f where not coalesce((select case jsonb_typeof(f.value)
        when 'array' then exists (select 1 from jsonb_array_elements(f.value) z where z = a.answers -> f.key or (jsonb_typeof(a.answers -> f.key) = 'array' and a.answers -> f.key @> z))
        when 'boolean' then a.answers -> f.key = f.value
        when 'object' then jsonb_typeof(a.answers -> f.key) = 'number' and (a.answers ->> f.key)::numeric between coalesce((f.value ->> 'min')::numeric, -1e15) and coalesce((f.value ->> 'max')::numeric, 1e15) end
      from engine.field_answer a where a.subject_id = l.listing_id), false)));
end $$;

create or replace function public.voiceup_engine_market_browse(p_slug text, p_filter jsonb default '{}') returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, engine as $$
declare v_inst uuid := engine.browse_place(p_slug); v_rows jsonb; v_total bigint; v_offset integer; v_groups jsonb; v_words text[]; v_near jsonb; v_corrected jsonb; v_sort text; v_ids uuid[];
begin
  -- Refusals of the parts live in browse_place (marketplace_not_found, installation_unavailable, marketplace_live) and find_listings (invalid_filter).
  begin v_offset := least(greatest(coalesce((p_filter ->> 'offset')::integer, 0), 0), 10000); exception when invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_filter'); end;
  v_words := engine.search_words(p_filter ->> 'q'); v_groups := engine.search_groups(v_inst, p_filter ->> 'q', false); v_sort := coalesce(p_filter ->> 'sort', case when cardinality(v_words) > 0 then 'best' else 'new' end);
  for i in 1..2 loop
    select max(x.total), array_agg(x.listing_id order by x.place) into v_total, v_ids from (select f.listing_id, count(*) over () total, row_number() over (order by case when v_sort = 'best' then f.score end desc nulls last, case when v_sort = 'price-asc' then l.price_minor end asc, case when v_sort = 'price-desc' then l.price_minor end desc, case when v_sort in ('rating', 'best') then f.rating end desc nulls last,
        case when v_sort = 'popular' then (select count(*) from engine.trade_order o where o.listing_id = f.listing_id and o.status <> 'cancelled' and o.created_at > now() - interval '60 days') end desc nulls last, l.updated_at desc, f.listing_id) place
      from engine.find_listings(v_inst, p_filter, v_groups) f join engine.listing l using (listing_id)) x where x.place > v_offset and x.place <= v_offset + 24;
    exit when i = 2 or v_ids is not null or cardinality(v_words) = 0 or v_offset > 0 or p_filter ->> 'exact' = 'true';
    v_near := engine.search_groups(v_inst, p_filter ->> 'q', true); exit when v_near = v_groups; v_groups := v_near; v_corrected := v_near;
  end loop;
  if v_total is null then select count(*) into v_total from engine.find_listings(v_inst, p_filter, v_groups); end if;
  if v_total = 0 then v_corrected := null; end if;
  if cardinality(v_words) > 0 and v_offset = 0 and (select count(*) from engine.search_count where installation_id = v_inst and day = current_date) < 5000 then
    insert into engine.search_count (installation_id, words, found) values (v_inst, left(array_to_string(v_words, ' '), 100), case when v_corrected is null then v_total else 0 end) on conflict (installation_id, day, words) do update set times = engine.search_count.times + 1, found = excluded.found;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'kind', l.kind, 'title', l.title, 'description', l.description, 'category', to_jsonb(l.category), 'territory', to_jsonb(l.territory), 'priceMinor', l.price_minor, 'currency', l.currency, 'available', l.kind = 'service' or l.stock > 0, 'seller', p.display_name, 'verified', p.verified_at is not null,
      'rating', r.rating, 'reviews', coalesce(r.n, 0), 'options', (select count(*) from engine.listing_variant v where v.listing_id = l.listing_id and v.active), 'bookable', exists (select 1 from engine.service_schedule s where s.listing_id = l.listing_id),
      'productId', q.product_id, 'brand', b.name, 'condition', o.condition, 'offers', case when q.product_id is not null then (select count(*) from engine.product_offer z join engine.listing y using (listing_id) where z.product_id = q.product_id and y.status = 'published') end) order by x.n), '[]') into v_rows
  from unnest(v_ids) with ordinality x(id, n) join engine.listing l on l.listing_id = x.id join engine.participant_profile p using (membership_id) left join engine.product_offer o on o.listing_id = l.listing_id left join engine.product q on q.product_id = o.product_id and q.status = 'approved' left join engine.brand b using (brand_id)
    left join lateral (select round(avg(v.rating), 1) rating, count(*) n from engine.review v where v.listing_id = l.listing_id and v.status = 'published') r on true; -- limit 24, above
  return jsonb_build_object('total', v_total, 'listings', v_rows, 'installationId', v_inst, 'corrected', v_corrected, 'reverse', engine.marketplace_feature(v_inst, 'reverse-marketplace'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('path', to_jsonb(c.path), 'labels', c.labels) order by c.path) from engine.marketplace m join engine.saas_category c using (business_id)
      where m.installation_id = v_inst and exists (select 1 from engine.licence_grant g where g.installation_id = v_inst and g.membership_id is null and g.status = 'active' and engine.overlaps(g.category, c.path))), '[]'));
end $$;

-- How many would be left with each further choice. A choice in one filter does not hide the other choices of the same filter.
create function public.voiceup_engine_market_facets(p_slug text, p_filter jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_inst uuid := engine.browse_place(p_slug); v_groups jsonb := engine.search_groups(v_inst, p_filter ->> 'q', false); v_fields jsonb := '[]'; f jsonb; v jsonb; v_all uuid[]; v_category text[] := case when p_filter ? 'category' then engine.text_path(p_filter -> 'category') else '{}' end;
begin
  select array_agg(x.listing_id) into v_all from engine.find_listings(v_inst, p_filter - 'offset' - 'sort', v_groups) x;
  for f in select * from jsonb_array_elements(engine.form_fields(v_inst, 'listing', v_category)) loop
    if f ->> 'type' not in ('choice', 'choices', 'yesno') then continue; end if;
    select jsonb_agg(jsonb_build_object('value', z.v, 'count', z.n) order by z.n desc, z.v::text) into v from (select e.v, count(*) n from engine.find_listings(v_inst, jsonb_set(p_filter - 'offset' - 'sort', '{fields}', coalesce(p_filter -> 'fields', '{}') - (f ->> 'key')), v_groups) x join engine.field_answer a on a.subject_id = x.listing_id
      cross join lateral jsonb_array_elements(case jsonb_typeof(a.answers -> (f ->> 'key')) when 'array' then a.answers -> (f ->> 'key') else jsonb_build_array(a.answers -> (f ->> 'key')) end) e(v) where a.answers ? (f ->> 'key') group by e.v) z;
    if v is not null then v_fields := v_fields || jsonb_build_object('field', f, 'counts', v); end if;
  end loop;
  return jsonb_build_object('total', coalesce(cardinality(v_all), 0),
    'brands', coalesce((select jsonb_agg(jsonb_build_object('value', z.name, 'count', z.n) order by z.n desc, z.name) from (select b.name, count(*) n from engine.find_listings(v_inst, p_filter - 'offset' - 'sort' - 'brand', v_groups) x join engine.product_offer o using (listing_id) join engine.product q on q.product_id = o.product_id and q.status = 'approved' join engine.brand b using (brand_id) group by b.name order by n desc, b.name limit 30) z), '[]'),
    'sellers', coalesce((select jsonb_agg(jsonb_build_object('value', z.display_name, 'count', z.n) order by z.n desc, z.display_name) from (select p.display_name, count(*) n from engine.find_listings(v_inst, p_filter - 'offset' - 'sort' - 'seller', v_groups) x join engine.listing l using (listing_id) join engine.participant_profile p using (membership_id) group by p.display_name order by n desc, p.display_name limit 30) z), '[]'),
    'fields', v_fields, 'price', (select jsonb_build_object('min', min(l.price_minor), 'max', max(l.price_minor)) from engine.listing l where l.listing_id = any(v_all)));
end $$;
create function public.voiceup_engine_market_suggest(p_slug text, p_text text) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_inst uuid := engine.browse_place(p_slug); v_words text[] := engine.search_words(p_text); v_last text := v_words[cardinality(v_words)]; v_like text;
begin
  if v_last is null then return jsonb_build_object('words', '[]'::jsonb, 'products', '[]'::jsonb, 'brands', '[]'::jsonb); end if;
  v_like := replace(replace(replace(v_last, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return jsonb_build_object('words', coalesce((select jsonb_agg(array_to_string(v_words[1:cardinality(v_words) - 1] || t.term, ' ')) from (select term from engine.search_term where installation_id = v_inst and (term like v_like or (char_length(v_last) > 3 and keys && engine.near_keys(v_last))) order by term like v_like desc, uses desc, term limit 6) t), '[]'),
    'products', coalesce((select jsonb_agg(jsonb_build_object('productId', q.product_id, 'title', q.title)) from (select p.product_id, p.title from engine.product p where p.installation_id = v_inst and p.status = 'approved' and lower(p.title) like '%' || v_like and exists (select 1 from engine.product_offer o join engine.listing l using (listing_id) where o.product_id = p.product_id and l.status = 'published') order by p.title limit 4) q), '[]'),
    'brands', coalesce((select jsonb_agg(b.name order by b.name) from (select name from engine.brand where installation_id = v_inst and lower(name) like v_like order by name limit 4) b), '[]'));
end $$;
create function public.voiceup_engine_market_related(p_listing_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare l engine.listing;
begin
  select * into l from engine.listing where listing_id = p_listing_id and status = 'published';
  if not found or not engine.marketplace_live(l.installation_id) then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('listingId', q.listing_id, 'title', q.title, 'priceMinor', q.price_minor, 'currency', q.currency, 'seller', q.display_name) order by q.n) from (select x.listing_id, x.title, x.price_minor, x.currency, p.display_name, row_number() over (order by abs(ln((x.price_minor + 1)::numeric / (l.price_minor + 1))), x.listing_id) n
    from engine.find_listings(l.installation_id, jsonb_build_object('category', l.category, 'kind', l.kind), '[]') f join engine.listing x using (listing_id) join engine.participant_profile p using (membership_id) where x.listing_id <> l.listing_id and x.currency = l.currency and (x.stock is null or x.stock > 0) limit 6) q), '[]');
end $$;

create function public.voiceup_engine_market_save_search(p_installation_id uuid, p_saved_id uuid, p_name text, p_filter jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); v_id uuid;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_filter is null then delete from engine.saved_search where saved_id = p_saved_id and account_id = v_me; return jsonb_build_object('removed', found); end if;
  if not engine.marketplace_live(p_installation_id) or not exists (select 1 from engine.marketplace where installation_id = p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  perform 1 from engine.find_listings(p_installation_id, p_filter, '[]') limit 1; -- refuses a filter that would never work
  if (select count(*) from engine.saved_search where account_id = v_me and installation_id = p_installation_id) >= 30 then perform engine.fail('429', 'too_many_searches'); end if;
  begin insert into engine.saved_search (account_id, installation_id, name, filter) values (v_me, p_installation_id, btrim(p_name), p_filter - 'offset') returning saved_id into v_id; exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_input'); end;
  return jsonb_build_object('savedId', v_id);
end $$;
-- With p_seen the "new since last time" count of that search starts again.
create function public.voiceup_engine_market_saved_searches(p_installation_id uuid, p_seen uuid default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid());
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  update engine.saved_search set seen_at = now() where saved_id = p_seen and account_id = v_me;
  return coalesce((select jsonb_agg(jsonb_build_object('savedId', s.saved_id, 'name', s.name, 'filter', s.filter, 'fresh', case when engine.marketplace_live(p_installation_id) then (select count(*) from engine.find_listings(p_installation_id, s.filter || jsonb_build_object('since', s.seen_at), engine.search_groups(p_installation_id, s.filter ->> 'q', false))) else 0 end) order by s.created_at desc) from engine.saved_search s where s.account_id = v_me and s.installation_id = p_installation_id), '[]');
end $$;
create function public.voiceup_engine_market_search_settings(p_installation_id uuid, p_synonyms jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare e jsonb;
begin
  perform engine.require_operator(p_installation_id);
  if p_synonyms is not null then
    if jsonb_typeof(p_synonyms) <> 'array' or jsonb_array_length(p_synonyms) > 200 then perform engine.fail('400', 'invalid_input'); end if;
    delete from engine.search_synonym where installation_id = p_installation_id;
    for e in select * from jsonb_array_elements(p_synonyms) loop
      if jsonb_typeof(e) <> 'array' or exists (select 1 from jsonb_array_elements(e) x where jsonb_typeof(x) <> 'string' or x #>> '{}' !~ '^\S{1,40}$') then perform engine.fail('400', 'invalid_input'); end if;
      begin insert into engine.search_synonym (installation_id, words) select p_installation_id, array_agg(distinct lower(x)) from jsonb_array_elements_text(e) x; exception when check_violation then perform engine.fail('400', 'invalid_input'); end;
    end loop;
  end if;
  return jsonb_build_object('synonyms', coalesce((select jsonb_agg(to_jsonb(words) order by words) from engine.search_synonym where installation_id = p_installation_id), '[]'),
    'searches', coalesce((select jsonb_agg(jsonb_build_object('words', q.words, 'times', q.times) order by q.times desc, q.words) from (select words, sum(times) times from engine.search_count where installation_id = p_installation_id and day > current_date - 30 group by words order by 2 desc, 1 limit 30) q), '[]'),
    'nothing', coalesce((select jsonb_agg(jsonb_build_object('words', q.words, 'times', q.times) order by q.times desc, q.words) from (select words, sum(times) times from engine.search_count where installation_id = p_installation_id and day > current_date - 30 and search_count.found = 0 group by words order by 2 desc, 1 limit 30) q), '[]'));
end $$;

-- ---------------------------------------------------------------- products

-- The last digit of a product code (GTIN, EAN, UPC) is worked out from the others, so a slip is noticed.
create function engine.code_ok(p_code text) returns boolean language sql immutable set search_path = pg_catalog as $$
  select p_code ~ '^(\d{8}|\d{12}|\d{13}|\d{14})$' and (select sum(substr(lpad(p_code, 14, '0'), i, 1)::integer * case when i % 2 = 1 then 3 else 1 end) % 10 = 0 from generate_series(1, 14) i)
$$;
create function engine.brand_for(p_installation uuid, p_name text) returns uuid language plpgsql set search_path = pg_catalog, engine as $$
declare v uuid;
begin
  if btrim(coalesce(p_name, '')) = '' then return null; end if;
  insert into engine.brand (installation_id, name) values (p_installation, btrim(p_name)) on conflict (installation_id, lower(name)) do nothing;
  select brand_id into v from engine.brand where installation_id = p_installation and lower(name) = lower(btrim(p_name)); return v;
end $$;
create function engine.product_json(p engine.product) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('productId', p.product_id, 'title', p.title, 'description', p.description, 'category', to_jsonb(p.category), 'brand', b.name, 'manufacturer', m.name, 'manufacturerCountry', m.country, 'manufacturerVerified', m.verified_at is not null, 'model', p.model, 'code', p.code, 'facts', p.facts, 'status', p.status, 'note', p.note, 'revision', p.revision, 'offers', (select count(*) from engine.product_offer o join engine.listing l using (listing_id) where o.product_id = p.product_id and l.status = 'published'))
  from (select 1) z left join engine.brand b on b.brand_id = p.brand_id left join engine.manufacturer m on m.manufacturer_id = b.manufacturer_id
$$;
create function public.voiceup_engine_market_save_product(p_installation_id uuid, p_product_id uuid, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_operator boolean := auth.uid() is not null and engine.can(auth.uid(), p_installation_id, 'engine.installation.manage'); p engine.product; v_category text[]; v_code text := nullif(regexp_replace(coalesce(p_input ->> 'code', ''), '[\s-]', '', 'g'), ''); v_other uuid;
begin
  if not v_operator and engine.my_selling_membership(p_installation_id, 'product') is null then perform engine.fail('404', 'marketplace_not_found'); end if;
  perform engine.require_trading(p_installation_id, 'listings');
  perform engine.only_keys(p_input, array['title', 'description', 'category', 'brand', 'model', 'code', 'facts']);
  v_category := engine.text_path(p_input -> 'category');
  if not exists (select 1 from engine.marketplace m join engine.saas_category c using (business_id) where m.installation_id = p_installation_id and c.path = v_category) then perform engine.fail('422', 'category_not_offered'); end if;
  if v_code is not null and not coalesce(engine.code_ok(v_code), false) then perform engine.fail('422', 'code_not_valid'); end if;
  if jsonb_typeof(coalesce(p_input -> 'facts', '[]')) <> 'array' or jsonb_array_length(coalesce(p_input -> 'facts', '[]')) > 50 or exists (select 1 from jsonb_array_elements(coalesce(p_input -> 'facts', '[]')) f where jsonb_typeof(f) <> 'object' or char_length(coalesce(f ->> 'name', '')) not between 1 and 80 or char_length(coalesce(f ->> 'value', '')) not between 1 and 300 or (select count(*) from jsonb_object_keys(f)) <> 2) then perform engine.fail('400', 'invalid_product'); end if;
  if v_code is not null then select product_id into v_other from engine.product where installation_id = p_installation_id and code = v_code and status in ('proposed', 'approved') and product_id is distinct from p_product_id; if found then perform engine.fail('409', 'product_exists', v_other::text); end if; end if;
  begin
    if p_product_id is null then
      if not v_operator and (select count(*) from engine.product where installation_id = p_installation_id and proposed_by = auth.uid() and status = 'proposed') >= 100 then perform engine.fail('429', 'too_many_products'); end if;
      insert into engine.product (installation_id, title, description, category, brand_id, model, code, facts, status, proposed_by) values (p_installation_id, btrim(p_input ->> 'title'), btrim(coalesce(p_input ->> 'description', '')), v_category, engine.brand_for(p_installation_id, p_input ->> 'brand'), btrim(coalesce(p_input ->> 'model', '')), v_code, coalesce(p_input -> 'facts', '[]'), case when v_operator then 'approved' else 'proposed' end, auth.uid()) returning * into p;
    else
      select * into p from engine.product where product_id = p_product_id and installation_id = p_installation_id for update;
      -- A seller may correct only their own proposal, and only until the owner has decided.
      if not found or not (v_operator or (p.proposed_by = auth.uid() and p.status = 'proposed')) or p.status = 'merged' then perform engine.fail('404', 'product_not_found'); end if;
      if p.revision is distinct from p_expected_revision then perform engine.fail('409', 'product_revision_conflict', p.revision::text); end if;
      update engine.product set title = btrim(p_input ->> 'title'), description = btrim(coalesce(p_input ->> 'description', '')), category = v_category, brand_id = engine.brand_for(p_installation_id, p_input ->> 'brand'), model = btrim(coalesce(p_input ->> 'model', '')), code = v_code, facts = coalesce(p_input -> 'facts', '[]'), revision = revision + 1, updated_at = now() where product_id = p_product_id returning * into p;
    end if;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_product'); when unique_violation then perform engine.fail('409', 'product_exists'); end;
  return engine.product_json(p) || jsonb_build_object('similar', coalesce((select jsonb_agg(jsonb_build_object('productId', q.product_id, 'title', q.title)) from engine.product q where q.installation_id = p_installation_id and q.product_id <> p.product_id and q.status in ('proposed', 'approved') and lower(q.title) = lower(p.title) and q.brand_id is not distinct from p.brand_id), '[]'));
end $$;
create function public.voiceup_engine_market_review_product(p_product_id uuid, p_expected_revision integer, p_status text, p_note text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.product;
begin
  select * into p from engine.product where product_id = p_product_id for update;
  if not found then perform engine.fail('404', 'product_not_found'); end if;
  perform engine.require_operator(p.installation_id);
  if p.revision is distinct from p_expected_revision then perform engine.fail('409', 'product_revision_conflict', p.revision::text); end if;
  if p.status = 'merged' or p_status is null or p_status not in ('approved', 'refused', 'retired') then perform engine.fail('422', 'step_not_allowed'); end if;
  if p_status = 'refused' and char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  begin update engine.product set status = p_status, note = nullif(btrim(coalesce(p_note, '')), ''), revision = revision + 1, updated_at = now() where product_id = p_product_id returning * into p; exception when unique_violation then perform engine.fail('409', 'product_exists'); end;
  insert into engine.notice (account_id, installation_id, kind, subject_id, title) select a.account_id, p.installation_id, 'product_' || p_status, p.product_id, p.title from public.voiceup_accounts a where a.auth_user_id = p.proposed_by and p.proposed_by <> auth.uid();
  return engine.product_json(p);
end $$;
create function public.voiceup_engine_market_merge_products(p_from uuid, p_into uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare a engine.product; b engine.product; n integer;
begin
  perform 1 from engine.product where product_id in (p_from, p_into) order by product_id for update;
  select * into a from engine.product where product_id = p_from; select * into b from engine.product where product_id = p_into;
  if a.product_id is null or b.product_id is null or a.installation_id <> b.installation_id then perform engine.fail('404', 'product_not_found'); end if;
  perform engine.require_operator(a.installation_id);
  if p_from = p_into or a.status = 'merged' or b.status <> 'approved' then perform engine.fail('422', 'step_not_allowed'); end if;
  update engine.product_offer set product_id = p_into where product_id = p_from; get diagnostics n = row_count;
  update engine.product set merged_into = p_into where merged_into = p_from;
  update engine.product set status = 'merged', merged_into = p_into, revision = revision + 1, updated_at = now() where product_id = p_from;
  return jsonb_build_object('offers', n);
end $$;
create function public.voiceup_engine_market_products(p_installation_id uuid, p_text text default null) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_operator boolean := auth.uid() is not null and engine.can(auth.uid(), p_installation_id, 'engine.installation.manage'); v_words text[] := engine.search_words(p_text);
begin
  if not v_operator and engine.my_selling_membership(p_installation_id, 'product') is null then perform engine.fail('404', 'marketplace_not_found'); end if;
  return coalesce((select jsonb_agg(engine.product_json(q) || jsonb_build_object('mine', q.proposed_by = auth.uid()) order by q.status = 'proposed' desc, q.title) from (select p.* from engine.product p left join engine.brand b using (brand_id) where p.installation_id = p_installation_id and p.status <> 'merged' and (v_operator or p.status = 'approved' or p.proposed_by = auth.uid())
    and not exists (select 1 from unnest(v_words) w where position(w in lower(p.title || ' ' || coalesce(b.name, '') || ' ' || p.model || ' ' || coalesce(p.code, ''))) = 0) order by p.status = 'proposed' desc, p.title limit 100) q), '[]');
end $$;
create function public.voiceup_engine_market_link_product(p_listing_id uuid, p_product_id uuid, p_condition text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, null);
begin
  if p_product_id is null then delete from engine.product_offer where listing_id = p_listing_id; return jsonb_build_object('productId', null); end if;
  if l.kind <> 'product' then perform engine.fail('422', 'not_a_product'); end if;
  -- An offer must be of the product's own category, so a phone cannot be sold as a chair.
  if not exists (select 1 from engine.product where product_id = p_product_id and installation_id = l.installation_id and (status = 'approved' or (status = 'proposed' and proposed_by = auth.uid()))) then perform engine.fail('404', 'product_not_found'); end if;
  if not exists (select 1 from engine.product where product_id = p_product_id and category = l.category) then perform engine.fail('422', 'category_differs'); end if;
  begin insert into engine.product_offer (listing_id, product_id, condition) values (p_listing_id, p_product_id, coalesce(p_condition, 'new')) on conflict (listing_id) do update set product_id = excluded.product_id, condition = excluded.condition; exception when check_violation then perform engine.fail('400', 'invalid_input'); end;
  return jsonb_build_object('productId', p_product_id);
end $$;
-- The product's own page: what it is, once, and everybody who offers it.
create function public.voiceup_engine_market_product(p_product_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare p engine.product;
begin
  select * into p from engine.product where product_id = p_product_id;
  if p.status = 'merged' then select * into p from engine.product where product_id = p.merged_into; end if;
  if p.product_id is null or p.status <> 'approved' or not engine.marketplace_live(p.installation_id) then perform engine.fail('404', 'product_not_found'); end if;
  return (engine.product_json(p) - 'note' - 'revision') || jsonb_build_object('offers', coalesce((select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'seller', s.display_name, 'verified', s.verified_at is not null, 'priceMinor', l.price_minor, 'currency', l.currency, 'available', l.stock > 0, 'condition', o.condition, 'rating', f.rating, 'reviews', f.reviews, 'returnDays', coalesce(t.return_days, 0)) order by l.stock > 0 desc, l.currency, l.price_minor, l.listing_id)
    from engine.find_listings(p.installation_id, jsonb_build_object('product', p.product_id), '[]') f join engine.listing l using (listing_id) join engine.product_offer o using (listing_id) join engine.participant_profile s using (membership_id) left join engine.listing_terms t on t.listing_id = l.listing_id), '[]'));
end $$;
create function public.voiceup_engine_market_save_manufacturer(p_installation_id uuid, p_manufacturer_id uuid, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare m engine.manufacturer; b text;
begin
  perform engine.require_operator(p_installation_id);
  perform engine.only_keys(p_input, array['name', 'country', 'website', 'note', 'verified', 'brands']);
  if jsonb_typeof(coalesce(p_input -> 'brands', '[]')) <> 'array' or jsonb_array_length(coalesce(p_input -> 'brands', '[]')) > 200 then perform engine.fail('400', 'invalid_manufacturer'); end if;
  begin
    if p_manufacturer_id is null then insert into engine.manufacturer (installation_id, name, country, website, note, verified_at) values (p_installation_id, btrim(p_input ->> 'name'), nullif(p_input ->> 'country', ''), nullif(p_input ->> 'website', ''), btrim(coalesce(p_input ->> 'note', '')), case when (p_input ->> 'verified')::boolean then now() end) returning * into m;
    else
      select * into m from engine.manufacturer where manufacturer_id = p_manufacturer_id and installation_id = p_installation_id for update;
      if not found then perform engine.fail('404', 'manufacturer_not_found'); end if;
      if m.revision is distinct from p_expected_revision then perform engine.fail('409', 'manufacturer_revision_conflict', m.revision::text); end if;
      update engine.manufacturer set name = btrim(p_input ->> 'name'), country = nullif(p_input ->> 'country', ''), website = nullif(p_input ->> 'website', ''), note = btrim(coalesce(p_input ->> 'note', '')), verified_at = case when (p_input ->> 'verified')::boolean then coalesce(verified_at, now()) end, revision = revision + 1 where manufacturer_id = p_manufacturer_id returning * into m;
    end if;
    update engine.brand set manufacturer_id = null where manufacturer_id = m.manufacturer_id;
    for b in select jsonb_array_elements_text(coalesce(p_input -> 'brands', '[]')) loop update engine.brand set manufacturer_id = m.manufacturer_id where brand_id = engine.brand_for(p_installation_id, b); end loop;
  exception when unique_violation then perform engine.fail('409', 'manufacturer_exists'); when check_violation or not_null_violation or invalid_text_representation then perform engine.fail('400', 'invalid_manufacturer'); end;
  return jsonb_build_object('manufacturerId', m.manufacturer_id, 'revision', m.revision);
end $$;
create function public.voiceup_engine_market_manufacturers(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id);
  return coalesce((select jsonb_agg(jsonb_build_object('manufacturerId', m.manufacturer_id, 'name', m.name, 'country', m.country, 'website', m.website, 'note', m.note, 'verified', m.verified_at is not null, 'revision', m.revision, 'brands', coalesce((select jsonb_agg(b.name order by b.name) from engine.brand b where b.manufacturer_id = m.manufacturer_id), '[]')) order by m.name) from engine.manufacturer m where m.installation_id = p_installation_id), '[]');
end $$;

create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks', 'forms', 'listingAnswers', 'products', 'manufacturers', 'offers', 'synonyms']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules', 'listingAnswers', 'quotationHistory', 'agreements', 'warehouses', 'stockLots', 'stockLedger', 'offers']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved', 'requestAnswers', 'teams', 'teamBudgets', 'teamRequests', 'teamAgreements', 'purchaseOrders', 'savedSearches']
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
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_product', 'voiceup_engine_market_review_product', 'voiceup_engine_market_merge_products', 'voiceup_engine_market_products', 'voiceup_engine_market_link_product', 'voiceup_engine_market_product', 'voiceup_engine_market_save_manufacturer', 'voiceup_engine_market_manufacturers', 'voiceup_engine_market_suggest', 'voiceup_engine_market_facets', 'voiceup_engine_market_related', 'voiceup_engine_market_save_search', 'voiceup_engine_market_saved_searches', 'voiceup_engine_market_search_settings'])) or (n.nspname = 'engine' and p.proname in ('near_keys', 'search_words', 'code_ok', 'learn_words', 'find_listings', 'search_groups', 'browse_place', 'brand_for', 'product_json', 'export_sections', 'export_extra')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_product', 'voiceup_engine_market_suggest', 'voiceup_engine_market_facets', 'voiceup_engine_market_related') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
