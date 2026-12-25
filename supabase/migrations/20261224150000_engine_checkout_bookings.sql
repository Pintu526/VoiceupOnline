-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): options, quantity prices, delivery, coupons, cart, checkout and
-- bookings. Extends 20261224093000. Isolated: not in the active migrations folder and not applied to any hosted database.
--
-- An order stays one line from one seller, so partial fulfilment, cancellation and returns work line by line and no seller
-- ever sees another seller's part of a basket. A checkout groups the lines a buyer agreed to together.
begin;

-- ---------------------------------------------------------------- what is offered

create table engine.listing_terms (
  listing_id uuid primary key references engine.listing(listing_id) on delete restrict,
  min_quantity integer not null default 1 check (min_quantity between 1 and 100000),
  tiers jsonb not null default '[]' check (jsonb_typeof(tiers) = 'array'),
  tax_bps integer not null default 0 check (tax_bps between 0 and 5000),
  return_days integer not null default 0 check (return_days between 0 and 90),
  attributes jsonb not null default '[]' check (jsonb_typeof(attributes) = 'array')
);
create table engine.listing_variant (
  variant_id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references engine.listing(listing_id) on delete restrict,
  sku text not null check (char_length(btrim(sku)) between 1 and 64),
  label text not null check (char_length(btrim(label)) between 1 and 80),
  price_minor bigint not null check (price_minor between 0 and 1000000000000),
  stock integer not null check (stock >= 0),
  position integer not null default 0,
  active boolean not null default true,
  unique (listing_id, sku)
);
create unique index listing_variant_label_idx on engine.listing_variant (listing_id, lower(label)) where active;

create table engine.delivery_rule (
  rule_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null,
  membership_id uuid not null,
  method text not null check (method in ('delivery', 'pickup')),
  territory text[] not null check (cardinality(territory) <= 7),
  fee_minor bigint not null check (fee_minor between 0 and 100000000000),
  free_from_minor bigint check (free_from_minor > 0),
  eta_days integer not null check (eta_days between 0 and 180),
  note text not null default '' check (char_length(note) <= 300),
  foreign key (installation_id, membership_id) references engine.membership(installation_id, membership_id) on delete restrict,
  check (method = 'delivery' or fee_minor = 0)
);
create index delivery_rule_member_idx on engine.delivery_rule (membership_id);

-- A marketplace coupon (membership null) is paid for by the marketplace; a seller's coupon by that seller.
create table engine.coupon (
  coupon_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  membership_id uuid references engine.participant_profile(membership_id) on delete restrict,
  code text not null check (code ~ '^[A-Z0-9]{3,24}$'),
  kind text not null check (kind in ('percent', 'amount')),
  value bigint not null check (value > 0),
  currency text check (currency ~ '^[A-Z]{3}$'),
  category text[] not null default '{}' check (cardinality(category) <= 6),
  min_minor bigint not null default 0 check (min_minor >= 0),
  max_off_minor bigint check (max_off_minor > 0),
  first_order_only boolean not null default false,
  max_uses integer check (max_uses > 0),
  max_per_buyer integer not null default 1 check (max_per_buyer between 1 and 1000),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  status text not null default 'active' check (status in ('active', 'ended')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check (kind <> 'percent' or value <= 10000),
  check ((kind = 'amount') = (currency is not null)),
  check (ends_at is null or ends_at > starts_at)
);
create unique index coupon_code_idx on engine.coupon (installation_id, code) where status = 'active';

-- ---------------------------------------------------------------- basket and checkout

create table engine.cart_item (
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete cascade,
  listing_id uuid not null references engine.listing(listing_id) on delete restrict,
  variant_id uuid references engine.listing_variant(variant_id) on delete restrict,
  quantity integer not null check (quantity between 1 and 100000),
  added_at timestamptz not null default now()
);
create unique index cart_item_idx on engine.cart_item (account_id, installation_id, listing_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'));
create table engine.saved_item (
  account_id uuid not null references public.voiceup_accounts(account_id) on delete cascade,
  listing_id uuid not null references engine.listing(listing_id) on delete restrict,
  saved_at timestamptz not null default now(),
  primary key (account_id, listing_id)
);

create table engine.checkout (
  checkout_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  buyer_account uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  territory text[] not null,
  contact jsonb not null,
  currency text not null,
  coupon_id uuid references engine.coupon(coupon_id) on delete restrict,
  goods_minor bigint not null check (goods_minor >= 0),
  discount_minor bigint not null check (discount_minor between 0 and goods_minor),
  delivery_minor bigint not null check (delivery_minor >= 0),
  total_minor bigint not null,
  creation_key text not null check (char_length(creation_key) between 8 and 100),
  created_at timestamptz not null default now(),
  unique (installation_id, buyer_account, creation_key),
  check (total_minor = goods_minor - discount_minor + delivery_minor)
);
create index checkout_coupon_idx on engine.checkout (coupon_id) where coupon_id is not null;

-- What the trading order does not already hold. Facts are copied, so a later change of the listing changes no agreement.
create table engine.order_detail (
  order_id uuid primary key references engine.trade_order(order_id) on delete restrict,
  checkout_id uuid references engine.checkout(checkout_id) on delete restrict,
  variant_id uuid references engine.listing_variant(variant_id) on delete restrict,
  variant_label text,
  unit_minor bigint not null check (unit_minor >= 0),
  discount_minor bigint not null default 0 check (discount_minor >= 0),
  funded_by_marketplace boolean not null default false,
  tax_bps integer not null default 0,
  return_days integer not null default 0,
  method text not null default 'arrange' check (method in ('delivery', 'pickup', 'arrange', 'booking')),
  delivery_minor bigint not null default 0 check (delivery_minor >= 0),
  eta_days integer,
  delivery_note text not null default '',
  contact jsonb
);
create index order_detail_checkout_idx on engine.order_detail (checkout_id);

-- ---------------------------------------------------------------- bookings

create table engine.service_schedule (
  listing_id uuid primary key references engine.listing(listing_id) on delete restrict,
  timezone text not null,
  duration_min integer not null check (duration_min between 10 and 1440),
  buffer_min integer not null default 0 check (buffer_min between 0 and 720),
  capacity integer not null default 1 check (capacity between 1 and 1000),
  notice_hours integer not null default 2 check (notice_hours between 0 and 720),
  horizon_days integer not null default 60 check (horizon_days between 1 and 180),
  cancel_hours integer not null default 24 check (cancel_hours between 0 and 720),
  weekly jsonb not null check (jsonb_typeof(weekly) = 'array')
);
create table engine.service_closure (
  closure_id uuid primary key default gen_random_uuid(),
  membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text not null default '' check (char_length(reason) <= 200),
  check (ends_at > starts_at)
);
create index service_closure_idx on engine.service_closure (membership_id, starts_at);
create table engine.booking (
  order_id uuid primary key references engine.trade_order(order_id) on delete restrict,
  listing_id uuid not null references engine.listing(listing_id) on delete restrict,
  membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  party_size integer not null check (party_size between 1 and 1000),
  cancel_hours integer not null,
  status text not null default 'booked' check (status in ('booked', 'cancelled')),
  check (ends_at > starts_at)
);
create index booking_calendar_idx on engine.booking (membership_id, starts_at) where status = 'booked';

do $$ declare t text; r text; begin
  foreach t in array array['listing_terms', 'listing_variant', 'delivery_rule', 'coupon', 'cart_item', 'saved_item', 'checkout', 'order_detail', 'service_schedule', 'service_closure', 'booking'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------- rules

-- A listing with options shows their lowest price and total stock, whichever command last touched it.
create function engine.listing_from_variants() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare v_price bigint; v_stock bigint;
begin
  select min(price_minor), sum(stock) into v_price, v_stock from engine.listing_variant where listing_id = new.listing_id and active;
  if v_price is not null then new.price_minor := v_price; new.stock := least(v_stock, 2147483647); end if;
  return new;
end $$;
create trigger listing_from_variants before update on engine.listing for each row execute function engine.listing_from_variants();

-- Quantity prices are a percentage off, so they apply equally to every option.
create function engine.unit_price(p_base bigint, p_tiers jsonb, p_quantity integer) returns bigint language sql immutable set search_path = pg_catalog as $$
  select round(p_base * (10000 - coalesce((select (t ->> 'offBps')::integer from jsonb_array_elements(p_tiers) t where (t ->> 'quantity')::integer <= p_quantity
    order by (t ->> 'quantity')::integer desc limit 1), 0)) / 10000.0)::bigint
$$;

-- Name, phone and address of the person receiving an order. Kept with the order; shown only to its buyer and its seller.
create function engine.check_contact(p_value jsonb, p_address boolean) returns jsonb language plpgsql immutable set search_path = pg_catalog, engine as $$
declare k text; v jsonb := '{}';
begin
  perform engine.only_keys(p_value, array['name', 'phone', 'line1', 'line2', 'city', 'postcode', 'note']);
  foreach k in array array['name', 'phone', 'line1', 'line2', 'city', 'postcode', 'note'] loop
    if p_value ? k and jsonb_typeof(p_value -> k) not in ('string', 'null') then perform engine.fail('400', 'invalid_contact', k); end if;
    if char_length(btrim(coalesce(p_value ->> k, ''))) > (case k when 'note' then 500 else 160 end) then perform engine.fail('400', 'invalid_contact', k); end if;
    if btrim(coalesce(p_value ->> k, '')) <> '' then v := v || jsonb_build_object(k, btrim(p_value ->> k)); end if;
  end loop;
  if not v ? 'name' or coalesce(v ->> 'phone', '') !~ '^\+?[0-9][0-9 ()-]{5,18}$' then perform engine.fail('400', 'invalid_contact', (case when v ? 'name' then 'phone' else 'name' end)); end if;
  if p_address and not (v ? 'line1' and v ? 'city') then perform engine.fail('400', 'invalid_contact', 'line1'); end if;
  return v;
end $$;

-- Prices a basket exactly as checkout will. Lines that cannot be bought now carry a 'problem' instead of disappearing.
create function engine.price_cart(p_installation uuid, p_account uuid, p_territory text[], p_code text, p_methods jsonb) returns jsonb language plpgsql stable
set search_path = pg_catalog, engine as $$
declare v_lines jsonb; c engine.coupon; v_eligible bigint := 0; v_off bigint := 0; v_coupon_problem text; v_shares jsonb; v_goods bigint; v_delivery bigint; v_currency text; v_uses integer; v_mine integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object('listingId', x.listing_id, 'variantId', x.variant_id, 'title', x.title, 'option', x.label, 'kind', x.kind, 'membershipId', x.membership_id, 'seller', x.display_name,
      'category', to_jsonb(x.category), 'quantity', x.quantity, 'minQuantity', x.min_quantity, 'stock', x.left_in_stock, 'unitMinor', x.unit, 'grossMinor', x.unit * x.quantity, 'currency', x.currency, 'taxBps', x.tax_bps,
      'returnDays', x.return_days, 'problem', x.problem) order by x.display_name, x.membership_id, x.added_at, x.listing_id, x.variant_id), '[]') into v_lines
  from (
    select i.listing_id, i.variant_id, i.quantity, i.added_at, l.title, l.kind, l.membership_id, l.category, l.currency, p.display_name, v.label, coalesce(t.min_quantity, 1) min_quantity,
      coalesce(t.tax_bps, 0) tax_bps, coalesce(t.return_days, 0) return_days, case when i.variant_id is null then l.stock else v.stock end left_in_stock,
      engine.unit_price(coalesce(v.price_minor, l.price_minor), coalesce(t.tiers, '[]'), i.quantity) unit,
      case when l.status <> 'published' or m.status <> 'active' or (i.variant_id is not null and not v.active) or (i.variant_id is null and exists (select 1 from engine.listing_variant o where o.listing_id = l.listing_id and o.active))
          or exists (select 1 from engine.service_schedule s where s.listing_id = l.listing_id) or not engine.marketplace_feature(p_installation, 'listings') then 'unavailable'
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

-- ---------------------------------------------------------------- seller commands

create function engine.my_listing(p_listing uuid, p_expected_revision integer) returns engine.listing language plpgsql set search_path = pg_catalog, engine as $$
declare l engine.listing;
begin
  select * into l from engine.listing where listing_id = p_listing for update;
  if not found or not engine.owns_membership(l.membership_id) then perform engine.fail('404', 'listing_not_found'); end if;
  if p_expected_revision is not null and l.revision <> p_expected_revision then perform engine.fail('409', 'listing_revision_conflict', l.revision::text); end if;
  perform engine.require_trading(l.installation_id, 'listings');
  return l;
end $$;

-- Options, quantity prices, tax rate, return period and specifications. Buyers see the change after the operator approves it.
create function public.voiceup_engine_market_save_offer(p_listing_id uuid, p_expected_revision integer, p_input jsonb) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, p_expected_revision); e jsonb; n integer := 0; v_keep text[] := '{}'; v_last integer := 1; v_off integer := 0;
begin
  if p_expected_revision is null then perform engine.fail('409', 'listing_revision_conflict', l.revision::text); end if;
  perform engine.only_keys(p_input, array['variants', 'minQuantity', 'tiers', 'taxBps', 'returnDays', 'attributes']);
  if jsonb_typeof(coalesce(p_input -> 'variants', '[]')) <> 'array' or jsonb_array_length(coalesce(p_input -> 'variants', '[]')) > 100 or (l.kind = 'service' and jsonb_array_length(coalesce(p_input -> 'variants', '[]')) > 0) then perform engine.fail('400', 'invalid_offer', 'variants'); end if;
  if jsonb_typeof(coalesce(p_input -> 'tiers', '[]')) <> 'array' or jsonb_array_length(coalesce(p_input -> 'tiers', '[]')) > 10 then perform engine.fail('400', 'invalid_offer', 'tiers'); end if;
  if jsonb_typeof(coalesce(p_input -> 'attributes', '[]')) <> 'array' or jsonb_array_length(coalesce(p_input -> 'attributes', '[]')) > 30 then perform engine.fail('400', 'invalid_offer', 'attributes'); end if;
  begin
    for e in select x from jsonb_array_elements(coalesce(p_input -> 'tiers', '[]')) x loop
      perform engine.only_keys(e, array['quantity', 'offBps']);
      -- More must never cost more per piece.
      if (e ->> 'quantity')::integer <= v_last or (e ->> 'offBps')::integer <= v_off or (e ->> 'offBps')::integer > 9000 then perform engine.fail('400', 'invalid_offer', 'tiers'); end if;
      v_last := (e ->> 'quantity')::integer; v_off := (e ->> 'offBps')::integer;
    end loop;
    for e in select x from jsonb_array_elements(coalesce(p_input -> 'attributes', '[]')) x loop
      perform engine.only_keys(e, array['name', 'value']);
      if coalesce(char_length(btrim(e ->> 'name')), 0) not between 1 and 60 or coalesce(char_length(btrim(e ->> 'value')), 0) not between 1 and 200 then perform engine.fail('400', 'invalid_offer', 'attributes'); end if;
    end loop;
    update engine.listing_variant set active = false where listing_id = l.listing_id;
    for e in select x from jsonb_array_elements(coalesce(p_input -> 'variants', '[]')) x loop
      perform engine.only_keys(e, array['sku', 'label', 'priceMinor', 'stock']);
      if btrim(e ->> 'sku') = any(v_keep) then perform engine.fail('400', 'invalid_offer', 'sku'); end if;
      v_keep := v_keep || btrim(e ->> 'sku'); n := n + 1;
      insert into engine.listing_variant (listing_id, sku, label, price_minor, stock, position) values (l.listing_id, btrim(e ->> 'sku'), btrim(e ->> 'label'), (e ->> 'priceMinor')::bigint, (e ->> 'stock')::integer, n)
      on conflict (listing_id, sku) do update set label = excluded.label, price_minor = excluded.price_minor, stock = excluded.stock, position = excluded.position, active = true;
    end loop;
    insert into engine.listing_terms (listing_id, min_quantity, tiers, tax_bps, return_days, attributes) values (l.listing_id, coalesce((p_input ->> 'minQuantity')::integer, 1), coalesce(p_input -> 'tiers', '[]'),
      coalesce((p_input ->> 'taxBps')::integer, 0), coalesce((p_input ->> 'returnDays')::integer, 0), coalesce(p_input -> 'attributes', '[]'))
    on conflict (listing_id) do update set min_quantity = excluded.min_quantity, tiers = excluded.tiers, tax_bps = excluded.tax_bps, return_days = excluded.return_days, attributes = excluded.attributes;
  exception when check_violation or not_null_violation or unique_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_offer'); end;
  update engine.listing set status = case when status in ('published', 'rejected') then 'pending' else status end, revision = revision + 1, updated_at = now() where listing_id = l.listing_id returning * into l;
  perform engine.log_trade(l.installation_id, 'listing', l.listing_id, 'offer_changed', jsonb_build_object('revision', l.revision, 'options', n));
  return jsonb_build_object('listingId', l.listing_id, 'status', l.status, 'revision', l.revision, 'priceMinor', l.price_minor, 'stock', l.stock);
end $$;

-- Replaces the caller's delivery and pickup rules. Without any rule, buyer and seller arrange delivery themselves.
create function public.voiceup_engine_market_save_delivery(p_installation_id uuid, p_rules jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_member uuid := engine.my_selling_membership(p_installation_id, 'product'); e jsonb; v_place text[]; n integer := 0;
begin
  perform engine.require_trading(p_installation_id, 'listings');
  if v_member is null then perform engine.fail('403', 'selling_role_required'); end if;
  if p_rules is null or jsonb_typeof(p_rules) <> 'array' or jsonb_array_length(p_rules) > 100 then perform engine.fail('400', 'invalid_delivery'); end if;
  perform pg_advisory_xact_lock(hashtextextended('engine.delivery:' || v_member::text, 0));
  delete from engine.delivery_rule where membership_id = v_member;
  begin
    for e in select x from jsonb_array_elements(p_rules) x loop
      perform engine.only_keys(e, array['method', 'territory', 'feeMinor', 'freeFromMinor', 'etaDays', 'note']);
      v_place := engine.text_path(e -> 'territory');
      if not engine.territory_valid(v_place) then perform engine.fail('422', 'territory_not_recognised'); end if;
      insert into engine.delivery_rule (installation_id, membership_id, method, territory, fee_minor, free_from_minor, eta_days, note)
      values (p_installation_id, v_member, e ->> 'method', v_place, (e ->> 'feeMinor')::bigint, (e ->> 'freeFromMinor')::bigint, (e ->> 'etaDays')::integer, btrim(coalesce(e ->> 'note', '')));
      n := n + 1;
    end loop;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_delivery'); end;
  perform engine.log_trade(p_installation_id, 'profile', v_member, 'delivery_changed', jsonb_build_object('rules', n));
  return jsonb_build_object('rules', n);
end $$;
create function public.voiceup_engine_market_my_delivery(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('method', r.method, 'territory', to_jsonb(r.territory), 'feeMinor', r.fee_minor, 'freeFromMinor', r.free_from_minor, 'etaDays', r.eta_days, 'note', r.note) order by r.method, r.territory), '[]')
  from engine.delivery_rule r where r.membership_id = engine.my_selling_membership(p_installation_id, 'product')
$$;

create function engine.coupon_member(p_installation uuid) returns uuid language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(engine.my_selling_membership(p_installation, 'product'), engine.my_selling_membership(p_installation, 'service'))
$$;
-- The operator creates coupons the marketplace pays for; a seller creates coupons for their own listings.
create function public.voiceup_engine_market_create_coupon(p_installation_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage'); v_member uuid; c engine.coupon; v_category text[];
begin
  perform engine.require_trading(p_installation_id, 'listings');
  if not v_admin then v_member := engine.coupon_member(p_installation_id); if v_member is null then perform engine.fail('403', 'selling_role_required'); end if; end if;
  perform engine.only_keys(p_input, array['code', 'kind', 'value', 'currency', 'category', 'minMinor', 'maxOffMinor', 'firstOrderOnly', 'maxUses', 'maxPerBuyer', 'startsAt', 'endsAt']);
  v_category := case when p_input ? 'category' then engine.text_path(p_input -> 'category') else '{}' end;
  begin
    insert into engine.coupon (installation_id, membership_id, code, kind, value, currency, category, min_minor, max_off_minor, first_order_only, max_uses, max_per_buyer, starts_at, ends_at, created_by)
    values (p_installation_id, v_member, upper(btrim(p_input ->> 'code')), p_input ->> 'kind', (p_input ->> 'value')::bigint, case when p_input ->> 'kind' = 'amount' then p_input ->> 'currency' end, v_category,
      coalesce((p_input ->> 'minMinor')::bigint, 0), (p_input ->> 'maxOffMinor')::bigint, coalesce((p_input ->> 'firstOrderOnly')::boolean, false), (p_input ->> 'maxUses')::integer, coalesce((p_input ->> 'maxPerBuyer')::integer, 1),
      coalesce((p_input ->> 'startsAt')::timestamptz, now()), (p_input ->> 'endsAt')::timestamptz, auth.uid()) returning * into c;
  exception when unique_violation then perform engine.fail('409', 'coupon_exists');
    when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_coupon'); end;
  perform engine.log_trade(p_installation_id, 'profile', coalesce(v_member, p_installation_id), 'coupon_created', jsonb_build_object('couponId', c.coupon_id, 'code', c.code));
  return jsonb_build_object('couponId', c.coupon_id, 'code', c.code);
end $$;
create function public.voiceup_engine_market_coupons(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage'); v_member uuid := engine.coupon_member(p_installation_id);
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('couponId', c.coupon_id, 'code', c.code, 'kind', c.kind, 'value', c.value, 'currency', c.currency, 'minMinor', c.min_minor, 'endsAt', c.ends_at, 'maxUses', c.max_uses,
      'status', case when c.status = 'active' and c.ends_at <= now() then 'ended' else c.status end, 'fundedByMarketplace', c.membership_id is null, 'uses', (select count(*) from engine.checkout k where k.coupon_id = c.coupon_id),
      'givenMinor', (select coalesce(sum(k.discount_minor), 0) from engine.checkout k where k.coupon_id = c.coupon_id)) order by c.created_at desc)
    from engine.coupon c where c.installation_id = p_installation_id and ((v_admin and c.membership_id is null) or c.membership_id = v_member)), '[]');
end $$;
create function public.voiceup_engine_market_end_coupon(p_coupon_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare c engine.coupon;
begin
  select * into c from engine.coupon where coupon_id = p_coupon_id for update;
  if not found or not coalesce(case when c.membership_id is null then engine.can(auth.uid(), c.installation_id, 'engine.installation.manage') else engine.owns_membership(c.membership_id) end, false) then perform engine.fail('404', 'coupon_not_found'); end if;
  update engine.coupon set status = 'ended' where coupon_id = p_coupon_id;
  return jsonb_build_object('couponId', p_coupon_id, 'status', 'ended');
end $$;

-- ---------------------------------------------------------------- buyer commands

-- Quantity 0 removes the line. Stock is checked again at checkout; a basket reserves nothing.
create function public.voiceup_engine_market_set_cart(p_listing_id uuid, p_variant_id uuid, p_quantity integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); l engine.listing; v_count integer;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_quantity is null or p_quantity not between 0 and 100000 then perform engine.fail('400', 'invalid_quantity'); end if;
  select * into l from engine.listing where listing_id = p_listing_id;
  if not found then perform engine.fail('404', 'listing_not_found'); end if;
  if p_quantity = 0 then
    delete from engine.cart_item where account_id = v_me and installation_id = l.installation_id and listing_id = p_listing_id and variant_id is not distinct from p_variant_id;
  else
    if l.status <> 'published' then perform engine.fail('404', 'listing_not_found'); end if;
    perform engine.require_trading(l.installation_id, 'listings');
    if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if;
    if exists (select 1 from engine.service_schedule where listing_id = p_listing_id) then perform engine.fail('422', 'booking_required'); end if;
    if (p_variant_id is null) = exists (select 1 from engine.listing_variant where listing_id = p_listing_id and active) or (p_variant_id is not null and not exists (select 1 from engine.listing_variant where variant_id = p_variant_id and listing_id = p_listing_id and active)) then
      perform engine.fail('422', 'option_required');
    end if;
    perform pg_advisory_xact_lock(hashtextextended('engine.cart:' || v_me::text || l.installation_id::text, 0));
    if exists (select 1 from engine.cart_item i join engine.listing o using (listing_id) where i.account_id = v_me and i.installation_id = l.installation_id and o.currency <> l.currency) then perform engine.fail('422', 'cart_currency'); end if;
    if (select count(*) from engine.cart_item where account_id = v_me and installation_id = l.installation_id) >= 100 then perform engine.fail('429', 'cart_full'); end if;
    insert into engine.cart_item (installation_id, account_id, listing_id, variant_id, quantity) values (l.installation_id, v_me, p_listing_id, p_variant_id, p_quantity)
    on conflict (account_id, installation_id, listing_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000')) do update set quantity = excluded.quantity;
  end if;
  select count(*) into v_count from engine.cart_item where account_id = v_me and installation_id = l.installation_id;
  return jsonb_build_object('lines', v_count);
end $$;

create function public.voiceup_engine_market_cart(p_installation_id uuid, p_input jsonb default '{}') returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); v_place text[];
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  perform engine.only_keys(p_input, array['territory', 'coupon', 'methods']);
  if p_input ? 'territory' then v_place := engine.text_path(p_input -> 'territory'); end if;
  return engine.price_cart(p_installation_id, v_me, v_place, p_input ->> 'coupon', coalesce(p_input -> 'methods', '{}'));
end $$;

-- Buys the whole basket or nothing. The buyer states the total they saw, so no price, fee or discount changes silently.
create function public.voiceup_engine_market_checkout(p_installation_id uuid, p_input jsonb, p_seen_total_minor bigint, p_idempotency_key text) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); k engine.checkout; v_place text[]; v_contact jsonb; v_cart jsonb; e jsonb; s jsonb; o engine.trade_order; n integer := 0; v_orders jsonb := '[]'; v_first boolean; v_member text := '';
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  perform engine.require_trading(p_installation_id, 'listings');
  perform pg_advisory_xact_lock(hashtextextended('engine.cart:' || v_me::text || p_installation_id::text, 0));
  select * into k from engine.checkout where installation_id = p_installation_id and buyer_account = v_me and creation_key = p_idempotency_key;
  if found then
    return jsonb_build_object('checkoutId', k.checkout_id, 'totalMinor', k.total_minor, 'currency', k.currency, 'replayed', true, 'orders', (select jsonb_agg(order_id order by order_id) from engine.order_detail where checkout_id = k.checkout_id));
  end if;
  perform engine.only_keys(p_input, array['territory', 'coupon', 'methods', 'contact']);
  v_place := engine.text_path(p_input -> 'territory');
  if not engine.territory_valid(v_place) or cardinality(v_place) = 0 then perform engine.fail('422', 'territory_not_recognised'); end if;
  -- One order of locks everywhere: coupon, then listings by id. Concurrent buyers wait; the last piece is sold once.
  perform 1 from engine.coupon where installation_id = p_installation_id and code = upper(btrim(coalesce(p_input ->> 'coupon', ''))) and status = 'active' for update;
  perform 1 from engine.listing where listing_id in (select listing_id from engine.cart_item where account_id = v_me and installation_id = p_installation_id) order by listing_id for update;
  v_cart := engine.price_cart(p_installation_id, v_me, v_place, p_input ->> 'coupon', coalesce(p_input -> 'methods', '{}'));
  if jsonb_array_length(v_cart -> 'lines') = 0 then perform engine.fail('422', 'cart_empty'); end if;
  if v_cart ->> 'couponProblem' is not null then perform engine.fail('422', v_cart ->> 'couponProblem'); end if;
  if not (v_cart ->> 'ready')::boolean then perform engine.fail('409', 'cart_needs_attention'); end if;
  if (v_cart ->> 'totalMinor')::bigint is distinct from p_seen_total_minor then perform engine.fail('409', 'price_changed', v_cart ->> 'totalMinor'); end if;
  v_contact := engine.check_contact(p_input -> 'contact', exists (select 1 from jsonb_array_elements(v_cart -> 'shares') x where x ->> 'method' in ('delivery', 'arrange')));
  insert into engine.checkout (installation_id, buyer_account, territory, contact, currency, coupon_id, goods_minor, discount_minor, delivery_minor, total_minor, creation_key)
  values (p_installation_id, v_me, v_place, v_contact, v_cart ->> 'currency', (v_cart ->> 'couponId')::uuid, (v_cart ->> 'goodsMinor')::bigint, (v_cart ->> 'discountMinor')::bigint, (v_cart ->> 'deliveryMinor')::bigint,
    (v_cart ->> 'totalMinor')::bigint, p_idempotency_key) returning * into k;
  for e in select x from jsonb_array_elements(v_cart -> 'lines') x loop
    n := n + 1;
    v_first := v_member is distinct from e ->> 'membershipId'; v_member := e ->> 'membershipId';
    select x into s from jsonb_array_elements(v_cart -> 'shares') x where x ->> 'membershipId' = v_member;
    if e ->> 'variantId' is not null then update engine.listing_variant set stock = stock - (e ->> 'quantity')::integer where variant_id = (e ->> 'variantId')::uuid; end if;
    update engine.listing set stock = stock - (e ->> 'quantity')::integer where listing_id = (e ->> 'listingId')::uuid and stock is not null;
    o := engine.create_order(p_installation_id, v_me, v_member::uuid, (e ->> 'listingId')::uuid, null, e ->> 'title', (e ->> 'quantity')::integer, (e ->> 'netMinor')::bigint, k.currency, v_place, null, p_idempotency_key || ':' || n);
    insert into engine.order_detail (order_id, checkout_id, variant_id, variant_label, unit_minor, discount_minor, funded_by_marketplace, tax_bps, return_days, method, delivery_minor, eta_days, delivery_note, contact)
    values (o.order_id, k.checkout_id, (e ->> 'variantId')::uuid, e ->> 'option', (e ->> 'unitMinor')::bigint, (e ->> 'discountMinor')::bigint, (v_cart ->> 'couponFundedByMarketplace')::boolean, (e ->> 'taxBps')::integer,
      (e ->> 'returnDays')::integer, s ->> 'method', case when v_first then (s ->> 'feeMinor')::bigint else 0 end, (s ->> 'etaDays')::integer, coalesce(s ->> 'note', ''), v_contact);
    v_orders := v_orders || to_jsonb(o.order_id);
  end loop;
  delete from engine.cart_item where account_id = v_me and installation_id = p_installation_id;
  return jsonb_build_object('checkoutId', k.checkout_id, 'totalMinor', k.total_minor, 'currency', k.currency, 'replayed', false, 'orders', v_orders);
end $$;

create function public.voiceup_engine_market_save_item(p_listing_id uuid, p_saved boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid());
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_saved then
    if not exists (select 1 from engine.listing where listing_id = p_listing_id and status = 'published') then perform engine.fail('404', 'listing_not_found'); end if;
    if (select count(*) from engine.saved_item where account_id = v_me) >= 500 then perform engine.fail('429', 'too_many_saved'); end if;
    insert into engine.saved_item (account_id, listing_id) values (v_me, p_listing_id) on conflict do nothing;
  else delete from engine.saved_item where account_id = v_me and listing_id = p_listing_id; end if;
  return jsonb_build_object('listingId', p_listing_id, 'saved', coalesce(p_saved, false));
end $$;
create function public.voiceup_engine_market_saved(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'priceMinor', l.price_minor, 'currency', l.currency, 'available', l.status = 'published' and (l.stock is null or l.stock > 0)) order by s.saved_at desc), '[]')
  from engine.saved_item s join engine.listing l using (listing_id) where s.account_id = engine.actor_account(auth.uid()) and l.installation_id = p_installation_id
$$;

-- Buy now stays for simple listings; listings with options or a calendar must go through the matching command.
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
  v_unit := engine.unit_price(l.price_minor, coalesce(t.tiers, '[]'), p_quantity);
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

-- ---------------------------------------------------------------- booking commands

create function engine.service_slots(p_listing uuid, p_from date, p_days integer) returns table (starts_at timestamptz, ends_at timestamptz, places integer) language sql stable set search_path = pg_catalog, engine as $$
  with s as (select x.*, l.membership_id from engine.service_schedule x join engine.listing l using (listing_id) where x.listing_id = p_listing),
  windows as (select s.*, d::date + (w ->> 'from')::time opens, d::date + (w ->> 'to')::time closes from s, generate_series(greatest(p_from, (now() at time zone s.timezone)::date), greatest(p_from, (now() at time zone s.timezone)::date) + least(p_days, 31) - 1, interval '1 day') d,
      jsonb_array_elements(s.weekly) w where (w ->> 'day')::integer = extract(isodow from d)),
  slots as (select distinct w.membership_id, w.capacity, w.notice_hours, w.horizon_days, w.timezone, w.duration_min, (g at time zone w.timezone) a, (g at time zone w.timezone) + make_interval(mins => w.duration_min) b
    from windows w, generate_series(w.opens, w.closes - make_interval(mins => w.duration_min), make_interval(mins => w.duration_min + w.buffer_min)) g)
  select a, b, capacity - coalesce((select sum(k.party_size) from engine.booking k where k.listing_id = p_listing and k.status = 'booked' and k.starts_at = a and k.ends_at = b), 0)::integer from slots
  where a >= now() + make_interval(hours => notice_hours) and a < now() + make_interval(days => horizon_days)
    and not exists (select 1 from engine.service_closure c where c.membership_id = slots.membership_id and c.starts_at < b and c.ends_at > a)
    -- The same person cannot be in two places: any other booking of this provider at that time takes the slot.
    and not exists (select 1 from engine.booking k where k.membership_id = slots.membership_id and k.status = 'booked' and k.starts_at < b and k.ends_at > a and not (k.listing_id = p_listing and k.starts_at = a and k.ends_at = b))
$$;

create function public.voiceup_engine_market_save_schedule(p_listing_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing := engine.my_listing(p_listing_id, null); e jsonb; v_from time; v_to time; s engine.service_schedule;
begin
  if l.kind <> 'service' then perform engine.fail('422', 'services_only'); end if;
  if p_input is null then delete from engine.service_schedule where listing_id = p_listing_id; return jsonb_build_object('listingId', p_listing_id, 'bookable', false); end if;
  perform engine.only_keys(p_input, array['timezone', 'durationMin', 'bufferMin', 'capacity', 'noticeHours', 'horizonDays', 'cancelHours', 'weekly']);
  if not exists (select 1 from pg_timezone_names where name = p_input ->> 'timezone') then perform engine.fail('400', 'invalid_schedule', 'timezone'); end if;
  if jsonb_typeof(p_input -> 'weekly') is distinct from 'array' or jsonb_array_length(p_input -> 'weekly') not between 1 and 50 then perform engine.fail('400', 'invalid_schedule', 'weekly'); end if;
  begin
    for e in select x from jsonb_array_elements(p_input -> 'weekly') x loop
      perform engine.only_keys(e, array['day', 'from', 'to']);
      v_from := (e ->> 'from')::time; v_to := (e ->> 'to')::time;
      if (e ->> 'day')::integer not between 1 and 7 or v_from is null or v_to is null or v_to < v_from + make_interval(mins => (p_input ->> 'durationMin')::integer) or v_from + make_interval(mins => (p_input ->> 'durationMin')::integer) < v_from then
        perform engine.fail('400', 'invalid_schedule', 'weekly'); end if;
    end loop;
    insert into engine.service_schedule (listing_id, timezone, duration_min, buffer_min, capacity, notice_hours, horizon_days, cancel_hours, weekly)
    values (p_listing_id, p_input ->> 'timezone', (p_input ->> 'durationMin')::integer, coalesce((p_input ->> 'bufferMin')::integer, 0), coalesce((p_input ->> 'capacity')::integer, 1), coalesce((p_input ->> 'noticeHours')::integer, 2),
      coalesce((p_input ->> 'horizonDays')::integer, 60), coalesce((p_input ->> 'cancelHours')::integer, 24), p_input -> 'weekly')
    on conflict (listing_id) do update set timezone = excluded.timezone, duration_min = excluded.duration_min, buffer_min = excluded.buffer_min, capacity = excluded.capacity, notice_hours = excluded.notice_hours,
      horizon_days = excluded.horizon_days, cancel_hours = excluded.cancel_hours, weekly = excluded.weekly returning * into s;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_schedule'); end;
  perform engine.log_trade(l.installation_id, 'listing', p_listing_id, 'schedule_changed');
  return jsonb_build_object('listingId', p_listing_id, 'bookable', true);
end $$;

-- Adds time off, or removes it. Existing bookings stay; the provider decides about them one by one.
create function public.voiceup_engine_market_time_off(p_installation_id uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_reason text, p_remove uuid default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_member uuid := engine.my_selling_membership(p_installation_id, 'service'); v_id uuid;
begin
  if v_member is null then perform engine.fail('403', 'selling_role_required'); end if;
  if p_remove is not null then
    delete from engine.service_closure where closure_id = p_remove and membership_id = v_member;
    if not found then perform engine.fail('404', 'time_off_not_found'); end if;
    return jsonb_build_object('closureId', p_remove, 'removed', true);
  end if;
  perform pg_advisory_xact_lock(hashtextextended('engine.calendar:' || v_member::text, 0));
  begin insert into engine.service_closure (membership_id, starts_at, ends_at, reason) values (v_member, p_starts_at, p_ends_at, btrim(coalesce(p_reason, ''))) returning closure_id into v_id;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_time_off'); end;
  return jsonb_build_object('closureId', v_id, 'bookingsInside', (select count(*) from engine.booking where membership_id = v_member and status = 'booked' and starts_at < p_ends_at and ends_at > p_starts_at));
end $$;

-- Free times of a published service, for everyone. Shows places left, never who booked.
create function public.voiceup_engine_market_slots(p_listing_id uuid, p_from date, p_days integer default 14) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; s engine.service_schedule;
begin
  select * into l from engine.listing where listing_id = p_listing_id and status = 'published';
  if not found or not engine.marketplace_live(l.installation_id) then perform engine.fail('404', 'listing_not_found'); end if;
  select * into s from engine.service_schedule where listing_id = p_listing_id;
  if not found then return jsonb_build_object('bookable', false, 'slots', '[]'::jsonb); end if;
  if p_from is null or p_days is null or p_days not between 1 and 31 then perform engine.fail('400', 'invalid_filter'); end if;
  return jsonb_build_object('bookable', true, 'timezone', s.timezone, 'durationMin', s.duration_min, 'capacity', s.capacity, 'cancelHours', s.cancel_hours,
    'slots', coalesce((select jsonb_agg(jsonb_build_object('startsAt', x.starts_at, 'endsAt', x.ends_at, 'places', x.places) order by x.starts_at) from engine.service_slots(p_listing_id, p_from, p_days) x where x.places > 0), '[]'));
end $$;

-- Books one time or a series, all or nothing. Each time is its own order, so one can be moved, cancelled or completed alone.
create function public.voiceup_engine_market_book(p_listing_id uuid, p_starts timestamptz[], p_party_size integer, p_territory jsonb, p_contact jsonb, p_seen_price_minor bigint, p_idempotency_key text) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); l engine.listing; s engine.service_schedule; t engine.listing_terms; v_place text[]; v_contact jsonb; a timestamptz; x record; o engine.trade_order; n integer := 0; v_orders jsonb := '[]';
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if p_starts is null or cardinality(p_starts) not between 1 and 52 or (select count(distinct u) from unnest(p_starts) u) <> cardinality(p_starts) then perform engine.fail('400', 'invalid_booking', 'startsAt'); end if;
  select * into l from engine.listing where listing_id = p_listing_id;
  if not found then perform engine.fail('404', 'listing_not_found'); end if;
  perform pg_advisory_xact_lock(hashtextextended('engine.calendar:' || l.membership_id::text, 0));
  select jsonb_agg(order_id order by scheduled_for) into v_orders from engine.trade_order where installation_id = l.installation_id and buyer_account = v_me and creation_key like replace(replace(replace(p_idempotency_key, '\', '\\'), '%', '\%'), '_', '\_') || ':b%';
  if v_orders is not null then return jsonb_build_object('orders', v_orders, 'replayed', true); end if;
  v_orders := '[]';
  if l.status <> 'published' then perform engine.fail('404', 'listing_not_found'); end if;
  perform engine.require_trading(l.installation_id, 'listings');
  if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if;
  select * into s from engine.service_schedule where listing_id = p_listing_id;
  if not found then perform engine.fail('422', 'not_bookable'); end if;
  select * into t from engine.listing_terms where listing_id = p_listing_id;
  v_place := engine.text_path(p_territory);
  if not engine.covers(l.territory, v_place) then perform engine.fail('422', 'not_delivered_here'); end if;
  perform engine.require_right(l.installation_id, l.membership_id, v_place, l.category);
  if l.price_minor is distinct from p_seen_price_minor then perform engine.fail('409', 'price_changed', l.price_minor::text); end if;
  if p_party_size is null or p_party_size not between 1 and s.capacity then perform engine.fail('400', 'invalid_booking', 'partySize'); end if;
  v_contact := engine.check_contact(p_contact, false);
  foreach a in array (select array_agg(u order by u) from unnest(p_starts) u) loop
    n := n + 1;
    select * into x from engine.service_slots(p_listing_id, (a at time zone s.timezone)::date, 1) y where y.starts_at = a;
    if not found or x.places < p_party_size then perform engine.fail('409', 'slot_taken', a::text); end if;
    o := engine.create_order(l.installation_id, v_me, l.membership_id, l.listing_id, null, l.title, p_party_size, l.price_minor * p_party_size, l.currency, v_place, a, p_idempotency_key || ':b' || n);
    insert into engine.order_detail (order_id, unit_minor, tax_bps, method, contact) values (o.order_id, l.price_minor, coalesce(t.tax_bps, 0), 'booking', v_contact);
    insert into engine.booking (order_id, listing_id, membership_id, starts_at, ends_at, party_size, cancel_hours) values (o.order_id, l.listing_id, l.membership_id, x.starts_at, x.ends_at, p_party_size, s.cancel_hours);
    v_orders := v_orders || to_jsonb(o.order_id);
  end loop;
  return jsonb_build_object('orders', v_orders, 'replayed', false);
end $$;

create function public.voiceup_engine_market_reschedule(p_order_id uuid, p_starts_at timestamptz, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order; b engine.booking; s engine.service_schedule; x record; v_seller boolean;
begin
  select * into b from engine.booking where order_id = p_order_id;
  if found then perform pg_advisory_xact_lock(hashtextextended('engine.calendar:' || b.membership_id::text, 0)); end if;
  select * into o from engine.trade_order where order_id = p_order_id for update;
  v_seller := engine.owns_membership(o.membership_id);
  if b.order_id is null or not (coalesce(v_seller, false) or coalesce(o.buyer_account = engine.actor_account(auth.uid()), false)) then perform engine.fail('404', 'order_not_found'); end if;
  if o.revision is distinct from p_expected_revision then perform engine.fail('409', 'order_revision_conflict', o.revision::text); end if;
  if o.status not in ('placed', 'accepted') then perform engine.fail('422', 'order_step_not_allowed', o.status); end if;
  if not v_seller and b.starts_at - make_interval(hours => b.cancel_hours) < now() then perform engine.fail('422', 'too_late_to_change'); end if;
  select * into s from engine.service_schedule where listing_id = b.listing_id;
  if not found then perform engine.fail('422', 'not_bookable'); end if;
  -- Free the old time first, so a booking may move to an overlapping one.
  update engine.booking set status = 'cancelled' where order_id = p_order_id;
  select * into x from engine.service_slots(b.listing_id, (p_starts_at at time zone s.timezone)::date, 1) y where y.starts_at = p_starts_at;
  if not found or x.places < b.party_size then perform engine.fail('409', 'slot_taken'); end if;
  update engine.booking set status = 'booked', starts_at = x.starts_at, ends_at = x.ends_at where order_id = p_order_id;
  update engine.trade_order set scheduled_for = x.starts_at, status = case when v_seller then status else 'placed' end, revision = revision + 1, updated_at = now() where order_id = p_order_id returning * into o;
  perform engine.log_trade(o.installation_id, 'order', p_order_id, 'rescheduled', jsonb_build_object('from', b.starts_at, 'to', x.starts_at));
  return jsonb_build_object('orderId', p_order_id, 'status', o.status, 'startsAt', x.starts_at, 'revision', o.revision);
end $$;

create function public.voiceup_engine_market_calendar(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_member uuid := engine.my_selling_membership(p_installation_id, 'service');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return jsonb_build_object('schedules', coalesce((select jsonb_object_agg(s.listing_id, jsonb_build_object('timezone', s.timezone, 'durationMin', s.duration_min, 'bufferMin', s.buffer_min, 'capacity', s.capacity, 'noticeHours', s.notice_hours,
        'horizonDays', s.horizon_days, 'cancelHours', s.cancel_hours, 'weekly', s.weekly)) from engine.service_schedule s join engine.listing l using (listing_id) where l.membership_id = v_member), '{}'),
    'timeOff', coalesce((select jsonb_agg(jsonb_build_object('closureId', c.closure_id, 'startsAt', c.starts_at, 'endsAt', c.ends_at, 'reason', c.reason) order by c.starts_at) from engine.service_closure c where c.membership_id = v_member and c.ends_at > now()), '[]'),
    'bookings', coalesce((select jsonb_agg(jsonb_build_object('orderId', b.order_id, 'title', o.title, 'startsAt', b.starts_at, 'endsAt', b.ends_at, 'timezone', (select s.timezone from engine.service_schedule s where s.listing_id = b.listing_id), 'partySize', b.party_size, 'status', o.status, 'revision', o.revision, 'contact', d.contact) order by b.starts_at)
      from engine.booking b join engine.trade_order o using (order_id) join engine.order_detail d using (order_id) where b.membership_id = v_member and b.status = 'booked' and b.ends_at > now() - interval '1 day'), '[]'));
end $$;

-- When a line is cancelled: return its option to stock, free its time, and keep one delivery fee for what still ships.
create function engine.order_cancelled() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare d engine.order_detail; b engine.booking; v_next uuid;
begin
  select * into b from engine.booking where order_id = new.order_id;
  if found then
    if old.buyer_account = engine.actor_account(auth.uid()) and not engine.owns_membership(old.membership_id) and b.starts_at - make_interval(hours => b.cancel_hours) < now() then perform engine.fail('422', 'too_late_to_change'); end if;
    update engine.booking set status = 'cancelled' where order_id = new.order_id;
  end if;
  select * into d from engine.order_detail where order_id = new.order_id;
  if d.variant_id is not null then
    perform 1 from engine.listing where listing_id = new.listing_id for update;
    update engine.listing_variant set stock = stock + new.quantity where variant_id = d.variant_id;
  end if;
  if d.delivery_minor > 0 then
    select x.order_id into v_next from engine.order_detail x join engine.trade_order o using (order_id) where x.checkout_id = d.checkout_id and o.membership_id = new.membership_id and o.status <> 'cancelled' and o.order_id <> new.order_id order by o.order_id limit 1;
    if v_next is not null then
      update engine.order_detail set delivery_minor = d.delivery_minor where order_id = v_next;
      update engine.order_detail set delivery_minor = 0 where order_id = new.order_id;
    end if;
  end if;
  return new;
end $$;
create trigger trade_order_cancelled after update of status on engine.trade_order for each row when (new.status = 'cancelled' and old.status <> 'cancelled') execute function engine.order_cancelled();

-- ---------------------------------------------------------------- grants

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array(select 'voiceup_engine_market_' || x from unnest(array['save_offer', 'save_delivery', 'my_delivery', 'create_coupon', 'coupons', 'end_coupon', 'set_cart', 'cart', 'checkout', 'save_item', 'saved',
          'save_schedule', 'time_off', 'slots', 'book', 'reschedule', 'calendar']) x)))
        or (n.nspname = 'engine' and p.proname = any(array['listing_from_variants', 'unit_price', 'check_contact', 'price_cart', 'my_listing', 'coupon_member', 'service_slots', 'order_cancelled'])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' and exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.proname = 'voiceup_engine_market_slots' and exists (select 1 from pg_roles where rolname = 'anon') then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end $$;

commit;
