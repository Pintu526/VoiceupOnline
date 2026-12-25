-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): parcels for part of an order or all of it, their way to the buyer with a delivery
-- code, failed visits and returns to the seller, charges by weight, and a buyer's address book. Extends 20261224170000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
--
-- No carrier is connected. A seller records each step, or a connected carrier may report it later through one service-only function.
begin;

create table engine.shipping_setting (
  membership_id uuid primary key references engine.participant_profile(membership_id) on delete restrict,
  needs_code boolean not null default false,
  base_grams integer not null default 0 check (base_grams between 0 and 10000000), step_grams integer not null default 1000 check (step_grams between 1 and 10000000), step_minor bigint not null default 0 check (step_minor between 0 and 100000000)
);
create table engine.listing_weight (listing_id uuid primary key references engine.listing(listing_id) on delete restrict, grams integer not null check (grams between 1 and 100000000));
create table engine.parcel (
  parcel_id uuid primary key default gen_random_uuid(),
  order_id uuid not null references engine.trade_order(order_id) on delete restrict, number integer not null check (number > 0),
  units integer not null check (units > 0), grams integer check (grams between 1 and 100000000),
  carrier text not null default '' check (char_length(carrier) <= 80), tracking text not null default '' check (char_length(tracking) <= 80),
  link text not null default '' check (link = '' or (char_length(link) <= 500 and link ~ '^https://[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?(:[0-9]{1,5})?([/?#][^[:space:]"''<>\\]*)?$')),
  promised_on date, status text not null default 'packed' check (status in ('packed', 'sent', 'out', 'failed', 'delivered', 'returned', 'cancelled')),
  code text, wrong_codes integer not null default 0, visits integer not null default 0, revision integer not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  unique (order_id, number)
);
create index parcel_open_idx on engine.parcel (promised_on, order_id) where status in ('packed', 'sent', 'out', 'failed');
create index parcel_tracking_idx on engine.parcel (lower(carrier), tracking) where tracking <> '';
create table engine.parcel_event (
  event_id bigint generated always as identity primary key, parcel_id uuid not null references engine.parcel(parcel_id) on delete restrict,
  status text not null, place text not null default '' check (char_length(place) <= 120), note text not null default '' check (char_length(note) <= 300),
  by_carrier boolean not null default false, source_key text unique, at timestamptz not null default now()
);
create index parcel_event_idx on engine.parcel_event (parcel_id, event_id);
create table engine.address (
  address_id uuid primary key default gen_random_uuid(), account_id uuid not null references public.voiceup_accounts(account_id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 1 and 60), contact jsonb not null, territory text[] not null, first boolean not null default false, created_at timestamptz not null default now()
);
create index address_account_idx on engine.address (account_id);
create unique index address_first_idx on engine.address (account_id) where first;
do $$ declare t text; r text; begin
  create trigger parcel_event_append_only before update or delete on engine.parcel_event for each row execute function engine.append_only();
  foreach t in array array['shipping_setting', 'listing_weight', 'parcel', 'parcel_event', 'address'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

create function engine.weight_fee(p_seller uuid, p_grams bigint) returns bigint language sql stable set search_path = pg_catalog, engine as $$
  select coalesce((select ceil(greatest(p_grams - base_grams, 0) / step_grams::numeric)::bigint * step_minor from engine.shipping_setting where membership_id = p_seller), 0)
$$;
create function public.voiceup_engine_market_shipping(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.my_selling_membership(p_installation_id, 'product'); s engine.shipping_setting;
begin
  if v is null then perform engine.fail('403', 'selling_role_required'); end if; select * into s from engine.shipping_setting where membership_id = v;
  return jsonb_build_object('needsCode', coalesce(s.needs_code, false), 'baseGrams', coalesce(s.base_grams, 0), 'stepGrams', coalesce(s.step_grams, 1000), 'stepMinor', coalesce(s.step_minor, 0),
    'listings', coalesce((select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'grams', w.grams) order by l.title, l.listing_id) from engine.listing l left join engine.listing_weight w using (listing_id) where l.membership_id = v and l.kind = 'product' and l.status <> 'withdrawn'), '[]'),
    'open', coalesce((select jsonb_agg(jsonb_build_object('parcelId', p.parcel_id, 'orderId', p.order_id, 'number', p.number, 'title', o.title, 'units', p.units, 'status', p.status, 'promisedOn', p.promised_on, 'late', p.promised_on < current_date) order by p.promised_on nulls last, p.created_at) from engine.parcel p join engine.trade_order o using (order_id) where o.membership_id = v and p.status in ('packed', 'sent', 'out', 'failed')), '[]'));
end $$;
create function public.voiceup_engine_market_save_shipping(p_installation_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.my_selling_membership(p_installation_id, 'product'); w jsonb;
begin
  perform engine.require_trading(p_installation_id, 'listings'); if v is null then perform engine.fail('403', 'selling_role_required'); end if;
  perform engine.only_keys(p_input, array['needsCode', 'baseGrams', 'stepGrams', 'stepMinor', 'weights']);
  begin
    insert into engine.shipping_setting (membership_id, needs_code, base_grams, step_grams, step_minor) values (v, coalesce((p_input ->> 'needsCode')::boolean, false), coalesce((p_input ->> 'baseGrams')::integer, 0), coalesce((p_input ->> 'stepGrams')::integer, 1000), coalesce((p_input ->> 'stepMinor')::bigint, 0))
      on conflict (membership_id) do update set needs_code = excluded.needs_code, base_grams = excluded.base_grams, step_grams = excluded.step_grams, step_minor = excluded.step_minor;
    for w in select * from jsonb_array_elements(coalesce(p_input -> 'weights', '[]')) loop
      if not exists (select 1 from engine.listing where listing_id::text = w ->> 'listingId' and membership_id = v) then perform engine.fail('404', 'listing_not_found'); end if;
      if w ->> 'grams' is null then delete from engine.listing_weight where listing_id = (w ->> 'listingId')::uuid;
      else insert into engine.listing_weight (listing_id, grams) values ((w ->> 'listingId')::uuid, (w ->> 'grams')::integer) on conflict (listing_id) do update set grams = excluded.grams; end if;
    end loop;
  exception when check_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_shipping'); end;
  return jsonb_build_object('saved', true);
end $$;

create function engine.parcel_json(p_order uuid, p_buyer boolean) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('parcelId', p.parcel_id, 'number', p.number, 'units', p.units, 'grams', p.grams, 'carrier', p.carrier, 'tracking', p.tracking, 'link', p.link, 'promisedOn', p.promised_on, 'status', p.status, 'visits', p.visits, 'revision', p.revision, 'needsCode', p.code is not null, 'locked', p.wrong_codes >= 5, 'late', p.promised_on < current_date and p.status in ('packed', 'sent', 'out', 'failed'),
      'events', coalesce((select jsonb_agg(jsonb_build_object('status', e.status, 'place', e.place, 'note', e.note, 'at', e.at, 'carrier', e.by_carrier) order by e.event_id) from engine.parcel_event e where e.parcel_id = p.parcel_id), '[]'))
    -- Only the buyer is shown the code; the seller has to be told it at the door.
    || case when p_buyer and p.code is not null and p.status in ('packed', 'sent', 'out', 'failed') then jsonb_build_object('code', p.code) else '{}' end order by p.number), '[]') from engine.parcel p where p.order_id = p_order
$$;
create function engine.parcel_moved(p engine.parcel, p_status text, p_place text, p_note text, p_carrier boolean, p_key text, p_at timestamptz) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare o engine.trade_order; v_there bigint;
begin
  select * into o from engine.trade_order where order_id = p.order_id for update;
  update engine.parcel set status = p_status, visits = visits + (p_status = 'out')::integer, revision = revision + 1, updated_at = now() where parcel_id = p.parcel_id;
  insert into engine.parcel_event (parcel_id, status, place, note, by_carrier, source_key, at) values (p.parcel_id, p_status, coalesce(btrim(p_place), ''), coalesce(btrim(p_note), ''), p_carrier, p_key, coalesce(p_at, now()));
  if p_status in ('sent', 'out', 'failed', 'delivered', 'returned') then insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (o.buyer_account, o.installation_id, 'parcel_' || p_status, o.order_id, left(o.title, 160)); end if;
  if p_carrier and p_status in ('failed', 'returned', 'delivered') then insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (engine.member_account(o.membership_id), o.installation_id, 'parcel_' || p_status, o.order_id, left(o.title, 160)); end if;
  -- When everything has arrived, the order itself is delivered.
  select coalesce(sum(units), 0) into v_there from engine.parcel where order_id = p.order_id and status = 'delivered';
  if v_there >= o.quantity and o.status = 'accepted' then
    update engine.trade_order set status = 'fulfilled', revision = revision + 1, updated_at = now() where order_id = p.order_id; perform engine.log_trade(o.installation_id, 'order', p.order_id, 'fulfilled', jsonb_build_object('from', o.status, 'parcels', true));
  end if;
end $$;
create function public.voiceup_engine_market_parcels(p_order_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer', 'seller', 'operator'); v_seller boolean := engine.owns_membership(o.membership_id);
begin
  return jsonb_build_object('left', o.quantity - coalesce((select sum(units) from engine.parcel where order_id = p_order_id and status not in ('returned', 'cancelled')), 0),
    'mayPack', v_seller and o.status = 'accepted' and exists (select 1 from engine.listing l where l.listing_id = o.listing_id and l.kind = 'product') and not exists (select 1 from engine.digital_item where listing_id = o.listing_id),
    'parcels', engine.parcel_json(p_order_id, o.buyer_account = engine.actor_account(auth.uid())));
end $$;
create function public.voiceup_engine_market_pack(p_order_id uuid, p_input jsonb, p_seen_parcels integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'seller'); p engine.parcel; v_left bigint; n integer; v_units integer;
begin
  select * into o from engine.trade_order where order_id = p_order_id for update;
  if o.status <> 'accepted' or not exists (select 1 from engine.listing where listing_id = o.listing_id and kind = 'product') or exists (select 1 from engine.digital_item where listing_id = o.listing_id) then perform engine.fail('422', 'nothing_to_pack'); end if;
  perform engine.only_keys(p_input, array['units', 'grams', 'carrier', 'tracking', 'link', 'promisedOn']);
  select count(*) into n from engine.parcel where order_id = p_order_id; if n is distinct from p_seen_parcels then perform engine.fail('409', 'parcels_conflict', n::text); end if;
  v_left := o.quantity - (select coalesce(sum(units), 0) from engine.parcel where order_id = p_order_id and status not in ('returned', 'cancelled'));
  begin v_units := (p_input ->> 'units')::integer;
    if v_units is null or v_units < 1 or v_units > v_left then perform engine.fail('422', 'more_than_ordered', v_left::text); end if;
    insert into engine.parcel (order_id, number, units, grams, carrier, tracking, link, promised_on, code) values (p_order_id, n + 1, v_units, (p_input ->> 'grams')::integer, btrim(coalesce(p_input ->> 'carrier', '')), btrim(coalesce(p_input ->> 'tracking', '')), btrim(coalesce(p_input ->> 'link', '')), (p_input ->> 'promisedOn')::date,
      case when exists (select 1 from engine.shipping_setting where membership_id = o.membership_id and needs_code) then lpad((('x' || substr(md5(gen_random_uuid()::text), 1, 8))::bit(32)::bigint % 1000000)::text, 6, '0') end) returning * into p;
  exception when check_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_parcel'); end;
  insert into engine.parcel_event (parcel_id, status) values (p.parcel_id, 'packed');
  return jsonb_build_object('parcelId', p.parcel_id, 'number', p.number);
end $$;
create function engine.parcel_may(p_from text, p_to text) returns boolean language sql immutable set search_path = pg_catalog as $$
  select (p_from, p_to) in (('packed', 'sent'), ('packed', 'out'), ('packed', 'cancelled'), ('sent', 'out'), ('sent', 'delivered'), ('sent', 'failed'), ('sent', 'returned'), ('out', 'delivered'), ('out', 'failed'), ('failed', 'out'), ('failed', 'returned'))
$$;
create function public.voiceup_engine_market_parcel_step(p_parcel_id uuid, p_step text, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.parcel; o engine.trade_order; v_op boolean;
begin
  select * into p from engine.parcel where parcel_id = p_parcel_id; if not found then perform engine.fail('404', 'parcel_not_found'); end if;
  o := engine.my_order(p.order_id, 'seller', 'operator'); v_op := not engine.owns_membership(o.membership_id);
  perform 1 from engine.trade_order where order_id = p.order_id for update; select * into p from engine.parcel where parcel_id = p_parcel_id for update;
  if p.revision is distinct from p_expected_revision then perform engine.fail('409', 'parcel_revision_conflict', p.revision::text); end if;
  perform engine.only_keys(coalesce(p_input, '{}'), array['code', 'note', 'place', 'carrier', 'tracking', 'link', 'promisedOn']);
  if p_step = 'details' then
    if p.status in ('delivered', 'returned', 'cancelled') then perform engine.fail('422', 'step_not_allowed'); end if;
    begin update engine.parcel set carrier = btrim(coalesce(p_input ->> 'carrier', '')), tracking = btrim(coalesce(p_input ->> 'tracking', '')), link = btrim(coalesce(p_input ->> 'link', '')), promised_on = (p_input ->> 'promisedOn')::date, revision = revision + 1 where parcel_id = p_parcel_id;
    exception when check_violation or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_parcel'); end;
    return jsonb_build_object('status', p.status);
  end if;
  if not coalesce(engine.parcel_may(p.status, p_step), false) then perform engine.fail('422', 'step_not_allowed', p.status || ' -> ' || coalesce(p_step, '')); end if;
  if p_step = 'failed' and btrim(coalesce(p_input ->> 'note', '')) = '' then perform engine.fail('400', 'reason_required'); end if;
  if p_step = 'delivered' and p.code is not null then
    -- The marketplace may settle a locked parcel, but has to say why. A wrong code is counted, so it is an answer and not a refusal.
    if v_op then if btrim(coalesce(p_input ->> 'note', '')) = '' then perform engine.fail('400', 'reason_required'); end if;
    elsif p.wrong_codes >= 5 then perform engine.fail('423', 'code_locked');
    elsif btrim(coalesce(p_input ->> 'code', '')) is distinct from p.code then
      update engine.parcel set wrong_codes = wrong_codes + 1, revision = revision + 1 where parcel_id = p_parcel_id; return jsonb_build_object('status', p.status, 'wrongCode', true, 'left', 4 - p.wrong_codes);
    end if;
  end if;
  begin perform engine.parcel_moved(p, p_step, p_input ->> 'place', p_input ->> 'note', false, null, null); exception when check_violation then perform engine.fail('400', 'invalid_parcel'); end;
  return jsonb_build_object('status', p_step);
end $$;
-- For a carrier's own reports, once one is connected. A report that comes twice, or late, changes nothing.
create function public.voiceup_engine_parcel_report(p_carrier text, p_tracking text, p_status text, p_place text, p_note text, p_at timestamptz, p_event_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.parcel; n integer;
begin
  if coalesce(char_length(p_event_key), 0) not between 4 and 200 or p_status is null then perform engine.fail('400', 'invalid_report'); end if;
  if exists (select 1 from engine.parcel_event where source_key = p_event_key) then return jsonb_build_object('known', true); end if;
  select count(*) into n from engine.parcel where lower(carrier) = lower(btrim(p_carrier)) and tracking = btrim(p_tracking) and tracking <> '' and status in ('packed', 'sent', 'out', 'failed'); if n <> 1 then perform engine.fail('404', 'parcel_not_found', n::text); end if;
  select * into p from engine.parcel where lower(carrier) = lower(btrim(p_carrier)) and tracking = btrim(p_tracking) and status in ('packed', 'sent', 'out', 'failed');
  perform 1 from engine.trade_order where order_id = p.order_id for update; select * into p from engine.parcel where parcel_id = p.parcel_id for update;
  if not coalesce(engine.parcel_may(p.status, p_status), false) or p_status = 'cancelled' then return jsonb_build_object('ignored', p.status); end if;
  -- The order's own record names the seller, whose parcel it is; the parcel's record says that the carrier reported it.
  perform engine.as_person(engine.member_account((select membership_id from engine.trade_order where order_id = p.order_id))); perform engine.parcel_moved(p, p_status, left(p_place, 120), left(p_note, 300), true, p_event_key, p_at); perform engine.as_person(null); return jsonb_build_object('status', p_status);
end $$;
-- An order is not called delivered while part of it is on the way, and not cancelled once something has left.
create function engine.parcels_agree() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if not exists (select 1 from engine.parcel where order_id = new.order_id and status <> 'cancelled') then return null; end if;
  if new.status = 'fulfilled' and (select coalesce(sum(units), 0) from engine.parcel where order_id = new.order_id and status = 'delivered') < new.quantity then perform engine.fail('422', 'parcels_on_the_way'); end if;
  if new.status = 'cancelled' then
    if exists (select 1 from engine.parcel where order_id = new.order_id and status in ('sent', 'out', 'failed', 'delivered')) then perform engine.fail('422', 'parcels_on_the_way'); end if;
    insert into engine.parcel_event (parcel_id, status) select parcel_id, 'cancelled' from engine.parcel where order_id = new.order_id and status = 'packed';
    update engine.parcel set status = 'cancelled', revision = revision + 1 where order_id = new.order_id and status = 'packed';
  end if;
  return null;
end $$;
create trigger parcels_agree after update of status on engine.trade_order for each row when (new.status in ('fulfilled', 'cancelled') and old.status is distinct from new.status) execute function engine.parcels_agree();

create function public.voiceup_engine_market_addresses() returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('addressId', address_id, 'label', label, 'contact', contact, 'territory', to_jsonb(territory), 'first', first) order by first desc, created_at), '[]') from engine.address where auth.uid() is not null and account_id = engine.actor_account(auth.uid())
$$;
create function public.voiceup_engine_market_save_address(p_address_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); a engine.address; v_place text[];
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; perform pg_advisory_xact_lock(hashtextextended('address:' || v_me, 0));
  if p_input is null then delete from engine.address where address_id = p_address_id and account_id = v_me; if not found then perform engine.fail('404', 'address_not_found'); end if; return jsonb_build_object('removed', true); end if;
  perform engine.only_keys(p_input, array['label', 'contact', 'territory', 'first']); v_place := engine.text_path(p_input -> 'territory'); if not engine.territory_valid(v_place) then perform engine.fail('422', 'territory_not_recognised'); end if;
  if coalesce((p_input ->> 'first')::boolean, false) then update engine.address set first = false where account_id = v_me and first; end if;
  begin
    if p_address_id is null then
      if (select count(*) from engine.address where account_id = v_me) >= 20 then perform engine.fail('429', 'too_many_addresses'); end if;
      insert into engine.address (account_id, label, contact, territory, first) values (v_me, btrim(p_input ->> 'label'), engine.check_contact(p_input -> 'contact', true), v_place, coalesce((p_input ->> 'first')::boolean, false)) returning * into a;
    else update engine.address set label = btrim(p_input ->> 'label'), contact = engine.check_contact(p_input -> 'contact', true), territory = v_place, first = coalesce((p_input ->> 'first')::boolean, false) where address_id = p_address_id and account_id = v_me returning * into a; if not found then perform engine.fail('404', 'address_not_found'); end if; end if;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_address'); end;
  return jsonb_build_object('addressId', a.address_id);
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
      'feeMinor', coalesce(case when pick.free_from_minor <= s.goods then 0 else pick.fee_minor + case pick.method when 'delivery' then engine.weight_fee(s.member, s.grams) else 0 end end, 0), 'etaDays', pick.eta_days, 'note', coalesce(pick.note, ''),
      'problem', case when p_territory is not null and s.ships and s.has_rules and pick.method is null then 'no_delivery' end) order by s.seller, s.member), '[]') into v_shares
  from (select (l ->> 'membershipId')::uuid member, min(l ->> 'seller') seller, sum((l ->> 'netMinor')::bigint)::bigint goods, bool_or(l ->> 'kind' = 'product') ships, sum((l ->> 'quantity')::bigint * coalesce((select w.grams from engine.listing_weight w where w.listing_id = (l ->> 'listingId')::uuid), 0))::bigint grams,
      bool_or(exists (select 1 from engine.delivery_rule r where r.membership_id = (l ->> 'membershipId')::uuid)) has_rules
    from jsonb_array_elements(v_lines) l where l ->> 'problem' is null group by 1) s
  left join lateral (select jsonb_agg(jsonb_build_object('method', q.method, 'feeMinor', case when q.free_from_minor <= s.goods then 0 else q.fee_minor + case q.method when 'delivery' then engine.weight_fee(s.member, s.grams) else 0 end end, 'etaDays', q.eta_days, 'note', q.note) order by q.method) choices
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
create or replace function engine.repeat_once(r engine.repeat_order) returns text language plpgsql set search_path = pg_catalog, engine as $$
declare l engine.listing; v engine.listing_variant; t engine.listing_terms; d engine.delivery_rule; o engine.trade_order; v_unit bigint; v_goods bigint; v_fee bigint := 0; v_note text := '';
begin
  select * into l from engine.listing where listing_id = r.listing_id for update;
  select * into v from engine.listing_variant where variant_id = r.variant_id; select * into t from engine.listing_terms where listing_id = r.listing_id;
  if l.status <> 'published' or (r.variant_id is not null and not v.active) or not engine.marketplace_live(r.installation_id) or not engine.participant_covers(r.installation_id, l.membership_id, r.territory, l.category) or not exists (select 1 from engine.membership where membership_id = l.membership_id and status = 'active') then return 'not_offered'; end if;
  if (case when r.variant_id is null then l.stock else v.stock end) < r.quantity or r.quantity < coalesce(t.min_quantity, 1) then return 'out_of_stock'; end if;
  v_unit := engine.member_price(engine.unit_price(coalesce(v.price_minor, l.price_minor), coalesce(t.tiers, '[]'), r.quantity), r.installation_id, l.membership_id, r.account_id); v_goods := v_unit * r.quantity;
  if exists (select 1 from engine.delivery_rule where membership_id = l.membership_id) then
    select * into d from engine.delivery_rule where membership_id = l.membership_id and engine.covers(territory, r.territory) order by method = 'delivery' desc, cardinality(territory) desc, fee_minor limit 1;
    if not found then return 'no_delivery'; end if; v_fee := case when d.free_from_minor <= v_goods then 0 else d.fee_minor + case d.method when 'delivery' then engine.weight_fee(l.membership_id, r.quantity * coalesce((select grams from engine.listing_weight where listing_id = l.listing_id), 0)::bigint) else 0 end end;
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
create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks', 'forms', 'listingAnswers', 'products', 'manufacturers', 'offers', 'synonyms', 'rentals', 'memberPlans', 'collections', 'records', 'pages', 'pageImages', 'parcels']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules', 'listingAnswers', 'quotationHistory', 'agreements', 'warehouses', 'stockLots', 'stockLedger', 'offers', 'digitalGoods', 'digitalKeys', 'rentals', 'memberPlans', 'planMembers', 'parcels', 'weights']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved', 'requestAnswers', 'teams', 'teamBudgets', 'teamRequests', 'teamAgreements', 'purchaseOrders', 'savedSearches', 'rentals', 'memberships', 'repeatOrders', 'records', 'parcels', 'addresses']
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
    when 'parcels' then 'select p.parcel_id::text, engine.camel(to_jsonb(p) - ''code'' - ''wrong_codes'') || jsonb_build_object(''events'', (select jsonb_agg(engine.camel(to_jsonb(e) - ''source_key'' - ''parcel_id'' - ''event_id'') order by e.event_id) from engine.parcel_event e where e.parcel_id = p.parcel_id)) from engine.parcel p join engine.trade_order o using (order_id) where o.installation_id = $1' || case p_scope when 'seller' then ' and o.membership_id in ' || s.mine when 'buyer' then ' and o.buyer_account = $2' else '' end
    when 'weights' then 'select w.listing_id::text, engine.camel(to_jsonb(w)) from engine.listing_weight w join engine.listing l using (listing_id) where l.membership_id in ' || s.mine
    when 'addresses' then 'select a.address_id::text, engine.camel(to_jsonb(a) - ''account_id'') from engine.address a where a.account_id = $2 and $1 is not null'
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
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_shipping', 'voiceup_engine_market_save_shipping', 'voiceup_engine_market_parcels', 'voiceup_engine_market_pack', 'voiceup_engine_market_parcel_step', 'voiceup_engine_market_addresses', 'voiceup_engine_market_save_address', 'voiceup_engine_parcel_report'])) or (n.nspname = 'engine' and p.proname in ('weight_fee', 'parcel_json', 'parcel_moved', 'parcel_may', 'parcels_agree', 'price_cart', 'repeat_once', 'export_sections', 'export_extra')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname = 'voiceup_engine_parcel_report' then array['service_role'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
