-- Reverses 20261224185000_engine_partners_and_rollout (Development only). Refuses while records it introduced exist.
begin;
do $$ begin if exists (select 1 from engine.trade_partner) or exists (select 1 from engine.partner_lead) or exists (select 1 from engine.partner_share) or exists (select 1 from engine.plan_usage) or exists (select 1 from engine.usage_mark) or exists (select 1 from engine.release_hold) or exists (select 1 from engine.engine_switch) then raise exception 'Records of engine_partners_and_rollout exist; rollback refused.'; end if; end $$;
drop trigger bill_partner_share on engine.bill;
drop trigger bill_usage_back on engine.bill;
create or replace function public.voiceup_engine_market_ai(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare s engine.ai_setting;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into s from engine.ai_setting where installation_id = p_installation_id;
  return jsonb_build_object('tasks', coalesce((select jsonb_agg(x order by x) from unnest(s.tasks) x where engine.ai_task_for(p_installation_id, x)), '[]'), 'personDay', s.person_day, 'mine', (select count(*) from engine.ai_run where installation_id = p_installation_id and account_id = engine.actor_account(auth.uid()) and at > now() - interval '1 day'),
    'setting', case when engine.is_operator(p_installation_id) then jsonb_build_object('tasks', coalesce(to_jsonb(s.tasks), '[]'), 'monthMinor', coalesce(s.month_minor, 0), 'personDay', coalesce(s.person_day, 20), 'revision', s.revision, 'spentMinor', engine.ai_spent(p_installation_id),
      'uses', coalesce((select jsonb_agg(jsonb_build_object('task', task, 'n', n, 'failed', failed, 'costMinor', cost, 'practice', practice) order by task) from (select task, count(*) n, count(*) filter (where status = 'failed') failed, coalesce(sum(cost_minor), 0) cost, count(*) filter (where simulated) practice from engine.ai_run where installation_id = p_installation_id and at >= date_trunc('month', now()) group by task) x), '[]')) end);
end $$;
create or replace function public.voiceup_engine_market_ai_begin(p_installation_id uuid, p_task text, p_provider text, p_simulated boolean, p_estimate_minor bigint, p_request_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.ai_setting; v uuid := engine.actor_account(auth.uid()); r uuid;
begin
  if v is null then perform engine.fail('401', 'authentication_required'); end if;
  perform pg_advisory_xact_lock(hashtextextended('ai:' || p_installation_id, 0)); select * into s from engine.ai_setting where installation_id = p_installation_id;
  if s.revision is null or not p_task = any(s.tasks) then perform engine.fail('422', 'ai_off'); end if;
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
  if k is not null then
    insert into engine.message_out (installation_id, account_id, channel, kind, notice_kind, title, subject_id, next_at)
    select new.installation_id, new.account_id, c.channel, k, new.kind, new.title, new.subject_id, engine.after_quiet(now(), s.quiet_from, s.quiet_to) from engine.message_choice c join engine.message_setting s using (installation_id)
    where c.installation_id = new.installation_id and c.account_id = new.account_id and c.status = 'confirmed' and c.channel = any(s.channels) and k = any(s.kinds) and k = any(c.kinds)
      and (select count(*) from engine.message_out o where o.installation_id = c.installation_id and o.account_id = c.account_id and o.channel = c.channel and o.kind <> 'code' and o.created_at > now() - interval '1 day') < s.day_most;
  end if; return null;
end $$;
create or replace function public.voiceup_engine_market_counter_sell(p_installation_id uuid, p_input jsonb, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.my_selling_membership(p_installation_id, 'product'); s engine.counter_sale; x jsonb; l engine.listing; w engine.listing_variant; k engine.stock_control; b engine.stock_lot; v_q integer; v_need integer; v_take integer; v_price bigint; v_total bigint := 0; v_currency text; v_items jsonb := '[]'; v_lots jsonb; v_id uuid := gen_random_uuid(); n integer;
begin
  perform engine.require_trading(p_installation_id, 'listings'); if v is null then perform engine.fail('403', 'selling_role_required'); end if; if not (engine.helper_may(v, 'orders') or engine.helper_may(v, 'money')) then perform engine.fail('403', 'not_your_duty', 'orders'); end if;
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
  if v is null or engine.member_account(v) is distinct from engine.actor_account(auth.uid()) then perform engine.fail('403', 'owner_only'); end if; select array_agg(distinct x) into d from unnest(p_duties) x;
  if lower(btrim(coalesce(p_email, ''))) = engine.my_verified_email() then perform engine.fail('422', 'that_is_you'); end if; if p_helper_id is null and (select count(*) from engine.seller_helper where membership_id = v and status in ('invited', 'active')) >= 30 then perform engine.fail('429', 'too_many_people'); end if;
  begin
    if p_helper_id is null then insert into engine.seller_helper (membership_id, email, duties) values (v, lower(btrim(coalesce(p_email, ''))), d) returning * into h;
    else select * into h from engine.seller_helper where helper_id = p_helper_id and membership_id = v and status in ('invited', 'active') for update; if h.helper_id is null then perform engine.fail('404', 'person_not_found'); end if; if h.revision is distinct from p_expected_revision then perform engine.fail('409', 'person_revision_conflict', h.revision::text); end if; update engine.seller_helper set duties = d, revision = revision + 1 where helper_id = p_helper_id returning * into h; end if;
  exception when unique_violation then perform engine.fail('409', 'person_there_already'); when check_violation or not_null_violation then perform engine.fail('400', 'invalid_person'); end;
  perform engine.log_trade(p_installation_id, 'profile', v, 'helper_saved', jsonb_build_object('helperId', h.helper_id, 'duties', d)); return jsonb_build_object('helperId', h.helper_id, 'revision', h.revision);
end $$;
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
    if i.active_version <> b.release_version or i.release_class <> 'preview' then v_skipped := v_skipped + 1; continue; end if;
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
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_switches', 'voiceup_engine_partners', 'voiceup_engine_partner_save', 'voiceup_engine_partner_home', 'voiceup_engine_partner_answer', 'voiceup_engine_partner_lead', 'voiceup_engine_partner_lead_step', 'voiceup_engine_partner_paid', 'voiceup_engine_billing_usage', 'voiceup_engine_saas_releases', 'voiceup_engine_saas_place_release', 'voiceup_engine_saas_hold_release', 'voiceup_engine_saas_clone', 'voiceup_engine_saas_outlook']::text[])) or (n.nspname = 'engine' and p.proname = any(array['part_works', 'part_works_in', 'partner_side', 'partner_totals', 'lead_json', 'partner_earns', 'used', 'usage_lines', 'usage_back']::text[])) loop execute 'drop function ' || f.sig || ' cascade'; end loop;
end $$;
drop table engine.engine_switch, engine.release_hold, engine.usage_mark, engine.plan_usage, engine.partner_share, engine.partner_lead, engine.trade_partner;
commit;
