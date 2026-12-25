-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): partners who bring marketplaces to a SaaS business or businesses to VoiceUp and earn from paid bills, charging for what was used, trying a release
-- on one marketplace first and holding one back, switches for single parts of VoiceUp Engine, another SaaS business like this one, and an outlook
-- on what the business earns. Extends 20261224184000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.trade_partner (
  partner_id uuid primary key default gen_random_uuid(), business_id uuid references engine.saas_business(business_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 120), email text not null check (email = lower(btrim(email)) and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and char_length(email) <= 254),
  account_id uuid references public.voiceup_accounts(account_id) on delete restrict, territory text[] not null default '{}' check (cardinality(territory) <= 8), category text[] not null default '{}' check (cardinality(category) <= 6), share_bps integer not null check (share_bps between 0 and 5000), months integer not null check (months between 1 and 120), terms text not null default '' check (char_length(terms) <= 2000),
  status text not null default 'invited' check (status in ('invited', 'active', 'ended')), revision integer not null default 1, at timestamptz not null default now()
);
create unique index trade_partner_one_idx on engine.trade_partner (coalesce(business_id, '00000000-0000-0000-0000-000000000000'::uuid), email) where status <> 'ended';
create index trade_partner_account_idx on engine.trade_partner (account_id) where status = 'active';
create table engine.partner_lead (
  lead_id uuid primary key default gen_random_uuid(), partner_id uuid not null references engine.trade_partner(partner_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 160), contact text not null default '' check (char_length(contact) <= 200), note text not null default '' check (char_length(note) <= 1000), territory text[] not null default '{}' check (cardinality(territory) <= 8),
  status text not null default 'new' check (status in ('new', 'accepted', 'refused', 'won', 'lost')), subscription_id uuid unique references engine.commercial_subscription(subscription_id) on delete restrict, revision integer not null default 1, at timestamptz not null default now(), won_at timestamptz, creation_key text not null check (char_length(creation_key) between 8 and 128), unique (partner_id, creation_key), check ((status = 'won') = (subscription_id is not null))
);
create index partner_lead_idx on engine.partner_lead (partner_id, at desc);
create table engine.partner_share (share_id bigint generated always as identity primary key, partner_id uuid not null references engine.trade_partner(partner_id) on delete restrict, bill_id uuid not null unique references engine.bill(bill_id) on delete restrict, amount_minor bigint not null check (amount_minor > 0), currency text not null, at timestamptz not null default now(), paid_at timestamptz, reference text check (char_length(reference) <= 120));
create index partner_share_idx on engine.partner_share (partner_id, paid_at);
create table engine.plan_usage (plan_id uuid not null references engine.commercial_plan(plan_id) on delete restrict, what text not null check (what in ('orders', 'messages', 'suggestions', 'counter')), included integer not null check (included between 0 and 10000000), each_minor bigint not null check (each_minor between 1 and 100000000), primary key (plan_id, what));
create table engine.usage_mark (subscription_id uuid primary key references engine.commercial_subscription(subscription_id) on delete restrict, upto timestamptz not null);
create table engine.release_hold (installation_id uuid primary key references engine.marketplace(installation_id) on delete restrict, reason text not null check (char_length(btrim(reason)) between 1 and 500), by_user uuid not null, at timestamptz not null default now());
create table engine.engine_switch (part text primary key check (part in ('suggestions', 'messages', 'counter', 'team', 'partners')), state text not null check (state in ('off', 'some')), businesses uuid[] not null default '{}' check (cardinality(businesses) <= 1000), reason text not null check (char_length(btrim(reason)) between 1 and 500), by_user uuid not null, at timestamptz not null default now());
do $$ declare t text; r text; begin
  foreach t in array array['trade_partner', 'partner_lead', 'partner_share', 'plan_usage', 'usage_mark', 'release_hold', 'engine_switch'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
-- ---------------------------------------------------------------- switches for single parts
create function engine.part_works(p_part text, p_business uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$ select coalesce((select state = 'some' and p_business = any(businesses) from engine.engine_switch where part = p_part), true) $$;
create function engine.part_works_in(p_part text, p_installation uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$ select engine.part_works(p_part, (select business_id from engine.marketplace where installation_id = p_installation)) $$;
create function public.voiceup_engine_switches(p_part text default null, p_input jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.is_platform_admin() then perform engine.fail('403', 'platform_admin_required'); end if;
  if p_input is not null then perform engine.only_keys(p_input, array['state', 'businesses', 'reason']);
    begin
      if p_input ->> 'state' = 'on' then delete from engine.engine_switch where part = p_part;
      else insert into engine.engine_switch (part, state, businesses, reason, by_user) values (p_part, p_input ->> 'state', coalesce((select array_agg(distinct b.business_id) from jsonb_array_elements_text(coalesce(p_input -> 'businesses', '[]')) x join engine.saas_business b on b.business_id::text = x), '{}'), btrim(p_input ->> 'reason'), auth.uid()) on conflict (part) do update set state = excluded.state, businesses = excluded.businesses, reason = excluded.reason, by_user = excluded.by_user, at = now(); end if;
    exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_switch'); end;
    perform engine.audit(null, null, auth.uid(), 'engine_switch.changed', coalesce(p_part, ''), p_input); end if;
  return (select jsonb_agg(jsonb_build_object('part', k, 'state', coalesce(s.state, 'on'), 'businesses', coalesce(to_jsonb(s.businesses), '[]'), 'reason', s.reason, 'at', s.at) order by k) from unnest(array['suggestions', 'messages', 'counter', 'team', 'partners']) k left join engine.engine_switch s on s.part = k);
end $$;
create or replace function public.voiceup_engine_market_ai(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare s engine.ai_setting;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into s from engine.ai_setting where installation_id = p_installation_id;
  return jsonb_build_object('tasks', coalesce((select jsonb_agg(x order by x) from unnest(s.tasks) x where engine.ai_task_for(p_installation_id, x) and engine.part_works_in('suggestions', p_installation_id)), '[]'), 'personDay', s.person_day, 'mine', (select count(*) from engine.ai_run where installation_id = p_installation_id and account_id = engine.actor_account(auth.uid()) and at > now() - interval '1 day'),
    'setting', case when engine.is_operator(p_installation_id) then jsonb_build_object('tasks', coalesce(to_jsonb(s.tasks), '[]'), 'monthMinor', coalesce(s.month_minor, 0), 'personDay', coalesce(s.person_day, 20), 'revision', s.revision, 'spentMinor', engine.ai_spent(p_installation_id),
      'uses', coalesce((select jsonb_agg(jsonb_build_object('task', task, 'n', n, 'failed', failed, 'costMinor', cost, 'practice', practice) order by task) from (select task, count(*) n, count(*) filter (where status = 'failed') failed, coalesce(sum(cost_minor), 0) cost, count(*) filter (where simulated) practice from engine.ai_run where installation_id = p_installation_id and at >= date_trunc('month', now()) group by task) x), '[]')) end);
end $$;
create or replace function public.voiceup_engine_market_ai_begin(p_installation_id uuid, p_task text, p_provider text, p_simulated boolean, p_estimate_minor bigint, p_request_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.ai_setting; v uuid := engine.actor_account(auth.uid()); r uuid;
begin
  if v is null then perform engine.fail('401', 'authentication_required'); end if;
  perform pg_advisory_xact_lock(hashtextextended('ai:' || p_installation_id, 0)); select * into s from engine.ai_setting where installation_id = p_installation_id;
  if s.revision is null or not p_task = any(s.tasks) or not engine.part_works_in('suggestions', p_installation_id) then perform engine.fail('422', 'ai_off'); end if;
  if not engine.ai_task_for(p_installation_id, p_task) then perform engine.fail('403', 'ai_not_for_you'); end if;
  if exists (select 1 from engine.ai_run where account_id = v and request_key = p_request_key) then perform engine.fail('409', 'already_asked'); end if;
  if (select count(*) from engine.ai_run where installation_id = p_installation_id and account_id = v and at > now() - interval '1 day') >= s.person_day then perform engine.fail('429', 'ai_day_used'); end if;
  if coalesce(p_estimate_minor, -1) > 0 and engine.ai_spent(p_installation_id) + p_estimate_minor > s.month_minor then perform engine.fail('422', 'ai_month_used'); end if;
  begin insert into engine.ai_run (installation_id, account_id, task, provider, simulated, estimate_minor, request_key) values (p_installation_id, v, p_task, p_provider, p_simulated, p_estimate_minor, p_request_key) returning run_id into r;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_ai_request'); end; return jsonb_build_object('runId', r);
end $$;
create or replace function engine.message_queue() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare k text := engine.message_kind(new.kind);
begin
  if k is not null and engine.part_works_in('messages', new.installation_id) then
    insert into engine.message_out (installation_id, account_id, channel, kind, notice_kind, title, subject_id, next_at)
    select new.installation_id, new.account_id, c.channel, k, new.kind, new.title, new.subject_id, engine.after_quiet(now(), s.quiet_from, s.quiet_to) from engine.message_choice c join engine.message_setting s using (installation_id)
    where c.installation_id = new.installation_id and c.account_id = new.account_id and c.status = 'confirmed' and c.channel = any(s.channels) and k = any(s.kinds) and k = any(c.kinds)
      and (select count(*) from engine.message_out o where o.installation_id = c.installation_id and o.account_id = c.account_id and o.channel = c.channel and o.kind <> 'code' and o.created_at > now() - interval '1 day') < s.day_most;
  end if; return null;
end $$;
create or replace function public.voiceup_engine_market_counter_sell(p_installation_id uuid, p_input jsonb, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.my_selling_membership(p_installation_id, 'product'); s engine.counter_sale; x jsonb; l engine.listing; w engine.listing_variant; k engine.stock_control; b engine.stock_lot; v_q integer; v_need integer; v_take integer; v_price bigint; v_total bigint := 0; v_currency text; v_items jsonb := '[]'; v_lots jsonb; v_id uuid := gen_random_uuid(); n integer;
begin
  perform engine.require_trading(p_installation_id, 'listings'); if v is null then perform engine.fail('403', 'selling_role_required'); end if; if not engine.part_works_in('counter', p_installation_id) then perform engine.fail('503', 'part_switched_off'); end if; if not (engine.helper_may(v, 'orders') or engine.helper_may(v, 'money')) then perform engine.fail('403', 'not_your_duty', 'orders'); end if;
  perform engine.only_keys(p_input, array['items', 'method', 'reference']); if coalesce(char_length(p_idempotency_key), 0) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  perform pg_advisory_xact_lock(hashtextextended('counter:' || v, 0)); select * into s from engine.counter_sale where membership_id = v and creation_key = p_idempotency_key; if found then return jsonb_build_object('saleId', s.sale_id, 'number', s.number, 'totalMinor', s.total_minor, 'replayed', true); end if;
  if jsonb_typeof(p_input -> 'items') is distinct from 'array' or jsonb_array_length(p_input -> 'items') not between 1 and 50 then perform engine.fail('400', 'invalid_sale'); end if;
  for x in select e from jsonb_array_elements(p_input -> 'items') e order by e ->> 'listingId', e ->> 'variantId' loop
    perform engine.only_keys(x, array['listingId', 'variantId', 'quantity', 'priceMinor']); w := null;
    begin select * into l from engine.listing where listing_id = (x ->> 'listingId')::uuid and membership_id = v and kind = 'product' for update; v_q := (x ->> 'quantity')::integer; v_price := (x ->> 'priceMinor')::bigint;
      if x ->> 'variantId' is not null then select * into w from engine.listing_variant where variant_id = (x ->> 'variantId')::uuid and listing_id = l.listing_id and active for update; end if;
    exception when invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_sale'); end;
    if l.listing_id is null or (x ->> 'variantId' is not null and w.variant_id is null) then perform engine.fail('404', 'listing_not_found'); end if; if w.variant_id is null and exists (select 1 from engine.listing_variant where listing_id = l.listing_id and active) then perform engine.fail('422', 'choose_option', l.title); end if;
    if v_q is null or v_q not between 1 and 100000 or v_price is null or v_price not between 0 and 1000000000000 then perform engine.fail('400', 'invalid_sale'); end if; if v_currency is not null and v_currency <> l.currency then perform engine.fail('422', 'one_currency'); end if; v_currency := l.currency;
    if coalesce(w.stock, l.stock) < v_q then perform engine.fail('409', 'stock_not_available', l.title); end if;
    v_lots := '[]'; select * into k from engine.stock_control where listing_id = l.listing_id;
    if k.managed_at is not null then v_need := v_q; -- the first to expire goes first, as with every order
      for b in select * from engine.stock_lot where listing_id = l.listing_id and variant_id is not distinct from w.variant_id and quantity > 0 and (expires is null or expires >= current_date) order by expires nulls last, received_at, lot_id for update loop
        exit when v_need = 0; v_take := least(v_need, b.quantity); v_need := v_need - v_take; update engine.stock_lot set quantity = quantity - v_take where lot_id = b.lot_id; perform engine.stock_note(b, -v_take, 'sold', null, 'counter', 'counter:' || v_id || b.lot_id); v_lots := v_lots || jsonb_build_object('lotId', b.lot_id, 'quantity', v_take); end loop;
      if v_need > 0 then perform engine.fail('409', 'stock_not_available', l.title); end if; end if;
    perform engine.shift_stock(l.listing_id, w.variant_id, -v_q); v_total := v_total + v_price * v_q;
    v_items := v_items || (jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'quantity', v_q, 'priceMinor', v_price, 'lots', v_lots) || case when w.variant_id is null then '{}' else jsonb_build_object('variantId', w.variant_id, 'option', w.label) end);
  end loop;
  select coalesce(max(number), 0) + 1 into n from engine.counter_sale where membership_id = v;
  begin insert into engine.counter_sale (sale_id, installation_id, membership_id, number, items, total_minor, currency, method, reference, sold_by, creation_key) values (v_id, p_installation_id, v, n, v_items, v_total, v_currency, p_input ->> 'method', btrim(coalesce(p_input ->> 'reference', '')), engine.actor_account(auth.uid()), p_idempotency_key);
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_sale'); end;
  perform engine.log_trade(p_installation_id, 'profile', v, 'counter_sold', jsonb_build_object('saleId', v_id, 'totalMinor', v_total)); return jsonb_build_object('saleId', v_id, 'number', n, 'totalMinor', v_total, 'replayed', false);
end $$;
create or replace function public.voiceup_engine_market_team_save(p_installation_id uuid, p_helper_id uuid, p_email text, p_duties text[], p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.coupon_member(p_installation_id); h engine.seller_helper; d text[];
begin
  if v is null or engine.member_account(v) is distinct from engine.actor_account(auth.uid()) then perform engine.fail('403', 'owner_only'); end if; if not engine.part_works_in('team', p_installation_id) then perform engine.fail('503', 'part_switched_off'); end if; select array_agg(distinct x) into d from unnest(p_duties) x;
  if lower(btrim(coalesce(p_email, ''))) = engine.my_verified_email() then perform engine.fail('422', 'that_is_you'); end if; if p_helper_id is null and (select count(*) from engine.seller_helper where membership_id = v and status in ('invited', 'active')) >= 30 then perform engine.fail('429', 'too_many_people'); end if;
  begin
    if p_helper_id is null then insert into engine.seller_helper (membership_id, email, duties) values (v, lower(btrim(coalesce(p_email, ''))), d) returning * into h;
    else select * into h from engine.seller_helper where helper_id = p_helper_id and membership_id = v and status in ('invited', 'active') for update; if h.helper_id is null then perform engine.fail('404', 'person_not_found'); end if; if h.revision is distinct from p_expected_revision then perform engine.fail('409', 'person_revision_conflict', h.revision::text); end if; update engine.seller_helper set duties = d, revision = revision + 1 where helper_id = p_helper_id returning * into h; end if;
  exception when unique_violation then perform engine.fail('409', 'person_there_already'); when check_violation or not_null_violation then perform engine.fail('400', 'invalid_person'); end;
  perform engine.log_trade(p_installation_id, 'profile', v, 'helper_saved', jsonb_build_object('helperId', h.helper_id, 'duties', d)); return jsonb_build_object('helperId', h.helper_id, 'revision', h.revision);
end $$;
-- ---------------------------------------------------------------- partners
create function engine.partner_side(p_business uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$ select auth.uid() is not null and case when p_business is null then engine.is_platform_admin() else engine.saas_can(auth.uid(), p_business, 'commerce') end $$;
create function engine.partner_totals(p_partner uuid) returns jsonb language sql stable set search_path = pg_catalog, engine as $$ select coalesce(jsonb_agg(jsonb_build_object('currency', currency, 'dueMinor', due, 'paidMinor', paid) order by currency), '[]') from (select currency, coalesce(sum(amount_minor) filter (where paid_at is null), 0)::bigint due, coalesce(sum(amount_minor) filter (where paid_at is not null), 0)::bigint paid from engine.partner_share where partner_id = p_partner group by currency) x $$;
create function engine.lead_json(l engine.partner_lead) returns jsonb language sql stable set search_path = pg_catalog, engine as $$ select jsonb_build_object('leadId', l.lead_id, 'name', l.name, 'contact', l.contact, 'note', l.note, 'territory', to_jsonb(l.territory), 'status', l.status, 'revision', l.revision, 'at', l.at, 'wonAt', l.won_at, 'customer', (select engine.payer_name(s) from engine.commercial_subscription s where s.subscription_id = l.subscription_id)) $$;
create function public.voiceup_engine_partners(p_business_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.partner_side(p_business_id) then perform engine.fail('404', 'business_not_found'); end if;
  return jsonb_build_object('partners', coalesce((select jsonb_agg(jsonb_build_object('partnerId', p.partner_id, 'name', p.name, 'email', p.email, 'territory', to_jsonb(p.territory), 'category', to_jsonb(p.category), 'shareBps', p.share_bps, 'months', p.months, 'terms', p.terms, 'status', p.status, 'revision', p.revision, 'totals', engine.partner_totals(p.partner_id), 'leads', (select count(*) from engine.partner_lead l where l.partner_id = p.partner_id), 'won', (select count(*) from engine.partner_lead l where l.partner_id = p.partner_id and l.status = 'won')) order by p.status, p.name) from engine.trade_partner p where p.business_id is not distinct from p_business_id), '[]'),
    'leads', coalesce((select jsonb_agg(engine.lead_json(l) || jsonb_build_object('partner', p.name) order by l.status = 'new' desc, l.at desc) from engine.partner_lead l join engine.trade_partner p using (partner_id) where p.business_id is not distinct from p_business_id), '[]'),
    -- Customers nobody has brought yet, so that a lead can be joined to the right one.
    'open', coalesce((select jsonb_agg(jsonb_build_object('subscriptionId', s.subscription_id, 'name', engine.payer_name(s)) order by s.created_at desc) from engine.commercial_subscription s left join engine.marketplace m using (installation_id) where s.status <> 'cancelled' and case when p_business_id is null then s.subject_type = 'saas_business' else s.subject_type = 'marketplace' and m.business_id = p_business_id end and not exists (select 1 from engine.partner_lead l where l.subscription_id = s.subscription_id)), '[]'));
end $$;
create function public.voiceup_engine_partner_save(p_business_id uuid, p_partner_id uuid, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.trade_partner; v_place text[] := engine.text_path(coalesce(p_input -> 'territory', '[]')); v_cat text[] := engine.text_path(coalesce(p_input -> 'category', '[]'));
begin
  if not engine.partner_side(p_business_id) then perform engine.fail('404', 'business_not_found'); end if; if not engine.part_works('partners', p_business_id) then perform engine.fail('503', 'part_switched_off'); end if; perform engine.only_keys(p_input, array['name', 'email', 'territory', 'category', 'shareBps', 'months', 'terms', 'end']);
  if p_partner_id is not null then select * into p from engine.trade_partner where partner_id = p_partner_id and business_id is not distinct from p_business_id for update; if p.partner_id is null or p.status = 'ended' then perform engine.fail('404', 'partner_not_found'); end if; if p.revision is distinct from p_expected_revision then perform engine.fail('409', 'partner_revision_conflict', p.revision::text); end if;
    if p_input ->> 'end' = 'true' then update engine.trade_partner set status = 'ended', revision = revision + 1 where partner_id = p_partner_id; perform engine.log_commerce(p_business_id, null, null, 'partner.ended', jsonb_build_object('partnerId', p_partner_id)); return jsonb_build_object('status', 'ended'); end if; end if;
  if cardinality(v_place) > 0 and not engine.territory_valid(v_place) then perform engine.fail('422', 'territory_not_recognised'); end if;
  begin
    -- A better or worse share counts for bills that are paid from now on; what was earned stays.
    if p_partner_id is null then insert into engine.trade_partner (business_id, name, email, territory, category, share_bps, months, terms) values (p_business_id, btrim(p_input ->> 'name'), lower(btrim(p_input ->> 'email')), v_place, v_cat, (p_input ->> 'shareBps')::integer, (p_input ->> 'months')::integer, btrim(coalesce(p_input ->> 'terms', ''))) returning * into p;
    else update engine.trade_partner set name = btrim(p_input ->> 'name'), territory = v_place, category = v_cat, share_bps = (p_input ->> 'shareBps')::integer, months = (p_input ->> 'months')::integer, terms = btrim(coalesce(p_input ->> 'terms', '')), revision = revision + 1 where partner_id = p_partner_id returning * into p; end if;
  exception when unique_violation then perform engine.fail('409', 'partner_there_already'); when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_partner'); end;
  perform engine.log_commerce(p_business_id, null, null, 'partner.saved', jsonb_build_object('partnerId', p.partner_id, 'shareBps', p.share_bps, 'months', p.months)); return jsonb_build_object('partnerId', p.partner_id, 'revision', p.revision);
end $$;
create function public.voiceup_engine_partner_home() returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.actor_account(auth.uid());
begin
  if v is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('partnerId', p.partner_id, 'with', coalesce((select name from engine.saas_business where business_id = p.business_id), 'VoiceUp'), 'name', p.name, 'territory', to_jsonb(p.territory), 'shareBps', p.share_bps, 'months', p.months, 'terms', p.terms, 'status', p.status) || case when p.status = 'invited' then '{}' else jsonb_build_object('totals', engine.partner_totals(p.partner_id),
      'leads', coalesce((select jsonb_agg(engine.lead_json(l) || jsonb_build_object('earnedMinor', (select coalesce(sum(h.amount_minor), 0) from engine.partner_share h join engine.bill b using (bill_id) where h.partner_id = p.partner_id and b.subscription_id = l.subscription_id)) order by l.at desc) from engine.partner_lead l where l.partner_id = p.partner_id), '[]')) end order by p.at)
    from engine.trade_partner p where p.account_id = v or (p.status = 'invited' and p.email = engine.my_verified_email())), '[]');
end $$;
create function public.voiceup_engine_partner_answer(p_partner_id uuid, p_accept boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.trade_partner; v uuid := engine.actor_account(auth.uid());
begin
  if v is null then perform engine.fail('401', 'authentication_required'); end if; select * into p from engine.trade_partner where partner_id = p_partner_id and status = 'invited' for update; if p.partner_id is null or p.email is distinct from engine.my_verified_email() then perform engine.fail('404', 'partner_not_found'); end if;
  -- Nobody earns from the business they sell for.
  if p_accept and p.business_id is not null and exists (select 1 from engine.saas_member where business_id = p.business_id and account_id = v and status = 'active') then perform engine.fail('422', 'own_business'); end if;
  update engine.trade_partner set status = case when p_accept then 'active' else 'ended' end, account_id = v, revision = revision + 1 where partner_id = p_partner_id returning * into p; perform engine.log_commerce(p.business_id, null, null, 'partner.' || p.status, jsonb_build_object('partnerId', p_partner_id)); return jsonb_build_object('status', p.status);
end $$;
create function public.voiceup_engine_partner_lead(p_partner_id uuid, p_input jsonb, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.trade_partner; l engine.partner_lead; v_place text[] := engine.text_path(coalesce(p_input -> 'territory', '[]'));
begin
  select * into p from engine.trade_partner where partner_id = p_partner_id and status = 'active' and account_id = engine.actor_account(auth.uid()) for update; if p.partner_id is null then perform engine.fail('404', 'partner_not_found'); end if; perform engine.only_keys(p_input, array['name', 'contact', 'note', 'territory']);
  select * into l from engine.partner_lead where partner_id = p_partner_id and creation_key = p_idempotency_key; if found then return engine.lead_json(l); end if; if cardinality(v_place) > 0 and not engine.territory_valid(v_place) then perform engine.fail('422', 'territory_not_recognised'); end if;
  if cardinality(p.territory) > 0 and not engine.covers(p.territory, v_place) then perform engine.fail('422', 'outside_territory'); end if; if (select count(*) from engine.partner_lead where partner_id = p_partner_id and at > now() - interval '1 day') >= 50 then perform engine.fail('429', 'too_many_requests'); end if;
  begin insert into engine.partner_lead (partner_id, name, contact, note, territory, creation_key) values (p_partner_id, btrim(p_input ->> 'name'), btrim(coalesce(p_input ->> 'contact', '')), btrim(coalesce(p_input ->> 'note', '')), v_place, p_idempotency_key) returning * into l; exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_lead'); end; return engine.lead_json(l);
end $$;
create function public.voiceup_engine_partner_lead_step(p_lead_id uuid, p_status text, p_subscription_id uuid, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.partner_lead; p engine.trade_partner; s engine.commercial_subscription; v_ok boolean;
begin
  select * into l from engine.partner_lead where lead_id = p_lead_id for update; select * into p from engine.trade_partner where partner_id = l.partner_id; if l.lead_id is null or not engine.partner_side(p.business_id) then perform engine.fail('404', 'lead_not_found'); end if; if l.revision is distinct from p_expected_revision then perform engine.fail('409', 'lead_revision_conflict', l.revision::text); end if;
  if l.status in ('won', 'refused') or coalesce(p_status, '') not in ('accepted', 'refused', 'won', 'lost') then perform engine.fail('422', 'lead_step_not_allowed', l.status); end if;
  if p_status = 'won' then select * into s from engine.commercial_subscription where subscription_id = p_subscription_id; v_ok := case when p.business_id is null then s.subject_type = 'saas_business' else s.subject_type = 'marketplace' and exists (select 1 from engine.marketplace where installation_id = s.installation_id and business_id = p.business_id) end; if v_ok is not true then perform engine.fail('404', 'licence_not_found'); end if;
    -- The partner's own business is not a customer that was brought.
    if (case when s.subject_type = 'saas_business' then exists (select 1 from engine.saas_member where business_id = s.business_id and account_id = p.account_id and status = 'active') else exists (select 1 from engine.membership where installation_id = s.installation_id and account_id = p.account_id and role_key = 'installation-admin' and status = 'active') end) then perform engine.fail('422', 'own_business'); end if; end if;
  begin update engine.partner_lead set status = p_status, subscription_id = case when p_status = 'won' then p_subscription_id end, won_at = case when p_status = 'won' then now() end, revision = revision + 1 where lead_id = p_lead_id returning * into l; exception when unique_violation then perform engine.fail('409', 'brought_by_another'); end;
  perform engine.log_commerce(p.business_id, s.installation_id, p_subscription_id, 'partner.lead_' || p_status, jsonb_build_object('leadId', p_lead_id, 'partnerId', p.partner_id)); return engine.lead_json(l);
end $$;
/* Written when a bill is paid, never when it is only made. One level only: nobody earns from another partner. */
create function engine.partner_earns() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  insert into engine.partner_share (partner_id, bill_id, amount_minor, currency) select p.partner_id, new.bill_id, x.a, new.currency from engine.partner_lead l join engine.trade_partner p using (partner_id), lateral (select floor((new.net_minor - new.credit_minor) * p.share_bps / 10000.0)::bigint a) x
    where l.subscription_id = new.subscription_id and l.status = 'won' and p.status = 'active' and now() < l.won_at + make_interval(months => p.months) and x.a > 0 on conflict (bill_id) do nothing; return null;
end $$;
create trigger bill_partner_share after update of status on engine.bill for each row when (new.status = 'paid' and old.status is distinct from 'paid') execute function engine.partner_earns();
create function public.voiceup_engine_partner_paid(p_partner_id uuid, p_currency text, p_reference text, p_seen_minor bigint) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.trade_partner; v bigint;
begin
  select * into p from engine.trade_partner where partner_id = p_partner_id for update; if p.partner_id is null or not engine.partner_side(p.business_id) then perform engine.fail('404', 'partner_not_found'); end if; if char_length(btrim(coalesce(p_reference, ''))) not between 1 and 120 then perform engine.fail('400', 'reference_required'); end if;
  select coalesce(sum(amount_minor), 0) into v from engine.partner_share where partner_id = p_partner_id and currency = p_currency and paid_at is null; if v = 0 or v is distinct from p_seen_minor then perform engine.fail('409', 'amount_changed', v::text); end if;
  update engine.partner_share set paid_at = now(), reference = btrim(p_reference) where partner_id = p_partner_id and currency = p_currency and paid_at is null; perform engine.log_commerce(p.business_id, null, null, 'partner.paid', jsonb_build_object('partnerId', p_partner_id, 'amountMinor', v, 'currency', p_currency, 'reference', btrim(p_reference))); return jsonb_build_object('paidMinor', v);
end $$;
-- ---------------------------------------------------------------- charging for what was used
create function public.voiceup_engine_billing_usage(p_plan_id uuid, p_input jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.commercial_plan; x jsonb;
begin
  select * into p from engine.commercial_plan where plan_id = p_plan_id; if p.plan_id is null or auth.uid() is null or not engine.can_issue(auth.uid(), p.issuer_type, p.issuer_id) then perform engine.fail('404', 'plan_not_found'); end if; if p.subject_type = 'participant' and p_input is not null then perform engine.fail('422', 'usage_not_for_this_plan'); end if;
  if p_input is not null then
    -- Whoever has already agreed to this plan keeps the price they agreed to.
    if exists (select 1 from engine.commercial_subscription where plan_id = p_plan_id) then perform engine.fail('409', 'plan_in_use'); end if; if jsonb_typeof(p_input) <> 'array' or jsonb_array_length(p_input) > 4 then perform engine.fail('400', 'invalid_usage'); end if; delete from engine.plan_usage where plan_id = p_plan_id;
    for x in select * from jsonb_array_elements(p_input) loop perform engine.only_keys(x, array['what', 'included', 'eachMinor']); begin insert into engine.plan_usage values (p_plan_id, x ->> 'what', (x ->> 'included')::integer, (x ->> 'eachMinor')::bigint); exception when check_violation or not_null_violation or unique_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_usage'); end; end loop; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('what', what, 'included', included, 'eachMinor', each_minor) order by what) from engine.plan_usage where plan_id = p_plan_id), '[]');
end $$;
create function engine.used(s engine.commercial_subscription, p_what text, p_from timestamptz, p_to timestamptz) returns bigint language sql stable set search_path = pg_catalog, engine as $$
  with i as (select s.installation_id id where s.subject_type = 'marketplace' union all select installation_id from engine.marketplace where s.subject_type = 'saas_business' and business_id = s.business_id)
  select case p_what when 'orders' then (select count(*) from engine.trade_order o where o.installation_id in (select id from i) and o.status <> 'cancelled' and o.created_at > p_from and o.created_at <= p_to) when 'counter' then (select count(*) from engine.counter_sale o where o.installation_id in (select id from i) and o.undone_at is null and o.at > p_from and o.at <= p_to)
    when 'messages' then (select count(*) from engine.message_out o where o.installation_id in (select id from i) and o.status in ('sent', 'delivered') and o.created_at > p_from and o.created_at <= p_to) else (select count(*) from engine.ai_run o where o.installation_id in (select id from i) and o.status = 'done' and not o.simulated and o.at > p_from and o.at <= p_to) end
$$;
/* What was used since it was last counted, beyond what the plan includes. The bill says from when to when. */
create function engine.usage_lines(s engine.commercial_subscription) returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare v_from timestamptz; r jsonb;
begin
  if not exists (select 1 from engine.plan_usage where plan_id = s.plan_id) then return '[]'; end if;
  select upto into v_from from engine.usage_mark where subscription_id = s.subscription_id for update; v_from := coalesce(v_from, s.period_start);
  select coalesce(jsonb_agg(jsonb_build_object('what', 'usage', 'name', u.what, 'quantity', greatest(x.n - u.included, 0), 'used', x.n, 'included', u.included, 'from', v_from, 'to', now(), 'amountMinor', greatest(x.n - u.included, 0) * u.each_minor) order by u.what), '[]') into r from engine.plan_usage u, lateral (select engine.used(s, u.what, v_from, now()) n) x where u.plan_id = s.plan_id;
  insert into engine.usage_mark values (s.subscription_id, now()) on conflict (subscription_id) do update set upto = excluded.upto; return r;
end $$;
create function engine.usage_back() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin update engine.usage_mark set upto = least(upto, (select min((l ->> 'from')::timestamptz) from jsonb_array_elements(new.lines) l where l ->> 'what' = 'usage')) where subscription_id = new.subscription_id and exists (select 1 from jsonb_array_elements(new.lines) l where l ->> 'what' = 'usage'); return null; end $$;
create trigger bill_usage_back after update of status on engine.bill for each row when (new.status = 'withdrawn' and old.status is distinct from 'withdrawn') execute function engine.usage_back();
create or replace function public.voiceup_engine_billing_tick(p_limit integer default 200) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r record; s engine.commercial_subscription; p engine.commercial_plan; i engine.bill_issuer; g engine.billing; b engine.bill; n_made integer := 0; n_free integer := 0; n_ended integer := 0; n_told integer := 0; n_failed integer := 0; v_most integer := least(greatest(p_limit, 1), 2000); v_price bigint; v_change jsonb; v_kind text;
begin
  for r in select x.subscription_id, coalesce(x.business_id, m.business_id) business from engine.commercial_subscription x join engine.commercial_plan q using (plan_id) left join engine.marketplace m using (installation_id) left join engine.billing h using (subscription_id) join engine.bill_issuer o on o.issuer_type = q.issuer_type and o.issuer_id is not distinct from q.issuer_id
      where x.status in ('trial', 'active') and x.period_end is not null and ((o.automatic and q.billing_interval <> 'once' and not coalesce(h.ends, false) and x.period_end <= now() + make_interval(days => o.days_before) and x.period_end > now() - make_interval(days => greatest(q.grace_days, 1)) and not exists (select 1 from engine.bill k where k.subscription_id = x.subscription_id and k.kind = 'period' and k.status <> 'withdrawn' and k.period_start = x.period_end)) or (h.ends and x.period_end <= now())) order by x.period_end limit v_most loop
    -- One agreement that cannot be billed never holds up the others.
    begin
      perform engine.business_lock(r.business); select * into s from engine.commercial_subscription where subscription_id = r.subscription_id for update; select * into g from engine.billing where subscription_id = r.subscription_id;
      if g.ends then
        if s.period_end <= now() and s.status <> 'cancelled' then update engine.commercial_subscription set status = 'cancelled', version = version + 1 where subscription_id = s.subscription_id; insert into engine.commercial_event (business_id, installation_id, subscription_id, actor, action, detail) values (case when s.subject_type <> 'participant' then r.business end, s.installation_id, s.subscription_id, s.created_by, 'licence.ended', '{"automatic": true}'); n_ended := n_ended + 1; end if; continue;
      end if;
      select * into p from engine.commercial_plan where plan_id = coalesce(g.next_plan_id, s.plan_id); i := engine.issuer_row(p.issuer_type, p.issuer_id);
      v_price := case when p.plan_id = s.plan_id then s.agreed_price_minor else p.price_minor end; v_change := case when g.next_plan_id is not null then jsonb_build_object('planId', p.plan_id, 'priceMinor', v_price, 'addOns', g.next_add_ons) end;
      b := engine.make_bill(s, i, 'period', s.period_end, s.period_end + case p.billing_interval when 'year' then interval '1 year' else interval '1 month' end, engine.period_lines(p, v_price, coalesce(g.next_add_ons, s.add_ons), i) || engine.usage_lines(s), s.period_end::date, v_change, p.currency);
      if b.total_minor = 0 then perform engine.close_bill(b, 'Nothing to pay'); n_free := n_free + 1; else n_made := n_made + 1; perform engine.tell_payer(s, 'bill_new', b); end if;
    exception when others then n_failed := n_failed + 1; end;
  end loop;
  for r in select k.*, case when k.due_on < current_date then 'late' else 'today' end kind_of from engine.bill k where k.status = 'due' and k.due_on <= current_date and not exists (select 1 from engine.bill_reminder m where m.bill_id = k.bill_id and m.kind = case when k.due_on < current_date then 'late' else 'today' end) order by k.due_on limit v_most loop
    insert into engine.bill_reminder (bill_id, kind) values (r.bill_id, r.kind_of) on conflict do nothing;
    if found then select * into s from engine.commercial_subscription where subscription_id = r.subscription_id; select * into b from engine.bill where bill_id = r.bill_id; perform engine.tell_payer(s, 'bill_' || r.kind_of, b); n_told := n_told + 1; end if;
  end loop;
  return jsonb_build_object('billed', n_made, 'free', n_free, 'ended', n_ended, 'reminded', n_told, 'failed', n_failed);
end $$;
-- ---------------------------------------------------------------- one marketplace first, or one held back
create function public.voiceup_engine_saas_releases(p_business_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.saas_can(auth.uid(), p_business_id, 'read') then perform engine.fail('404', 'business_not_found'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('installationId', m.installation_id, 'name', m.name, 'version', i.active_version, 'ahead', i.active_version > b.release_version, 'behind', i.active_version < b.release_version, 'held', h.reason, 'since', (select max(e.created_at) from engine.deployment_event e where e.installation_id = m.installation_id and e.to_version = i.active_version)) order by m.name), '[]') from engine.saas_business b join engine.marketplace m using (business_id) join engine.installation i using (installation_id) left join engine.release_hold h using (installation_id) where b.business_id = p_business_id and i.status in ('active', 'suspended'));
end $$;
create function public.voiceup_engine_saas_place_release(p_installation_id uuid, p_version integer, p_expected_version integer, p_reason text, p_acknowledgement text default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); b engine.saas_business; i engine.installation; v_to integer; v_impact jsonb; v_checks jsonb;
begin
  select x.* into b from engine.saas_business x join engine.marketplace m using (business_id) where m.installation_id = p_installation_id; if b.business_id is null or not engine.saas_can(v_actor, b.business_id, 'manage') then perform engine.fail('404', 'marketplace_not_found'); end if; if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  perform engine.business_lock(b.business_id); select * into b from engine.saas_business where business_id = b.business_id for update; select * into i from engine.installation where installation_id = p_installation_id for update; v_to := coalesce(p_version, b.release_version);
  if i.active_version is distinct from p_expected_version then perform engine.fail('409', 'active_version_conflict', i.active_version::text); end if; if i.status not in ('active', 'suspended') or i.release_class <> 'preview' then perform engine.fail('422', 'release_not_movable'); end if; if v_to = i.active_version then return jsonb_build_object('version', v_to, 'moved', false); end if;
  if not exists (select 1 from engine.application_version where application_id = b.application_id and version = v_to) then perform engine.fail('404', 'version_not_found'); end if; v_impact := engine.release_impact(b.application_id, i.active_version, v_to);
  if (v_impact ->> 'breaking')::boolean and p_acknowledgement is distinct from engine.activation_acknowledgement(b.application_id, i.active_version, v_to) then perform engine.fail('409', case when p_acknowledgement is null then 'breaking_change_unacknowledged' else 'acknowledgement_mismatch' end, (v_impact || jsonb_build_object('acknowledgement', engine.activation_acknowledgement(b.application_id, i.active_version, v_to)))::text); end if;
  v_checks := engine.release_checks(b.application_id, v_to, 'preview'); if not engine.checks_passed(v_checks) then perform engine.fail('422', 'release_checks_failed', v_checks::text); end if;
  insert into engine.provisioning_run (installation_id, purpose, version, release_class, status, checks, requested_by, finished_at) values (p_installation_id, 'activate', v_to, i.release_class, 'passed', v_checks, v_actor, now()); update engine.installation set active_version = v_to where installation_id = p_installation_id;
  insert into engine.deployment_event (installation_id, from_status, to_status, from_version, to_version, reason, actor) values (p_installation_id, i.status, i.status, i.active_version, v_to, btrim(p_reason), v_actor); perform engine.log_commerce(b.business_id, p_installation_id, null, 'release.one', jsonb_build_object('from', i.active_version, 'to', v_to, 'reason', btrim(p_reason))); return jsonb_build_object('version', v_to, 'moved', true);
end $$;
create function public.voiceup_engine_saas_hold_release(p_installation_id uuid, p_reason text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_business uuid;
begin
  select business_id into v_business from engine.marketplace where installation_id = p_installation_id; if v_business is null or not engine.saas_can(auth.uid(), v_business, 'manage') then perform engine.fail('404', 'marketplace_not_found'); end if; perform engine.business_lock(v_business);
  if p_reason is null then delete from engine.release_hold where installation_id = p_installation_id; else begin insert into engine.release_hold (installation_id, reason, by_user) values (p_installation_id, btrim(p_reason), auth.uid()) on conflict (installation_id) do update set reason = excluded.reason, by_user = excluded.by_user, at = now(); exception when check_violation then perform engine.fail('400', 'reason_required'); end; end if;
  perform engine.log_commerce(v_business, p_installation_id, null, case when p_reason is null then 'release.hold_ended' else 'release.held' end, jsonb_build_object('reason', p_reason)); return jsonb_build_object('held', p_reason is not null);
end $$;
create or replace function public.voiceup_engine_saas_set_release(p_business_id uuid, p_version integer, p_expected_version integer, p_reason text, p_acknowledgement text default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_actor uuid := auth.uid(); b engine.saas_business; i record; v_impact jsonb; v_checks jsonb; v_run uuid; v_moved integer := 0; v_skipped integer := 0;
begin
  if not engine.saas_can(v_actor, p_business_id, 'manage') then perform engine.fail('404', 'business_not_found'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  perform engine.business_lock(p_business_id);
  select * into b from engine.saas_business where business_id = p_business_id for update;
  if b.release_version is distinct from p_expected_version then perform engine.fail('409', 'active_version_conflict', b.release_version::text); end if;
  if not exists (select 1 from engine.application_version where application_id = b.application_id and version = p_version) then perform engine.fail('404', 'version_not_found'); end if;
  v_impact := engine.release_impact(b.application_id, b.release_version, p_version);
  if (v_impact ->> 'breaking')::boolean and p_acknowledgement is distinct from engine.activation_acknowledgement(b.application_id, b.release_version, p_version) then
    perform engine.fail('409', case when p_acknowledgement is null then 'breaking_change_unacknowledged' else 'acknowledgement_mismatch' end,
      (v_impact || jsonb_build_object('acknowledgement', engine.activation_acknowledgement(b.application_id, b.release_version, p_version)))::text);
  end if;
  v_checks := engine.release_checks(b.application_id, p_version, 'preview');
  if not engine.checks_passed(v_checks) then perform engine.fail('422', 'release_checks_failed', v_checks::text); end if;
  for i in select x.* from engine.installation x join engine.marketplace m using (installation_id) where m.business_id = p_business_id and x.status in ('active', 'suspended')
      order by x.installation_id for update of x loop
    if i.active_version <> b.release_version or i.release_class <> 'preview' or exists (select 1 from engine.release_hold h where h.installation_id = i.installation_id) then v_skipped := v_skipped + 1; continue; end if;
    insert into engine.provisioning_run (installation_id, purpose, version, release_class, status, checks, requested_by, finished_at)
    values (i.installation_id, 'activate', p_version, i.release_class, 'passed', v_checks, v_actor, now()) returning run_id into v_run;
    update engine.installation set active_version = p_version where installation_id = i.installation_id;
    insert into engine.deployment_event (installation_id, from_status, to_status, from_version, to_version, reason, actor)
    values (i.installation_id, i.status, i.status, i.active_version, p_version, btrim(p_reason), v_actor);
    v_moved := v_moved + 1;
  end loop;
  update engine.saas_business set release_version = p_version where business_id = p_business_id;
  perform engine.log_commerce(p_business_id, null, null, 'release.changed', jsonb_build_object('from', b.release_version, 'to', p_version, 'moved', v_moved, 'skipped', v_skipped, 'reason', btrim(p_reason)));
  return jsonb_build_object('release', p_version, 'moved', v_moved, 'skipped', v_skipped);
end $$;
-- ---------------------------------------------------------------- another business like this one, and what comes in
create function public.voiceup_engine_saas_clone(p_business_id uuid, p_name text, p_slug text, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare b engine.saas_business; p engine.commercial_plan; r jsonb; v uuid; v_plan uuid; n integer := 0; q jsonb;
begin
  select * into b from engine.saas_business where business_id = p_business_id; if b.business_id is null or not engine.saas_can(auth.uid(), p_business_id, 'own') then perform engine.fail('404', 'business_not_found'); end if;
  r := public.voiceup_engine_saas_create_business(jsonb_build_object('blueprint', (select application_key from engine.application where application_id = b.application_id), 'name', p_name, 'slug', p_slug, 'workspaceId', b.workspace_id, 'planId', (select plan_id from engine.commercial_subscription where business_id = p_business_id and subject_type = 'saas_business' and status <> 'cancelled' order by created_at desc limit 1), 'categories', (select jsonb_agg(jsonb_build_object('path', to_jsonb(c.path), 'labels', c.labels) order by c.path) from engine.saas_category c where c.business_id = p_business_id)) || case when b.branding = '{}' then '{}' else jsonb_build_object('branding', b.branding) end, p_idempotency_key);
  v := (r ->> 'businessId')::uuid; if (r ->> 'replayed')::boolean then return r; end if;
  for p in select distinct on (plan_key) * from engine.commercial_plan where issuer_type = 'saas_business' and issuer_id = p_business_id and status = 'active' order by plan_key, revision desc loop
    v_plan := (public.voiceup_engine_commercial_create_plan('saas_business', v, jsonb_build_object('key', p.plan_key, 'name', p.name, 'priceMinor', p.price_minor, 'currency', p.currency, 'interval', p.billing_interval, 'trialDays', p.trial_days, 'graceDays', p.grace_days, 'commissionBps', p.commission_bps, 'limits', p.limits, 'features', to_jsonb(p.features), 'exclusiveAllowed', p.exclusive_allowed)) ->> 'planId')::uuid; insert into engine.plan_usage select v_plan, what, included, each_minor from engine.plan_usage where plan_id = p.plan_id; n := n + 1; end loop;
  perform engine.log_commerce(v, null, null, 'business.cloned', jsonb_build_object('from', p_business_id, 'plans', n)); return r || jsonb_build_object('plans', n);
end $$;
create function public.voiceup_engine_saas_outlook(p_business_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.saas_can(auth.uid(), p_business_id, 'commerce') then perform engine.fail('404', 'business_not_found'); end if;
  -- Plain sums of what is agreed, billed and paid; nothing here is a forecast by a model.
  return (with s as (select c.*, p.currency, p.billing_interval, m.name, case p.billing_interval when 'month' then c.agreed_price_minor when 'year' then round(c.agreed_price_minor / 12.0)::bigint else 0 end monthly, engine.subscription_state(c) state from engine.commercial_subscription c join engine.commercial_plan p using (plan_id) join engine.marketplace m using (installation_id) where c.subject_type = 'marketplace' and m.business_id = p_business_id),
    b as (select x.*, s.name from engine.bill x join s using (subscription_id)), own as (select x.* from engine.bill x join engine.commercial_subscription c using (subscription_id) where c.subject_type = 'saas_business' and c.business_id = p_business_id)
    select jsonb_build_object('monthlyMinor', (select coalesce(sum(monthly), 0)::bigint from s where status = 'active' and state <> 'expired' and currency = 'INR'), 'trials', (select count(*) from s where status = 'trial' and state <> 'expired'), 'everTried', (select count(*) from s where exists (select 1 from engine.commercial_event e where e.subscription_id = s.subscription_id)), 'paying', (select count(distinct subscription_id) from b where status = 'paid' and total_minor > 0),
      'lost', (select count(*) from s where status = 'cancelled' and exists (select 1 from engine.commercial_event e where e.subscription_id = s.subscription_id and e.action in ('licence.cancel', 'licence.ended') and e.created_at > now() - interval '90 days')), 'atStart', (select count(*) from s where created_at < now() - interval '90 days' and not (status = 'cancelled' and not exists (select 1 from engine.commercial_event e where e.subscription_id = s.subscription_id and e.created_at > now() - interval '90 days'))),
      'collectedMinor', (select coalesce(sum(total_minor - tax_minor), 0)::bigint from b where status = 'paid' and currency = 'INR' and closed_at > now() - interval '90 days'), 'waitingMinor', (select coalesce(sum(total_minor), 0)::bigint from b where status = 'due' and currency = 'INR'), 'lateMinor', (select coalesce(sum(total_minor), 0)::bigint from b where status = 'due' and currency = 'INR' and due_on < current_date), 'partnersMinor', (select coalesce(sum(h.amount_minor), 0)::bigint from engine.partner_share h join b using (bill_id) where h.currency = 'INR' and h.at > now() - interval '90 days'), 'engineMinor', (select coalesce(sum(total_minor - tax_minor), 0)::bigint from own where status = 'paid' and currency = 'INR' and closed_at > now() - interval '90 days'),
      'coming', (select jsonb_agg(jsonb_build_object('month', d, 'minor', v) order by d) from (select (date_trunc('month', now() at time zone 'Asia/Kolkata') + make_interval(months => k))::date d, (select coalesce(sum(case when billing_interval = 'month' then agreed_price_minor else 0 end) + sum(case when billing_interval = 'year' and extract(month from period_end at time zone 'Asia/Kolkata') = extract(month from date_trunc('month', now() at time zone 'Asia/Kolkata') + make_interval(months => k)) then agreed_price_minor else 0 end), 0)::bigint from s where status = 'active' and state <> 'expired' and currency = 'INR') v from generate_series(1, 3) k) x),
      'marketplaces', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'state', state, 'monthlyMinor', monthly, 'currency', currency, 'paidMinor', (select coalesce(sum(total_minor - tax_minor), 0) from engine.bill x where x.subscription_id = s.subscription_id and x.status = 'paid'), 'orders', engine.used(row(s.subscription_id, s.plan_id, s.subject_type, s.business_id, s.installation_id, s.membership_id, s.status, s.resume_status, s.period_start, s.period_end, s.agreed_price_minor, s.add_ons, s.version, s.created_by, s.created_at)::engine.commercial_subscription, 'orders', now() - interval '30 days', now())) order by monthly desc, name) from s where status <> 'cancelled'), '[]')));
end $$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_switches', 'voiceup_engine_partners', 'voiceup_engine_partner_save', 'voiceup_engine_partner_home', 'voiceup_engine_partner_answer', 'voiceup_engine_partner_lead', 'voiceup_engine_partner_lead_step', 'voiceup_engine_partner_paid', 'voiceup_engine_billing_usage', 'voiceup_engine_saas_releases', 'voiceup_engine_saas_place_release', 'voiceup_engine_saas_hold_release', 'voiceup_engine_saas_clone', 'voiceup_engine_saas_outlook']::text[])) or (n.nspname = 'engine' and p.proname = any(array['part_works', 'part_works_in', 'partner_side', 'partner_totals', 'lead_json', 'partner_earns', 'used', 'usage_lines', 'usage_back']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array array['authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
