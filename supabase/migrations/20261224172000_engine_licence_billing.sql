-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): bills for licences at all three levels (VoiceUp to a SaaS business, a business to a
-- marketplace, a marketplace to a seller or provider), plan changes with the unused time counted, priced add-ons, vouchers and reminders.
-- Extends 20261224171000. Isolated: not in the active migrations folder, not applied to any hosted database.
--
-- Nothing is collected here: the issuer records that a bill was paid, and that extends the licence. Bills keep what was agreed and are never edited;
-- a wrong one is withdrawn with a reason and a new one is made.
begin;

create table engine.bill_issuer (
  issuer_type text not null check (issuer_type in ('platform', 'saas_business', 'marketplace')), issuer_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 160), address text not null default '' check (char_length(address) <= 500), tax_id text not null default '' check (char_length(tax_id) <= 40), how_to_pay text not null default '' check (char_length(how_to_pay) <= 500),
  tax_bps integer not null default 0 check (tax_bps between 0 and 5000), prefix text not null default 'B-' check (prefix ~ '^[A-Za-z0-9/-]{0,12}$'), next_number integer not null default 1,
  days_before integer not null default 7 check (days_before between 0 and 30), automatic boolean not null default true,
  add_ons jsonb not null default '{}' check (jsonb_typeof(add_ons) = 'object'), check ((issuer_type = 'platform') = (issuer_id is null))
);
create unique index bill_issuer_idx on engine.bill_issuer (issuer_type, coalesce(issuer_id, '00000000-0000-0000-0000-000000000000'));
create table engine.voucher (
  voucher_id uuid primary key default gen_random_uuid(), issuer_type text not null, issuer_id uuid,
  code text not null check (code ~ '^[A-Z0-9][A-Z0-9-]{2,23}$'), off_bps integer check (off_bps between 1 and 10000), off_minor bigint check (off_minor > 0), check ((off_bps is null) <> (off_minor is null)),
  bills integer not null check (bills between 1 and 120), most_uses integer not null check (most_uses between 1 and 100000), ends_on date, active boolean not null default true, created_at timestamptz not null default now()
);
create unique index voucher_code_idx on engine.voucher (issuer_type, coalesce(issuer_id, '00000000-0000-0000-0000-000000000000'), code);
create table engine.billing (
  subscription_id uuid primary key references engine.commercial_subscription(subscription_id) on delete restrict,
  credit_minor bigint not null default 0 check (credit_minor >= 0), next_plan_id uuid references engine.commercial_plan(plan_id) on delete restrict, next_add_ons jsonb, ends boolean not null default false,
  voucher_id uuid references engine.voucher(voucher_id) on delete restrict, voucher_left integer not null default 0 check (voucher_left >= 0)
);
create table engine.voucher_use (voucher_id uuid not null references engine.voucher(voucher_id) on delete restrict, subscription_id uuid not null references engine.commercial_subscription(subscription_id) on delete restrict, at timestamptz not null default now(), primary key (voucher_id, subscription_id));
create table engine.bill (
  bill_id uuid primary key default gen_random_uuid(), subscription_id uuid not null references engine.commercial_subscription(subscription_id) on delete restrict,
  issuer_type text not null, issuer_id uuid, number text not null, kind text not null check (kind in ('period', 'change')),
  period_start timestamptz not null, period_end timestamptz not null, lines jsonb not null, net_minor bigint not null check (net_minor >= 0), credit_minor bigint not null check (credit_minor >= 0), tax_bps integer not null, tax_minor bigint not null, total_minor bigint not null check (total_minor >= 0), currency text not null,
  seller jsonb not null, buyer text not null, due_on date not null, change jsonb, voucher_id uuid references engine.voucher(voucher_id) on delete restrict,
  status text not null default 'due' check (status in ('due', 'paid', 'withdrawn')), issued_at timestamptz not null default now(), closed_at timestamptz, note text not null default '' check (char_length(note) <= 200)
);
create unique index bill_number_idx on engine.bill (issuer_type, coalesce(issuer_id, '00000000-0000-0000-0000-000000000000'), number);
create unique index bill_period_idx on engine.bill (subscription_id, period_start) where kind = 'period' and status <> 'withdrawn';
create unique index bill_change_idx on engine.bill (subscription_id) where kind = 'change' and status = 'due';
create index bill_issuer_list_idx on engine.bill (issuer_type, issuer_id, issued_at desc);
-- Plans whose buyers may move to them without asking the seller of the licence.
create table engine.open_plan (plan_id uuid primary key references engine.commercial_plan(plan_id) on delete restrict);
create table engine.bill_reminder (bill_id uuid not null references engine.bill(bill_id) on delete restrict, kind text not null, at timestamptz not null default now(), primary key (bill_id, kind));
create function engine.bill_guard() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if tg_op = 'DELETE' or old.status <> 'due' or new.status not in ('paid', 'withdrawn') or (to_jsonb(new) - 'status' - 'closed_at' - 'note') is distinct from (to_jsonb(old) - 'status' - 'closed_at' - 'note') then raise exception 'A bill is never edited or deleted.'; end if;
  return new;
end $$;
create trigger bill_kept before update or delete on engine.bill for each row execute function engine.bill_guard();
do $$ declare t text; r text; begin
  foreach t in array array['bill_issuer', 'voucher', 'billing', 'voucher_use', 'bill', 'bill_reminder', 'open_plan'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

create function engine.bill_json(b engine.bill) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select engine.camel(to_jsonb(b) - 'issuer_type' - 'issuer_id' - 'voucher_id' - 'change')
$$;
create function engine.pays_for(s engine.commercial_subscription) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select auth.uid() is not null and case s.subject_type when 'saas_business' then engine.saas_can(auth.uid(), s.business_id, 'commerce') when 'marketplace' then engine.is_installation_admin_any_state(auth.uid(), s.installation_id) else engine.owns_membership(s.membership_id) end
$$;
create function engine.payer_name(s engine.commercial_subscription) returns text language sql stable set search_path = pg_catalog, engine as $$
  select case s.subject_type when 'saas_business' then (select name from engine.saas_business where business_id = s.business_id) when 'marketplace' then (select name from engine.marketplace where installation_id = s.installation_id) else coalesce((select display_name from engine.participant_profile where membership_id = s.membership_id), 'Participant') end
$$;
create function engine.issuer_row(p_type text, p_id uuid) returns engine.bill_issuer language sql stable set search_path = pg_catalog, engine as $$ select * from engine.bill_issuer where issuer_type = p_type and issuer_id is not distinct from p_id $$;
-- What one period costs with a plan and extra capacity, line by line.
create function engine.period_lines(p engine.commercial_plan, p_price bigint, p_add_ons jsonb, i engine.bill_issuer) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_array(jsonb_build_object('what', 'plan', 'name', p.name, 'quantity', 1, 'amountMinor', p_price)) || coalesce((select jsonb_agg(jsonb_build_object('what', 'extra', 'name', a.key, 'quantity', a.value::text::bigint, 'amountMinor', a.value::text::bigint * coalesce((i.add_ons ->> a.key)::bigint, 0)) order by a.key) from jsonb_each(coalesce(p_add_ons, '{}')) a where a.value::text::bigint > 0), '[]')
$$;
create function engine.lines_sum(p jsonb) returns bigint language sql immutable set search_path = pg_catalog as $$ select coalesce(sum((l ->> 'amountMinor')::bigint), 0)::bigint from jsonb_array_elements(p) l $$;
create function engine.make_bill(s engine.commercial_subscription, i engine.bill_issuer, p_kind text, p_from timestamptz, p_to timestamptz, p_lines jsonb, p_due date, p_change jsonb, p_currency text) returns engine.bill language plpgsql set search_path = pg_catalog, engine as $$
declare b engine.bill; g engine.billing; v engine.voucher; v_net bigint; v_off bigint := 0; v_credit bigint; v_tax bigint; n integer;
begin
  insert into engine.billing (subscription_id) values (s.subscription_id) on conflict do nothing; select * into g from engine.billing where subscription_id = s.subscription_id for update;
  v_net := engine.lines_sum(p_lines);
  if p_kind = 'period' and g.voucher_left > 0 then
    select * into v from engine.voucher where voucher_id = g.voucher_id; v_off := least(v_net, coalesce(v.off_minor, round(v_net * v.off_bps / 10000.0)::bigint));
    p_lines := p_lines || jsonb_build_object('what', 'voucher', 'name', v.code, 'quantity', 1, 'amountMinor', -v_off); v_net := v_net - v_off; update engine.billing set voucher_left = voucher_left - 1 where subscription_id = s.subscription_id;
  end if;
  v_credit := least(g.credit_minor, v_net); update engine.billing set credit_minor = credit_minor - v_credit where subscription_id = s.subscription_id;
  v_tax := round((v_net - v_credit) * i.tax_bps / 10000.0)::bigint;
  update engine.bill_issuer set next_number = next_number + 1 where issuer_type = i.issuer_type and issuer_id is not distinct from i.issuer_id returning next_number - 1 into n;
  insert into engine.bill (subscription_id, issuer_type, issuer_id, number, kind, period_start, period_end, lines, net_minor, credit_minor, tax_bps, tax_minor, total_minor, currency, seller, buyer, due_on, change, voucher_id)
  values (s.subscription_id, i.issuer_type, i.issuer_id, i.prefix || lpad(n::text, 5, '0'), p_kind, p_from, p_to, p_lines, v_net, v_credit, i.tax_bps, v_tax, v_net - v_credit + v_tax, p_currency, jsonb_build_object('name', i.name, 'address', i.address, 'taxId', i.tax_id, 'howToPay', i.how_to_pay), engine.payer_name(s), greatest(p_due, current_date), p_change, v.voucher_id) returning * into b;
  return b;
end $$;
-- Whoever pays is told in the marketplace's own news. A SaaS business sees its bills in its console.
create function engine.tell_payer(s engine.commercial_subscription, p_kind text, p_bill engine.bill) returns void language sql set search_path = pg_catalog, engine as $$
  insert into engine.notice (account_id, installation_id, kind, subject_id, title) select m.account_id, s.installation_id, p_kind, p_bill.bill_id, left(p_bill.number, 160) from engine.membership m where m.installation_id = s.installation_id and m.status = 'active' and case s.subject_type when 'marketplace' then m.role_key = 'installation-admin' when 'participant' then m.membership_id = s.membership_id else false end
$$;
create function engine.close_bill(b engine.bill, p_note text) returns engine.commercial_subscription language plpgsql set search_path = pg_catalog, engine as $$
declare s engine.commercial_subscription; g engine.billing; v_len interval; v_actor uuid;
begin
  select * into s from engine.commercial_subscription where subscription_id = b.subscription_id for update; select * into g from engine.billing where subscription_id = b.subscription_id for update;
  update engine.bill set status = 'paid', closed_at = now(), note = btrim(coalesce(p_note, '')) where bill_id = b.bill_id;
  if b.kind = 'change' then
    update engine.commercial_subscription set plan_id = (b.change ->> 'planId')::uuid, agreed_price_minor = (b.change ->> 'priceMinor')::bigint, add_ons = b.change -> 'addOns', version = version + 1 where subscription_id = s.subscription_id returning * into s;
  else
    v_len := b.period_end - b.period_start;
    -- Paid after the licence had lapsed: the time starts now, so nobody pays for days they could not use.
    update engine.commercial_subscription set status = case when s.status = 'suspended' then 'suspended' else 'active' end, resume_status = case when s.status = 'suspended' then 'active' end, plan_id = coalesce((b.change ->> 'planId')::uuid, plan_id), agreed_price_minor = coalesce((b.change ->> 'priceMinor')::bigint, agreed_price_minor), add_ons = coalesce(b.change -> 'addOns', add_ons),
      period_start = case when engine.subscription_state(s) = 'expired' then now() else b.period_start end, period_end = case when engine.subscription_state(s) = 'expired' then now() + v_len else b.period_end end, version = version + 1 where subscription_id = s.subscription_id returning * into s;
    if b.change is not null then update engine.billing set next_plan_id = null, next_add_ons = null where subscription_id = s.subscription_id; end if;
  end if;
  v_actor := coalesce(auth.uid(), s.created_by);
  insert into engine.commercial_event (business_id, installation_id, subscription_id, actor, action, detail) values (case when s.subject_type <> 'participant' then coalesce(s.business_id, (select business_id from engine.marketplace where installation_id = s.installation_id)) end, s.installation_id, s.subscription_id, v_actor, 'licence.bill_paid', jsonb_build_object('bill', b.number, 'automatic', auth.uid() is null));
  if s.subject_type = 'marketplace' then perform engine.require_no_conflict((select business_id from engine.marketplace where installation_id = s.installation_id), s.installation_id); end if;
  return s;
end $$;

-- ---------------------------------------------------------------- the side that sells licences

create function public.voiceup_engine_billing_issuer(p_issuer_type text, p_issuer_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare i engine.bill_issuer; v_bad text;
begin
  if auth.uid() is null or not engine.can_issue(auth.uid(), p_issuer_type, p_issuer_id) then perform engine.fail('404', 'issuer_not_found'); end if;
  if p_input is not null then
    perform engine.only_keys(p_input, array['name', 'address', 'taxId', 'howToPay', 'taxBps', 'prefix', 'daysBefore', 'automatic', 'addOns']);
    select string_agg(k, ',') into v_bad from jsonb_each(coalesce(p_input -> 'addOns', '{}')) e(k, v) where k <> all(array['marketplaces', 'admins', 'sellers', 'providers', 'listings']) or jsonb_typeof(v) <> 'number' or v::text !~ '^[0-9]{1,12}$'; if v_bad is not null then perform engine.fail('400', 'invalid_billing', v_bad); end if;
    begin
      update engine.bill_issuer set name = btrim(p_input ->> 'name'), address = btrim(coalesce(p_input ->> 'address', '')), tax_id = btrim(coalesce(p_input ->> 'taxId', '')), how_to_pay = btrim(coalesce(p_input ->> 'howToPay', '')), tax_bps = coalesce((p_input ->> 'taxBps')::integer, 0), prefix = coalesce(p_input ->> 'prefix', 'B-'), days_before = coalesce((p_input ->> 'daysBefore')::integer, 7), automatic = coalesce((p_input ->> 'automatic')::boolean, true), add_ons = coalesce(p_input -> 'addOns', '{}') where issuer_type = p_issuer_type and issuer_id is not distinct from p_issuer_id;
      if not found then insert into engine.bill_issuer (issuer_type, issuer_id, name, address, tax_id, how_to_pay, tax_bps, prefix, days_before, automatic, add_ons) values (p_issuer_type, p_issuer_id, btrim(p_input ->> 'name'), btrim(coalesce(p_input ->> 'address', '')), btrim(coalesce(p_input ->> 'taxId', '')), btrim(coalesce(p_input ->> 'howToPay', '')), coalesce((p_input ->> 'taxBps')::integer, 0), coalesce(p_input ->> 'prefix', 'B-'), coalesce((p_input ->> 'daysBefore')::integer, 7), coalesce((p_input ->> 'automatic')::boolean, true), coalesce(p_input -> 'addOns', '{}')); end if;
    exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_billing'); end;
  end if;
  i := engine.issuer_row(p_issuer_type, p_issuer_id);
  return jsonb_build_object('issuer', case when i.name is not null then engine.camel(to_jsonb(i) - 'issuer_type' - 'issuer_id' - 'next_number' - 'add_ons') || jsonb_build_object('addOns', i.add_ons) end,
    'totals', coalesce((select jsonb_agg(jsonb_build_object('currency', q.currency, 'dueMinor', q.due, 'lateMinor', q.late, 'paidMinor', q.paid)) from (select currency, coalesce(sum(total_minor) filter (where status = 'due'), 0) due, coalesce(sum(total_minor) filter (where status = 'due' and due_on < current_date), 0) late, coalesce(sum(total_minor) filter (where status = 'paid' and closed_at > now() - interval '30 days'), 0) paid from engine.bill where issuer_type = p_issuer_type and issuer_id is not distinct from p_issuer_id group by currency) q), '[]'),
    'bills', coalesce((select jsonb_agg(engine.bill_json(b) order by b.status <> 'due', b.issued_at desc) from (select * from engine.bill where issuer_type = p_issuer_type and issuer_id is not distinct from p_issuer_id order by status <> 'due', issued_at desc limit 200) b), '[]'),
    'openPlans', coalesce((select jsonb_agg(o.plan_id) from engine.open_plan o join engine.commercial_plan p using (plan_id) where p.issuer_type = p_issuer_type and p.issuer_id is not distinct from p_issuer_id), '[]'),
    'vouchers', coalesce((select jsonb_agg(jsonb_build_object('voucherId', v.voucher_id, 'code', v.code, 'offBps', v.off_bps, 'offMinor', v.off_minor, 'bills', v.bills, 'mostUses', v.most_uses, 'used', (select count(*) from engine.voucher_use u where u.voucher_id = v.voucher_id), 'endsOn', v.ends_on, 'active', v.active) order by v.created_at desc) from engine.voucher v where v.issuer_type = p_issuer_type and v.issuer_id is not distinct from p_issuer_id), '[]'));
end $$;
create function public.voiceup_engine_billing_voucher(p_issuer_type text, p_issuer_id uuid, p_voucher_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v engine.voucher;
begin
  if auth.uid() is null or not engine.can_issue(auth.uid(), p_issuer_type, p_issuer_id) then perform engine.fail('404', 'issuer_not_found'); end if;
  if p_voucher_id is not null then
    update engine.voucher set active = coalesce((p_input ->> 'active')::boolean, false) where voucher_id = p_voucher_id and issuer_type = p_issuer_type and issuer_id is not distinct from p_issuer_id returning * into v; if not found then perform engine.fail('404', 'voucher_not_found'); end if;
  else
    perform engine.only_keys(p_input, array['code', 'offBps', 'offMinor', 'bills', 'mostUses', 'endsOn']);
    begin insert into engine.voucher (issuer_type, issuer_id, code, off_bps, off_minor, bills, most_uses, ends_on) values (p_issuer_type, p_issuer_id, upper(btrim(p_input ->> 'code')), (p_input ->> 'offBps')::integer, (p_input ->> 'offMinor')::bigint, (p_input ->> 'bills')::integer, (p_input ->> 'mostUses')::integer, (p_input ->> 'endsOn')::date) returning * into v;
    exception when unique_violation then perform engine.fail('409', 'code_taken'); when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_voucher'); end;
  end if;
  return jsonb_build_object('voucherId', v.voucher_id, 'code', v.code, 'active', v.active);
end $$;
create function public.voiceup_engine_billing_open_plan(p_plan_id uuid, p_open boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.commercial_plan;
begin
  select * into p from engine.commercial_plan where plan_id = p_plan_id; if not found or auth.uid() is null or not engine.can_issue(auth.uid(), p.issuer_type, p.issuer_id) then perform engine.fail('404', 'plan_not_found'); end if;
  if p_open then insert into engine.open_plan (plan_id) values (p_plan_id) on conflict do nothing; else delete from engine.open_plan where plan_id = p_plan_id; end if; return jsonb_build_object('open', coalesce(p_open, false));
end $$;
create function public.voiceup_engine_billing_settle(p_bill_id uuid, p_paid boolean, p_note text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare b engine.bill; s engine.commercial_subscription;
begin
  select * into b from engine.bill where bill_id = p_bill_id; if not found or auth.uid() is null or not engine.can_issue(auth.uid(), b.issuer_type, b.issuer_id) then perform engine.fail('404', 'bill_not_found'); end if;
  select * into s from engine.commercial_subscription where subscription_id = b.subscription_id; perform engine.business_lock(coalesce(s.business_id, (select business_id from engine.marketplace where installation_id = s.installation_id)));
  select * into b from engine.bill where bill_id = p_bill_id for update;
  if b.status = 'paid' and p_paid then return jsonb_build_object('status', 'paid', 'replayed', true); end if; if b.status <> 'due' then perform engine.fail('422', 'bill_closed'); end if;
  if char_length(coalesce(p_note, '')) > 200 or (not p_paid and btrim(coalesce(p_note, '')) = '') then perform engine.fail('400', 'reason_required'); end if;
  if p_paid then
    if s.status = 'cancelled' then perform engine.fail('422', 'licence_cancelled'); end if;
    s := engine.close_bill(b, p_note); perform engine.tell_payer(s, 'bill_paid', b);
  else
    -- What the bill had used up comes back.
    update engine.billing set credit_minor = credit_minor + b.credit_minor, voucher_left = voucher_left + case when b.voucher_id is not null and voucher_id = b.voucher_id then 1 else 0 end where subscription_id = b.subscription_id;
    update engine.bill set status = 'withdrawn', closed_at = now(), note = btrim(p_note) where bill_id = p_bill_id; perform engine.tell_payer(s, 'bill_withdrawn', b);
  end if;
  return jsonb_build_object('status', case when p_paid then 'paid' else 'withdrawn' end, 'licence', engine.subscription_json(s));
end $$;

-- ---------------------------------------------------------------- the side that pays

create function engine.my_agreement(p_subscription uuid, p_issuer_too boolean) returns engine.commercial_subscription language plpgsql set search_path = pg_catalog, engine as $$
declare s engine.commercial_subscription; p engine.commercial_plan;
begin
  select * into s from engine.commercial_subscription where subscription_id = p_subscription; if found then select * into p from engine.commercial_plan where plan_id = s.plan_id; end if;
  if s.subscription_id is null or not (engine.pays_for(s) or (p_issuer_too and auth.uid() is not null and engine.can_issue(auth.uid(), p.issuer_type, p.issuer_id))) then perform engine.fail('404', 'agreement_not_found'); end if;
  perform engine.business_lock(coalesce(s.business_id, (select business_id from engine.marketplace where installation_id = s.installation_id)));
  select * into s from engine.commercial_subscription where subscription_id = p_subscription for update; return s;
end $$;
create function public.voiceup_engine_billing_mine(p_business_id uuid, p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(engine.subscription_json(s) || jsonb_build_object('subject', s.subject_type, 'creditMinor', coalesce(g.credit_minor, 0), 'ends', coalesce(g.ends, false), 'voucher', case when g.voucher_left > 0 then jsonb_build_object('code', v.code, 'left', g.voucher_left) end, 'nextPlan', (select engine.plan_json(n) from engine.commercial_plan n where n.plan_id = g.next_plan_id), 'nextAddOns', g.next_add_ons, 'extras', coalesce(i.add_ons, '{}'),
      'plans', coalesce((select jsonb_agg(engine.plan_json(o) order by o.price_minor) from engine.commercial_plan o where o.issuer_type = p.issuer_type and o.issuer_id is not distinct from p.issuer_id and o.status = 'active' and (o.self_serve or exists (select 1 from engine.open_plan q where q.plan_id = o.plan_id)) and o.plan_id <> p.plan_id), '[]'),
      'bills', coalesce((select jsonb_agg(engine.bill_json(b) order by b.issued_at desc) from engine.bill b where b.subscription_id = s.subscription_id), '[]')) order by s.created_at desc), '[]')
  from engine.commercial_subscription s join engine.commercial_plan p using (plan_id) left join engine.billing g using (subscription_id) left join engine.voucher v on v.voucher_id = g.voucher_id left join engine.bill_issuer i on i.issuer_type = p.issuer_type and i.issuer_id is not distinct from p.issuer_id
  where s.status <> 'cancelled' and engine.pays_for(s) and (s.business_id = p_business_id and s.subject_type = 'saas_business' or s.installation_id = p_installation_id)
$$;
-- What a change would cost today. The unused part of the current period is counted by time, for the old terms and for the new ones.
create function engine.change_quote(s engine.commercial_subscription, p_plan uuid, p_add_ons jsonb) returns jsonb language plpgsql stable set search_path = pg_catalog, engine as $$
declare p engine.commercial_plan; n engine.commercial_plan; i engine.bill_issuer; v_part numeric; v_price bigint; v_old jsonb; v_new jsonb; v_a bigint; v_b bigint; v_bad text; v_used jsonb;
begin
  select * into p from engine.commercial_plan where plan_id = s.plan_id; select * into n from engine.commercial_plan where plan_id = p_plan and issuer_type = p.issuer_type and issuer_id is not distinct from p.issuer_id and (status = 'active' or plan_id = p.plan_id);
  if n.plan_id is null then perform engine.fail('404', 'plan_not_found'); end if; if n.currency <> p.currency then perform engine.fail('422', 'currency_differs'); end if;
  i := engine.issuer_row(p.issuer_type, p.issuer_id); if i.name is null then perform engine.fail('422', 'billing_not_set_up'); end if;
  if jsonb_typeof(p_add_ons) is distinct from 'object' then perform engine.fail('400', 'invalid_add_ons'); end if;
  select string_agg(k, ',') into v_bad from jsonb_each(p_add_ons) e(k, v) where k <> all(array['marketplaces', 'admins', 'sellers', 'providers', 'listings']) or jsonb_typeof(v) <> 'number' or v::text !~ '^[0-9]{1,9}$' or (v::text::bigint > coalesce((s.add_ons ->> k)::bigint, 0) and not i.add_ons ? k); if v_bad is not null then perform engine.fail('400', 'invalid_add_ons', v_bad); end if;
  -- Nobody moves by themselves to terms that no longer fit what they already use.
  v_used := case s.subject_type when 'marketplace' then engine.marketplace_usage(s.installation_id) when 'saas_business' then jsonb_build_object('marketplaces', (select count(*) from engine.commercial_subscription o join engine.marketplace m using (installation_id) where m.business_id = s.business_id and o.subject_type = 'marketplace' and engine.subscription_live(o))) else '{}' end;
  select string_agg(u.key, ',') into v_bad from jsonb_each(v_used) u where not (n.limits ? u.key and n.limits -> u.key = 'null') and u.value::text::bigint > coalesce((n.limits ->> u.key)::bigint, 0) + coalesce((p_add_ons ->> u.key)::bigint, 0);
  if n.plan_id <> p.plan_id and not n.exclusive_allowed and exists (select 1 from engine.licence_grant g where g.installation_id = s.installation_id and g.membership_id is null and s.subject_type = 'marketplace' and g.status = 'active' and g.exclusive) then perform engine.fail('422', 'plan_does_not_allow_exclusive'); end if;
  v_price := case when n.plan_id = p.plan_id then s.agreed_price_minor else n.price_minor end; v_old := engine.period_lines(p, s.agreed_price_minor, s.add_ons, i); v_new := engine.period_lines(n, v_price, p_add_ons, i);
  v_part := case when engine.subscription_state(s) not in ('active') or s.period_end is null then 0 else greatest(extract(epoch from s.period_end - now()), 0) / greatest(extract(epoch from s.period_end - s.period_start), 1) end;
  v_a := round(engine.lines_sum(v_old) * v_part)::bigint; v_b := round(engine.lines_sum(v_new) * v_part)::bigint;
  return jsonb_build_object('planId', n.plan_id, 'name', n.name, 'addOns', p_add_ons, 'priceMinor', v_price, 'currency', n.currency, 'unusedMinor', v_a, 'neededMinor', v_b, 'nowMinor', v_b - v_a, 'taxBps', i.tax_bps, 'periodMinor', engine.lines_sum(v_new), 'tooSmall', v_bad, 'sameInterval', n.billing_interval = p.billing_interval, 'selfServe', n.self_serve or n.plan_id = p.plan_id or exists (select 1 from engine.open_plan where plan_id = n.plan_id));
end $$;
create function public.voiceup_engine_billing_quote(p_subscription_id uuid, p_plan_id uuid, p_add_ons jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$ begin return engine.change_quote(engine.my_agreement(p_subscription_id, true), p_plan_id, p_add_ons); end $$;
create function public.voiceup_engine_billing_change(p_subscription_id uuid, p_plan_id uuid, p_add_ons jsonb, p_when text, p_seen_minor bigint, p_expected_version integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.commercial_subscription := engine.my_agreement(p_subscription_id, true); q jsonb; p engine.commercial_plan; b engine.bill; v_now bigint; v_issuer boolean;
begin
  if s.version is distinct from p_expected_version then perform engine.fail('409', 'licence_version_conflict', s.version::text); end if;
  q := engine.change_quote(s, p_plan_id, p_add_ons); v_now := (q ->> 'nowMinor')::bigint; select * into p from engine.commercial_plan where plan_id = s.plan_id; v_issuer := engine.can_issue(auth.uid(), p.issuer_type, p.issuer_id);
  if q ->> 'tooSmall' is not null then perform engine.fail('422', 'usage_above_plan', q ->> 'tooSmall'); end if; if not v_issuer and not (q ->> 'selfServe')::boolean then perform engine.fail('404', 'plan_not_found'); end if;
  insert into engine.billing (subscription_id) values (s.subscription_id) on conflict do nothing;
  if exists (select 1 from engine.bill where subscription_id = s.subscription_id and kind = 'change' and status = 'due') then perform engine.fail('422', 'change_waiting'); end if;
  if p_when = 'end' then
    if exists (select 1 from engine.bill where subscription_id = s.subscription_id and kind = 'period' and status = 'due') then perform engine.fail('422', 'bill_waiting'); end if;
    update engine.billing set next_plan_id = p_plan_id, next_add_ons = p_add_ons, ends = false where subscription_id = s.subscription_id; perform engine.log_commerce(case when s.subject_type <> 'participant' then s.business_id end, s.installation_id, s.subscription_id, 'licence.change_planned', q); return jsonb_build_object('when', 'end');
  end if;
  if p_when is distinct from 'now' then perform engine.fail('400', 'invalid_change'); end if; if not (q ->> 'sameInterval')::boolean then perform engine.fail('422', 'interval_differs'); end if; if engine.subscription_state(s) not in ('trial', 'active', 'pending') then perform engine.fail('422', 'licence_not_active'); end if;
  -- The price moves a little every second; a difference of more than one part in a hundred is a different answer.
  if p_seen_minor is null or abs(p_seen_minor - v_now) > greatest(100, abs(v_now) / 100) then perform engine.fail('409', 'price_changed', v_now::text); end if;
  if v_now > 0 then
    b := engine.make_bill(s, engine.issuer_row(p.issuer_type, p.issuer_id), 'change', now(), s.period_end, jsonb_build_array(jsonb_build_object('what', 'needed', 'name', q ->> 'name', 'quantity', 1, 'amountMinor', (q ->> 'neededMinor')::bigint), jsonb_build_object('what', 'unused', 'name', p.name, 'quantity', 1, 'amountMinor', -(q ->> 'unusedMinor')::bigint)), current_date + 7, jsonb_build_object('planId', p_plan_id, 'priceMinor', q -> 'priceMinor', 'addOns', p_add_ons), p.currency);
    perform engine.log_commerce(case when s.subject_type <> 'participant' then s.business_id end, s.installation_id, s.subscription_id, 'licence.change_billed', jsonb_build_object('bill', b.number));
    if b.total_minor = 0 then perform engine.close_bill(b, 'Covered by credit'); return jsonb_build_object('when', 'now'); end if;
    return jsonb_build_object('when', 'paid', 'bill', engine.bill_json(b));
  end if;
  update engine.commercial_subscription set plan_id = p_plan_id, agreed_price_minor = (q ->> 'priceMinor')::bigint, add_ons = p_add_ons, version = version + 1 where subscription_id = s.subscription_id;
  update engine.billing set credit_minor = credit_minor - v_now where subscription_id = s.subscription_id; perform engine.log_commerce(case when s.subject_type <> 'participant' then s.business_id end, s.installation_id, s.subscription_id, 'licence.changed', q);
  return jsonb_build_object('when', 'now', 'creditMinor', -v_now);
end $$;
create function public.voiceup_engine_billing_choose(p_subscription_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.commercial_subscription := engine.my_agreement(p_subscription_id, false); p engine.commercial_plan; v engine.voucher; g engine.billing;
begin
  perform engine.only_keys(p_input, array['ends', 'voucher', 'forgetChange']); select * into p from engine.commercial_plan where plan_id = s.plan_id; insert into engine.billing (subscription_id) values (s.subscription_id) on conflict do nothing;
  if p_input ? 'voucher' then
    select * into v from engine.voucher where issuer_type = p.issuer_type and issuer_id is not distinct from p.issuer_id and code = upper(btrim(p_input ->> 'voucher')) and active and (ends_on is null or ends_on >= current_date) for update;
    if not found or (select count(*) from engine.voucher_use where voucher_id = v.voucher_id) >= v.most_uses then perform engine.fail('422', 'voucher_not_valid'); end if;
    if exists (select 1 from engine.voucher_use where voucher_id = v.voucher_id and subscription_id = s.subscription_id) or exists (select 1 from engine.billing where subscription_id = s.subscription_id and voucher_left > 0) then perform engine.fail('422', 'voucher_used'); end if;
    insert into engine.voucher_use (voucher_id, subscription_id) values (v.voucher_id, s.subscription_id); update engine.billing set voucher_id = v.voucher_id, voucher_left = v.bills where subscription_id = s.subscription_id;
  end if;
  if p_input ? 'ends' then update engine.billing set ends = (p_input ->> 'ends')::boolean where subscription_id = s.subscription_id; perform engine.log_commerce(case when s.subject_type <> 'participant' then s.business_id end, s.installation_id, s.subscription_id, 'licence.end_planned', p_input - 'voucher'); end if;
  if p_input -> 'forgetChange' = 'true' then update engine.billing set next_plan_id = null, next_add_ons = null where subscription_id = s.subscription_id; end if;
  select * into g from engine.billing where subscription_id = s.subscription_id; return jsonb_build_object('ends', g.ends, 'voucherLeft', g.voucher_left);
end $$;

-- Once a day or more often: next bills, reminders, and licences that were not to go on.
create function public.voiceup_engine_billing_tick(p_limit integer default 200) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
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
      b := engine.make_bill(s, i, 'period', s.period_end, s.period_end + case p.billing_interval when 'year' then interval '1 year' else interval '1 month' end, engine.period_lines(p, v_price, coalesce(g.next_add_ons, s.add_ons), i), s.period_end::date, v_change, p.currency);
      if b.total_minor = 0 then perform engine.close_bill(b, 'Nothing to pay'); n_free := n_free + 1; else n_made := n_made + 1; perform engine.tell_payer(s, 'bill_new', b); end if;
    exception when others then n_failed := n_failed + 1; end;
  end loop;
  for r in select k.*, case when k.due_on < current_date then 'late' else 'today' end kind_of from engine.bill k where k.status = 'due' and k.due_on <= current_date and not exists (select 1 from engine.bill_reminder m where m.bill_id = k.bill_id and m.kind = case when k.due_on < current_date then 'late' else 'today' end) order by k.due_on limit v_most loop
    insert into engine.bill_reminder (bill_id, kind) values (r.bill_id, r.kind_of) on conflict do nothing;
    if found then select * into s from engine.commercial_subscription where subscription_id = r.subscription_id; select * into b from engine.bill where bill_id = r.bill_id; perform engine.tell_payer(s, 'bill_' || r.kind_of, b); n_told := n_told + 1; end if;
  end loop;
  return jsonb_build_object('billed', n_made, 'free', n_free, 'ended', n_ended, 'reminded', n_told, 'failed', n_failed);
end $$;
do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname like 'voiceup\_engine\_billing\_%') or (n.nspname = 'engine' and p.proname in ('bill_guard', 'bill_json', 'pays_for', 'payer_name', 'issuer_row', 'period_lines', 'lines_sum', 'make_bill', 'tell_payer', 'close_bill', 'my_agreement', 'change_quote')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then r := case when f.proname = 'voiceup_engine_billing_tick' then 'service_role' else 'authenticated' end;
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end if;
  end loop;
end $$;
commit;
