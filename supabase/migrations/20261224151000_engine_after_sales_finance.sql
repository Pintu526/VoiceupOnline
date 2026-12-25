-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): messages, payment records, returns, disputes, reviews, commission
-- accounts, invoices, counter-offers, notices and reports. Extends 20261224150000. Isolated: not in the active migrations
-- folder and not applied to any hosted database.
--
-- No money moves here. Sellers record what they received and refunded; the accounts say who owes commission to whom.
begin;

create table engine.notice (
  notice_id bigint generated always as identity primary key,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete cascade,
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  kind text not null check (kind ~ '^[a-z_]{3,40}$'),
  subject_id uuid not null,
  title text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notice_account_idx on engine.notice (account_id, installation_id, notice_id desc);

create table engine.trade_message (
  message_id bigint generated always as identity primary key,
  order_id uuid not null references engine.trade_order(order_id) on delete restrict,
  side text not null check (side in ('buyer', 'seller', 'operator')),
  sender uuid not null,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index trade_message_order_idx on engine.trade_message (order_id, message_id);

-- What the seller says was received or paid back outside VoiceUp. Append-only; a mistake is corrected by a counter entry.
create table engine.order_payment (
  payment_id uuid primary key default gen_random_uuid(),
  order_id uuid not null references engine.trade_order(order_id) on delete restrict,
  kind text not null check (kind in ('received', 'refunded')),
  amount_minor bigint not null check (amount_minor > 0),
  method text not null check (method in ('cash', 'bank_transfer', 'upi', 'cheque', 'other')),
  reference text not null default '' check (char_length(reference) <= 120),
  recorded_by uuid not null,
  creation_key text not null check (char_length(creation_key) between 8 and 128),
  created_at timestamptz not null default now(),
  unique (order_id, creation_key)
);

create table engine.return_request (
  return_id uuid primary key default gen_random_uuid(),
  order_id uuid not null references engine.trade_order(order_id) on delete restrict,
  quantity integer not null check (quantity > 0),
  reason text not null check (reason in ('damaged', 'wrong_item', 'not_as_described', 'changed_mind', 'other')),
  note text not null default '' check (char_length(note) <= 1000),
  wants text not null check (wants in ('refund', 'replacement')),
  status text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'closed', 'withdrawn')),
  decision_note text,
  refund_minor bigint not null default 0 check (refund_minor >= 0),
  restocked boolean not null default false,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index return_request_open_idx on engine.return_request (order_id) where status in ('requested', 'approved');

create table engine.dispute (
  dispute_id uuid primary key default gen_random_uuid(),
  order_id uuid not null references engine.trade_order(order_id) on delete restrict,
  opened_by text not null check (opened_by in ('buyer', 'seller')),
  reason text not null check (char_length(btrim(reason)) between 1 and 1000),
  status text not null default 'open' check (status in ('open', 'resolved', 'withdrawn')),
  due_at timestamptz not null,
  resolution text,
  refund_minor bigint not null default 0 check (refund_minor >= 0),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid,
  check ((status = 'open') = (resolved_at is null))
);
create unique index dispute_open_idx on engine.dispute (order_id) where status = 'open';

-- One row for each agreed refund, whatever led to it. The total can never pass what the order was worth.
create table engine.order_refund (
  refund_id uuid primary key default gen_random_uuid(),
  order_id uuid not null references engine.trade_order(order_id) on delete restrict,
  source_id uuid not null unique,
  amount_minor bigint not null check (amount_minor > 0),
  created_at timestamptz not null default now()
);
create index order_refund_order_idx on engine.order_refund (order_id);

create table engine.review (
  order_id uuid primary key references engine.trade_order(order_id) on delete restrict,
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  listing_id uuid references engine.listing(listing_id) on delete restrict,
  membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict,
  rating integer not null check (rating between 1 and 5),
  body text not null default '' check (char_length(body) <= 2000),
  reply text check (char_length(btrim(reply)) between 1 and 1000),
  reported text check (char_length(btrim(reported)) between 1 and 500),
  status text not null default 'published' check (status in ('published', 'hidden')),
  hidden_reason text,
  created_at timestamptz not null default now(),
  check ((status = 'hidden') = (hidden_reason is not null))
);
create index review_listing_idx on engine.review (listing_id) where status = 'published';
create index review_member_idx on engine.review (membership_id) where status = 'published';

-- Commission accounts. 'seller': what the seller owes the marketplace. 'saas': what the marketplace owes the SaaS business.
-- Positive entries add to the debt, negative ones reduce it.
create table engine.ledger_entry (
  entry_id bigint generated always as identity primary key,
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  account text not null check (account in ('seller', 'saas')),
  membership_id uuid references engine.participant_profile(membership_id) on delete restrict,
  order_id uuid references engine.trade_order(order_id) on delete restrict,
  kind text not null check (kind in ('commission', 'commission_returned', 'coupon_repaid', 'coupon_repaid_returned', 'settlement')),
  source_key text not null,
  amount_minor bigint not null check (amount_minor <> 0),
  currency text not null,
  reference text not null default '' check (char_length(reference) <= 120),
  recorded_by uuid not null,
  created_at timestamptz not null default now(),
  unique (installation_id, account, kind, source_key),
  check ((account = 'seller') = (membership_id is not null)),
  check ((kind = 'settlement') = (order_id is null))
);
create index ledger_entry_member_idx on engine.ledger_entry (membership_id);

create table engine.seller_business (
  membership_id uuid primary key references engine.participant_profile(membership_id) on delete restrict,
  legal_name text not null check (char_length(btrim(legal_name)) between 1 and 160),
  address text not null check (char_length(btrim(address)) between 1 and 500),
  tax_id text not null default '' check (char_length(tax_id) <= 40),
  prefix text not null check (prefix ~ '^[A-Z0-9-]{1,8}$'),
  year_starts integer not null default 4 check (year_starts between 1 and 12)
);
create table engine.invoice (
  invoice_id uuid primary key default gen_random_uuid(),
  membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict,
  order_id uuid not null references engine.trade_order(order_id) on delete restrict,
  refund_id uuid unique references engine.order_refund(refund_id) on delete restrict,
  kind text not null check (kind in ('invoice', 'credit_note')),
  year text not null,
  number integer not null check (number > 0),
  label text not null,
  document jsonb not null,
  issued_at timestamptz not null default now(),
  unique (membership_id, kind, year, number),
  check ((kind = 'credit_note') = (refund_id is not null))
);
create unique index invoice_order_idx on engine.invoice (order_id) where kind = 'invoice';

create table engine.quotation_counter (
  quotation_id uuid primary key references engine.quotation(quotation_id) on delete restrict,
  quotation_revision integer not null,
  price_minor bigint not null check (price_minor between 0 and 1000000000000),
  note text not null default '' check (char_length(note) <= 1000),
  created_at timestamptz not null default now()
);

do $$ declare t text; r text; begin
  foreach t in array array['trade_message', 'order_payment', 'order_refund', 'ledger_entry', 'invoice'] loop
    execute format('create trigger %I before update or delete on engine.%I for each row execute function engine.append_only()', t || '_append_only', t);
  end loop;
  foreach t in array array['notice', 'trade_message', 'order_payment', 'return_request', 'dispute', 'order_refund', 'review', 'ledger_entry', 'seller_business', 'invoice', 'quotation_counter'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------- shared rules

create function engine.tell(p_account uuid, p_installation uuid, p_kind text, p_subject uuid, p_title text) returns void language sql set search_path = pg_catalog, engine as $$
  insert into engine.notice (account_id, installation_id, kind, subject_id, title)
  select p_account, p_installation, p_kind, p_subject, left(p_title, 160) where p_account is not null and p_account is distinct from engine.actor_account(auth.uid())
$$;
create function engine.member_account(p_membership uuid) returns uuid language sql stable set search_path = pg_catalog, engine as $$ select account_id from engine.membership where membership_id = p_membership $$;
create function engine.tell_operators(p_installation uuid, p_kind text, p_subject uuid, p_title text) returns void language sql set search_path = pg_catalog, engine as $$
  select engine.tell(m.account_id, p_installation, p_kind, p_subject, p_title) from engine.membership m where m.installation_id = p_installation and m.role_key = 'installation-admin' and m.status = 'active'
$$;

-- The caller's side of an order. An operator sees an order's conversation and address only
-- after its buyer or seller has asked for a decision.
create function engine.order_side(o engine.trade_order) returns text language sql stable set search_path = pg_catalog, engine as $$
  select case when o.buyer_account = engine.actor_account(auth.uid()) then 'buyer' when engine.owns_membership(o.membership_id) then 'seller'
    when engine.can(auth.uid(), o.installation_id, 'engine.installation.manage') and exists (select 1 from engine.dispute d where d.order_id = o.order_id) then 'operator' end
$$;
create function engine.my_order(p_order uuid, variadic p_sides text[]) returns engine.trade_order language plpgsql set search_path = pg_catalog, engine as $$
declare o engine.trade_order; v_side text;
begin
  select * into o from engine.trade_order where order_id = p_order for update;
  if found then v_side := engine.order_side(o); end if;
  if v_side is null then perform engine.fail('404', 'order_not_found'); end if;
  if v_side <> all(p_sides) then perform engine.fail('403', 'not_your_step', v_side); end if;
  return o;
end $$;
create function engine.refunded(p_order uuid) returns bigint language sql stable set search_path = pg_catalog, engine as $$ select coalesce(sum(amount_minor), 0)::bigint from engine.order_refund where order_id = p_order $$;

create function engine.post(p_order engine.trade_order, p_account text, p_kind text, p_source text, p_amount bigint) returns void language sql set search_path = pg_catalog, engine as $$
  insert into engine.ledger_entry (installation_id, account, membership_id, order_id, kind, source_key, amount_minor, currency, recorded_by)
  select p_order.installation_id, p_account, case when p_account = 'seller' then p_order.membership_id end, p_order.order_id, p_kind, p_source, p_amount, p_order.currency, auth.uid() where p_amount <> 0
  on conflict (installation_id, account, kind, source_key) do nothing
$$;
create function engine.share_of(p_part bigint, p_whole bigint, p_amount bigint) returns bigint language sql immutable set search_path = pg_catalog as $$ select case when p_whole = 0 then 0 else round(p_part::numeric * p_amount / p_whole)::bigint end $$;

-- Commission becomes due when the buyer confirms completion, on the value left after refunds agreed before that.
create function engine.settle_completed(o engine.trade_order) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare d engine.order_detail; v_left bigint := o.amount_minor - engine.refunded(o.order_id);
begin
  select * into d from engine.order_detail where order_id = o.order_id;
  perform engine.post(o, 'seller', 'commission', o.order_id::text, engine.share_of(o.marketplace_commission_minor, o.amount_minor, v_left));
  perform engine.post(o, 'saas', 'commission', o.order_id::text, engine.share_of(o.saas_commission_minor, o.amount_minor, v_left));
  if d.funded_by_marketplace then perform engine.post(o, 'seller', 'coupon_repaid', o.order_id::text, -case when o.amount_minor = 0 then d.discount_minor else engine.share_of(d.discount_minor, o.amount_minor, v_left) end); end if;
end $$;

create function engine.agree_refund(o engine.trade_order, p_source uuid, p_amount bigint) returns uuid language plpgsql set search_path = pg_catalog, engine as $$
declare v_before bigint := engine.refunded(o.order_id); v_id uuid; d engine.order_detail; v_a bigint; v_b bigint;
begin
  if p_amount = 0 then return null; end if;
  if p_amount < 0 or v_before + p_amount > o.amount_minor then perform engine.fail('422', 'refund_too_high', (o.amount_minor - v_before)::text); end if;
  insert into engine.order_refund (order_id, source_id, amount_minor) values (o.order_id, p_source, p_amount) returning refund_id into v_id;
  if o.status = 'completed' then
    -- Differences of running totals, so many small refunds give back exactly what one large refund would.
    v_a := o.amount_minor - v_before; v_b := v_a - p_amount;
    select * into d from engine.order_detail where order_id = o.order_id;
    perform engine.post(o, 'seller', 'commission_returned', v_id::text, engine.share_of(o.marketplace_commission_minor, o.amount_minor, v_b) - engine.share_of(o.marketplace_commission_minor, o.amount_minor, v_a));
    perform engine.post(o, 'saas', 'commission_returned', v_id::text, engine.share_of(o.saas_commission_minor, o.amount_minor, v_b) - engine.share_of(o.saas_commission_minor, o.amount_minor, v_a));
    if d.funded_by_marketplace then perform engine.post(o, 'seller', 'coupon_repaid_returned', v_id::text, engine.share_of(d.discount_minor, o.amount_minor, v_a) - engine.share_of(d.discount_minor, o.amount_minor, v_b)); end if;
  end if;
  if exists (select 1 from engine.invoice where order_id = o.order_id and kind = 'invoice') then perform engine.write_invoice(o, v_id, p_amount); end if;
  return v_id;
end $$;

-- Tax is contained in the price. The seller sets the rate; Engine adds up and numbers, and gives no tax advice.
create function engine.write_invoice(o engine.trade_order, p_refund uuid, p_amount bigint) returns engine.invoice language plpgsql set search_path = pg_catalog, engine as $$
declare s engine.seller_business; d engine.order_detail; i engine.invoice; v_kind text := case when p_refund is null then 'invoice' else 'credit_note' end; v_year text; v_start integer; v_number integer; v_total bigint; v_tax bigint; v_of text;
begin
  select * into s from engine.seller_business where membership_id = o.membership_id;
  if not found then perform engine.fail('422', 'business_details_required'); end if;
  select * into d from engine.order_detail where order_id = o.order_id;
  v_start := extract(year from now())::integer - case when extract(month from now()) < s.year_starts then 1 else 0 end;
  v_year := case when s.year_starts = 1 then v_start::text else v_start || '-' || right((v_start + 1)::text, 2) end;
  -- Consecutive numbers without gaps: one invoice at a time per seller.
  perform pg_advisory_xact_lock(hashtextextended('engine.invoice:' || o.membership_id::text, 0));
  select coalesce(max(number), 0) + 1 into v_number from engine.invoice where membership_id = o.membership_id and kind = v_kind and year = v_year;
  select label into v_of from engine.invoice where order_id = o.order_id and kind = 'invoice';
  v_total := case when p_refund is null then o.amount_minor + coalesce(d.delivery_minor, 0) else p_amount end;
  v_tax := v_total - round(v_total * 10000.0 / (10000 + coalesce(d.tax_bps, 0)))::bigint;
  insert into engine.invoice (membership_id, order_id, refund_id, kind, year, number, label, document) values (o.membership_id, o.order_id, p_refund, v_kind, v_year, v_number,
    s.prefix || case when p_refund is null then '' else 'CN' end || '/' || v_year || '/' || lpad(v_number::text, 4, '0'),
    jsonb_build_object('seller', jsonb_build_object('name', s.legal_name, 'address', s.address, 'taxId', s.tax_id), 'buyer', coalesce(d.contact, '{}'), 'invoiceLabel', v_of,
      'line', jsonb_build_object('title', o.title, 'option', d.variant_label, 'quantity', o.quantity, 'unitMinor', d.unit_minor, 'discountMinor', coalesce(d.discount_minor, 0), 'amountMinor', case when p_refund is null then o.amount_minor else p_amount end),
      'deliveryMinor', case when p_refund is null then coalesce(d.delivery_minor, 0) else 0 end, 'taxBps', coalesce(d.tax_bps, 0), 'taxableMinor', v_total - v_tax, 'taxMinor', v_tax, 'totalMinor', v_total, 'currency', o.currency)) returning * into i;
  return i;
end $$;

-- Keeps both people informed and the accounts in step, whichever command changed the order.
create function engine.order_changed() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if tg_op = 'INSERT' then perform engine.tell(engine.member_account(new.membership_id), new.installation_id, 'order_placed', new.order_id, new.title); return new; end if;
  if new.status = 'completed' and old.status <> 'completed' then perform engine.settle_completed(new); end if;
  if new.status is distinct from old.status or new.scheduled_for is distinct from old.scheduled_for then
    perform engine.tell(p, new.installation_id, case when new.scheduled_for is distinct from old.scheduled_for then 'order_moved' else 'order_' || new.status end, new.order_id, new.title)
      from unnest(array[new.buyer_account, engine.member_account(new.membership_id)]) p;
  end if;
  return new;
end $$;
create trigger trade_order_changed after insert or update on engine.trade_order for each row execute function engine.order_changed();
create function engine.quotation_changed() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare r engine.buyer_requirement;
begin
  select * into r from engine.buyer_requirement where requirement_id = new.requirement_id;
  if new.status = 'submitted' then perform engine.tell(r.buyer_account, r.installation_id, 'quotation_received', r.requirement_id, r.title);
  elsif new.status in ('accepted', 'declined') and tg_op = 'UPDATE' and old.status = 'submitted' then perform engine.tell(engine.member_account(new.membership_id), r.installation_id, 'quotation_' || new.status, r.requirement_id, r.title); end if;
  return new;
end $$;
create trigger quotation_changed after insert or update on engine.quotation for each row execute function engine.quotation_changed();

-- ---------------------------------------------------------------- one order, seen from the caller's side

create function public.voiceup_engine_market_order(p_order_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order; d engine.order_detail; v_side text; v_done timestamptz;
begin
  select * into o from engine.trade_order where order_id = p_order_id;
  if found then v_side := engine.order_side(o); end if;
  if v_side is null then perform engine.fail('404', 'order_not_found'); end if;
  select * into d from engine.order_detail where order_id = p_order_id;
  select min(created_at) into v_done from engine.trade_event where subject_type = 'order' and subject_id = p_order_id and action = 'fulfilled';
  return jsonb_build_object('orderId', o.order_id, 'my', v_side, 'title', o.title, 'option', d.variant_label, 'quantity', o.quantity, 'unitMinor', d.unit_minor, 'discountMinor', coalesce(d.discount_minor, 0), 'amountMinor', o.amount_minor,
    'deliveryMinor', coalesce(d.delivery_minor, 0), 'currency', o.currency, 'status', o.status, 'revision', o.revision, 'at', o.created_at, 'method', coalesce(d.method, 'arrange'), 'etaDays', d.eta_days, 'deliveryNote', coalesce(d.delivery_note, ''),
    'seller', (select display_name from engine.participant_profile where membership_id = o.membership_id), 'contact', d.contact, 'listingId', o.listing_id,
    'booking', (select jsonb_build_object('startsAt', b.starts_at, 'endsAt', b.ends_at, 'timezone', (select s.timezone from engine.service_schedule s where s.listing_id = b.listing_id), 'partySize', b.party_size, 'cancelHours', b.cancel_hours) from engine.booking b where b.order_id = o.order_id and b.status = 'booked'),
    'returnUntil', case when d.return_days > 0 then v_done + make_interval(days => d.return_days) end,
    'receivedMinor', (select coalesce(sum(amount_minor) filter (where kind = 'received'), 0) - coalesce(sum(amount_minor) filter (where kind = 'refunded'), 0) from engine.order_payment where order_id = o.order_id), 'refundAgreedMinor', engine.refunded(o.order_id),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('kind', p.kind, 'amountMinor', p.amount_minor, 'method', p.method, 'reference', p.reference, 'at', p.created_at) order by p.created_at) from engine.order_payment p where p.order_id = o.order_id), '[]'),
    'messages', coalesce((select jsonb_agg(jsonb_build_object('side', m.side, 'body', m.body, 'at', m.created_at) order by m.message_id) from (select * from engine.trade_message where order_id = o.order_id order by message_id desc limit 200) m), '[]'),
    'returns', coalesce((select jsonb_agg(jsonb_build_object('returnId', r.return_id, 'quantity', r.quantity, 'reason', r.reason, 'note', r.note, 'wants', r.wants, 'status', r.status, 'decisionNote', r.decision_note, 'refundMinor', r.refund_minor, 'revision', r.revision) order by r.created_at) from engine.return_request r where r.order_id = o.order_id), '[]'),
    'disputes', coalesce((select jsonb_agg(jsonb_build_object('disputeId', x.dispute_id, 'openedBy', x.opened_by, 'reason', x.reason, 'status', x.status, 'dueAt', x.due_at, 'resolution', x.resolution, 'refundMinor', x.refund_minor) order by x.created_at) from engine.dispute x where x.order_id = o.order_id), '[]'),
    'review', (select jsonb_build_object('rating', v.rating, 'body', v.body, 'reply', v.reply, 'status', v.status, 'reported', v.reported is not null) from engine.review v where v.order_id = o.order_id),
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('invoiceId', i.invoice_id, 'kind', i.kind, 'label', i.label, 'issuedAt', i.issued_at, 'document', i.document) order by i.issued_at) from engine.invoice i where i.order_id = o.order_id), '[]'),
    'history', coalesce((select jsonb_agg(jsonb_build_object('action', e.action, 'at', e.created_at) order by e.event_id) from engine.trade_event e where e.subject_type = 'order' and e.subject_id = o.order_id), '[]'));
end $$;

create function public.voiceup_engine_market_send_message(p_order_id uuid, p_body text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer', 'seller', 'operator'); v_side text := engine.order_side(o); v_id bigint;
begin
  if char_length(btrim(coalesce(p_body, ''))) not between 1 and 2000 then perform engine.fail('400', 'invalid_message'); end if;
  if (select count(*) from engine.trade_message where sender = auth.uid() and created_at > now() - interval '1 hour') >= 60 then perform engine.fail('429', 'too_many_messages'); end if;
  insert into engine.trade_message (order_id, side, sender, body) values (p_order_id, v_side, auth.uid(), btrim(p_body)) returning message_id into v_id;
  perform engine.tell(p, o.installation_id, 'message_received', p_order_id, o.title) from unnest(array[o.buyer_account, engine.member_account(o.membership_id)]) p;
  return jsonb_build_object('messageId', v_id);
end $$;

create function public.voiceup_engine_market_record_payment(p_order_id uuid, p_kind text, p_amount_minor bigint, p_method text, p_reference text, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'seller'); v_in bigint; v_out bigint; v_due bigint; x engine.order_payment;
begin
  select * into x from engine.order_payment where order_id = p_order_id and creation_key = p_idempotency_key;
  if found then
    if x.kind is distinct from p_kind or x.amount_minor is distinct from p_amount_minor then perform engine.fail('409', 'idempotency_key_reused'); end if;
    return jsonb_build_object('paymentId', x.payment_id, 'replayed', true);
  end if;
  select coalesce(sum(amount_minor) filter (where kind = 'received'), 0), coalesce(sum(amount_minor) filter (where kind = 'refunded'), 0) into v_in, v_out from engine.order_payment where order_id = p_order_id;
  v_due := o.amount_minor + coalesce((select delivery_minor from engine.order_detail where order_id = p_order_id), 0);
  if p_kind = 'received' and (o.status = 'cancelled' or v_in - v_out + p_amount_minor > v_due) then perform engine.fail('422', 'more_than_due', (v_due - v_in + v_out)::text); end if;
  if p_kind = 'refunded' and p_amount_minor > v_in - v_out then perform engine.fail('422', 'more_than_received', (v_in - v_out)::text); end if;
  begin insert into engine.order_payment (order_id, kind, amount_minor, method, reference, recorded_by, creation_key) values (p_order_id, p_kind, p_amount_minor, p_method, btrim(coalesce(p_reference, '')), auth.uid(), p_idempotency_key) returning * into x;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_payment'); end;
  perform engine.log_trade(o.installation_id, 'order', p_order_id, 'payment_' || p_kind, jsonb_build_object('amountMinor', p_amount_minor, 'method', p_method));
  perform engine.tell(o.buyer_account, o.installation_id, 'payment_' || p_kind, p_order_id, o.title);
  return jsonb_build_object('paymentId', x.payment_id, 'replayed', false);
end $$;

-- ---------------------------------------------------------------- returns and disputes

create function public.voiceup_engine_market_request_return(p_order_id uuid, p_quantity integer, p_reason text, p_note text, p_wants text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer'); d engine.order_detail; v_done timestamptz; v_id uuid;
begin
  select * into d from engine.order_detail where order_id = p_order_id;
  select min(created_at) into v_done from engine.trade_event where subject_type = 'order' and subject_id = p_order_id and action = 'fulfilled';
  if coalesce(d.return_days, 0) = 0 or o.status not in ('fulfilled', 'completed') then perform engine.fail('422', 'return_not_offered'); end if;
  if v_done + make_interval(days => d.return_days) < now() then perform engine.fail('422', 'return_period_over'); end if;
  if p_quantity is null or p_quantity < 1 or p_quantity + (select coalesce(sum(quantity), 0) from engine.return_request where order_id = p_order_id and status not in ('rejected', 'withdrawn')) > o.quantity then perform engine.fail('422', 'return_quantity'); end if;
  begin insert into engine.return_request (order_id, quantity, reason, note, wants) values (p_order_id, p_quantity, p_reason, btrim(coalesce(p_note, '')), p_wants) returning return_id into v_id;
  exception when unique_violation then perform engine.fail('409', 'return_open'); when check_violation or not_null_violation then perform engine.fail('400', 'invalid_return'); end;
  perform engine.log_trade(o.installation_id, 'order', p_order_id, 'return_requested', jsonb_build_object('returnId', v_id, 'quantity', p_quantity));
  perform engine.tell(engine.member_account(o.membership_id), o.installation_id, 'return_requested', p_order_id, o.title);
  return jsonb_build_object('returnId', v_id, 'status', 'requested', 'revision', 1);
end $$;

-- Seller: approve or reject (with a reason), then close with the refund and what goes back to stock. Buyer: withdraw.
create function public.voiceup_engine_market_update_return(p_return_id uuid, p_action text, p_note text, p_refund_minor bigint, p_restock boolean, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.return_request; o engine.trade_order; v_side text; v_status text; v_refund bigint := 0;
begin
  select * into r from engine.return_request where return_id = p_return_id;
  if not found then perform engine.fail('404', 'return_not_found'); end if;
  o := engine.my_order(r.order_id, 'buyer', 'seller'); v_side := engine.order_side(o);
  select * into r from engine.return_request where return_id = p_return_id for update;
  if r.revision is distinct from p_expected_revision then perform engine.fail('409', 'return_revision_conflict', r.revision::text); end if;
  v_status := case when v_side = 'seller' and r.status = 'requested' and p_action = 'approve' then 'approved' when v_side = 'seller' and r.status = 'requested' and p_action = 'reject' then 'rejected'
    when v_side = 'seller' and r.status = 'approved' and p_action = 'close' then 'closed' when v_side = 'buyer' and r.status in ('requested', 'approved') and p_action = 'withdraw' then 'withdrawn' end;
  if v_status is null then perform engine.fail('422', 'return_step_not_allowed', r.status || ' -> ' || coalesce(p_action, '')); end if;
  if v_status = 'rejected' and char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  if v_status = 'closed' then
    v_refund := coalesce(p_refund_minor, 0);
    if r.wants = 'refund' and v_refund <= 0 then perform engine.fail('400', 'refund_required'); end if;
    if v_refund > engine.share_of(o.amount_minor, o.quantity, r.quantity) then perform engine.fail('422', 'refund_too_high', engine.share_of(o.amount_minor, o.quantity, r.quantity)::text); end if;
    perform engine.agree_refund(o, p_return_id, v_refund);
    if coalesce(p_restock, false) and o.listing_id is not null then
      perform 1 from engine.listing where listing_id = o.listing_id for update;
      update engine.listing_variant set stock = stock + r.quantity where variant_id = (select variant_id from engine.order_detail where order_id = o.order_id);
      update engine.listing set stock = stock + r.quantity where listing_id = o.listing_id and stock is not null;
    end if;
  end if;
  update engine.return_request set status = v_status, decision_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), decision_note), refund_minor = v_refund, restocked = v_status = 'closed' and coalesce(p_restock, false), revision = revision + 1, updated_at = now() where return_id = p_return_id;
  perform engine.log_trade(o.installation_id, 'order', o.order_id, 'return_' || v_status, jsonb_build_object('returnId', p_return_id, 'refundMinor', v_refund));
  perform engine.tell(p, o.installation_id, 'return_' || v_status, o.order_id, o.title) from unnest(array[o.buyer_account, engine.member_account(o.membership_id)]) p;
  return jsonb_build_object('returnId', p_return_id, 'status', v_status, 'revision', r.revision + 1);
end $$;

create function public.voiceup_engine_market_open_dispute(p_order_id uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer', 'seller'); v_id uuid;
begin
  if o.status in ('placed', 'cancelled') then perform engine.fail('422', 'dispute_not_possible', o.status); end if;
  if o.status = 'completed' and o.updated_at < now() - interval '90 days' then perform engine.fail('422', 'dispute_period_over'); end if;
  begin insert into engine.dispute (order_id, opened_by, reason, due_at) values (p_order_id, engine.order_side(o), btrim(p_reason), now() + interval '7 days') returning dispute_id into v_id;
  exception when unique_violation then perform engine.fail('409', 'dispute_open'); when check_violation or not_null_violation then perform engine.fail('400', 'reason_required'); end;
  perform engine.log_trade(o.installation_id, 'order', p_order_id, 'dispute_opened', jsonb_build_object('disputeId', v_id));
  perform engine.tell(p, o.installation_id, 'dispute_opened', p_order_id, o.title) from unnest(array[o.buyer_account, engine.member_account(o.membership_id)]) p;
  perform engine.tell_operators(o.installation_id, 'dispute_opened', p_order_id, o.title);
  return jsonb_build_object('disputeId', v_id, 'status', 'open');
end $$;
-- The operator decides, with an explanation both people see. Whoever opened it may withdraw it.
create function public.voiceup_engine_market_close_dispute(p_dispute_id uuid, p_resolution text, p_refund_minor bigint) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare x engine.dispute; o engine.trade_order; v_side text; v_status text;
begin
  select * into x from engine.dispute where dispute_id = p_dispute_id;
  if not found then perform engine.fail('404', 'dispute_not_found'); end if;
  o := engine.my_order(x.order_id, 'buyer', 'seller', 'operator'); v_side := engine.order_side(o);
  select * into x from engine.dispute where dispute_id = p_dispute_id for update;
  if x.status <> 'open' then perform engine.fail('422', 'dispute_closed'); end if;
  if v_side <> 'operator' and v_side <> x.opened_by then perform engine.fail('403', 'not_your_step'); end if;
  v_status := case v_side when 'operator' then 'resolved' else 'withdrawn' end;
  if v_side = 'operator' and char_length(btrim(coalesce(p_resolution, ''))) not between 1 and 1000 then perform engine.fail('400', 'reason_required'); end if;
  if v_side = 'operator' and coalesce(p_refund_minor, 0) <> 0 then perform engine.agree_refund(o, p_dispute_id, p_refund_minor); end if;
  update engine.dispute set status = v_status, resolution = nullif(btrim(coalesce(p_resolution, '')), ''), refund_minor = case when v_side = 'operator' then coalesce(p_refund_minor, 0) else 0 end, resolved_at = now(), resolved_by = auth.uid() where dispute_id = p_dispute_id;
  perform engine.log_trade(o.installation_id, 'order', o.order_id, 'dispute_' || v_status, jsonb_build_object('disputeId', p_dispute_id, 'refundMinor', coalesce(p_refund_minor, 0)));
  perform engine.tell(p, o.installation_id, 'dispute_' || v_status, o.order_id, o.title) from unnest(array[o.buyer_account, engine.member_account(o.membership_id)]) p;
  return jsonb_build_object('disputeId', p_dispute_id, 'status', v_status);
end $$;

-- ---------------------------------------------------------------- reviews

create function public.voiceup_engine_market_review(p_order_id uuid, p_rating integer, p_body text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer');
begin
  if o.status <> 'completed' then perform engine.fail('422', 'review_after_completion'); end if;
  begin insert into engine.review (order_id, installation_id, listing_id, membership_id, rating, body) values (p_order_id, o.installation_id, o.listing_id, o.membership_id, p_rating, btrim(coalesce(p_body, '')));
  exception when unique_violation then perform engine.fail('409', 'already_reviewed'); when check_violation or not_null_violation then perform engine.fail('400', 'invalid_review'); end;
  perform engine.log_trade(o.installation_id, 'order', p_order_id, 'reviewed', jsonb_build_object('rating', p_rating));
  perform engine.tell(engine.member_account(o.membership_id), o.installation_id, 'review_received', p_order_id, o.title);
  return jsonb_build_object('orderId', p_order_id, 'status', 'published');
end $$;
-- Seller: reply once, or report. A seller can never remove a review. Operator: hide or show again, with a reason on record.
create function public.voiceup_engine_market_moderate_review(p_order_id uuid, p_action text, p_text text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v engine.review; v_seller boolean; v_admin boolean;
begin
  select * into v from engine.review where order_id = p_order_id for update;
  v_seller := coalesce(engine.owns_membership(v.membership_id), false); v_admin := coalesce(engine.can(auth.uid(), v.installation_id, 'engine.installation.manage'), false);
  if v.order_id is null or not (v_seller or v_admin) then perform engine.fail('404', 'review_not_found'); end if;
  if char_length(btrim(coalesce(p_text, ''))) not between 1 and 1000 then perform engine.fail('400', 'reason_required'); end if;
  if v_seller and p_action = 'reply' and v.reply is null then update engine.review set reply = btrim(p_text) where order_id = p_order_id;
  elsif v_seller and p_action = 'report' and v.reported is null then update engine.review set reported = left(btrim(p_text), 500) where order_id = p_order_id; perform engine.tell_operators(v.installation_id, 'review_reported', p_order_id, left(v.body, 80));
  elsif v_admin and p_action = 'hide' and v.status = 'published' then update engine.review set status = 'hidden', hidden_reason = btrim(p_text) where order_id = p_order_id;
  elsif v_admin and p_action = 'show' and v.status = 'hidden' then update engine.review set status = 'published', hidden_reason = null where order_id = p_order_id;
  else perform engine.fail('422', 'review_step_not_allowed'); end if;
  perform engine.log_trade(v.installation_id, 'order', p_order_id, 'review_' || p_action, jsonb_build_object('text', btrim(p_text)));
  return jsonb_build_object('orderId', p_order_id, 'action', p_action);
end $$;
create function public.voiceup_engine_market_reviews(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('orderId', v.order_id, 'title', o.title, 'seller', p.display_name, 'rating', v.rating, 'body', v.body, 'reply', v.reply, 'reported', v.reported, 'status', v.status, 'at', v.created_at, 'mine', engine.owns_membership(v.membership_id))
      order by v.reported is not null and v.status = 'published' desc, v.created_at desc)
    from (select * from engine.review where installation_id = p_installation_id and (v_admin or engine.owns_membership(membership_id)) order by created_at desc limit 200) v join engine.trade_order o using (order_id) join engine.participant_profile p on p.membership_id = v.membership_id), '[]');
end $$;

-- ---------------------------------------------------------------- money

create function public.voiceup_engine_market_save_business(p_installation_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_member uuid := engine.coupon_member(p_installation_id);
begin
  if v_member is null then perform engine.fail('403', 'selling_role_required'); end if;
  perform engine.only_keys(p_input, array['legalName', 'address', 'taxId', 'prefix', 'yearStarts']);
  begin insert into engine.seller_business (membership_id, legal_name, address, tax_id, prefix, year_starts) values (v_member, btrim(p_input ->> 'legalName'), btrim(p_input ->> 'address'), btrim(coalesce(p_input ->> 'taxId', '')), upper(btrim(p_input ->> 'prefix')), coalesce((p_input ->> 'yearStarts')::integer, 4))
    on conflict (membership_id) do update set legal_name = excluded.legal_name, address = excluded.address, tax_id = excluded.tax_id, prefix = excluded.prefix, year_starts = excluded.year_starts;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_business'); end;
  return jsonb_build_object('membershipId', v_member);
end $$;
create function public.voiceup_engine_market_issue_invoice(p_order_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'seller'); i engine.invoice; r record;
begin
  select * into i from engine.invoice where order_id = p_order_id and kind = 'invoice';
  if found then return jsonb_build_object('invoiceId', i.invoice_id, 'label', i.label, 'replayed', true); end if;
  if o.status in ('placed', 'cancelled') then perform engine.fail('422', 'invoice_after_acceptance'); end if;
  i := engine.write_invoice(o, null, null);
  for r in select refund_id, amount_minor from engine.order_refund where order_id = p_order_id order by created_at loop perform engine.write_invoice(o, r.refund_id, r.amount_minor); end loop;
  perform engine.log_trade(o.installation_id, 'order', p_order_id, 'invoice_issued', jsonb_build_object('label', i.label));
  perform engine.tell(o.buyer_account, o.installation_id, 'invoice_issued', p_order_id, o.title);
  return jsonb_build_object('invoiceId', i.invoice_id, 'label', i.label, 'replayed', false);
end $$;

-- The marketplace records what a seller paid it; the SaaS business records what a marketplace paid it.
create function public.voiceup_engine_market_record_settlement(p_installation_id uuid, p_membership_id uuid, p_amount_minor bigint, p_currency text, p_reference text, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_account text := case when p_membership_id is null then 'saas' else 'seller' end; v_business uuid; x engine.ledger_entry;
begin
  select business_id into v_business from engine.marketplace where installation_id = p_installation_id;
  if v_business is null or not coalesce(case v_account when 'seller' then engine.is_installation_admin_any_state(auth.uid(), p_installation_id) else engine.saas_can(auth.uid(), v_business, 'commerce') end, false)
     or (v_account = 'seller' and not exists (select 1 from engine.participant_profile where membership_id = p_membership_id and installation_id = p_installation_id)) then perform engine.fail('404', 'account_not_found'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if p_amount_minor is null or p_amount_minor = 0 or abs(p_amount_minor) > 1000000000000 or p_currency !~ '^[A-Z]{3}$' or char_length(btrim(coalesce(p_reference, ''))) not between 1 and 120 then perform engine.fail('400', 'invalid_settlement'); end if;
  insert into engine.ledger_entry (installation_id, account, membership_id, kind, source_key, amount_minor, currency, reference, recorded_by)
  values (p_installation_id, v_account, p_membership_id, 'settlement', coalesce(p_membership_id::text, 'saas') || ':' || p_idempotency_key, -p_amount_minor, p_currency, btrim(p_reference), auth.uid()) on conflict (installation_id, account, kind, source_key) do nothing returning * into x;
  return jsonb_build_object('recorded', x.entry_id is not null);
end $$;

-- A seller sees their own account; the marketplace owner sees every seller's and what the marketplace owes the SaaS business.
create function public.voiceup_engine_market_accounts(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.is_installation_admin_any_state(auth.uid(), p_installation_id); v_me uuid := engine.coupon_member(p_installation_id);
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return jsonb_build_object(
    'sellers', coalesce((select jsonb_agg(jsonb_build_object('membershipId', x.membership_id, 'seller', p.display_name, 'currency', x.currency, 'commissionMinor', x.commission, 'couponsMinor', x.coupons, 'settledMinor', x.settled, 'owedMinor', x.owed, 'mine', x.membership_id = v_me) order by p.display_name, x.currency)
      from (select membership_id, currency, sum(amount_minor) owed, coalesce(sum(amount_minor) filter (where kind like 'commission%'), 0) commission, -coalesce(sum(amount_minor) filter (where kind like 'coupon%'), 0) coupons, -coalesce(sum(amount_minor) filter (where kind = 'settlement'), 0) settled
        from engine.ledger_entry where installation_id = p_installation_id and account = 'seller' and (v_admin or membership_id = v_me) group by 1, 2) x join engine.participant_profile p using (membership_id)), '[]'),
    'saas', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('currency', x.currency, 'owedMinor', x.owed, 'settledMinor', x.settled)) from (select currency, sum(amount_minor) owed, -coalesce(sum(amount_minor) filter (where kind = 'settlement'), 0) settled
        from engine.ledger_entry where installation_id = p_installation_id and account = 'saas' group by 1) x), '[]') end,
    'entries', coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'account', e.account, 'seller', p.display_name, 'kind', e.kind, 'title', o.title, 'amountMinor', e.amount_minor, 'currency', e.currency, 'reference', e.reference) order by e.entry_id desc)
      from (select * from engine.ledger_entry where installation_id = p_installation_id and (v_admin or (account = 'seller' and membership_id = v_me)) order by entry_id desc limit 200) e left join engine.participant_profile p using (membership_id) left join engine.trade_order o on o.order_id = e.order_id), '[]'),
    'business', (select jsonb_build_object('legalName', b.legal_name, 'address', b.address, 'taxId', b.tax_id, 'prefix', b.prefix, 'yearStarts', b.year_starts) from engine.seller_business b where b.membership_id = v_me));
end $$;

-- ---------------------------------------------------------------- counter-offers

create function public.voiceup_engine_market_counter(p_quotation_id uuid, p_price_minor bigint, p_note text, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.buyer_requirement; q engine.quotation;
begin
  select x.* into r from engine.quotation y join engine.buyer_requirement x using (requirement_id) where y.quotation_id = p_quotation_id for update of x;
  if not found or r.buyer_account is distinct from engine.actor_account(auth.uid()) then perform engine.fail('404', 'quotation_not_found'); end if;
  perform engine.require_trading(r.installation_id, 'reverse-marketplace');
  select * into q from engine.quotation where quotation_id = p_quotation_id;
  if r.status <> 'open' or q.status <> 'submitted' then perform engine.fail('422', 'quotation_closed'); end if;
  if q.revision is distinct from p_expected_revision then perform engine.fail('409', 'quotation_revision_conflict', q.revision::text); end if;
  if p_price_minor is null or p_price_minor >= q.price_minor then perform engine.fail('422', 'counter_not_lower'); end if;
  begin insert into engine.quotation_counter (quotation_id, quotation_revision, price_minor, note) values (p_quotation_id, q.revision, p_price_minor, btrim(coalesce(p_note, '')))
    on conflict (quotation_id) do update set quotation_revision = excluded.quotation_revision, price_minor = excluded.price_minor, note = excluded.note, created_at = now();
  exception when check_violation then perform engine.fail('400', 'invalid_quotation'); end;
  perform engine.log_trade(r.installation_id, 'quotation', p_quotation_id, 'countered', jsonb_build_object('priceMinor', p_price_minor));
  perform engine.tell(engine.member_account(q.membership_id), r.installation_id, 'counter_received', r.requirement_id, r.title);
  return jsonb_build_object('quotationId', p_quotation_id, 'priceMinor', p_price_minor);
end $$;
-- Accepting makes the counter-offer the quotation's new price; the buyer still makes the final choice.
create function public.voiceup_engine_market_accept_counter(p_quotation_id uuid, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare q engine.quotation; c engine.quotation_counter;
begin
  select * into q from engine.quotation where quotation_id = p_quotation_id;
  if not found or not engine.owns_membership(q.membership_id) then perform engine.fail('404', 'quotation_not_found'); end if;
  select * into c from engine.quotation_counter where quotation_id = p_quotation_id;
  if not found or c.quotation_revision <> q.revision then perform engine.fail('422', 'no_counter_offer'); end if;
  return public.voiceup_engine_market_quote(q.requirement_id, c.price_minor, q.lead_days, q.note, p_expected_revision);
end $$;
create function public.voiceup_engine_market_counters(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('quotationId', c.quotation_id, 'requirementId', q.requirement_id, 'priceMinor', c.price_minor, 'note', c.note, 'currency', r.currency)), '[]')
  from engine.quotation_counter c join engine.quotation q using (quotation_id) join engine.buyer_requirement r using (requirement_id)
  where r.installation_id = p_installation_id and c.quotation_revision = q.revision and q.status = 'submitted' and (r.buyer_account = engine.actor_account(auth.uid()) or engine.owns_membership(q.membership_id))
$$;

-- ---------------------------------------------------------------- notices, discovery and reports

create function public.voiceup_engine_market_notices(p_installation_id uuid, p_read_up_to bigint default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid());
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_read_up_to is not null then update engine.notice set read_at = now() where account_id = v_me and installation_id = p_installation_id and notice_id <= p_read_up_to and read_at is null; end if;
  return jsonb_build_object('unread', (select count(*) from engine.notice where account_id = v_me and installation_id = p_installation_id and read_at is null),
    'notices', coalesce((select jsonb_agg(jsonb_build_object('id', n.notice_id, 'kind', n.kind, 'subjectId', n.subject_id, 'title', n.title, 'at', n.created_at, 'read', n.read_at is not null) order by n.notice_id desc)
      from (select * from engine.notice where account_id = v_me and installation_id = p_installation_id order by notice_id desc limit 50) n), '[]'));
end $$;

-- Everything a buyer needs before deciding. Public, like browsing, and only while the listing may be sold.
create function public.voiceup_engine_market_listing(p_listing_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; t engine.listing_terms;
begin
  select x.* into l from engine.listing x join engine.membership m using (membership_id) where x.listing_id = p_listing_id and x.status = 'published' and m.status = 'active';
  if not found or not engine.marketplace_feature(l.installation_id, 'listings') or not engine.participant_covers(l.installation_id, l.membership_id, l.territory, l.category) then perform engine.fail('404', 'listing_not_found'); end if;
  select * into t from engine.listing_terms where listing_id = p_listing_id;
  return jsonb_build_object('listingId', l.listing_id, 'kind', l.kind, 'title', l.title, 'description', l.description, 'category', to_jsonb(l.category), 'territory', to_jsonb(l.territory), 'priceMinor', l.price_minor, 'currency', l.currency, 'stock', l.stock,
    'minQuantity', coalesce(t.min_quantity, 1), 'tiers', coalesce(t.tiers, '[]'), 'returnDays', coalesce(t.return_days, 0), 'taxBps', coalesce(t.tax_bps, 0), 'attributes', coalesce(t.attributes, '[]'),
    'variants', coalesce((select jsonb_agg(jsonb_build_object('variantId', v.variant_id, 'sku', v.sku, 'label', v.label, 'priceMinor', v.price_minor, 'stock', v.stock) order by v.position) from engine.listing_variant v where v.listing_id = p_listing_id and v.active), '[]'),
    'bookable', exists (select 1 from engine.service_schedule s where s.listing_id = p_listing_id),
    'delivery', case when l.kind = 'product' then coalesce((select jsonb_agg(jsonb_build_object('method', r.method, 'territory', to_jsonb(r.territory), 'feeMinor', r.fee_minor, 'freeFromMinor', r.free_from_minor, 'etaDays', r.eta_days) order by r.method, r.fee_minor) from engine.delivery_rule r where r.membership_id = l.membership_id), '[]') else '[]'::jsonb end,
    'seller', (select jsonb_build_object('name', p.display_name, 'about', p.about, 'verified', p.verified_at is not null, 'since', p.updated_at, 'rating', round(avg(v.rating), 1), 'reviews', count(v.*), 'completed', (select count(*) from engine.trade_order o where o.membership_id = l.membership_id and o.status = 'completed'))
      from engine.participant_profile p left join engine.review v on v.membership_id = p.membership_id and v.status = 'published' where p.membership_id = l.membership_id group by p.membership_id),
    'rating', (select round(avg(rating), 1) from engine.review where listing_id = p_listing_id and status = 'published'),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('rating', v.rating, 'body', v.body, 'reply', v.reply, 'at', v.created_at) order by v.created_at desc) from (select * from engine.review where listing_id = p_listing_id and status = 'published' order by created_at desc limit 30) v), '[]'),
    'together', coalesce((select jsonb_agg(jsonb_build_object('listingId', x.listing_id, 'title', x.title, 'priceMinor', x.price_minor, 'currency', x.currency)) from (select y.listing_id, y.title, y.price_minor, y.currency from engine.order_detail a join engine.trade_order oa using (order_id) join engine.order_detail b on b.checkout_id = a.checkout_id
        join engine.trade_order ob on ob.order_id = b.order_id join engine.listing y on y.listing_id = ob.listing_id where oa.listing_id = p_listing_id and y.listing_id <> p_listing_id and y.status = 'published' group by 1, 2, 3, 4 having count(distinct a.checkout_id) >= 2 order by count(distinct a.checkout_id) desc, 1 limit 4) x), '[]'));
end $$;

create or replace function public.voiceup_engine_market_browse(p_slug text, p_filter jsonb default '{}') returns jsonb language plpgsql stable security definer
set search_path = pg_catalog, engine as $$
declare v_inst uuid; v_category text[]; v_territory text[]; v_words text[]; v_rows jsonb; v_total bigint; v_offset integer; v_min bigint; v_max bigint; v_rating numeric;
begin
  select i.installation_id into v_inst from engine.installation i join engine.marketplace m using (installation_id) where i.slug = lower(p_slug) and i.status = 'active';
  if v_inst is null then perform engine.fail('404', 'marketplace_not_found'); end if;
  if not engine.marketplace_live(v_inst) then perform engine.fail('503', 'installation_unavailable'); end if;
  perform engine.only_keys(p_filter, array['q', 'category', 'territory', 'kind', 'minPriceMinor', 'maxPriceMinor', 'sort', 'offset', 'minRating', 'available', 'verified', 'seller']);
  v_category := case when p_filter ? 'category' then engine.text_path(p_filter -> 'category') else '{}' end;
  v_territory := case when p_filter ? 'territory' then engine.text_path(p_filter -> 'territory') end;
  -- Every word must appear, in any order, so "sofa teak" finds "Teak sofa".
  v_words := array(select w from regexp_split_to_table(lower(btrim(left(coalesce(p_filter ->> 'q', ''), 100))), '\s+') w where w <> '' limit 8);
  begin v_offset := least(greatest(coalesce((p_filter ->> 'offset')::integer, 0), 0), 10000); v_min := (p_filter ->> 'minPriceMinor')::bigint; v_max := (p_filter ->> 'maxPriceMinor')::bigint; v_rating := (p_filter ->> 'minRating')::numeric;
  exception when invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_filter'); end;
  with visible as (
    select l.*, p.display_name, p.verified_at, r.rating, coalesce(r.n, 0) reviews from engine.listing l join engine.participant_profile p using (membership_id) join engine.membership m using (membership_id)
      left join lateral (select round(avg(v.rating), 1) rating, count(*) n from engine.review v where v.listing_id = l.listing_id and v.status = 'published') r on true
    where l.installation_id = v_inst and l.status = 'published' and m.status = 'active' and engine.covers(v_category, l.category)
      and (v_territory is null or engine.covers(l.territory, v_territory)) and (p_filter ->> 'kind' is null or l.kind = p_filter ->> 'kind')
      and (v_min is null or l.price_minor >= v_min) and (v_max is null or l.price_minor <= v_max) and (v_rating is null or r.rating >= v_rating)
      and (p_filter ->> 'available' is distinct from 'true' or l.stock is null or l.stock > 0) and (p_filter ->> 'verified' is distinct from 'true' or p.verified_at is not null)
      and (p_filter ->> 'seller' is null or p.display_name = p_filter ->> 'seller')
      and not exists (select 1 from unnest(v_words) w where position(w in lower(l.title || ' ' || l.description || ' ' || p.display_name)) = 0)
      and engine.marketplace_feature(v_inst, 'listings') and engine.participant_covers(v_inst, l.membership_id, l.territory, l.category)),
  page as (select * from visible order by case when p_filter ->> 'sort' = 'price-asc' then price_minor end asc, case when p_filter ->> 'sort' = 'price-desc' then price_minor end desc, case when p_filter ->> 'sort' = 'rating' then rating end desc nulls last, updated_at desc, listing_id
    limit 24 offset v_offset)
  select (select count(*) from visible), coalesce((select jsonb_agg(jsonb_build_object('listingId', listing_id, 'kind', kind, 'title', title, 'description', description, 'category', to_jsonb(category),
      'territory', to_jsonb(territory), 'priceMinor', price_minor, 'currency', currency, 'available', kind = 'service' or stock > 0, 'seller', display_name, 'verified', verified_at is not null, 'rating', rating, 'reviews', reviews,
      'options', (select count(*) from engine.listing_variant v where v.listing_id = page.listing_id and v.active), 'bookable', exists (select 1 from engine.service_schedule s where s.listing_id = page.listing_id))) from page), '[]')
    into v_total, v_rows;
  return jsonb_build_object('total', v_total, 'listings', v_rows, 'installationId', v_inst, 'reverse', engine.marketplace_feature(v_inst, 'reverse-marketplace'),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('path', to_jsonb(c.path), 'labels', c.labels) order by c.path) from engine.marketplace m join engine.saas_category c using (business_id)
      where m.installation_id = v_inst and exists (select 1 from engine.licence_grant g where g.installation_id = v_inst and g.membership_id is null and g.status = 'active' and engine.overlaps(g.category, c.path))), '[]'));
end $$;

-- Facts for a period. A rate without anything to measure is null, never zero. A seller's report covers only their own trade.
create function engine.trade_report(p_installation uuid, p_member uuid, p_from timestamptz, p_to timestamptz) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  with o as (select t.*, l.category from engine.trade_order t left join engine.listing l using (listing_id) where t.installation_id = p_installation and (p_member is null or t.membership_id = p_member) and t.created_at >= p_from and t.created_at < p_to),
  good as (select * from o where status <> 'cancelled')
  select jsonb_build_object('orders', (select count(*) from o), 'byStatus', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from o group by 1) x),
    'money', (select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'orderedMinor', v, 'completedMinor', c, 'averageMinor', a, 'refundedMinor', r) order by currency), '[]') from (select currency, sum(amount_minor)::bigint v, coalesce(sum(amount_minor) filter (where status = 'completed'), 0)::bigint c, round(avg(amount_minor))::bigint a, sum(engine.refunded(order_id))::bigint r from good group by 1) x),
    'buyers', (select count(distinct buyer_account) from good), 'repeatBuyerRate', (select round(count(*) filter (where n > 1)::numeric / nullif(count(*), 0), 3) from (select buyer_account, count(*) n from good group by 1) x),
    'cancelledRate', (select round(count(*) filter (where status = 'cancelled')::numeric / nullif(count(*), 0), 3) from o),
    'returnRate', (select round(count(*) filter (where exists (select 1 from engine.return_request q where q.order_id = d.order_id and q.status not in ('withdrawn', 'rejected')))::numeric / nullif(count(*), 0), 3) from good d where status in ('fulfilled', 'completed')),
    'averageRating', (select round(avg(v.rating), 2) from engine.review v join o using (order_id) where v.status = 'published'),
    'top', (select coalesce(jsonb_agg(jsonb_build_object('title', title, 'orders', n, 'valueMinor', v, 'currency', currency) order by v desc), '[]') from (select title, currency, count(*) n, sum(amount_minor)::bigint v from good group by 1, 2 order by v desc limit 10) x),
    'categories', (select coalesce(jsonb_agg(jsonb_build_object('category', to_jsonb(category), 'orders', n, 'valueMinor', v, 'currency', currency) order by v desc), '[]') from (select category, currency, count(*) n, sum(amount_minor)::bigint v from good where category is not null group by 1, 2 order by v desc limit 20) x),
    'days', (select coalesce(jsonb_agg(jsonb_build_object('day', d, 'orders', n) order by d), '[]') from (select created_at::date d, count(*) n from good group by 1) x),
    'requests', case when p_member is null then (select jsonb_build_object('posted', count(*), 'withQuotation', count(*) filter (where exists (select 1 from engine.quotation q where q.requirement_id = r.requirement_id)), 'awarded', count(*) filter (where r.status = 'awarded'))
      from engine.buyer_requirement r where r.installation_id = p_installation and r.created_at >= p_from and r.created_at < p_to) end)
$$;
create function public.voiceup_engine_market_report(p_installation_id uuid, p_from timestamptz, p_to timestamptz, p_own boolean default false) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_member uuid;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then perform engine.fail('400', 'invalid_period'); end if;
  if p_own then v_member := engine.coupon_member(p_installation_id); if v_member is null then perform engine.fail('403', 'selling_role_required'); end if;
  elsif not engine.is_installation_admin_any_state(auth.uid(), p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  return engine.trade_report(p_installation_id, v_member, p_from, p_to);
end $$;

-- The SaaS owner compares marketplaces by totals only: no buyer, seller, listing or single order.
create function public.voiceup_engine_saas_report(p_business_id uuid, p_from timestamptz, p_to timestamptz) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.saas_can(auth.uid(), p_business_id, 'commerce') then perform engine.fail('404', 'business_not_found'); end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then perform engine.fail('400', 'invalid_period'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('installationId', m.installation_id, 'name', m.name, 'orders', r -> 'orders', 'money', r -> 'money', 'cancelledRate', r -> 'cancelledRate', 'averageRating', r -> 'averageRating',
      'openDisputes', (select count(*) from engine.dispute d join engine.trade_order o using (order_id) where o.installation_id = m.installation_id and d.status = 'open'),
      'commission', (select coalesce(jsonb_agg(jsonb_build_object('currency', x.currency, 'owedMinor', x.owed, 'settledMinor', x.settled)), '[]') from (select currency, sum(amount_minor) owed, -coalesce(sum(amount_minor) filter (where kind = 'settlement'), 0) settled
        from engine.ledger_entry where installation_id = m.installation_id and account = 'saas' group by 1) x)) order by m.created_at)
    from engine.marketplace m cross join lateral engine.trade_report(m.installation_id, null, p_from, p_to) r where m.business_id = p_business_id), '[]');
end $$;

-- What waits for the operator.
create function public.voiceup_engine_market_open_disputes(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.is_installation_admin_any_state(auth.uid(), p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('disputeId', d.dispute_id, 'orderId', o.order_id, 'title', o.title, 'openedBy', d.opened_by, 'reason', d.reason, 'dueAt', d.due_at, 'late', d.due_at < now()) order by d.due_at)
    from engine.dispute d join engine.trade_order o using (order_id) where o.installation_id = p_installation_id and d.status = 'open'), '[]');
end $$;

-- ---------------------------------------------------------------- grants

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and (p.proname = 'voiceup_engine_saas_report' or p.proname = any(array(select 'voiceup_engine_market_' || x from unnest(array['order', 'send_message', 'record_payment', 'request_return', 'update_return', 'open_dispute', 'close_dispute',
          'review', 'moderate_review', 'reviews', 'save_business', 'issue_invoice', 'record_settlement', 'accounts', 'counter', 'accept_counter', 'counters', 'notices', 'listing', 'report', 'open_disputes']) x))))
        or (n.nspname = 'engine' and p.proname = any(array['tell', 'member_account', 'tell_operators', 'order_side', 'my_order', 'refunded', 'post', 'share_of', 'settle_completed', 'agree_refund', 'write_invoice', 'order_changed', 'quotation_changed', 'trade_report'])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' and exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f.sig); end if;
    if f.proname = 'voiceup_engine_market_listing' and exists (select 1 from pg_roles where rolname = 'anon') then execute format('grant execute on function %s to anon', f.sig); end if;
  end loop;
end $$;

commit;
