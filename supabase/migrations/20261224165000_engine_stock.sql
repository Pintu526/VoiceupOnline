-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): stock in places. Warehouses, batches with expiry dates, receiving, moving,
-- counting, low-stock notices, write-off of expired goods, a ledger of every change and tracing of a batch. Extends 20261224164000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
--
-- The number a buyer sees stays in engine.listing and engine.listing_variant, and orders keep changing it as before. Once a seller
-- receives goods into a warehouse, the same transaction also takes them from batches (first to expire goes first) and may only
-- commit when batches and the shown number agree. Listings without a warehouse work as before and still get a ledger.
begin;

create table engine.warehouse (
  warehouse_id uuid primary key default gen_random_uuid(),
  membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  territory text[] not null default '{}' check (cardinality(territory) <= 7),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index warehouse_name_idx on engine.warehouse (membership_id, lower(name));
create table engine.stock_control (
  listing_id uuid primary key references engine.listing(listing_id) on delete restrict,
  managed_at timestamptz,
  low_at integer check (low_at >= 0)
);
create table engine.stock_lot (
  lot_id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references engine.listing(listing_id) on delete restrict,
  variant_id uuid references engine.listing_variant(variant_id) on delete restrict,
  warehouse_id uuid not null references engine.warehouse(warehouse_id) on delete restrict,
  batch text not null default '' check (char_length(batch) <= 64),
  expires date,
  quantity integer not null check (quantity >= 0),
  received_at timestamptz not null default now()
);
create index stock_lot_pick_idx on engine.stock_lot (listing_id, variant_id, expires, received_at) where quantity > 0;
create index stock_lot_expiry_idx on engine.stock_lot (expires) where quantity > 0 and expires is not null;
create table engine.stock_use (
  order_id uuid not null references engine.trade_order(order_id) on delete restrict,
  lot_id uuid not null references engine.stock_lot(lot_id) on delete restrict,
  quantity integer not null check (quantity > 0),
  returned integer not null default 0 check (returned between 0 and quantity),
  primary key (order_id, lot_id)
);
create index stock_use_lot_idx on engine.stock_use (lot_id);
create table engine.stock_entry (
  entry_id bigint generated always as identity primary key,
  listing_id uuid not null references engine.listing(listing_id) on delete restrict,
  variant_id uuid, lot_id uuid, order_id uuid,
  change integer not null check (change <> 0),
  reason text not null check (reason in ('opening', 'received', 'sold', 'cancelled', 'returned', 'moved', 'damaged', 'lost', 'counted', 'expired', 'other', 'edited')),
  note text not null default '' check (char_length(note) <= 500),
  actor uuid, source_key text unique, at timestamptz not null default now()
);
create index stock_entry_listing_idx on engine.stock_entry (listing_id, entry_id desc);
create index trade_order_listing_idx on engine.trade_order (listing_id) where listing_id is not null;
do $$ declare t text; r text; begin
  create trigger stock_entry_append_only before update or delete on engine.stock_entry for each row execute function engine.append_only();
  foreach t in array array['warehouse', 'stock_control', 'stock_lot', 'stock_use', 'stock_entry'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

create function engine.stock_note(p_lot engine.stock_lot, p_change integer, p_reason text, p_order uuid, p_note text, p_key text) returns void language sql set search_path = pg_catalog, engine as $$
  insert into engine.stock_entry (listing_id, variant_id, lot_id, order_id, change, reason, note, actor, source_key) values (p_lot.listing_id, p_lot.variant_id, p_lot.lot_id, p_order, p_change, p_reason, coalesce(p_note, ''), auth.uid(), p_key)
$$;
create function engine.shift_stock(p_listing uuid, p_variant uuid, p_change integer) returns void language plpgsql set search_path = pg_catalog, engine as $$
begin
  if p_variant is not null then update engine.listing_variant set stock = stock + p_change where variant_id = p_variant; end if;
  update engine.listing set stock = stock + p_change where listing_id = p_listing;
end $$;
-- Written at once: a ledger line for goods without a warehouse, and the notice that little is left.
create function engine.keep_stock() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare k engine.stock_control; v_variants boolean;
begin
  if new.stock is not distinct from old.stock then return null; end if;
  select * into k from engine.stock_control where listing_id = new.listing_id;
  v_variants := exists (select 1 from engine.listing_variant where listing_id = new.listing_id and active);
  if k.managed_at is null and (tg_table_name = 'listing_variant' or not v_variants) and new.stock is not null and old.stock is not null then
    insert into engine.stock_entry (listing_id, variant_id, change, reason, actor) values (new.listing_id, case when tg_table_name = 'listing_variant' then (to_jsonb(new) ->> 'variant_id')::uuid end, new.stock - old.stock, 'edited', auth.uid());
  end if;
  if tg_table_name = 'listing' and k.low_at is not null and new.stock <= k.low_at and old.stock > k.low_at then
    insert into engine.notice (account_id, installation_id, kind, subject_id, title) select engine.member_account(l.membership_id), l.installation_id, 'stock_low', l.listing_id, l.title || ' · ' || l.stock from engine.listing l where l.listing_id = new.listing_id;
  end if;
  return null;
end $$;
create trigger listing_stock_kept after update of stock on engine.listing for each row execute function engine.keep_stock();
create trigger variant_stock_kept after update of stock on engine.listing_variant for each row execute function engine.keep_stock();

-- Runs when a transaction is about to commit: brings batches in line with the orders, cancellations and returns in it, then checks.
create function engine.settle_stock(p_listing uuid) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare k engine.stock_control; o record; b engine.stock_lot; u engine.stock_use; v_need integer; v_take integer; v_variants boolean;
begin
  select * into k from engine.stock_control where listing_id = p_listing;
  if k.managed_at is null then return; end if;
  perform 1 from engine.listing where listing_id = p_listing for update;
  -- created_at and updated_at are the transaction's own time, so only its own orders are looked at.
  for o in select t.order_id, t.quantity, d.variant_id from engine.trade_order t left join engine.order_detail d using (order_id) where t.listing_id = p_listing and t.created_at = now() and t.status <> 'cancelled' and not exists (select 1 from engine.stock_use where order_id = t.order_id) order by t.order_id loop
    v_need := o.quantity;
    for b in select * from engine.stock_lot where listing_id = p_listing and variant_id is not distinct from o.variant_id and quantity > 0 and (expires is null or expires >= current_date) order by expires nulls last, received_at, lot_id for update loop
      exit when v_need = 0; v_take := least(v_need, b.quantity); v_need := v_need - v_take;
      update engine.stock_lot set quantity = quantity - v_take where lot_id = b.lot_id;
      insert into engine.stock_use (order_id, lot_id, quantity) values (o.order_id, b.lot_id, v_take);
      perform engine.stock_note(b, -v_take, 'sold', o.order_id, null, 'sold:' || o.order_id || b.lot_id);
    end loop;
    if v_need > 0 then perform engine.fail('409', 'stock_not_available'); end if;
  end loop;
  for o in select t.order_id, t.quantity, d.variant_id, 'cancelled' reason, 'cancel:' || t.order_id source from engine.trade_order t left join engine.order_detail d using (order_id) where t.listing_id = p_listing and t.status = 'cancelled' and t.updated_at = now()
      union all select t.order_id, r.quantity, d.variant_id, 'returned', 'return:' || r.return_id from engine.return_request r join engine.trade_order t using (order_id) left join engine.order_detail d using (order_id) where t.listing_id = p_listing and r.restocked and r.updated_at = now() loop
    if exists (select 1 from engine.stock_entry where source_key like o.source || ':%') then continue; end if;
    v_need := o.quantity;
    for u in select * from engine.stock_use where order_id = o.order_id and returned < quantity order by lot_id for update loop
      exit when v_need = 0; v_take := least(v_need, u.quantity - u.returned); v_need := v_need - v_take;
      update engine.stock_use set returned = returned + v_take where order_id = u.order_id and lot_id = u.lot_id;
      update engine.stock_lot set quantity = quantity + v_take where lot_id = u.lot_id returning * into b;
      perform engine.stock_note(b, v_take, o.reason, o.order_id, null, o.source || ':' || b.lot_id);
    end loop;
    if v_need > 0 then -- sold before this listing had a warehouse
      insert into engine.stock_lot (listing_id, variant_id, warehouse_id, quantity) select p_listing, o.variant_id, x.warehouse_id, v_need from engine.stock_lot x where x.listing_id = p_listing order by x.received_at, x.lot_id limit 1 returning * into b;
      perform engine.stock_note(b, v_need, o.reason, o.order_id, null, o.source || ':' || b.lot_id);
    end if;
  end loop;
  v_variants := exists (select 1 from engine.listing_variant where listing_id = p_listing);
  if exists (select 1 from engine.listing_variant v where v.listing_id = p_listing and v.stock <> (select coalesce(sum(x.quantity), 0) from engine.stock_lot x where x.variant_id = v.variant_id))
    or (select coalesce(sum(x.quantity), 0) from engine.stock_lot x where x.listing_id = p_listing and x.variant_id is null) <> (case when v_variants then 0 else (select stock from engine.listing where listing_id = p_listing) end) then
    perform engine.fail('409', 'stock_is_in_warehouses');
  end if;
end $$;
create function engine.stock_changed() returns trigger language plpgsql security definer set search_path = pg_catalog, engine as $$ begin perform engine.settle_stock(new.listing_id); return null; end $$;
create constraint trigger listing_stock_settled after update on engine.listing deferrable initially deferred for each row when (old.stock is distinct from new.stock) execute function engine.stock_changed();
create constraint trigger variant_stock_settled after insert or update on engine.listing_variant deferrable initially deferred for each row execute function engine.stock_changed();

create function public.voiceup_engine_market_save_warehouse(p_installation_id uuid, p_warehouse_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_member uuid := engine.my_selling_membership(p_installation_id, 'product'); w engine.warehouse; v_place text[];
begin
  if v_member is null then perform engine.fail('404', 'seller_not_found'); end if;
  perform engine.require_trading(p_installation_id, 'listings');
  perform engine.only_keys(p_input, array['name', 'territory', 'active']);
  v_place := case when coalesce(p_input -> 'territory', '[]') = '[]' then '{}' else engine.text_path(p_input -> 'territory') end;
  if not engine.territory_valid(v_place) then perform engine.fail('422', 'territory_not_recognised'); end if;
  begin
    if p_warehouse_id is null then
      if (select count(*) from engine.warehouse where membership_id = v_member) >= 100 then perform engine.fail('429', 'too_many_warehouses'); end if;
      insert into engine.warehouse (membership_id, name, territory) values (v_member, btrim(p_input ->> 'name'), v_place) returning * into w;
    else
      update engine.warehouse set name = btrim(p_input ->> 'name'), territory = v_place, active = coalesce((p_input ->> 'active')::boolean, true) where warehouse_id = p_warehouse_id and membership_id = v_member returning * into w;
      if not found then perform engine.fail('404', 'warehouse_not_found'); end if;
      if not w.active and exists (select 1 from engine.stock_lot where warehouse_id = w.warehouse_id and quantity > 0) then perform engine.fail('422', 'warehouse_not_empty'); end if;
    end if;
  exception when unique_violation then perform engine.fail('409', 'warehouse_exists'); when check_violation or not_null_violation or invalid_text_representation then perform engine.fail('400', 'invalid_warehouse'); end;
  return jsonb_build_object('warehouseId', w.warehouse_id);
end $$;
create function public.voiceup_engine_market_receive_stock(p_listing_id uuid, p_variant_id uuid, p_warehouse_id uuid, p_quantity integer, p_batch text, p_expires date, p_note text, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, null); b engine.stock_lot; v record; v_key text := 'receive:' || p_listing_id || ':' || coalesce(p_idempotency_key, '');
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  select x.* into b from engine.stock_lot x join engine.stock_entry e using (lot_id) where e.source_key = v_key;
  if found then return jsonb_build_object('lotId', b.lot_id, 'replayed', true); end if;
  if l.kind <> 'product' then perform engine.fail('422', 'not_a_product'); end if;
  if p_quantity is null or p_quantity not between 1 and 100000000 or char_length(coalesce(p_batch, '')) > 64 or char_length(coalesce(p_note, '')) > 500 or p_expires < current_date then perform engine.fail('400', 'invalid_stock'); end if;
  if not exists (select 1 from engine.warehouse where warehouse_id = p_warehouse_id and membership_id = l.membership_id and active) then perform engine.fail('404', 'warehouse_not_found'); end if;
  if (p_variant_id is null) = exists (select 1 from engine.listing_variant where listing_id = p_listing_id and active) or (p_variant_id is not null and not exists (select 1 from engine.listing_variant where variant_id = p_variant_id and listing_id = p_listing_id and active)) then perform engine.fail('422', 'option_required'); end if;
  if not exists (select 1 from engine.stock_control where listing_id = p_listing_id and managed_at is not null) then
    -- What was there already becomes an opening batch in the same place.
    for v in select x.variant_id, x.stock from engine.listing_variant x where x.listing_id = p_listing_id and x.stock > 0 union all select null, l.stock where l.stock > 0 and not exists (select 1 from engine.listing_variant where listing_id = p_listing_id) loop
      insert into engine.stock_lot (listing_id, variant_id, warehouse_id, quantity, received_at) values (p_listing_id, v.variant_id, p_warehouse_id, v.stock, now() - interval '1 second') returning * into b;
      perform engine.stock_note(b, v.stock, 'opening', null, null, null);
    end loop;
    insert into engine.stock_control (listing_id, managed_at) values (p_listing_id, now()) on conflict (listing_id) do update set managed_at = now();
  end if;
  insert into engine.stock_lot (listing_id, variant_id, warehouse_id, batch, expires, quantity) values (p_listing_id, p_variant_id, p_warehouse_id, btrim(coalesce(p_batch, '')), p_expires, p_quantity) returning * into b;
  perform engine.stock_note(b, p_quantity, 'received', null, p_note, v_key);
  perform engine.shift_stock(p_listing_id, p_variant_id, p_quantity);
  return jsonb_build_object('lotId', b.lot_id, 'replayed', false);
end $$;
create function public.voiceup_engine_market_move_stock(p_lot_id uuid, p_warehouse_id uuid, p_quantity integer, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare b engine.stock_lot; d engine.stock_lot; l engine.listing; v_key text := 'move:' || p_lot_id || ':' || coalesce(p_idempotency_key, '');
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  select * into b from engine.stock_lot where lot_id = p_lot_id; if not found then perform engine.fail('404', 'stock_not_found'); end if;
  l := engine.my_listing(b.listing_id, null);
  if exists (select 1 from engine.stock_entry where source_key = v_key) then return jsonb_build_object('replayed', true); end if;
  select * into b from engine.stock_lot where lot_id = p_lot_id for update;
  if not exists (select 1 from engine.warehouse where warehouse_id = p_warehouse_id and membership_id = l.membership_id and active) or p_warehouse_id = b.warehouse_id then perform engine.fail('404', 'warehouse_not_found'); end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > b.quantity then perform engine.fail('422', 'more_than_there', b.quantity::text); end if;
  update engine.stock_lot set quantity = quantity - p_quantity where lot_id = p_lot_id;
  insert into engine.stock_lot (listing_id, variant_id, warehouse_id, batch, expires, quantity, received_at) values (b.listing_id, b.variant_id, p_warehouse_id, b.batch, b.expires, p_quantity, b.received_at) returning * into d;
  perform engine.stock_note(b, -p_quantity, 'moved', null, null, v_key); perform engine.stock_note(d, p_quantity, 'moved', null, null, null);
  return jsonb_build_object('lotId', d.lot_id, 'replayed', false);
end $$;
create function public.voiceup_engine_market_adjust_stock(p_lot_id uuid, p_change integer, p_reason text, p_note text, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare b engine.stock_lot; v_key text := 'adjust:' || p_lot_id || ':' || coalesce(p_idempotency_key, '');
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  select * into b from engine.stock_lot where lot_id = p_lot_id; if not found then perform engine.fail('404', 'stock_not_found'); end if;
  perform engine.my_listing(b.listing_id, null);
  if exists (select 1 from engine.stock_entry where source_key = v_key) then return jsonb_build_object('replayed', true); end if;
  select * into b from engine.stock_lot where lot_id = p_lot_id for update;
  if p_change is null or p_change = 0 or abs(p_change) > 100000000 or p_reason is null or p_reason not in ('damaged', 'lost', 'counted', 'expired', 'other') or (p_change > 0 and p_reason not in ('counted', 'other')) or char_length(coalesce(p_note, '')) > 500 then perform engine.fail('400', 'invalid_stock'); end if;
  if b.quantity + p_change < 0 then perform engine.fail('422', 'more_than_there', b.quantity::text); end if;
  update engine.stock_lot set quantity = quantity + p_change where lot_id = p_lot_id;
  perform engine.stock_note(b, p_change, p_reason, null, p_note, v_key);
  perform engine.shift_stock(b.listing_id, b.variant_id, p_change);
  return jsonb_build_object('quantity', b.quantity + p_change, 'replayed', false);
end $$;
create function public.voiceup_engine_market_low_stock(p_listing_id uuid, p_low_at integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.my_listing(p_listing_id, null);
  begin insert into engine.stock_control (listing_id, low_at) values (p_listing_id, p_low_at) on conflict (listing_id) do update set low_at = excluded.low_at; exception when check_violation then perform engine.fail('400', 'invalid_stock'); end;
  return jsonb_build_object('lowAt', p_low_at);
end $$;
create function public.voiceup_engine_market_stock(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_member uuid := engine.my_selling_membership(p_installation_id, 'product');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if v_member is null then perform engine.fail('404', 'seller_not_found'); end if;
  return jsonb_build_object('warehouses', coalesce((select jsonb_agg(jsonb_build_object('warehouseId', w.warehouse_id, 'name', w.name, 'territory', to_jsonb(w.territory), 'active', w.active, 'pieces', (select coalesce(sum(b.quantity), 0) from engine.stock_lot b where b.warehouse_id = w.warehouse_id)) order by w.name) from engine.warehouse w where w.membership_id = v_member), '[]'),
    'items', coalesce((select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'stock', l.stock, 'priceMinor', l.price_minor, 'currency', l.currency, 'revision', l.revision, 'managed', k.managed_at is not null, 'lowAt', k.low_at, 'low', coalesce(l.stock <= k.low_at, false),
        'options', coalesce((select jsonb_agg(jsonb_build_object('variantId', v.variant_id, 'label', v.label, 'stock', v.stock) order by v.position) from engine.listing_variant v where v.listing_id = l.listing_id and v.active), '[]'),
        'lots', coalesce((select jsonb_agg(jsonb_build_object('lotId', b.lot_id, 'variantId', b.variant_id, 'warehouseId', b.warehouse_id, 'batch', b.batch, 'expires', b.expires, 'quantity', b.quantity) order by b.expires nulls last, b.received_at) from engine.stock_lot b where b.listing_id = l.listing_id and b.quantity > 0), '[]')) order by coalesce(l.stock <= k.low_at, false) desc, l.title)
      from engine.listing l left join engine.stock_control k using (listing_id) where l.membership_id = v_member and l.kind = 'product' and l.status in ('pending', 'published')), '[]'),
    'entries', coalesce((select jsonb_agg(x.j order by x.id desc) from (select e.entry_id id, jsonb_build_object('title', l.title, 'option', v.label, 'batch', b.batch, 'warehouse', w.name, 'change', e.change, 'reason', e.reason, 'note', e.note, 'orderId', e.order_id, 'at', e.at) j
      from engine.stock_entry e join engine.listing l using (listing_id) left join engine.listing_variant v on v.variant_id = e.variant_id left join engine.stock_lot b on b.lot_id = e.lot_id left join engine.warehouse w using (warehouse_id) where l.membership_id = v_member order by e.entry_id desc limit 100) x), '[]'));
end $$;
-- Every order that got goods of a batch, for a recall.
create function public.voiceup_engine_market_stock_trace(p_installation_id uuid, p_batch text) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('orderId', o.order_id, 'title', o.title, 'status', o.status, 'quantity', u.quantity - u.returned, 'warehouse', w.name, 'expires', b.expires, 'at', o.created_at) order by o.created_at desc), '[]')
  from engine.stock_use u join engine.stock_lot b using (lot_id) join engine.warehouse w using (warehouse_id) join engine.trade_order o using (order_id) join engine.listing l on l.listing_id = b.listing_id
  where auth.uid() is not null and l.installation_id = p_installation_id and engine.owns_membership(l.membership_id) and btrim(p_batch) <> '' and lower(b.batch) = lower(btrim(p_batch)) and u.returned < u.quantity
$$;
-- One percentage on many own listings, all or none. Each goes back for approval, like any other change of price.
create function public.voiceup_engine_market_bulk_price(p_installation_id uuid, p_listings jsonb, p_change_bps integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare e record; l engine.listing; n integer := 0;
begin
  if jsonb_typeof(p_listings) is distinct from 'array' or jsonb_array_length(p_listings) not between 1 and 200 or p_change_bps is null or p_change_bps = 0 or p_change_bps not between -9000 and 50000 then perform engine.fail('400', 'invalid_input'); end if;
  for e in select distinct on (x ->> 'listingId') (x ->> 'listingId')::uuid id, (x ->> 'revision')::integer revision from jsonb_array_elements(p_listings) x order by x ->> 'listingId' loop
    if e.revision is null then perform engine.fail('400', 'invalid_input'); end if;
    l := engine.my_listing(e.id, e.revision);
    if l.installation_id <> p_installation_id then perform engine.fail('404', 'listing_not_found'); end if;
    update engine.listing_variant set price_minor = round(price_minor * (10000 + p_change_bps) / 10000.0) where listing_id = e.id;
    update engine.listing set price_minor = round(price_minor * (10000 + p_change_bps) / 10000.0), status = case when status = 'published' then 'pending' else status end, review_note = null, revision = revision + 1, updated_at = now() where listing_id = e.id;
    perform engine.log_trade(l.installation_id, 'listing', e.id, 'price_changed', jsonb_build_object('fromMinor', l.price_minor, 'changeBps', p_change_bps)); n := n + 1;
  end loop;
  return jsonb_build_object('changed', n);
end $$;
-- Called by the scheduler. Goods past their date leave the shelf and the seller is told.
create function public.voiceup_engine_stock_tick(p_limit integer default 200) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; b engine.stock_lot; n integer := 0;
begin
  for l in select * from engine.listing where listing_id in (select listing_id from engine.stock_lot where quantity > 0 and expires < current_date) order by listing_id limit least(greatest(p_limit, 1), 1000) for update skip locked loop
    for b in select * from engine.stock_lot where listing_id = l.listing_id and quantity > 0 and expires < current_date order by lot_id for update loop
      update engine.stock_lot set quantity = 0 where lot_id = b.lot_id; perform engine.stock_note(b, -b.quantity, 'expired', null, null, 'expired:' || b.lot_id || ':' || b.quantity || ':' || current_date); perform engine.shift_stock(b.listing_id, b.variant_id, -b.quantity); n := n + 1;
      insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (engine.member_account(l.membership_id), l.installation_id, 'stock_expired', l.listing_id, left(l.title, 100) || ' · ' || b.batch || ' · ' || b.quantity);
    end loop;
  end loop;
  return jsonb_build_object('expired', n);
end $$;

create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks', 'forms', 'listingAnswers']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules', 'listingAnswers', 'quotationHistory', 'agreements', 'warehouses', 'stockLots', 'stockLedger']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved', 'requestAnswers', 'teams', 'teamBudgets', 'teamRequests', 'teamAgreements', 'purchaseOrders']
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
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_warehouse', 'voiceup_engine_market_receive_stock', 'voiceup_engine_market_move_stock', 'voiceup_engine_market_adjust_stock', 'voiceup_engine_market_low_stock', 'voiceup_engine_market_stock', 'voiceup_engine_market_stock_trace', 'voiceup_engine_market_bulk_price', 'voiceup_engine_stock_tick'])) or (n.nspname = 'engine' and p.proname in ('keep_stock', 'settle_stock', 'stock_changed', 'shift_stock', 'stock_note', 'export_sections', 'export_extra')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    r := case when f.proname = 'voiceup_engine_stock_tick' then 'service_role' else 'authenticated' end;
    if f.nspname = 'public' and exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
  end loop;
end $$;
commit;
