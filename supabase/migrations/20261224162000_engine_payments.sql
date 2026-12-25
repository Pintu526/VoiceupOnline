-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): online payments through any provider, in TEST MODE ONLY, and cash on
-- delivery. Extends 20261224161000. Isolated: not in the active migrations folder and not applied to any hosted database.
--
-- A check constraint refuses every mode but 'test'; taking real money needs a later, separately reviewed migration. No card data,
-- key secret or webhook secret is ever stored here: an account names the environment variable that holds its secrets. The browser
-- can only ask for a payment. What was paid is decided by signed provider events, handled by the service role.
begin;

alter table engine.order_payment drop constraint order_payment_method_check;
alter table engine.order_payment add constraint order_payment_method_check check (method in ('cash', 'bank_transfer', 'upi', 'cheque', 'other', 'online', 'cash_on_delivery'));

create table engine.payment_account (
  payment_account_id uuid primary key default gen_random_uuid(),
  installation_id uuid references engine.marketplace(installation_id) on delete restrict,
  business_id uuid references engine.saas_business(business_id) on delete restrict,
  provider text not null check (provider in ('simulated', 'razorpay', 'cashfree', 'stripe', 'paypal')),
  mode text not null default 'test' check (mode = 'test'),
  key_id text not null default '',
  secret_name text not null check (secret_name ~ '^ENGINE_PAY_[A-Z0-9_]{1,60}$'),
  status text not null default 'on' check (status in ('on', 'off')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  check ((installation_id is null) <> (business_id is null)),
  check (provider <> 'razorpay' or key_id ~ '^rzp_test_[A-Za-z0-9]{6,40}$')
);
-- One account at a time takes new payments. Older ones stay, so their late events and refunds still find a home.
create unique index payment_account_live_idx on engine.payment_account (coalesce(installation_id, business_id)) where status = 'on';
create table engine.payment_intent (
  intent_id uuid primary key default gen_random_uuid(),
  payment_account_id uuid not null references engine.payment_account(payment_account_id) on delete restrict,
  order_id uuid references engine.trade_order(order_id) on delete restrict,
  subscription_id uuid references engine.commercial_subscription(subscription_id) on delete restrict,
  payer uuid not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'created' check (status in ('created', 'pending', 'succeeded', 'failed', 'expired', 'review')),
  provider_ref text,
  payment_ref text,
  problem text,
  tries integer not null default 0,
  next_try_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '1 hour',
  creation_key text not null check (char_length(creation_key) between 8 and 128),
  created_at timestamptz not null default now(),
  settled_at timestamptz,
  check ((order_id is null) <> (subscription_id is null)),
  unique (payer, creation_key)
);
create unique index payment_intent_ref_idx on engine.payment_intent (payment_account_id, provider_ref) where provider_ref is not null;
create unique index payment_intent_open_order_idx on engine.payment_intent (order_id) where status in ('created', 'pending');
create unique index payment_intent_open_subscription_idx on engine.payment_intent (subscription_id) where status in ('created', 'pending');
create table engine.payment_event (
  event_row bigint generated always as identity primary key,
  payment_account_id uuid not null references engine.payment_account(payment_account_id) on delete restrict,
  provider_event_id text not null check (char_length(provider_event_id) between 1 and 200),
  kind text not null,
  intent_id uuid references engine.payment_intent(intent_id) on delete restrict,
  detail jsonb not null,
  result text not null,
  received_at timestamptz not null default now(),
  unique (payment_account_id, provider_event_id)
);
create table engine.payment_refund (
  payment_refund_id uuid primary key default gen_random_uuid(),
  intent_id uuid not null references engine.payment_intent(intent_id) on delete restrict,
  payment_ref text not null,
  amount_minor bigint not null check (amount_minor > 0),
  -- An extra or late payment was never credited to the order, so giving it back does not change the order's record.
  credited boolean not null,
  reason text not null,
  status text not null default 'requested' check (status in ('requested', 'pending', 'succeeded', 'failed')),
  provider_ref text,
  problem text,
  tries integer not null default 0,
  next_try_at timestamptz not null default now(),
  requested_by uuid,
  creation_key text not null,
  created_at timestamptz not null default now(),
  unique (intent_id, creation_key)
);
create unique index payment_refund_ref_idx on engine.payment_refund (provider_ref) where provider_ref is not null;
create table engine.cash_on_delivery (
  membership_id uuid primary key references engine.participant_profile(membership_id) on delete restrict,
  most_minor bigint not null check (most_minor > 0),
  updated_at timestamptz not null default now()
);
create table engine.order_pay_choice (
  order_id uuid primary key references engine.trade_order(order_id) on delete restrict,
  method text not null check (method in ('cash_on_delivery')),
  chosen_at timestamptz not null default now()
);

do $$ declare t text; r text; begin
  create trigger payment_event_append_only before update or delete on engine.payment_event for each row execute function engine.append_only();
  foreach t in array array['payment_account', 'payment_intent', 'payment_event', 'payment_refund', 'cash_on_delivery', 'order_pay_choice'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- What the buyer still has to pay for an order, by the seller's own record.
create function engine.order_due(p_order uuid) returns bigint language sql stable set search_path = pg_catalog, engine as $$
  select greatest(0, o.amount_minor + coalesce((select delivery_minor from engine.order_detail d where d.order_id = o.order_id), 0) - engine.refunded(o.order_id)
    - coalesce((select sum(case kind when 'received' then amount_minor else -amount_minor end) from engine.order_payment p where p.order_id = o.order_id), 0))::bigint from engine.trade_order o where o.order_id = p_order
$$;

-- ---------------------------------------------------------------- settings

create function public.voiceup_engine_save_payment_account(p_installation_id uuid, p_business_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_id uuid; v_owner uuid := coalesce(p_installation_id, p_business_id);
begin
  if (p_installation_id is null) = (p_business_id is null) or auth.uid() is null or not coalesce(case when p_installation_id is not null then engine.can(auth.uid(), p_installation_id, 'engine.installation.manage') else engine.saas_can(auth.uid(), p_business_id, 'own') end, false) then perform engine.fail('404', 'marketplace_not_found'); end if;
  perform engine.only_keys(p_input, array['provider', 'keyId', 'secretName', 'mode']);
  if coalesce(p_input ->> 'mode', 'test') <> 'test' then perform engine.fail('422', 'live_payments_not_enabled'); end if;
  perform pg_advisory_xact_lock(hashtextextended('payacc:' || v_owner, 0));
  update engine.payment_account set status = 'off' where coalesce(installation_id, business_id) = v_owner and status = 'on';
  if p_input ->> 'provider' is null then return jsonb_build_object('provider', null); end if; -- switched off
  begin
    insert into engine.payment_account (installation_id, business_id, provider, key_id, secret_name, created_by) values (p_installation_id, p_business_id, p_input ->> 'provider', coalesce(p_input ->> 'keyId', ''), p_input ->> 'secretName', auth.uid()) returning payment_account_id into v_id;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_payment_account'); end;
  return jsonb_build_object('paymentAccountId', v_id, 'provider', p_input ->> 'provider', 'mode', 'test');
end $$;
create function public.voiceup_engine_market_save_cod(p_installation_id uuid, p_most_minor bigint) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.my_selling_membership(p_installation_id, 'product');
begin
  if v is null then perform engine.fail('403', 'selling_role_required'); end if;
  if p_most_minor is null then delete from engine.cash_on_delivery where membership_id = v;
  elsif p_most_minor not between 1 and 100000000 then perform engine.fail('400', 'invalid_amount');
  else insert into engine.cash_on_delivery (membership_id, most_minor) values (v, p_most_minor) on conflict (membership_id) do update set most_minor = p_most_minor, updated_at = now(); end if;
  return jsonb_build_object('mostMinor', p_most_minor);
end $$;

-- ---------------------------------------------------------------- paying

create function engine.new_intent(p_account engine.payment_account, p_order uuid, p_subscription uuid, p_amount bigint, p_currency text, p_key text) returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare i engine.payment_intent;
begin
  if coalesce(p_key, '') !~ '^[A-Za-z0-9_-]{8,128}$' then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if p_amount <= 0 then perform engine.fail('422', 'nothing_to_pay'); end if;
  -- One open payment for one thing: asking again returns it, unless what is due has changed.
  select * into i from engine.payment_intent where (order_id = p_order or subscription_id = p_subscription) and status in ('created', 'pending') for update;
  if found and (i.amount_minor <> p_amount or i.payer <> auth.uid() or i.payment_account_id <> p_account.payment_account_id) then update engine.payment_intent set status = 'expired' where intent_id = i.intent_id; i := null; end if;
  if i.intent_id is null then
    begin
      insert into engine.payment_intent (payment_account_id, order_id, subscription_id, payer, amount_minor, currency, creation_key) values (p_account.payment_account_id, p_order, p_subscription, auth.uid(), p_amount, p_currency, p_key) returning * into i;
    exception when unique_violation then
      select * into i from engine.payment_intent where payer = auth.uid() and creation_key = p_key;
      if i.intent_id is null or i.order_id is distinct from p_order or i.subscription_id is distinct from p_subscription then perform engine.fail('409', 'idempotency_key_reused'); end if;
    end;
  end if;
  return jsonb_build_object('intentId', i.intent_id, 'status', i.status, 'amountMinor', i.amount_minor, 'currency', i.currency, 'provider', p_account.provider, 'mode', p_account.mode, 'keyId', p_account.key_id, 'providerRef', i.provider_ref, 'expiresAt', i.expires_at);
end $$;
create function public.voiceup_engine_market_start_payment(p_order_id uuid, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer'); x engine.payment_account;
begin
  if o.status = 'cancelled' then perform engine.fail('422', 'nothing_to_pay'); end if;
  if not engine.marketplace_live(o.installation_id) then perform engine.fail('503', 'installation_unavailable'); end if;
  select * into x from engine.payment_account where installation_id = o.installation_id and status = 'on';
  if not found then perform engine.fail('422', 'online_payment_off'); end if;
  return engine.new_intent(x, p_order_id, null, engine.order_due(p_order_id), o.currency, p_idempotency_key);
end $$;
-- A marketplace pays its SaaS business, or a seller pays the marketplace, for the next period of what they already hold.
create function public.voiceup_engine_commercial_start_payment(p_subscription_id uuid, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.commercial_subscription; p engine.commercial_plan; x engine.payment_account;
begin
  select * into s from engine.commercial_subscription where subscription_id = p_subscription_id for update;
  if not found or auth.uid() is null or s.subject_type = 'saas_business' or not coalesce(case s.subject_type when 'marketplace' then engine.is_installation_admin_any_state(auth.uid(), s.installation_id) else engine.owns_membership(s.membership_id) end, false) then perform engine.fail('404', 'agreement_not_found'); end if;
  select * into p from engine.commercial_plan where plan_id = s.plan_id;
  if s.status not in ('pending', 'trial', 'active') then perform engine.fail('422', 'licence_not_renewable', s.status); end if;
  select * into x from engine.payment_account where status = 'on' and coalesce(installation_id, business_id) = p.issuer_id;
  if not found then perform engine.fail('422', 'online_payment_off'); end if;
  return engine.new_intent(x, null, p_subscription_id, s.agreed_price_minor, p.currency, p_idempotency_key);
end $$;
create function public.voiceup_engine_market_choose_cod(p_order_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer'); v_most bigint;
begin
  select c.most_minor into v_most from engine.cash_on_delivery c join engine.order_detail d on d.order_id = p_order_id and d.method = 'delivery' where c.membership_id = o.membership_id;
  if v_most is null or o.status not in ('placed', 'accepted') or engine.order_due(p_order_id) not between 1 and v_most then perform engine.fail('422', 'cod_not_offered'); end if;
  if exists (select 1 from engine.payment_intent where order_id = p_order_id and status = 'pending') then perform engine.fail('422', 'payment_in_progress'); end if;
  insert into engine.order_pay_choice (order_id, method) values (p_order_id, 'cash_on_delivery') on conflict do nothing;
  return jsonb_build_object('orderId', p_order_id, 'method', 'cash_on_delivery');
end $$;
create function public.voiceup_engine_market_pay_options(p_order_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'buyer', 'seller'); v_due bigint := engine.order_due(p_order_id);
begin
  return jsonb_build_object('dueMinor', v_due, 'currency', o.currency,
    'online', (select jsonb_build_object('provider', provider, 'mode', mode) from engine.payment_account where installation_id = o.installation_id and status = 'on' and o.status <> 'cancelled' and v_due > 0),
    'cashOnDelivery', exists (select 1 from engine.cash_on_delivery c join engine.order_detail d on d.order_id = p_order_id and d.method = 'delivery' where c.membership_id = o.membership_id and v_due between 1 and c.most_minor and o.status in ('placed', 'accepted')),
    'chosen', (select method from engine.order_pay_choice where order_id = p_order_id),
    'latest', (select jsonb_build_object('intentId', intent_id, 'status', status, 'amountMinor', amount_minor, 'problem', problem) from engine.payment_intent where order_id = p_order_id order by created_at desc limit 1),
    'refunds', coalesce((select jsonb_agg(jsonb_build_object('amountMinor', r.amount_minor, 'status', r.status, 'reason', r.reason) order by r.created_at) from engine.payment_refund r join engine.payment_intent i using (intent_id) where i.order_id = p_order_id), '[]'),
    'refundableMinor', case when engine.order_side(o) = 'seller' then engine.online_refundable(p_order_id) end);
end $$;

-- ---------------------------------------------------------------- giving money back

-- What may go back online: the refunds agreed for the order (all of it once cancelled), within what was paid online and not already on its way back.
create function engine.online_refundable(p_order uuid) returns bigint language sql stable set search_path = pg_catalog, engine as $$
  select greatest(0, least(
      coalesce((select sum(amount_minor) from engine.payment_intent where order_id = p_order and status = 'succeeded'), 0) - coalesce((select sum(r.amount_minor) from engine.payment_refund r join engine.payment_intent i using (intent_id) where i.order_id = p_order and i.status = 'succeeded' and r.status <> 'failed'), 0),
      (select case when o.status = 'cancelled' then 9000000000000000 else engine.refunded(p_order) - coalesce((select sum(amount_minor) from engine.order_payment where order_id = p_order and kind = 'refunded'), 0)
        - coalesce((select sum(r.amount_minor) from engine.payment_refund r join engine.payment_intent i using (intent_id) where i.order_id = p_order and r.credited and r.status in ('requested', 'pending')), 0) end from engine.trade_order o where o.order_id = p_order)))::bigint
$$;
create function public.voiceup_engine_market_refund_online(p_order_id uuid, p_amount_minor bigint, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.trade_order := engine.my_order(p_order_id, 'seller'); i engine.payment_intent; v_left bigint := p_amount_minor; v_part bigint; v_max bigint;
begin
  if coalesce(p_idempotency_key, '') !~ '^[A-Za-z0-9_-]{8,120}$' then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if exists (select 1 from engine.payment_refund r join engine.payment_intent q using (intent_id) where q.order_id = p_order_id and r.creation_key = p_idempotency_key) then return jsonb_build_object('orderId', p_order_id, 'replayed', true); end if;
  v_max := engine.online_refundable(p_order_id);
  if coalesce(p_amount_minor, 0) <= 0 or p_amount_minor > v_max then perform engine.fail('422', 'refund_too_high', v_max::text); end if;
  for i in select * from engine.payment_intent where order_id = p_order_id and status = 'succeeded' order by created_at for update loop
    v_part := least(v_left, i.amount_minor - coalesce((select sum(amount_minor) from engine.payment_refund where intent_id = i.intent_id and status <> 'failed'), 0));
    if v_part > 0 then insert into engine.payment_refund (intent_id, payment_ref, amount_minor, credited, reason, requested_by, creation_key) values (i.intent_id, i.payment_ref, v_part, true, 'agreed', auth.uid(), p_idempotency_key); v_left := v_left - v_part; end if;
    exit when v_left = 0;
  end loop;
  perform engine.log_trade(o.installation_id, 'order', p_order_id, 'online_refund_requested', jsonb_build_object('amountMinor', p_amount_minor));
  return jsonb_build_object('orderId', p_order_id, 'replayed', false);
end $$;

-- ---------------------------------------------------------------- the server's side (service role only)

-- Hands out what must be sent to a provider, each item to one worker at a time. An unanswered item comes back later, further apart each time.
create function public.voiceup_engine_payment_work(p_limit integer default 20) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v jsonb := '[]'; i record;
begin
  update engine.payment_intent set status = 'expired' where status in ('created', 'pending') and expires_at < now();
  for i in select q.*, a.provider, a.mode, a.key_id, a.secret_name from engine.payment_intent q join engine.payment_account a using (payment_account_id) where q.status = 'created' and q.next_try_at <= now() order by q.created_at limit p_limit for update of q skip locked loop
    update engine.payment_intent set tries = tries + 1, next_try_at = now() + make_interval(secs => least(15 * 2 ^ least(tries, 8), 3600)) where intent_id = i.intent_id;
    v := v || jsonb_build_object('do', 'create', 'id', i.intent_id, 'provider', i.provider, 'mode', i.mode, 'keyId', i.key_id, 'secretName', i.secret_name, 'amountMinor', i.amount_minor, 'currency', i.currency);
  end loop;
  for i in select r.*, q.currency, a.provider, a.mode, a.key_id, a.secret_name from engine.payment_refund r join engine.payment_intent q using (intent_id) join engine.payment_account a using (payment_account_id) where r.status = 'requested' and r.next_try_at <= now() order by r.created_at limit p_limit for update of r skip locked loop
    update engine.payment_refund set tries = tries + 1, next_try_at = now() + make_interval(secs => least(60 * 2 ^ least(tries, 8), 21600)) where payment_refund_id = i.payment_refund_id;
    v := v || jsonb_build_object('do', 'refund', 'id', i.payment_refund_id, 'provider', i.provider, 'mode', i.mode, 'keyId', i.key_id, 'secretName', i.secret_name, 'paymentRef', i.payment_ref, 'amountMinor', i.amount_minor, 'currency', i.currency);
  end loop;
  return v;
end $$;
create function public.voiceup_engine_payment_sent(p_do text, p_id uuid, p_provider_ref text, p_problem text, p_final boolean) returns void language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if p_do = 'create' then update engine.payment_intent set provider_ref = coalesce(p_provider_ref, provider_ref), problem = left(p_problem, 200), status = case when p_provider_ref is not null then 'pending' when p_final then 'failed' else status end where intent_id = p_id and status = 'created';
  else update engine.payment_refund set provider_ref = coalesce(p_provider_ref, provider_ref), problem = left(p_problem, 200), status = case when p_provider_ref is not null then 'pending' when p_final then 'failed' else status end where payment_refund_id = p_id and status = 'requested'; end if;
end $$;
create function public.voiceup_engine_payment_account_secret(p_payment_account_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select jsonb_build_object('provider', provider, 'mode', mode, 'secretName', secret_name) from engine.payment_account where payment_account_id = p_payment_account_id
$$;

create function engine.give_back(i engine.payment_intent, p_ref text, p_amount bigint, p_reason text) returns void language sql set search_path = pg_catalog, engine as $$
  insert into engine.payment_refund (intent_id, payment_ref, amount_minor, credited, reason, creation_key) values (i.intent_id, p_ref, p_amount, false, p_reason, 'auto:' || p_ref) on conflict do nothing
$$;
-- Applies one event whose signature has been checked. The same event, the same payment told twice under different event numbers,
-- and events in the wrong order all leave the same result.
-- For the practice service only: what is still open for one order at a pretend company.
create function public.voiceup_engine_payment_practice(p_order_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(x.j order by x.at), '[]') from (
    select q.created_at at, jsonb_build_object('do', 'create', 'id', q.intent_id, 'accountId', a.payment_account_id, 'amountMinor', q.amount_minor, 'currency', q.currency) j
      from engine.payment_intent q join engine.payment_account a using (payment_account_id) where q.order_id = p_order_id and a.provider = 'simulated' and q.status in ('created', 'pending')
    union all select r.created_at, jsonb_build_object('do', 'refund', 'id', r.payment_refund_id, 'accountId', a.payment_account_id, 'paymentRef', r.payment_ref, 'amountMinor', r.amount_minor, 'currency', q.currency)
      from engine.payment_refund r join engine.payment_intent q using (intent_id) join engine.payment_account a using (payment_account_id) where q.order_id = p_order_id and a.provider = 'simulated' and r.status in ('requested', 'pending')) x
$$;
create function public.voiceup_engine_payment_event(p_payment_account_id uuid, p_event_id text, p_kind text, p_data jsonb) returns text language plpgsql security definer set search_path = pg_catalog, engine as $$
declare i engine.payment_intent; r engine.payment_refund; o engine.trade_order; s engine.commercial_subscription; v_result text; v_amount bigint := (p_data ->> 'amountMinor')::bigint; v_ref text := p_data ->> 'paymentRef'; v_due bigint; v_credit bigint; v_step interval; v_from timestamptz;
begin
  if exists (select 1 from engine.payment_event where payment_account_id = p_payment_account_id and provider_event_id = p_event_id) then return 'duplicate'; end if;
  if p_kind in ('payment.captured', 'payment.failed') then
    select * into i from engine.payment_intent where payment_account_id = p_payment_account_id and provider_ref = p_data ->> 'providerRef' for update;
    if not found then v_result := 'unknown';
    elsif p_kind = 'payment.failed' then
      -- One failed try does not end the payment; the buyer may try again until it expires.
      if i.status = 'pending' then update engine.payment_intent set problem = left(coalesce(p_data ->> 'reason', 'failed'), 200) where intent_id = i.intent_id; v_result := 'noted'; else v_result := 'ignored'; end if;
    elsif i.payment_ref = v_ref then v_result := 'already';
    elsif i.currency is distinct from p_data ->> 'currency' or i.amount_minor is distinct from v_amount then
      if i.status in ('created', 'pending', 'expired', 'failed') then update engine.payment_intent set status = 'review', problem = 'amount_or_currency_differs' where intent_id = i.intent_id; end if; v_result := 'mismatch';
    elsif i.status = 'succeeded' then perform engine.give_back(i, v_ref, v_amount, 'paid_twice'); v_result := 'extra';
    else
      update engine.payment_intent set status = 'succeeded', payment_ref = v_ref, problem = null, settled_at = now() where intent_id = i.intent_id;
      if i.order_id is not null then
        select * into o from engine.trade_order where order_id = i.order_id for update; v_due := engine.order_due(i.order_id);
        v_credit := case when o.status = 'cancelled' then 0 else least(v_amount, v_due) end;
        if v_credit > 0 then
          insert into engine.order_payment (order_id, kind, amount_minor, method, reference, recorded_by, creation_key) values (i.order_id, 'received', v_credit, 'online', left(v_ref, 120), i.payer, 'online-' || i.intent_id);
          perform engine.tell(p, o.installation_id, 'payment_received', o.order_id, o.title) from unnest(array[o.buyer_account, engine.member_account(o.membership_id)]) p;
        end if;
        if v_amount > v_credit then perform engine.give_back(i, v_ref, v_amount - v_credit, case when o.status = 'cancelled' then 'order_cancelled' else 'more_than_due' end); end if;
        insert into engine.trade_event (installation_id, subject_type, subject_id, actor, action, detail) values (o.installation_id, 'order', o.order_id, i.payer, 'paid_online', jsonb_build_object('amountMinor', v_credit, 'intentId', i.intent_id));
      else
        select * into s from engine.commercial_subscription where subscription_id = i.subscription_id for update;
        if s.status in ('cancelled', 'suspended') then perform engine.give_back(i, v_ref, v_amount, 'licence_ended');
        else
          select case billing_interval when 'month' then interval '1 month' when 'year' then interval '1 year' end into v_step from engine.commercial_plan where plan_id = s.plan_id;
          v_from := case when s.status = 'active' and s.period_end > now() then s.period_end else now() end;
          update engine.commercial_subscription set status = 'active', period_start = case when s.status = 'active' and s.period_end > now() then period_start else now() end, period_end = v_from + v_step, version = version + 1 where subscription_id = s.subscription_id;
          insert into engine.commercial_event (business_id, installation_id, subscription_id, actor, action, detail) values ((select business_id from engine.marketplace where installation_id = s.installation_id and s.subject_type = 'marketplace'), s.installation_id, s.subscription_id, i.payer, 'licence.paid_online', jsonb_build_object('amountMinor', v_amount, 'until', v_from + v_step));
        end if;
      end if;
      v_result := 'applied';
    end if;
  elsif p_kind in ('refund.processed', 'refund.failed') then
    select * into r from engine.payment_refund where provider_ref = p_data ->> 'refundRef' and intent_id in (select intent_id from engine.payment_intent where payment_account_id = p_payment_account_id) for update;
    if not found then v_result := 'unknown';
    elsif r.status in ('succeeded', 'failed') then v_result := 'already';
    elsif p_kind = 'refund.failed' then update engine.payment_refund set status = 'failed', problem = left(coalesce(p_data ->> 'reason', 'failed'), 200) where payment_refund_id = r.payment_refund_id; v_result := 'applied';
    elsif r.amount_minor is distinct from v_amount then update engine.payment_refund set problem = 'amount_differs' where payment_refund_id = r.payment_refund_id; v_result := 'mismatch';
    else
      update engine.payment_refund set status = 'succeeded', problem = null where payment_refund_id = r.payment_refund_id;
      select * into i from engine.payment_intent where intent_id = r.intent_id;
      if r.credited and i.order_id is not null then insert into engine.order_payment (order_id, kind, amount_minor, method, reference, recorded_by, creation_key) values (i.order_id, 'refunded', r.amount_minor, 'online', left(r.provider_ref, 120), i.payer, 'online-' || r.payment_refund_id); end if;
      if i.order_id is not null then select * into o from engine.trade_order where order_id = i.order_id; perform engine.tell(o.buyer_account, o.installation_id, 'payment_refunded', o.order_id, o.title); end if;
      v_result := 'applied';
    end if;
  else v_result := 'ignored'; end if;
  -- Kept without names, card details or contact data: only what the provider's notice was about.
  insert into engine.payment_event (payment_account_id, provider_event_id, kind, intent_id, detail, result) values (p_payment_account_id, p_event_id, p_kind, coalesce(i.intent_id, r.intent_id), jsonb_strip_nulls(jsonb_build_object('providerRef', p_data -> 'providerRef', 'paymentRef', p_data -> 'paymentRef', 'refundRef', p_data -> 'refundRef', 'amountMinor', p_data -> 'amountMinor', 'currency', p_data -> 'currency')), v_result);
  return v_result;
exception when unique_violation then
  if exists (select 1 from engine.payment_event where payment_account_id = p_payment_account_id and provider_event_id = p_event_id) then return 'duplicate'; end if; raise;
end $$;

-- For the marketplace's or business's own bookkeeping and for comparing with the provider's statement.
create function public.voiceup_engine_payments(p_installation_id uuid, p_business_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_owner uuid := coalesce(p_installation_id, p_business_id);
begin
  if (p_installation_id is null) = (p_business_id is null) or auth.uid() is null or not coalesce(case when p_installation_id is not null then engine.can(auth.uid(), p_installation_id, 'engine.installation.manage') else engine.saas_can(auth.uid(), p_business_id, 'commerce') end, false) then perform engine.fail('404', 'marketplace_not_found'); end if;
  return jsonb_build_object('account', (select jsonb_build_object('paymentAccountId', payment_account_id, 'provider', provider, 'mode', mode, 'keyId', key_id, 'secretName', secret_name) from engine.payment_account where coalesce(installation_id, business_id) = v_owner and status = 'on'),
    'payments', coalesce((select jsonb_agg(x order by x ->> 'at' desc) from (select jsonb_build_object('intentId', i.intent_id, 'at', i.created_at, 'for', case when i.order_id is null then 'licence' else 'order' end, 'provider', a.provider, 'providerRef', i.provider_ref, 'paymentRef', i.payment_ref, 'amountMinor', i.amount_minor, 'currency', i.currency, 'status', i.status, 'problem', i.problem,
        'refunds', coalesce((select jsonb_agg(jsonb_build_object('providerRef', r.provider_ref, 'amountMinor', r.amount_minor, 'status', r.status, 'reason', r.reason) order by r.created_at) from engine.payment_refund r where r.intent_id = i.intent_id), '[]')) x
      from engine.payment_intent i join engine.payment_account a using (payment_account_id) where coalesce(a.installation_id, a.business_id) = v_owner order by i.created_at desc limit 200) q), '[]'));
end $$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_save_payment_account', 'voiceup_engine_market_save_cod', 'voiceup_engine_market_start_payment', 'voiceup_engine_commercial_start_payment', 'voiceup_engine_market_choose_cod', 'voiceup_engine_market_pay_options', 'voiceup_engine_market_refund_online',
          'voiceup_engine_payment_work', 'voiceup_engine_payment_sent', 'voiceup_engine_payment_account_secret', 'voiceup_engine_payment_event', 'voiceup_engine_payment_practice', 'voiceup_engine_payments']))
        or (n.nspname = 'engine' and p.proname in ('order_due', 'new_intent', 'online_refundable', 'give_back')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    r := case when f.proname like 'voiceup\_engine\_payment\_%' then 'service_role' when f.nspname = 'public' then 'authenticated' end;
    if r is not null and exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
  end loop;
end $$;
commit;
