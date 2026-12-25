-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): pictures, a short film and papers on a listing, and its words in other languages.
-- Extends 20261224174000. Files are checked by their first bytes, kept small, and shown to buyers only after the marketplace has seen them.
-- Files live in this database for the isolated build; the storage of the shared platform takes over when Engine is integrated.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.listing_media (
  media_id uuid primary key default gen_random_uuid(), listing_id uuid not null references engine.listing(listing_id) on delete restrict,
  kind text not null check (kind in ('picture', 'film', 'paper')), place integer not null default 0, mime text not null, size integer not null check (size > 0), sha256 text not null, content bytea not null, small bytea check (octet_length(small) <= 65536),
  alt text not null default '' check (char_length(alt) <= 200), title text not null default '' check (char_length(title) <= 120), number text not null default '' check (char_length(number) <= 80), issuer text not null default '' check (char_length(issuer) <= 120), valid_until date,
  status text not null default 'waiting' check (status in ('waiting', 'shown', 'refused')), note text check (char_length(note) <= 500), added_at timestamptz not null default clock_timestamp(), decided_by uuid, decided_at timestamptz, unique (listing_id, kind, sha256),
  check (case kind when 'picture' then mime in ('image/png', 'image/jpeg', 'image/webp') and size <= 524288 when 'film' then mime in ('video/mp4', 'video/webm') and size <= 3145728 else mime in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp') and size <= 1048576 and char_length(btrim(title)) > 0 end)
);
create index listing_media_idx on engine.listing_media (listing_id, kind, place, added_at);
create index listing_media_waiting_idx on engine.listing_media (added_at) where status = 'waiting';
create table engine.listing_words (
  listing_id uuid primary key references engine.listing(listing_id) on delete restrict, live jsonb not null default '{}', waiting jsonb, search text not null default '', titles text not null default '', updated_at timestamptz not null default now()
);
do $$ declare t text; r text; begin
  foreach t in array array['listing_media', 'listing_words'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
create function engine.bytes_are(p_mime text, v bytea) returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(case p_mime when 'image/png' then substr(v, 1, 8) = '\x89504e470d0a1a0a'::bytea when 'image/jpeg' then substr(v, 1, 3) = '\xffd8ff'::bytea when 'image/webp' then substr(v, 1, 4) = 'RIFF'::bytea and substr(v, 9, 4) = 'WEBP'::bytea
    when 'application/pdf' then substr(v, 1, 5) = '%PDF-'::bytea when 'video/mp4' then substr(v, 5, 4) = 'ftyp'::bytea when 'video/webm' then substr(v, 1, 4) = '\x1a45dfa3'::bytea end, false)
$$;
-- The seller of a listing, or a person who runs its marketplace.
create function engine.my_goods(p_listing uuid, out l engine.listing, out side text) language plpgsql stable set search_path = pg_catalog, engine as $$
begin
  select * into l from engine.listing where listing_id = p_listing;
  side := case when l.listing_id is null then null when engine.owns_membership(l.membership_id) then 'seller' when engine.is_operator(l.installation_id) then 'operator' end;
end $$;
create function engine.words_kept(p_listing uuid) returns void language sql set search_path = pg_catalog, engine as $$
  update engine.listing_words w set live = coalesce(w.waiting, w.live), waiting = null, updated_at = now(), titles = coalesce((select string_agg(e.value ->> 'title', ' ') from jsonb_each(coalesce(w.waiting, w.live)) e), ''),
    search = coalesce((select string_agg((e.value ->> 'title') || ' ' || coalesce(e.value ->> 'description', ''), ' ') from jsonb_each(coalesce(w.waiting, w.live)) e), '') where w.listing_id = p_listing
$$;
create function engine.media_with_listing() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  -- Papers claim something about the goods, so each one is looked at on its own.
  update engine.listing_media set status = 'shown', decided_by = engine.actor_account(auth.uid()), decided_at = now() where listing_id = new.listing_id and status = 'waiting' and kind <> 'paper';
  perform engine.words_kept(new.listing_id); return null;
end $$;
create trigger media_with_listing after update of status on engine.listing for each row when (new.status = 'published' and old.status is distinct from 'published') execute function engine.media_with_listing();

create function public.voiceup_engine_market_add_media(p_listing_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, null); v bytea; v_small bytea; m engine.listing_media; v_kind text := p_input ->> 'kind'; v_most integer;
begin
  perform engine.only_keys(p_input, array['kind', 'mime', 'content', 'small', 'alt', 'title', 'number', 'issuer', 'validUntil']);
  if length(coalesce(p_input ->> 'content', '')) > 4300000 then perform engine.fail('413', 'file_too_large'); end if;
  begin v := decode(p_input ->> 'content', 'base64'); v_small := decode(p_input ->> 'small', 'base64'); exception when others then perform engine.fail('400', 'invalid_file'); end;
  if not engine.bytes_are(p_input ->> 'mime', v) or (v_small is not null and not (engine.bytes_are('image/webp', v_small) or engine.bytes_are('image/jpeg', v_small) or engine.bytes_are('image/png', v_small))) then perform engine.fail('400', 'invalid_file'); end if;
  perform pg_advisory_xact_lock(hashtextextended('engine.media:' || p_listing_id::text, 0)); v_most := case v_kind when 'picture' then 8 when 'film' then 1 else 10 end;
  if (select count(*) from engine.listing_media where listing_id = p_listing_id and kind = v_kind and status <> 'refused') >= v_most then perform engine.fail('429', 'too_many_files', v_most::text); end if;
  begin
    insert into engine.listing_media (listing_id, kind, place, mime, size, sha256, content, small, alt, title, number, issuer, valid_until)
    values (p_listing_id, v_kind, (select coalesce(max(place), 0) + 1 from engine.listing_media where listing_id = p_listing_id and kind = v_kind), p_input ->> 'mime', length(v), encode(sha256(v), 'hex'), v, case when v_kind = 'picture' then coalesce(v_small, case when length(v) <= 65536 then v end) end,
      btrim(coalesce(p_input ->> 'alt', '')), btrim(coalesce(p_input ->> 'title', '')), btrim(coalesce(p_input ->> 'number', '')), btrim(coalesce(p_input ->> 'issuer', '')), nullif(p_input ->> 'validUntil', '')::date) returning * into m;
  exception when unique_violation then perform engine.fail('409', 'file_there_already'); when check_violation or not_null_violation or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_file'); end;
  if m.valid_until < current_date then perform engine.fail('422', 'paper_out_of_date'); end if;
  if l.status = 'published' or m.kind = 'paper' then perform engine.tell_operators(l.installation_id, 'media_waiting', p_listing_id, l.title); end if;
  return jsonb_build_object('mediaId', m.media_id, 'status', m.status);
end $$;
create function public.voiceup_engine_market_media_step(p_media_id uuid, p_step text, p_note text default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare m engine.listing_media; g record;
begin
  select * into m from engine.listing_media where media_id = p_media_id for update; select * into g from engine.my_goods(m.listing_id);
  if m.media_id is null or g.side is null then perform engine.fail('404', 'file_not_found'); end if;
  if p_step = 'remove' and g.side = 'seller' then delete from engine.listing_media where media_id = p_media_id; return jsonb_build_object('removed', true); end if;
  if p_step = 'first' and g.side = 'seller' then update engine.listing_media set place = (select min(place) - 1 from engine.listing_media where listing_id = m.listing_id and kind = m.kind) where media_id = p_media_id; return jsonb_build_object('moved', true); end if;
  if p_step in ('show', 'refuse') and g.side = 'operator' then
    if p_step = 'refuse' and char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
    update engine.listing_media set status = case p_step when 'show' then 'shown' else 'refused' end, note = nullif(btrim(coalesce(p_note, '')), ''), decided_by = engine.actor_account(auth.uid()), decided_at = now() where media_id = p_media_id;
    perform engine.log_trade((g.l).installation_id, 'listing', m.listing_id, 'media_' || p_step, jsonb_build_object('mediaId', p_media_id, 'kind', m.kind));
    perform engine.tell(engine.member_account((g.l).membership_id), (g.l).installation_id, case p_step when 'show' then 'media_shown' else 'media_refused' end, m.listing_id, (g.l).title);
    return jsonb_build_object('status', case p_step when 'show' then 'shown' else 'refused' end);
  end if;
  perform engine.fail('400', 'invalid_step');
end $$;
create function public.voiceup_engine_market_save_words(p_listing_id uuid, p_words jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, null); v_row record;
begin
  perform engine.only_keys(p_words, array['en', 'hi', 'or']);
  for v_row in select key, value from jsonb_each(p_words) loop
    if not engine.only_these(v_row.value, array['title'], array['description']) or jsonb_typeof(v_row.value -> 'title') <> 'string' or char_length(btrim(v_row.value ->> 'title')) not between 1 and 160 or char_length(coalesce(v_row.value ->> 'description', '')) > 4000 then perform engine.fail('400', 'invalid_words', v_row.key); end if;
  end loop;
  insert into engine.listing_words (listing_id, waiting) values (p_listing_id, p_words) on conflict (listing_id) do update set waiting = excluded.waiting, updated_at = now();
  if l.status = 'published' then perform engine.tell_operators(l.installation_id, 'media_waiting', p_listing_id, l.title); end if;
  return jsonb_build_object('waiting', true);
end $$;
create function public.voiceup_engine_market_words_step(p_listing_id uuid, p_show boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare g record;
begin
  select * into g from engine.my_goods(p_listing_id); if g.side is distinct from 'operator' or p_show is null then perform engine.fail('404', 'listing_not_found'); end if;
  if p_show then perform engine.words_kept(p_listing_id); else update engine.listing_words set waiting = null where listing_id = p_listing_id; end if;
  perform engine.tell(engine.member_account((g.l).membership_id), (g.l).installation_id, case when p_show then 'media_shown' else 'media_refused' end, p_listing_id, (g.l).title);
  return jsonb_build_object('shown', p_show);
end $$;
-- Buyers see what is shown; the seller and the marketplace also see what waits.
create function public.voiceup_engine_market_gallery(p_listing_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare g record; v_all boolean;
begin
  select * into g from engine.my_goods(p_listing_id); v_all := g.side is not null;
  if not v_all and not ((g.l).status is not distinct from 'published' and engine.marketplace_feature((g.l).installation_id, 'listings')) then perform engine.fail('404', 'listing_not_found'); end if;
  return jsonb_build_object('side', g.side, 'words', coalesce((select live from engine.listing_words where listing_id = p_listing_id), '{}'), 'waitingWords', case when v_all then (select waiting from engine.listing_words where listing_id = p_listing_id) end,
    'files', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('mediaId', m.media_id, 'kind', m.kind, 'mime', m.mime, 'size', m.size, 'alt', m.alt, 'title', m.title, 'number', m.number, 'issuer', m.issuer, 'validUntil', m.valid_until, 'status', case when v_all then m.status end, 'note', case when v_all then m.note end)) order by m.kind, m.place, m.added_at)
      from engine.listing_media m where m.listing_id = p_listing_id and (v_all or (m.status = 'shown' and (m.valid_until is null or m.valid_until >= current_date)))), '[]'));
end $$;
create function public.voiceup_engine_market_media(p_media_id uuid, p_small boolean default false) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select jsonb_build_object('mime', case when p_small and m.small is not null then case when substr(m.small, 1, 4) = 'RIFF'::bytea then 'image/webp' when substr(m.small, 1, 3) = '\xffd8ff'::bytea then 'image/jpeg' else 'image/png' end else m.mime end, 'content', encode(case when p_small then coalesce(m.small, m.content) else m.content end, 'base64'))
  from engine.listing_media m join engine.listing l using (listing_id) where m.media_id = p_media_id and ((m.status = 'shown' and l.status = 'published' and (m.valid_until is null or m.valid_until >= current_date) and engine.marketplace_live(l.installation_id)) or (engine.my_goods(l.listing_id)).side is not null)
$$;
-- Small pictures, words in the reader's language and the mark of a checked paper, for one page of listings in one call.
create function public.voiceup_engine_market_cards(p_listing_ids uuid[], p_locale text default 'en') returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('listingId', l.listing_id, 'picture', encode(p.small, 'base64'), 'alt', p.alt, 'title', w.live -> p_locale ->> 'title', 'description', w.live -> p_locale ->> 'description',
    'checked', exists (select 1 from engine.listing_media c where c.listing_id = l.listing_id and c.kind = 'paper' and c.status = 'shown' and (c.valid_until is null or c.valid_until >= current_date))))), '[]')
  from (select * from engine.listing where listing_id = any(p_listing_ids[1:48]) and status = 'published') l left join engine.listing_words w using (listing_id)
    left join lateral (select small, alt from engine.listing_media m where m.listing_id = l.listing_id and m.kind = 'picture' and m.status = 'shown' and m.small is not null order by m.place, m.added_at limit 1) p on true
  where engine.marketplace_live(l.installation_id)
$$;
create function public.voiceup_engine_market_media_waiting(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id);
  return coalesce((select jsonb_agg(x.r order by x.at) from (
    select jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'seller', p.display_name, 'mediaId', m.media_id, 'kind', m.kind, 'mime', m.mime, 'paper', m.title, 'number', m.number, 'issuer', m.issuer, 'validUntil', m.valid_until) r, m.added_at at from engine.listing_media m join engine.listing l using (listing_id) join engine.participant_profile p using (membership_id) where l.installation_id = p_installation_id and m.status = 'waiting' and (l.status = 'published' or m.kind = 'paper')
    union all select jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'seller', p.display_name, 'kind', 'words', 'words', w.waiting), w.updated_at from engine.listing_words w join engine.listing l using (listing_id) join engine.participant_profile p using (membership_id) where l.installation_id = p_installation_id and w.waiting is not null and l.status = 'published'
    order by at limit 60) x), '[]');
end $$;
-- Where a marketplace may sell, so that forms start with a place that will be accepted.
create function public.voiceup_engine_market_areas(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(to_jsonb(g.territory) order by cardinality(g.territory), g.territory), '[]') from (select distinct territory from engine.licence_grant where installation_id = p_installation_id and membership_id is null and status = 'active') g where engine.marketplace_live(p_installation_id)
$$;
create or replace function engine.find_listings(p_installation uuid, p_filter jsonb, p_groups jsonb) returns table (listing_id uuid, score integer, rating numeric, reviews bigint) language plpgsql stable set search_path = pg_catalog, engine as $$
declare v_category text[]; v_territory text[]; v_min bigint; v_max bigint; v_rating numeric; v_fields jsonb := coalesce(p_filter -> 'fields', '{}');
begin
  perform engine.only_keys(p_filter, array['q', 'category', 'territory', 'kind', 'minPriceMinor', 'maxPriceMinor', 'sort', 'offset', 'minRating', 'available', 'verified', 'seller', 'brand', 'product', 'condition', 'fields', 'since', 'exact', 'certified']);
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
  select l.listing_id, case when p_groups = '[]' then 0 else (select sum(case when exists (select 1 from jsonb_array_elements_text(g) w where lower(l.title) like replace(replace(replace(w, '\', '\\'), '%', '\%'), '_', '\_') || '%') then 4 when exists (select 1 from jsonb_array_elements_text(g) w where position(w in lower(l.title || ' ' || coalesce(y.titles, ''))) > 0) then 3 when exists (select 1 from jsonb_array_elements_text(g) w where position(w in lower(coalesce(b.name, '') || ' ' || coalesce(q.model, '') || ' ' || coalesce(q.code, ''))) > 0) then 3 else 1 end)::integer from jsonb_array_elements(p_groups) g) end, r.rating, coalesce(r.n, 0)
  from engine.listing l join place c on c.membership_id = l.membership_id and c.territory = l.territory and c.category = l.category join engine.participant_profile p on p.membership_id = l.membership_id join engine.membership m on m.membership_id = l.membership_id
    left join stars r on r.listing_id = l.listing_id left join engine.product_offer o on o.listing_id = l.listing_id left join engine.product q on q.product_id = o.product_id and q.status = 'approved' left join engine.brand b on b.brand_id = q.brand_id left join engine.listing_words y on y.listing_id = l.listing_id
  where l.installation_id = p_installation and l.status = 'published' and m.status = 'active' and (p_filter ->> 'kind' is null or l.kind = p_filter ->> 'kind')
    and (v_min is null or l.price_minor >= v_min) and (v_max is null or l.price_minor <= v_max) and (v_rating is null or r.rating >= v_rating)
    and (p_filter ->> 'available' is distinct from 'true' or l.stock is null or l.stock > 0) and (p_filter ->> 'verified' is distinct from 'true' or p.verified_at is not null) and (p_filter ->> 'certified' is distinct from 'true' or exists (select 1 from engine.listing_media c where c.listing_id = l.listing_id and c.kind = 'paper' and c.status = 'shown' and (c.valid_until is null or c.valid_until >= current_date)))
    and (p_filter ->> 'seller' is null or p.display_name = p_filter ->> 'seller') and (p_filter ->> 'brand' is null or lower(b.name) = lower(p_filter ->> 'brand')) and (p_filter ->> 'product' is null or o.product_id = (p_filter ->> 'product')::uuid)
    and (p_filter ->> 'condition' is null or coalesce(o.condition, 'new') = p_filter ->> 'condition') and (p_filter ->> 'since' is null or l.updated_at > (p_filter ->> 'since')::timestamptz)
    and not exists (select 1 from jsonb_array_elements(p_groups) g where not exists (select 1 from jsonb_array_elements_text(g) w where position(w in lower(l.title || ' ' || l.description || ' ' || p.display_name || ' ' || coalesce(b.name, '') || ' ' || coalesce(q.model, '') || ' ' || coalesce(q.code, '') || ' ' || coalesce(y.search, ''))) > 0))
    and (v_fields = '{}' or not exists (select 1 from jsonb_each(v_fields) f where not coalesce((select case jsonb_typeof(f.value)
        when 'array' then exists (select 1 from jsonb_array_elements(f.value) z where z = a.answers -> f.key or (jsonb_typeof(a.answers -> f.key) = 'array' and a.answers -> f.key @> z))
        when 'boolean' then a.answers -> f.key = f.value
        when 'object' then jsonb_typeof(a.answers -> f.key) = 'number' and (a.answers ->> f.key)::numeric between coalesce((f.value ->> 'min')::numeric, -1e15) and coalesce((f.value ->> 'max')::numeric, 1e15) end
      from engine.field_answer a where a.subject_id = l.listing_id), false)));
end $$;
-- From here on, later migrations add their own records to an export by replacing these two small functions.
create function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case when p_scope in ('marketplace', 'seller') then array['listingFiles', 'listingWords'] else '{}'::text[] end $$;
create function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
    when 'listingFiles' then 'select m.media_id::text, engine.camel(to_jsonb(m) - ''content'' - ''small'' - ''decided_by'') || jsonb_build_object(''content'', encode(m.content, ''base64'')) from engine.listing_media m join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'listingWords' then 'select w.listing_id::text, jsonb_build_object(''listingId'', w.listing_id, ''live'', w.live, ''waiting'', w.waiting) from engine.listing_words w join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine end from s
$$;
create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select engine.export_more_sections(p_scope) || case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks', 'forms', 'listingAnswers', 'products', 'manufacturers', 'offers', 'synonyms', 'rentals', 'memberPlans', 'collections', 'records', 'pages', 'pageImages', 'parcels', 'policies', 'helpRequests', 'questions']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules', 'listingAnswers', 'quotationHistory', 'agreements', 'warehouses', 'stockLots', 'stockLedger', 'offers', 'digitalGoods', 'digitalKeys', 'rentals', 'memberPlans', 'planMembers', 'parcels', 'weights', 'questions']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved', 'requestAnswers', 'teams', 'teamBudgets', 'teamRequests', 'teamAgreements', 'purchaseOrders', 'savedSearches', 'rentals', 'memberships', 'repeatOrders', 'records', 'parcels', 'addresses', 'helpRequests', 'questions']
    when 'business' then array['business', 'categories', 'team', 'plans', 'marketplaces', 'licences', 'subscriptions', 'events'] end
$$;
create or replace function engine.export_extra(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select '(select membership_id from engine.membership where installation_id = $1 and account_id = $2)' mine, '(select m.team_id from engine.buying_member m join engine.buying_team t using (team_id) where t.installation_id = $1 and m.account_id = $2 and m.active and m.role = ''admin'')' teams)
  select coalesce(engine.export_more(p_scope, p_section), case p_section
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
    when 'parcels' then 'select p.parcel_id::text, engine.camel(to_jsonb(p) - ''code'' - ''wrong_codes'') || jsonb_build_object(''events'', (select jsonb_agg(engine.camel(to_jsonb(e) - ''source_key'' - ''parcel_id'' - ''event_id'') order by e.event_id) from engine.parcel_event e where e.parcel_id = p.parcel_id)) from engine.parcel p join engine.trade_order o using (order_id) where o.installation_id = $1' || case p_scope when 'seller' then ' and o.membership_id in ' || s.mine when 'buyer' then ' and o.buyer_account = $2' else '' end
    when 'weights' then 'select w.listing_id::text, engine.camel(to_jsonb(w)) from engine.listing_weight w join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'addresses' then 'select a.address_id::text, engine.camel(to_jsonb(a) - ''account_id'') from engine.address a where a.account_id = $2 and $1 is not null'
    when 'policies' then 'select v.policy_key, engine.camel(to_jsonb(v) - ''created_by'' - ''installation_id'') from (select distinct on (policy_key) * from engine.policy_version where installation_id = $1 and effective_at <= now() order by policy_key, version desc) v where true'
    when 'helpRequests' then 'select h.request_id::text, engine.camel(to_jsonb(h) - ''account_id'' - ''helper'' - ''creation_key'')' || case p_scope when 'buyer' then ' || jsonb_build_object(''messages'', (select jsonb_agg(jsonb_build_object(''desk'', m.by_desk, ''body'', m.body, ''at'', m.at) order by m.message_id) from engine.help_message m where m.request_id = h.request_id and not m.internal))' else '' end || ' from engine.help_request h where h.installation_id = $1' || case p_scope when 'buyer' then ' and h.account_id = $2' else '' end
    when 'questions' then 'select q.question_id::text, engine.camel(to_jsonb(q) - ''account_id'') from engine.question q join engine.listing l using (listing_id) where l.installation_id = $1' || case p_scope when 'buyer' then ' and q.account_id = $2' when 'seller' then ' and l.membership_id in ' || s.mine else '' end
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
    when 'purchaseOrders' then 'select p.order_id::text, p.document || jsonb_build_object(''orderId'', p.order_id) from engine.purchase_order p where p.team_id in ' || s.teams end) from s
$$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_add_media', 'voiceup_engine_market_media_step', 'voiceup_engine_market_save_words', 'voiceup_engine_market_words_step', 'voiceup_engine_market_gallery', 'voiceup_engine_market_media', 'voiceup_engine_market_cards', 'voiceup_engine_market_media_waiting', 'voiceup_engine_market_areas']::text[])) or (n.nspname = 'engine' and p.proname = any(array['bytes_are', 'my_goods', 'words_kept', 'media_with_listing', 'export_more_sections', 'export_more']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_areas', 'voiceup_engine_market_gallery', 'voiceup_engine_market_media', 'voiceup_engine_market_cards') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
