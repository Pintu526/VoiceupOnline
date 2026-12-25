-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): goods that are delivered as files or codes, goods that are lent for days, plans a
-- buyer joins for a better price, and orders that repeat by themselves. Extends 20261224168000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
--
-- All of them end in an ordinary order, so messages, money, cases, stock and policies stay as they are. Files are small and kept in the
-- database for now; large files need the shared private storage. Fees of a plan are recorded by the seller; nothing is collected by itself.
begin;

create table engine.digital_item (
  listing_id uuid primary key references engine.listing(listing_id) on delete restrict,
  release text not null default 'paid' check (release in ('paid', 'accepted')),
  with_keys boolean not null default false,
  note text not null default '' check (char_length(note) <= 4000),
  most_opens integer not null default 10 check (most_opens between 1 and 100)
);
create table engine.digital_key (
  key_id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references engine.digital_item(listing_id) on delete restrict,
  value text not null check (char_length(btrim(value)) between 1 and 500),
  order_id uuid references engine.trade_order(order_id) on delete restrict,
  added_at timestamptz not null default clock_timestamp(),
  unique (listing_id, value)
);
create index digital_key_free_idx on engine.digital_key (listing_id, added_at) where order_id is null;
create index digital_key_order_idx on engine.digital_key (order_id) where order_id is not null;
create table engine.digital_file (
  file_id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references engine.digital_item(listing_id) on delete restrict,
  name text not null check (name ~ '^[^/\\<>:"|?*\u0001-\u001f]{1,120}$'),
  mime text not null check (mime in ('application/pdf', 'application/zip', 'application/epub+zip', 'image/png', 'image/jpeg', 'image/webp', 'audio/mpeg', 'text/plain', 'text/csv')),
  size integer not null check (size between 1 and 1048576),
  sha256 text not null, content bytea not null, added_at timestamptz not null default now(),
  unique (listing_id, name)
);
create table engine.digital_grant (
  order_id uuid primary key references engine.trade_order(order_id) on delete restrict,
  granted_at timestamptz not null default now(), opens integer not null default 0, revoked_at timestamptz
);
create table engine.digital_open (
  open_id bigint generated always as identity primary key,
  order_id uuid not null references engine.digital_grant(order_id) on delete restrict, file_id uuid not null, at timestamptz not null default now()
);
create table engine.rental_terms (
  listing_id uuid primary key references engine.listing(listing_id) on delete restrict,
  least_days integer not null default 1 check (least_days between 1 and 365),
  most_days integer not null default 30 check (most_days between 1 and 365),
  rest_days integer not null default 0 check (rest_days between 0 and 30),
  deposit_minor bigint not null default 0 check (deposit_minor between 0 and 1000000000000),
  late_minor bigint not null default 0 check (late_minor between 0 and 1000000000000),
  check (most_days >= least_days)
);
create table engine.rental (
  order_id uuid primary key references engine.trade_order(order_id) on delete restrict,
  listing_id uuid not null references engine.rental_terms(listing_id) on delete restrict,
  starts date not null, ends date not null, check (ends >= starts),
  units integer not null check (units > 0), rest_days integer not null,
  deposit_minor bigint not null, late_minor bigint not null,
  status text not null default 'reserved' check (status in ('reserved', 'out', 'back', 'cancelled')),
  out_on date, back_on date, late_days integer, kept_minor bigint not null default 0 check (kept_minor >= 0),
  note text not null default '' check (char_length(note) <= 1000)
);
create index rental_days_idx on engine.rental (listing_id, starts, ends) where status in ('reserved', 'out');
create table engine.member_plan (
  plan_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  membership_id uuid references engine.participant_profile(membership_id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  about text not null default '' check (char_length(about) <= 1000),
  price_minor bigint not null check (price_minor between 0 and 1000000000000), currency text not null check (currency ~ '^[A-Z]{3}$'),
  every text not null check (every in ('month', 'quarter', 'year')),
  off_bps integer not null check (off_bps between 0 and 9000),
  active boolean not null default true, revision integer not null default 1, created_at timestamptz not null default now()
);
create table engine.member (
  member_id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references engine.member_plan(plan_id) on delete restrict,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  status text not null default 'waiting' check (status in ('waiting', 'active', 'leaving', 'ended')),
  price_minor bigint not null, off_bps integer not null, every text not null,
  period_end timestamptz, joined_at timestamptz not null default now(), ended_at timestamptz
);
create unique index member_once_idx on engine.member (plan_id, account_id) where status <> 'ended';
create index member_account_idx on engine.member (account_id) where status in ('active', 'leaving');
create table engine.member_charge (
  charge_id uuid primary key default gen_random_uuid(),
  member_id uuid not null references engine.member(member_id) on delete restrict,
  starts timestamptz not null, ends timestamptz not null, amount_minor bigint not null,
  status text not null default 'due' check (status in ('due', 'paid', 'dropped')), reference text not null default '' check (char_length(reference) <= 200), paid_at timestamptz,
  unique (member_id, starts)
);
create table engine.repeat_order (
  repeat_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  listing_id uuid not null references engine.listing(listing_id) on delete restrict,
  variant_id uuid references engine.listing_variant(variant_id) on delete restrict,
  quantity integer not null check (quantity between 1 and 100000),
  every_days integer not null check (every_days between 1 and 365),
  most_minor bigint not null check (most_minor > 0),
  territory text[] not null, contact jsonb not null,
  next_on date not null, status text not null default 'on' check (status in ('on', 'paused', 'ended')),
  problem text, placed integer not null default 0, last_order uuid references engine.trade_order(order_id) on delete restrict, created_at timestamptz not null default now()
);
create index repeat_order_due_idx on engine.repeat_order (next_on) where status = 'on';
do $$ declare t text; r text; begin
  create trigger digital_open_append_only before update or delete on engine.digital_open for each row execute function engine.append_only();
  foreach t in array array['digital_item', 'digital_key', 'digital_file', 'digital_grant', 'digital_open', 'rental_terms', 'rental', 'member_plan', 'member', 'member_charge', 'repeat_order'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------- files and codes

create function engine.still_due(o engine.trade_order) returns bigint language sql stable set search_path = pg_catalog, engine as $$
  select o.amount_minor + coalesce((select delivery_minor from engine.order_detail where order_id = o.order_id), 0) - coalesce((select sum(case kind when 'received' then amount_minor else -amount_minor end) from engine.order_payment where order_id = o.order_id), 0)
$$;
create function engine.release_digital(p_order uuid) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare o engine.trade_order; d engine.digital_item; v_keys uuid[];
begin
  select * into o from engine.trade_order where order_id = p_order;
  select * into d from engine.digital_item where listing_id = o.listing_id;
  if not found or o.status = 'cancelled' or exists (select 1 from engine.digital_grant where order_id = p_order) then return; end if;
  if (case d.release when 'paid' then engine.still_due(o) > 0 else o.status = 'placed' end) then return; end if;
  if d.with_keys then
    v_keys := array(select key_id from engine.digital_key where listing_id = o.listing_id and order_id is null order by added_at, key_id limit o.quantity for update skip locked);
    -- Never half a delivery: the seller is told, and adding codes finishes it.
    if cardinality(v_keys) < o.quantity then insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (engine.member_account(o.membership_id), o.installation_id, 'digital_missing', p_order, left(o.title, 160)); return; end if;
    update engine.digital_key set order_id = p_order where key_id = any(v_keys);
  end if;
  insert into engine.digital_grant (order_id) values (p_order);
  insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (o.buyer_account, o.installation_id, 'digital_ready', p_order, left(o.title, 160));
end $$;
create function engine.digital_due() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if tg_table_name = 'trade_order' and to_jsonb(new) ->> 'status' = 'cancelled' then update engine.digital_grant set revoked_at = now() where order_id = new.order_id and revoked_at is null;
  else perform engine.release_digital(new.order_id); end if;
  return null;
end $$;
create trigger order_digital_due after update of status on engine.trade_order for each row execute function engine.digital_due();
create trigger payment_digital_due after insert on engine.order_payment for each row execute function engine.digital_due();

create function public.voiceup_engine_market_save_digital(p_listing_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, null); d engine.digital_item;
begin
  if l.kind <> 'product' then perform engine.fail('422', 'not_a_product'); end if;
  if exists (select 1 from engine.rental_terms where listing_id = p_listing_id) or exists (select 1 from engine.listing_variant where listing_id = p_listing_id and active) or exists (select 1 from engine.stock_control where listing_id = p_listing_id and managed_at is not null) then perform engine.fail('422', 'already_another_kind'); end if;
  perform engine.only_keys(p_input, array['release', 'withKeys', 'note', 'mostOpens']);
  begin insert into engine.digital_item (listing_id, release, with_keys, note, most_opens) values (p_listing_id, coalesce(p_input ->> 'release', 'paid'), coalesce((p_input ->> 'withKeys')::boolean, false), btrim(coalesce(p_input ->> 'note', '')), coalesce((p_input ->> 'mostOpens')::integer, 10))
    on conflict (listing_id) do update set release = excluded.release, with_keys = excluded.with_keys, note = excluded.note, most_opens = excluded.most_opens returning * into d;
  exception when check_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_digital'); end;
  -- With codes, as many can be sold as there are codes not promised to anybody.
  if d.with_keys then update engine.listing set stock = greatest((select count(*) from engine.digital_key where listing_id = p_listing_id and order_id is null) - (select coalesce(sum(o.quantity), 0) from engine.trade_order o where o.listing_id = p_listing_id and o.status <> 'cancelled' and not exists (select 1 from engine.digital_grant g where g.order_id = o.order_id)), 0) where listing_id = p_listing_id; end if;
  return jsonb_build_object('withKeys', d.with_keys);
end $$;
create function public.voiceup_engine_market_add_keys(p_listing_id uuid, p_keys jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare n integer; o record;
begin
  perform engine.my_listing(p_listing_id, null);
  if not exists (select 1 from engine.digital_item where listing_id = p_listing_id and with_keys) then perform engine.fail('422', 'no_codes_here'); end if;
  if jsonb_typeof(p_keys) is distinct from 'array' or jsonb_array_length(p_keys) not between 1 and 1000 or exists (select 1 from jsonb_array_elements(p_keys) k where jsonb_typeof(k) <> 'string') then perform engine.fail('400', 'invalid_digital'); end if;
  begin insert into engine.digital_key (listing_id, value) select p_listing_id, btrim(k) from jsonb_array_elements_text(p_keys) with ordinality x(k, i) order by i on conflict (listing_id, value) do nothing; get diagnostics n = row_count;
  exception when check_violation then perform engine.fail('400', 'invalid_digital'); end;
  update engine.listing set stock = stock + n where listing_id = p_listing_id;
  for o in select order_id from engine.trade_order t where listing_id = p_listing_id and status <> 'cancelled' and not exists (select 1 from engine.digital_grant g where g.order_id = t.order_id) order by created_at loop perform engine.release_digital(o.order_id); end loop;
  return jsonb_build_object('added', n, 'already', jsonb_array_length(p_keys) - n);
end $$;
create function public.voiceup_engine_market_add_file(p_listing_id uuid, p_name text, p_mime text, p_content text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v bytea; v_id uuid;
begin
  perform engine.my_listing(p_listing_id, null);
  if not exists (select 1 from engine.digital_item where listing_id = p_listing_id) then perform engine.fail('422', 'not_digital'); end if;
  if (select count(*) from engine.digital_file where listing_id = p_listing_id) >= 10 then perform engine.fail('429', 'too_many_files'); end if;
  if length(coalesce(p_content, '')) > 1500000 then perform engine.fail('413', 'file_too_large'); end if;
  begin v := decode(p_content, 'base64'); exception when others then perform engine.fail('400', 'invalid_file'); end;
  -- The first bytes must be what the name of the kind says, so a program cannot pass as a picture.
  if not coalesce(case p_mime when 'application/pdf' then substr(v, 1, 5) = '%PDF-'::bytea when 'application/zip' then substr(v, 1, 2) = 'PK'::bytea when 'application/epub+zip' then substr(v, 1, 2) = 'PK'::bytea when 'image/png' then substr(v, 1, 4) = '\x89504e47'::bytea when 'image/jpeg' then substr(v, 1, 3) = '\xffd8ff'::bytea when 'image/webp' then substr(v, 1, 4) = 'RIFF'::bytea and substr(v, 9, 4) = 'WEBP'::bytea
      when 'audio/mpeg' then substr(v, 1, 3) = 'ID3'::bytea or (get_byte(v, 0) = 255 and get_byte(v, 1) >= 224) when 'text/plain' then position('\x00'::bytea in v) = 0 when 'text/csv' then position('\x00'::bytea in v) = 0 end, false) then perform engine.fail('400', 'invalid_file'); end if;
  begin insert into engine.digital_file (listing_id, name, mime, size, sha256, content) values (p_listing_id, btrim(p_name), p_mime, length(v), encode(sha256(v), 'hex'), v) returning file_id into v_id;
  exception when unique_violation then perform engine.fail('409', 'file_exists'); when check_violation or not_null_violation then perform engine.fail('400', 'invalid_file'); end;
  return jsonb_build_object('fileId', v_id);
end $$;
create function public.voiceup_engine_market_remove_file(p_file_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare f engine.digital_file;
begin
  select * into f from engine.digital_file where file_id = p_file_id; if not found then perform engine.fail('404', 'file_not_found'); end if;
  perform engine.my_listing(f.listing_id, null);
  -- What somebody has bought stays available to them.
  if exists (select 1 from engine.digital_grant g join engine.trade_order o using (order_id) where o.listing_id = f.listing_id and g.revoked_at is null) then perform engine.fail('422', 'file_was_sold'); end if;
  delete from engine.digital_file where file_id = p_file_id; return jsonb_build_object('removed', true);
end $$;
create function public.voiceup_engine_market_digital_stock(p_listing_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare d engine.digital_item;
begin
  perform engine.my_listing(p_listing_id, null); select * into d from engine.digital_item where listing_id = p_listing_id; if not found then return 'null'; end if;
  return jsonb_build_object('release', d.release, 'withKeys', d.with_keys, 'note', d.note, 'mostOpens', d.most_opens, 'free', (select count(*) from engine.digital_key where listing_id = p_listing_id and order_id is null), 'given', (select count(*) from engine.digital_key where listing_id = p_listing_id and order_id is not null),
    'files', coalesce((select jsonb_agg(jsonb_build_object('fileId', file_id, 'name', name, 'size', size) order by name) from engine.digital_file where listing_id = p_listing_id), '[]'));
end $$;
-- What a buyer got with an order. The seller sees that it was given, not the codes again.
create function public.voiceup_engine_market_digital(p_order_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer', 'seller'); d engine.digital_item; g engine.digital_grant; v_buyer boolean := o.buyer_account = engine.actor_account(auth.uid());
begin
  select * into d from engine.digital_item where listing_id = o.listing_id; if not found then return 'null'; end if;
  select * into g from engine.digital_grant where order_id = p_order_id;
  return jsonb_build_object('waitsFor', case when g.order_id is null and o.status <> 'cancelled' then case when d.release = 'paid' and engine.still_due(o) > 0 then 'payment' when d.release = 'accepted' and o.status = 'placed' then 'seller' else 'codes' end end, 'given', g.granted_at, 'stopped', g.revoked_at is not null, 'opens', coalesce(g.opens, 0), 'mostOpens', d.most_opens)
    || case when v_buyer and g.order_id is not null and g.revoked_at is null then jsonb_build_object('note', d.note, 'codes', coalesce((select jsonb_agg(k.value order by k.added_at, k.key_id) from engine.digital_key k where k.order_id = p_order_id), '[]'), 'files', coalesce((select jsonb_agg(jsonb_build_object('fileId', f.file_id, 'name', f.name, 'size', f.size) order by f.name) from engine.digital_file f where f.listing_id = o.listing_id), '[]')) else '{}' end;
end $$;
create function public.voiceup_engine_market_open_file(p_order_id uuid, p_file_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer'); g engine.digital_grant; f engine.digital_file;
begin
  select * into g from engine.digital_grant where order_id = p_order_id for update;
  if not found or g.revoked_at is not null then perform engine.fail('403', 'not_given'); end if;
  select * into f from engine.digital_file where file_id = p_file_id and listing_id = o.listing_id; if not found then perform engine.fail('404', 'file_not_found'); end if;
  if g.opens >= (select most_opens from engine.digital_item where listing_id = o.listing_id) then perform engine.fail('429', 'opened_too_often'); end if;
  update engine.digital_grant set opens = opens + 1 where order_id = p_order_id; insert into engine.digital_open (order_id, file_id) values (p_order_id, p_file_id);
  return jsonb_build_object('name', f.name, 'mime', f.mime, 'sha256', f.sha256, 'content', encode(f.content, 'base64'));
end $$;

-- ---------------------------------------------------------------- lending

-- How many can still be lent on each day. A rest between two loans counts as taken.
create function engine.rental_free(p_listing uuid, p_from date, p_to date, p_rest integer) returns table (day date, free integer) language sql stable set search_path = pg_catalog, engine as $$
  select d::date, (l.stock - coalesce((select sum(r.units) from engine.rental r where r.listing_id = p_listing and r.status in ('reserved', 'out') and d::date between r.starts - p_rest and (case when r.status = 'out' then greatest(r.ends, current_date) else r.ends end) + r.rest_days), 0))::integer from engine.listing l, generate_series(p_from, p_to, interval '1 day') d where l.listing_id = p_listing
$$;
create function public.voiceup_engine_market_save_rental(p_listing_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, null);
begin
  if p_input is null then
    if exists (select 1 from engine.rental where listing_id = p_listing_id) then perform engine.fail('422', 'rental_was_used'); end if;
    delete from engine.rental_terms where listing_id = p_listing_id; return jsonb_build_object('rental', false);
  end if;
  if l.kind <> 'product' then perform engine.fail('422', 'not_a_product'); end if;
  if exists (select 1 from engine.digital_item where listing_id = p_listing_id) or exists (select 1 from engine.listing_variant where listing_id = p_listing_id and active) or exists (select 1 from engine.stock_control where listing_id = p_listing_id and managed_at is not null) then perform engine.fail('422', 'already_another_kind'); end if;
  perform engine.only_keys(p_input, array['leastDays', 'mostDays', 'restDays', 'depositMinor', 'lateMinor']);
  begin insert into engine.rental_terms (listing_id, least_days, most_days, rest_days, deposit_minor, late_minor) values (p_listing_id, coalesce((p_input ->> 'leastDays')::integer, 1), coalesce((p_input ->> 'mostDays')::integer, 30), coalesce((p_input ->> 'restDays')::integer, 0), coalesce((p_input ->> 'depositMinor')::bigint, 0), coalesce((p_input ->> 'lateMinor')::bigint, 0))
    on conflict (listing_id) do update set least_days = excluded.least_days, most_days = excluded.most_days, rest_days = excluded.rest_days, deposit_minor = excluded.deposit_minor, late_minor = excluded.late_minor;
  exception when check_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_rental'); end;
  return jsonb_build_object('rental', true);
end $$;
create function public.voiceup_engine_market_rental_days(p_listing_id uuid, p_from date) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; t engine.rental_terms; v_from date := greatest(coalesce(p_from, current_date), current_date);
begin
  select * into l from engine.listing where listing_id = p_listing_id and status = 'published'; select * into t from engine.rental_terms where listing_id = p_listing_id;
  if l.listing_id is null or t.listing_id is null or not engine.marketplace_live(l.installation_id) then perform engine.fail('404', 'listing_not_found'); end if;
  return (select jsonb_agg(jsonb_build_object('day', day, 'free', greatest(free, 0)) order by day) from engine.rental_free(p_listing_id, v_from, least(v_from, current_date + 365) + 41, t.rest_days));
end $$;
create function public.voiceup_engine_market_rent(p_listing_id uuid, p_starts date, p_ends date, p_units integer, p_territory jsonb, p_contact jsonb, p_seen_total_minor bigint, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); l engine.listing; t engine.rental_terms; o engine.trade_order; v_place text[]; v_days integer := p_ends - p_starts + 1; v_day bigint; v_total bigint; v_contact jsonb;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  select * into l from engine.listing where listing_id = p_listing_id for update; select * into t from engine.rental_terms where listing_id = p_listing_id;
  if l.listing_id is null or t.listing_id is null or l.status <> 'published' then perform engine.fail('404', 'listing_not_found'); end if;
  select * into o from engine.trade_order where installation_id = l.installation_id and buyer_account = v_me and creation_key = p_idempotency_key;
  if found then return jsonb_build_object('orderId', o.order_id, 'replayed', true); end if;
  perform engine.require_trading(l.installation_id, 'listings');
  if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if;
  if p_units is null or p_units not between 1 and 100000 or v_days is null or p_starts < current_date or p_starts > current_date + 365 then perform engine.fail('400', 'invalid_rental'); end if;
  if v_days < t.least_days or v_days > t.most_days then perform engine.fail('422', 'rental_length', t.least_days || '-' || t.most_days); end if;
  v_place := engine.text_path(p_territory); if not engine.covers(l.territory, v_place) then perform engine.fail('422', 'not_delivered_here'); end if; perform engine.require_right(l.installation_id, l.membership_id, v_place, l.category);
  -- Quantity prices count days here: "from 7 days, 10% less".
  v_day := engine.member_price(engine.unit_price(l.price_minor, coalesce((select tiers from engine.listing_terms where listing_id = p_listing_id), '[]'), v_days), l.installation_id, l.membership_id, v_me); v_total := v_day * v_days * p_units;
  if v_total is distinct from p_seen_total_minor then perform engine.fail('409', 'price_changed', v_total::text); end if;
  if exists (select 1 from engine.rental_free(p_listing_id, p_starts, p_ends, t.rest_days) where free < p_units) then perform engine.fail('409', 'not_free_then'); end if;
  v_contact := engine.check_contact(p_contact, true);
  o := engine.create_order(l.installation_id, v_me, l.membership_id, l.listing_id, null, l.title, p_units, v_total, l.currency, v_place, null, p_idempotency_key);
  insert into engine.rental (order_id, listing_id, starts, ends, units, rest_days, deposit_minor, late_minor) values (o.order_id, p_listing_id, p_starts, p_ends, p_units, t.rest_days, t.deposit_minor * p_units, t.late_minor * p_units);
  insert into engine.order_detail (order_id, unit_minor, tax_bps, contact) values (o.order_id, v_day, coalesce((select tax_bps from engine.listing_terms where listing_id = p_listing_id), 0), v_contact);
  return jsonb_build_object('orderId', o.order_id, 'amountMinor', v_total, 'depositMinor', t.deposit_minor * p_units, 'replayed', false);
end $$;
-- Whatever the way in, goods that are lent can only be ordered with their days.
create function engine.rental_guard() returns trigger language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if exists (select 1 from engine.rental_terms where listing_id = new.listing_id) and not exists (select 1 from engine.rental where order_id = new.order_id) then perform engine.fail('422', 'rental_required'); end if;
  return null;
end $$;
create constraint trigger rental_kept after insert on engine.trade_order deferrable initially deferred for each row when (new.listing_id is not null) execute function engine.rental_guard();
create function engine.rental_cancelled() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  update engine.rental set status = 'cancelled' where order_id = new.order_id and status = 'reserved';
  -- An ordinary cancelled order gives its pieces back; a loan never took them.
  if found then update engine.listing set stock = stock - new.quantity where listing_id = new.listing_id;
  elsif exists (select 1 from engine.rental where order_id = new.order_id) then perform engine.fail('422', 'rental_is_out'); end if;
  return null;
end $$;
create trigger rental_cancelled after update of status on engine.trade_order for each row when (new.status = 'cancelled' and old.status <> 'cancelled') execute function engine.rental_cancelled();
create function public.voiceup_engine_market_rental_step(p_order_id uuid, p_step text, p_on date, p_kept_minor bigint, p_note text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer', 'seller'); r engine.rental; v_on date := coalesce(p_on, current_date); v_late integer; v_due bigint;
begin
  select * into r from engine.rental where order_id = p_order_id for update; if not found then perform engine.fail('404', 'rental_not_found'); end if;
  if p_step is null then null;
  elsif not engine.owns_membership(o.membership_id) then perform engine.fail('403', 'seller_only');
  elsif p_step = 'out' and r.status = 'reserved' and o.status in ('accepted', 'fulfilled') then
    if v_on > current_date then perform engine.fail('400', 'invalid_rental'); end if;
    update engine.rental set status = 'out', out_on = v_on where order_id = p_order_id returning * into r;
  elsif p_step = 'back' and r.status = 'out' then
    if v_on > current_date or v_on < r.out_on then perform engine.fail('400', 'invalid_rental'); end if;
    v_late := greatest(v_on - r.ends, 0); v_due := least(r.late_minor * v_late, r.deposit_minor);
    -- Never more than the deposit is kept; anything beyond belongs in a case.
    if coalesce(p_kept_minor, 0) < 0 or coalesce(p_kept_minor, 0) > r.deposit_minor - v_due then perform engine.fail('422', 'more_than_deposit', (r.deposit_minor - v_due)::text); end if;
    if coalesce(p_kept_minor, 0) > 0 and btrim(coalesce(p_note, '')) = '' then perform engine.fail('400', 'reason_required'); end if;
    begin update engine.rental set status = 'back', back_on = v_on, late_days = v_late, kept_minor = v_due + coalesce(p_kept_minor, 0), note = btrim(coalesce(p_note, '')) where order_id = p_order_id returning * into r; exception when check_violation then perform engine.fail('400', 'invalid_rental'); end;
  else perform engine.fail('422', 'step_not_allowed'); end if;
  if p_step is not null then perform engine.log_trade(o.installation_id, 'order', p_order_id, 'rental_' || p_step); perform engine.tell(o.buyer_account, o.installation_id, 'rental_' || p_step, p_order_id, o.title); end if;
  return jsonb_build_object('starts', r.starts, 'ends', r.ends, 'units', r.units, 'status', r.status, 'depositMinor', r.deposit_minor, 'lateMinor', r.late_minor, 'outOn', r.out_on, 'backOn', r.back_on, 'lateDays', r.late_days, 'keptMinor', r.kept_minor, 'returnMinor', case when r.status = 'back' then r.deposit_minor - r.kept_minor end, 'note', r.note, 'late', r.status = 'out' and r.ends < current_date);
end $$;

-- ---------------------------------------------------------------- plans a buyer joins

create function engine.member_price(p_unit bigint, p_installation uuid, p_seller uuid, p_account uuid) returns bigint language sql stable set search_path = pg_catalog, engine as $$
  select round(p_unit * (10000 - coalesce((select max(m.off_bps) from engine.member m join engine.member_plan p using (plan_id) where m.account_id = p_account and m.status in ('active', 'leaving') and m.period_end > now() and p.installation_id = p_installation and (p.membership_id is null or p.membership_id = p_seller)), 0)) / 10000.0)::bigint
$$;
-- The seller a plan belongs to, or null for the marketplace's own; refuses everybody else.
create function engine.plan_seller(p_installation uuid, p_scope text) returns uuid language plpgsql stable set search_path = pg_catalog, engine as $$
declare v uuid;
begin
  perform engine.require_trading(p_installation, 'listings');
  if p_scope = 'marketplace' then perform engine.require_operator(p_installation); return null; end if;
  v := coalesce(engine.my_selling_membership(p_installation, 'product'), engine.my_selling_membership(p_installation, 'service'));
  if p_scope is distinct from 'seller' or v is null then perform engine.fail('404', 'seller_not_found'); end if; return v;
end $$;
create function public.voiceup_engine_market_save_member_plan(p_installation_id uuid, p_scope text, p_plan_id uuid, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.plan_seller(p_installation_id, p_scope); p engine.member_plan;
begin
  perform engine.only_keys(p_input, array['name', 'about', 'priceMinor', 'currency', 'every', 'offBps', 'active']);
  begin
    if p_plan_id is null then insert into engine.member_plan (installation_id, membership_id, name, about, price_minor, currency, every, off_bps) values (p_installation_id, v, btrim(p_input ->> 'name'), btrim(coalesce(p_input ->> 'about', '')), (p_input ->> 'priceMinor')::bigint, p_input ->> 'currency', p_input ->> 'every', (p_input ->> 'offBps')::integer) returning * into p;
    else
      select * into p from engine.member_plan where plan_id = p_plan_id and installation_id = p_installation_id and membership_id is not distinct from v for update;
      if not found then perform engine.fail('404', 'plan_not_found'); end if; if p.revision is distinct from p_expected_revision then perform engine.fail('409', 'plan_revision_conflict', p.revision::text); end if;
      -- People who joined keep the price and benefit they joined with.
      update engine.member_plan set name = btrim(p_input ->> 'name'), about = btrim(coalesce(p_input ->> 'about', '')), price_minor = (p_input ->> 'priceMinor')::bigint, every = p_input ->> 'every', off_bps = (p_input ->> 'offBps')::integer, active = coalesce((p_input ->> 'active')::boolean, true), revision = revision + 1 where plan_id = p_plan_id returning * into p;
    end if;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_plan'); end;
  return jsonb_build_object('planId', p.plan_id, 'revision', p.revision);
end $$;
create function public.voiceup_engine_market_member_plans(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid());
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('planId', p.plan_id, 'name', p.name, 'about', p.about, 'seller', s.display_name, 'priceMinor', p.price_minor, 'currency', p.currency, 'every', p.every, 'offBps', p.off_bps, 'active', p.active, 'revision', p.revision, 'mine', case when p.membership_id is null then engine.can(auth.uid(), p_installation_id, 'engine.installation.manage') else engine.owns_membership(p.membership_id) end,
      'joined', (select jsonb_build_object('memberId', m.member_id, 'status', m.status, 'periodEnd', m.period_end, 'priceMinor', m.price_minor, 'offBps', m.off_bps, 'due', (select c.amount_minor from engine.member_charge c where c.member_id = m.member_id and c.status = 'due' order by c.starts limit 1)) from engine.member m where m.plan_id = p.plan_id and m.account_id = v_me and m.status <> 'ended')) order by p.created_at)
    from engine.member_plan p left join engine.participant_profile s using (membership_id) where p.installation_id = p_installation_id and engine.marketplace_live(p_installation_id) and (p.active or exists (select 1 from engine.member m where m.plan_id = p.plan_id and m.account_id = v_me and m.status <> 'ended') or case when p.membership_id is null then engine.can(auth.uid(), p_installation_id, 'engine.installation.manage') else engine.owns_membership(p.membership_id) end)), '[]');
end $$;
create function public.voiceup_engine_market_join_plan(p_plan_id uuid, p_seen_price_minor bigint) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); p engine.member_plan; m engine.member; v_end timestamptz;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into p from engine.member_plan where plan_id = p_plan_id and active; if not found then perform engine.fail('404', 'plan_not_found'); end if;
  perform engine.require_trading(p.installation_id, 'listings'); perform engine.require_policies(v_me, p.installation_id, 'order');
  if p.membership_id is not null and engine.owns_membership(p.membership_id) then perform engine.fail('422', 'own_listing'); end if;
  if p.price_minor is distinct from p_seen_price_minor then perform engine.fail('409', 'price_changed', p.price_minor::text); end if;
  v_end := now() + case p.every when 'month' then interval '1 month' when 'quarter' then interval '3 months' else interval '1 year' end;
  begin insert into engine.member (plan_id, account_id, status, price_minor, off_bps, every, period_end) values (p_plan_id, v_me, case when p.price_minor = 0 then 'active' else 'waiting' end, p.price_minor, p.off_bps, p.every, case when p.price_minor = 0 then v_end end) returning * into m; exception when unique_violation then perform engine.fail('409', 'already_joined'); end;
  insert into engine.member_charge (member_id, starts, ends, amount_minor, status, paid_at) values (m.member_id, now(), v_end, p.price_minor, case when p.price_minor = 0 then 'paid' else 'due' end, case when p.price_minor = 0 then now() end);
  if p.membership_id is null then perform engine.tell_operators(p.installation_id, 'member_joined', m.member_id, p.name); else perform engine.tell(engine.member_account(p.membership_id), p.installation_id, 'member_joined', m.member_id, p.name); end if;
  return jsonb_build_object('memberId', m.member_id, 'status', m.status);
end $$;
create function public.voiceup_engine_market_leave_plan(p_member_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare m engine.member;
begin
  select * into m from engine.member where member_id = p_member_id and account_id = engine.actor_account(auth.uid()) for update; if not found or m.status = 'ended' then perform engine.fail('404', 'plan_not_found'); end if;
  -- What was paid for is kept until its end; what was not paid ends now.
  update engine.member set status = case when status in ('active', 'leaving') and period_end > now() then 'leaving' else 'ended' end, ended_at = case when status = 'waiting' then now() end where member_id = p_member_id returning * into m;
  update engine.member_charge set status = 'dropped' where member_id = p_member_id and status = 'due'; return jsonb_build_object('status', m.status, 'until', m.period_end);
end $$;
create function public.voiceup_engine_market_members(p_installation_id uuid, p_scope text) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.plan_seller(p_installation_id, p_scope);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('memberId', m.member_id, 'plan', p.name, 'buyer', 'M-' || upper(left(md5(m.member_id::text), 6)), 'status', m.status, 'periodEnd', m.period_end, 'currency', p.currency, 'due', (select jsonb_build_object('chargeId', c.charge_id, 'amountMinor', c.amount_minor, 'starts', c.starts) from engine.member_charge c where c.member_id = m.member_id and c.status = 'due' order by c.starts limit 1)) order by m.joined_at desc) from engine.member m join engine.member_plan p using (plan_id) where p.installation_id = p_installation_id and p.membership_id is not distinct from v), '[]');
end $$;
create function public.voiceup_engine_market_member_payment(p_charge_id uuid, p_reference text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare c engine.member_charge; m engine.member; p engine.member_plan;
begin
  select * into c from engine.member_charge where charge_id = p_charge_id for update; if not found then perform engine.fail('404', 'charge_not_found'); end if;
  select * into m from engine.member where member_id = c.member_id for update; select * into p from engine.member_plan where plan_id = m.plan_id;
  if engine.plan_seller(p.installation_id, case when p.membership_id is null then 'marketplace' else 'seller' end) is distinct from p.membership_id then perform engine.fail('404', 'charge_not_found'); end if;
  if c.status = 'paid' then return jsonb_build_object('status', m.status, 'replayed', true); end if;
  if c.status <> 'due' or m.status = 'ended' then perform engine.fail('422', 'charge_closed'); end if;
  if m.status = 'waiting' then c.starts := now(); c.ends := now() + (c.ends - c.starts); c.ends := now() + case m.every when 'month' then interval '1 month' when 'quarter' then interval '3 months' else interval '1 year' end; end if;
  begin update engine.member_charge set status = 'paid', paid_at = now(), reference = btrim(coalesce(p_reference, '')), starts = c.starts, ends = c.ends where charge_id = p_charge_id; exception when check_violation then perform engine.fail('400', 'invalid_payment'); end;
  update engine.member set status = case when status = 'leaving' then 'leaving' else 'active' end, period_end = greatest(coalesce(period_end, c.ends), c.ends) where member_id = m.member_id returning * into m;
  perform engine.tell(m.account_id, p.installation_id, 'member_paid', m.member_id, p.name); return jsonb_build_object('status', m.status, 'until', m.period_end);
end $$;

-- ---------------------------------------------------------------- orders that repeat

create function public.voiceup_engine_market_repeat(p_installation_id uuid, p_repeat_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); r engine.repeat_order; l engine.listing; v_status text;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_repeat_id is not null then
    perform engine.only_keys(p_input, array['status', 'nextOn']); v_status := p_input ->> 'status';
    begin update engine.repeat_order set status = coalesce(v_status, status), problem = null, next_on = greatest(coalesce((p_input ->> 'nextOn')::date, next_on), current_date) where repeat_id = p_repeat_id and account_id = v_me and status <> 'ended' returning * into r; exception when check_violation or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_repeat'); end;
    if not found then perform engine.fail('404', 'repeat_not_found'); end if;
  else
    perform engine.only_keys(p_input, array['listingId', 'variantId', 'quantity', 'everyDays', 'mostMinor', 'territory', 'contact', 'nextOn']);
    select * into l from engine.listing where listing_id::text = p_input ->> 'listingId' and installation_id = p_installation_id and status = 'published' and kind = 'product'; if not found then perform engine.fail('404', 'listing_not_found'); end if;
    perform engine.require_trading(p_installation_id, 'listings'); if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if;
    if exists (select 1 from engine.rental_terms where listing_id = l.listing_id) or exists (select 1 from engine.digital_item where listing_id = l.listing_id) then perform engine.fail('422', 'cannot_repeat'); end if;
    if (p_input ->> 'variantId' is null) = exists (select 1 from engine.listing_variant where listing_id = l.listing_id and active) or (p_input ->> 'variantId' is not null and not exists (select 1 from engine.listing_variant where variant_id::text = p_input ->> 'variantId' and listing_id = l.listing_id and active)) then perform engine.fail('422', 'option_required'); end if;
    if not engine.covers(l.territory, engine.text_path(p_input -> 'territory')) then perform engine.fail('422', 'not_delivered_here'); end if;
    if (select count(*) from engine.repeat_order where account_id = v_me and installation_id = p_installation_id and status <> 'ended') >= 50 then perform engine.fail('429', 'too_many_repeats'); end if;
    begin insert into engine.repeat_order (installation_id, account_id, listing_id, variant_id, quantity, every_days, most_minor, territory, contact, next_on) values (p_installation_id, v_me, l.listing_id, (p_input ->> 'variantId')::uuid, (p_input ->> 'quantity')::integer, (p_input ->> 'everyDays')::integer, (p_input ->> 'mostMinor')::bigint, engine.text_path(p_input -> 'territory'), engine.check_contact(p_input -> 'contact', true), greatest(coalesce((p_input ->> 'nextOn')::date, current_date + (p_input ->> 'everyDays')::integer), current_date)) returning * into r;
    exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_repeat'); end;
  end if;
  return jsonb_build_object('repeatId', r.repeat_id, 'status', r.status, 'nextOn', r.next_on);
end $$;
create function public.voiceup_engine_market_repeats(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('repeatId', r.repeat_id, 'title', l.title, 'option', v.label, 'quantity', r.quantity, 'everyDays', r.every_days, 'mostMinor', r.most_minor, 'currency', l.currency, 'nextOn', r.next_on, 'status', r.status, 'problem', r.problem, 'placed', r.placed, 'lastOrder', r.last_order) order by r.status = 'ended', r.next_on), '[]') from engine.repeat_order r join engine.listing l using (listing_id) left join engine.listing_variant v on v.variant_id = r.variant_id where r.installation_id = p_installation_id and auth.uid() is not null and r.account_id = engine.actor_account(auth.uid())
$$;
-- The scheduler acts for the person who set the order up, and the record says so.
create function engine.as_person(p_account uuid) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare v uuid;
begin
  if p_account is not null then select auth_user_id into v from public.voiceup_accounts where account_id = p_account; end if;
  perform set_config('request.jwt.claim.sub', coalesce(v::text, ''), true); perform set_config('request.jwt.claims', case when v is null then '{"role":"service_role"}' else jsonb_build_object('sub', v, 'role', 'authenticated')::text end, true);
end $$;
create function engine.repeat_once(r engine.repeat_order) returns text language plpgsql set search_path = pg_catalog, engine as $$
declare l engine.listing; v engine.listing_variant; t engine.listing_terms; d engine.delivery_rule; o engine.trade_order; v_unit bigint; v_goods bigint; v_fee bigint := 0; v_note text := '';
begin
  select * into l from engine.listing where listing_id = r.listing_id for update;
  select * into v from engine.listing_variant where variant_id = r.variant_id; select * into t from engine.listing_terms where listing_id = r.listing_id;
  if l.status <> 'published' or (r.variant_id is not null and not v.active) or not engine.marketplace_live(r.installation_id) or not engine.participant_covers(r.installation_id, l.membership_id, r.territory, l.category) or not exists (select 1 from engine.membership where membership_id = l.membership_id and status = 'active') then return 'not_offered'; end if;
  if (case when r.variant_id is null then l.stock else v.stock end) < r.quantity or r.quantity < coalesce(t.min_quantity, 1) then return 'out_of_stock'; end if;
  v_unit := engine.member_price(engine.unit_price(coalesce(v.price_minor, l.price_minor), coalesce(t.tiers, '[]'), r.quantity), r.installation_id, l.membership_id, r.account_id); v_goods := v_unit * r.quantity;
  if exists (select 1 from engine.delivery_rule where membership_id = l.membership_id) then
    select * into d from engine.delivery_rule where membership_id = l.membership_id and engine.covers(territory, r.territory) order by method = 'delivery' desc, cardinality(territory) desc, fee_minor limit 1;
    if not found then return 'no_delivery'; end if; v_fee := case when d.free_from_minor <= v_goods then 0 else d.fee_minor end;
  end if;
  if v_goods + v_fee > r.most_minor then return 'dearer'; end if;
  begin perform engine.require_policies(r.account_id, r.installation_id, 'order'); exception when others then return 'policy'; end;
  if r.variant_id is not null then update engine.listing_variant set stock = stock - r.quantity where variant_id = r.variant_id; end if;
  update engine.listing set stock = stock - r.quantity where listing_id = r.listing_id;
  o := engine.create_order(r.installation_id, r.account_id, l.membership_id, l.listing_id, null, l.title, r.quantity, v_goods, l.currency, r.territory, null, 'repeat:' || r.repeat_id || ':' || r.placed + 1);
  insert into engine.order_detail (order_id, variant_id, variant_label, unit_minor, tax_bps, return_days, method, delivery_minor, eta_days, delivery_note, contact) values (o.order_id, r.variant_id, v.label, v_unit, coalesce(t.tax_bps, 0), coalesce(t.return_days, 0), coalesce(d.method, 'arrange'), v_fee, d.eta_days, coalesce(d.note, ''), r.contact);
  update engine.repeat_order set last_order = o.order_id, placed = placed + 1 where repeat_id = r.repeat_id;
  return null;
end $$;
create function public.voiceup_engine_selling_tick(p_limit integer default 100) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.repeat_order; m record; v text; n_placed integer := 0; n_held integer := 0; n_charged integer := 0; n_ended integer := 0; v_most integer := least(greatest(p_limit, 1), 1000);
begin
  for r in select * from engine.repeat_order where status = 'on' and next_on <= current_date order by next_on, repeat_id limit v_most for update skip locked loop
    -- One order that cannot be placed never holds up the others.
    perform engine.as_person(r.account_id); begin v := engine.repeat_once(r); exception when others then v := 'failed'; end; perform engine.as_person(null);
    -- Missing goods are tried again tomorrow, at most a week. A higher price or an unread policy waits for the person.
    update engine.repeat_order set problem = v, next_on = case when v is null then greatest(next_on + every_days, current_date + 1) when v = 'out_of_stock' and next_on > current_date - 7 then next_on else next_on end, status = case when v is null or (v = 'out_of_stock' and next_on > current_date - 7) then 'on' else 'paused' end where repeat_id = r.repeat_id;
    if v is null then n_placed := n_placed + 1; else n_held := n_held + 1; if r.problem is distinct from v then insert into engine.notice (account_id, installation_id, kind, subject_id, title) select r.account_id, r.installation_id, 'repeat_held', r.repeat_id, l.title from engine.listing l where l.listing_id = r.listing_id; end if; end if;
  end loop;
  for m in select x.*, p.installation_id, p.name from engine.member x join engine.member_plan p using (plan_id) where x.status in ('active', 'leaving') and x.period_end <= now() + interval '7 days' order by x.period_end, x.member_id limit v_most for update of x skip locked loop
    if m.status = 'active' and m.price_minor > 0 then
      insert into engine.member_charge (member_id, starts, ends, amount_minor) values (m.member_id, m.period_end, m.period_end + case m.every when 'month' then interval '1 month' when 'quarter' then interval '3 months' else interval '1 year' end, m.price_minor) on conflict (member_id, starts) do nothing;
      if found then n_charged := n_charged + 1; insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (m.account_id, m.installation_id, 'member_due', m.member_id, m.name); end if;
    elsif m.status = 'active' and m.period_end <= now() then update engine.member set period_end = m.period_end + case m.every when 'month' then interval '1 month' when 'quarter' then interval '3 months' else interval '1 year' end where member_id = m.member_id;
    end if;
    -- The better price stops at the end of what was paid; the plan itself ends a week later.
    if (m.status = 'leaving' and m.period_end <= now()) or (m.status = 'active' and m.price_minor > 0 and m.period_end <= now() - interval '7 days') then
      update engine.member set status = 'ended', ended_at = now() where member_id = m.member_id; update engine.member_charge set status = 'dropped' where member_id = m.member_id and status = 'due'; n_ended := n_ended + 1; insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (m.account_id, m.installation_id, 'member_ended', m.member_id, m.name);
    end if;
  end loop;
  return jsonb_build_object('placed', n_placed, 'held', n_held, 'charged', n_charged, 'ended', n_ended);
end $$;

-- How a listing is sold, and what the reader's own plan makes of the price.
create function public.voiceup_engine_market_selling(p_listing_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; v_me uuid := case when auth.uid() is not null then engine.actor_account(auth.uid()) end;
begin
  select * into l from engine.listing where listing_id = p_listing_id and (status = 'published' or (auth.uid() is not null and engine.owns_membership(membership_id)));
  if not found or not engine.marketplace_live(l.installation_id) then perform engine.fail('404', 'listing_not_found'); end if;
  return jsonb_build_object('digital', (select jsonb_build_object('release', release, 'codes', with_keys, 'files', (select count(*) from engine.digital_file f where f.listing_id = d.listing_id)) from engine.digital_item d where listing_id = p_listing_id),
    'rental', (select jsonb_build_object('leastDays', least_days, 'mostDays', most_days, 'restDays', rest_days, 'depositMinor', deposit_minor, 'lateMinor', late_minor) from engine.rental_terms where listing_id = p_listing_id),
    'memberUnitMinor', case when v_me is not null then nullif(engine.member_price(l.price_minor, l.installation_id, l.membership_id, v_me), l.price_minor) end,
    'offBps', case when v_me is not null then 10000 - (engine.member_price(10000, l.installation_id, l.membership_id, v_me))::integer else 0 end,
    'plans', coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'offBps', p.off_bps, 'priceMinor', p.price_minor, 'currency', p.currency, 'every', p.every) order by p.off_bps desc) from engine.member_plan p where p.installation_id = l.installation_id and p.active and (p.membership_id is null or p.membership_id = l.membership_id) and (v_me is null or not exists (select 1 from engine.member m where m.plan_id = p.plan_id and m.account_id = v_me and m.status <> 'ended'))), '[]'));
end $$;

create or replace function engine.price_cart(p_installation uuid, p_account uuid, p_territory text[], p_code text, p_methods jsonb) returns jsonb language plpgsql stable
set search_path = pg_catalog, engine as $$
declare v_lines jsonb; c engine.coupon; v_eligible bigint := 0; v_off bigint := 0; v_coupon_problem text; v_shares jsonb; v_goods bigint; v_delivery bigint; v_currency text; v_uses integer; v_mine integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object('listingId', x.listing_id, 'variantId', x.variant_id, 'title', x.title, 'option', x.label, 'kind', x.kind, 'membershipId', x.membership_id, 'seller', x.display_name,
      'category', to_jsonb(x.category), 'quantity', x.quantity, 'minQuantity', x.min_quantity, 'stock', x.left_in_stock, 'unitMinor', x.unit, 'grossMinor', x.unit * x.quantity, 'currency', x.currency, 'taxBps', x.tax_bps,
      'returnDays', x.return_days, 'problem', x.problem) order by x.display_name, x.membership_id, x.added_at, x.listing_id, x.variant_id), '[]') into v_lines
  from (
    select i.listing_id, i.variant_id, i.quantity, i.added_at, l.title, l.kind, l.membership_id, l.category, l.currency, p.display_name, v.label, coalesce(t.min_quantity, 1) min_quantity,
      coalesce(t.tax_bps, 0) tax_bps, coalesce(t.return_days, 0) return_days, case when i.variant_id is null then l.stock else v.stock end left_in_stock,
      engine.member_price(engine.unit_price(coalesce(v.price_minor, l.price_minor), coalesce(t.tiers, '[]'), i.quantity), p_installation, l.membership_id, p_account) unit,
      case when l.status <> 'published' or m.status <> 'active' or (i.variant_id is not null and not v.active) or (i.variant_id is null and exists (select 1 from engine.listing_variant o where o.listing_id = l.listing_id and o.active))
          or exists (select 1 from engine.service_schedule s where s.listing_id = l.listing_id) or exists (select 1 from engine.rental_terms h where h.listing_id = l.listing_id) or not engine.marketplace_feature(p_installation, 'listings') then 'unavailable'
        when p_territory is not null and not (engine.covers(l.territory, p_territory) and engine.participant_covers(p_installation, l.membership_id, p_territory, l.category)
          and engine.membership_scope_covers(l.membership_id, p_territory)) then 'not_delivered_here'
        when i.quantity < coalesce(t.min_quantity, 1) then 'min_quantity'
        when case when i.variant_id is null then l.stock else v.stock end < i.quantity then 'insufficient_stock' end problem
    from engine.cart_item i join engine.listing l using (listing_id) join engine.participant_profile p on p.membership_id = l.membership_id join engine.membership m on m.membership_id = l.membership_id
      left join engine.listing_variant v on v.variant_id = i.variant_id left join engine.listing_terms t on t.listing_id = l.listing_id
    where i.installation_id = p_installation and i.account_id = p_account) x;
  v_currency := v_lines -> 0 ->> 'currency';
  if nullif(btrim(coalesce(p_code, '')), '') is not null then
    select * into c from engine.coupon where installation_id = p_installation and code = upper(btrim(p_code)) and status = 'active' and starts_at <= now() and (ends_at is null or ends_at > now());
    if not found then v_coupon_problem := 'coupon_not_found';
    else
      select coalesce(sum((l ->> 'grossMinor')::bigint), 0) into v_eligible from jsonb_array_elements(v_lines) l where l ->> 'problem' is null
        and (c.membership_id is null or (l ->> 'membershipId')::uuid = c.membership_id) and engine.covers(c.category, array(select jsonb_array_elements_text(l -> 'category')));
      -- A use counts while anything bought with it still stands.
      select count(*), count(*) filter (where k.buyer_account = p_account) into v_uses, v_mine from engine.checkout k where k.coupon_id = c.coupon_id
        and exists (select 1 from engine.order_detail d join engine.trade_order o using (order_id) where d.checkout_id = k.checkout_id and o.status <> 'cancelled');
      v_coupon_problem := case when v_eligible = 0 or (c.currency is not null and c.currency <> v_currency) then 'coupon_not_applicable' when v_eligible < c.min_minor then 'coupon_minimum'
        when v_uses >= c.max_uses or v_mine >= c.max_per_buyer then 'coupon_used_up'
        when c.first_order_only and exists (select 1 from engine.trade_order o where o.installation_id = p_installation and o.buyer_account = p_account and o.status <> 'cancelled') then 'coupon_first_order' end;
      if v_coupon_problem is null then
        v_off := least(v_eligible, coalesce(c.max_off_minor, v_eligible), case c.kind when 'percent' then round(v_eligible * c.value / 10000.0)::bigint else c.value end);
      end if;
    end if;
  end if;
  -- The discount is shared over the eligible lines by value; running totals keep the parts adding up exactly.
  select coalesce(jsonb_agg(l || jsonb_build_object('discountMinor', off, 'netMinor', (l ->> 'grossMinor')::bigint - off) order by n), '[]') into v_lines from (
    select l, n, case when ok and v_off > 0 then round(v_off::numeric * running / v_eligible)::bigint - round(v_off::numeric * (running - gross) / v_eligible)::bigint else 0 end off from (
      select l, n, ok, gross, sum(case when ok then gross else 0 end) over (order by n) running from (
        select l, n, (l ->> 'grossMinor')::bigint gross, l ->> 'problem' is null and c.coupon_id is not null and (c.membership_id is null or (l ->> 'membershipId')::uuid = c.membership_id)
          and engine.covers(c.category, array(select jsonb_array_elements_text(l -> 'category'))) ok
        from jsonb_array_elements(v_lines) with ordinality e(l, n)) a) b) z;
  select coalesce(jsonb_agg(jsonb_build_object('membershipId', s.member, 'seller', s.seller, 'goodsMinor', s.goods, 'choices', coalesce(ch.choices, '[]'), 'method', coalesce(pick.method, 'arrange'),
      'feeMinor', coalesce(case when pick.free_from_minor <= s.goods then 0 else pick.fee_minor end, 0), 'etaDays', pick.eta_days, 'note', coalesce(pick.note, ''),
      'problem', case when p_territory is not null and s.ships and s.has_rules and pick.method is null then 'no_delivery' end) order by s.seller, s.member), '[]') into v_shares
  from (select (l ->> 'membershipId')::uuid member, min(l ->> 'seller') seller, sum((l ->> 'netMinor')::bigint)::bigint goods, bool_or(l ->> 'kind' = 'product') ships,
      bool_or(exists (select 1 from engine.delivery_rule r where r.membership_id = (l ->> 'membershipId')::uuid)) has_rules
    from jsonb_array_elements(v_lines) l where l ->> 'problem' is null group by 1) s
  left join lateral (select jsonb_agg(jsonb_build_object('method', q.method, 'feeMinor', case when q.free_from_minor <= s.goods then 0 else q.fee_minor end, 'etaDays', q.eta_days, 'note', q.note) order by q.method) choices
    from (select distinct on (r.method) r.* from engine.delivery_rule r where s.ships and r.membership_id = s.member and p_territory is not null and engine.covers(r.territory, p_territory)
      order by r.method, cardinality(r.territory) desc, r.fee_minor) q) ch on true
  left join lateral (select r.* from engine.delivery_rule r where s.ships and r.membership_id = s.member and p_territory is not null and engine.covers(r.territory, p_territory)
    order by r.method = coalesce(p_methods ->> s.member::text, 'delivery') desc, cardinality(r.territory) desc, r.fee_minor limit 1) pick on true;
  select coalesce(sum((l ->> 'grossMinor')::bigint), 0) into v_goods from jsonb_array_elements(v_lines) l where l ->> 'problem' is null;
  select coalesce(sum((s ->> 'feeMinor')::bigint), 0) into v_delivery from jsonb_array_elements(v_shares) s;
  return jsonb_build_object('lines', v_lines, 'shares', v_shares, 'currency', v_currency, 'goodsMinor', v_goods, 'discountMinor', v_off, 'deliveryMinor', v_delivery, 'totalMinor', v_goods - v_off + v_delivery,
    'couponId', case when v_off > 0 then c.coupon_id end, 'couponFundedByMarketplace', c.coupon_id is not null and c.membership_id is null, 'couponProblem', v_coupon_problem,
    'ready', p_territory is not null and jsonb_array_length(v_lines) > 0 and v_coupon_problem is null and not exists (select 1 from jsonb_array_elements(v_lines) l where l ->> 'problem' is not null)
      and not exists (select 1 from jsonb_array_elements(v_shares) s where s ->> 'problem' is not null));
end $$;
create or replace function public.voiceup_engine_market_place_order(p_listing_id uuid, p_quantity integer, p_seen_price_minor bigint, p_territory jsonb, p_scheduled_for timestamptz, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_buyer uuid := engine.actor_account(auth.uid()); l engine.listing; o engine.trade_order; v_territory text[]; t engine.listing_terms; v_unit bigint;
begin
  if v_buyer is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if p_quantity is null or p_quantity not between 1 and 100000 then perform engine.fail('400', 'invalid_quantity'); end if;
  select * into l from engine.listing where listing_id = p_listing_id for update;
  if not found then perform engine.fail('404', 'listing_not_found'); end if;
  select * into o from engine.trade_order where installation_id = l.installation_id and buyer_account = v_buyer and creation_key = p_idempotency_key;
  if found then
    if o.listing_id is distinct from p_listing_id or o.quantity <> p_quantity then perform engine.fail('409', 'idempotency_key_reused'); end if;
    return jsonb_build_object('orderId', o.order_id, 'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'replayed', true);
  end if;
  if l.status <> 'published' then perform engine.fail('404', 'listing_not_found'); end if;
  perform engine.require_trading(l.installation_id, 'listings');
  if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if;
  if exists (select 1 from engine.listing_variant where listing_id = p_listing_id and active) then perform engine.fail('422', 'option_required'); end if;
  if exists (select 1 from engine.service_schedule where listing_id = p_listing_id) then perform engine.fail('422', 'booking_required'); end if;
  select * into t from engine.listing_terms where listing_id = p_listing_id;
  if p_quantity < coalesce(t.min_quantity, 1) then perform engine.fail('422', 'min_quantity', t.min_quantity::text); end if;
  v_territory := engine.text_path(p_territory);
  if not engine.covers(l.territory, v_territory) then perform engine.fail('422', 'not_delivered_here'); end if;
  perform engine.require_right(l.installation_id, l.membership_id, v_territory, l.category);
  v_unit := engine.member_price(engine.unit_price(l.price_minor, coalesce(t.tiers, '[]'), p_quantity), l.installation_id, l.membership_id, v_buyer);
  if exists (select 1 from engine.rental_terms where listing_id = p_listing_id) then perform engine.fail('422', 'rental_required'); end if;
  if l.price_minor is distinct from p_seen_price_minor then perform engine.fail('409', 'price_changed', l.price_minor::text); end if;
  if p_scheduled_for is not null and (l.kind <> 'service' or p_scheduled_for < now()) then perform engine.fail('400', 'invalid_schedule'); end if;
  if l.stock is not null then
    if l.stock < p_quantity then perform engine.fail('409', 'insufficient_stock', l.stock::text); end if;
    update engine.listing set stock = stock - p_quantity where listing_id = p_listing_id;
  end if;
  o := engine.create_order(l.installation_id, v_buyer, l.membership_id, l.listing_id, null, l.title, p_quantity, v_unit * p_quantity, l.currency, v_territory, p_scheduled_for, p_idempotency_key);
  insert into engine.order_detail (order_id, unit_minor, tax_bps, return_days) values (o.order_id, v_unit, coalesce(t.tax_bps, 0), coalesce(t.return_days, 0));
  return jsonb_build_object('orderId', o.order_id, 'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'replayed', false);
end $$;
create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks', 'forms', 'listingAnswers', 'products', 'manufacturers', 'offers', 'synonyms', 'rentals', 'memberPlans']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules', 'listingAnswers', 'quotationHistory', 'agreements', 'warehouses', 'stockLots', 'stockLedger', 'offers', 'digitalGoods', 'digitalKeys', 'rentals', 'memberPlans', 'planMembers']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved', 'requestAnswers', 'teams', 'teamBudgets', 'teamRequests', 'teamAgreements', 'purchaseOrders', 'savedSearches', 'rentals', 'memberships', 'repeatOrders']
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
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_digital', 'voiceup_engine_market_add_keys', 'voiceup_engine_market_add_file', 'voiceup_engine_market_remove_file', 'voiceup_engine_market_digital', 'voiceup_engine_market_open_file', 'voiceup_engine_market_digital_stock', 'voiceup_engine_market_save_rental', 'voiceup_engine_market_rental_days', 'voiceup_engine_market_rent', 'voiceup_engine_market_rental_step', 'voiceup_engine_market_save_member_plan', 'voiceup_engine_market_member_plans', 'voiceup_engine_market_join_plan', 'voiceup_engine_market_leave_plan', 'voiceup_engine_market_member_payment', 'voiceup_engine_market_members', 'voiceup_engine_market_repeat', 'voiceup_engine_market_repeats', 'voiceup_engine_market_selling', 'voiceup_engine_selling_tick'])) or (n.nspname = 'engine' and p.proname in ('still_due', 'release_digital', 'digital_due', 'rental_free', 'rental_guard', 'rental_cancelled', 'member_price', 'plan_seller', 'as_person', 'repeat_once', 'export_sections', 'export_extra')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname = 'voiceup_engine_selling_tick' then array['service_role'] when f.proname in ('voiceup_engine_market_rental_days', 'voiceup_engine_market_selling') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
