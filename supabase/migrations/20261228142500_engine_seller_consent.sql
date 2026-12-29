-- Commercial terms for a seller count only after that seller has accepted them.
-- Until now the owner of a marketplace gave a seller a plan, or changed one, and it counted at once.
--   * Giving or changing a plan, extra capacity, and renewing an agreement that has run out make an offer. The offer holds the plan with its
--     version, the price, the percentage, the length, the conditions and the rights, word for word, and cannot be edited: another offer replaces it.
--   * The seller, and nobody else, accepts or declines. Until then everything stays: the running agreement, or selling without a plan.
--   * An acceptance keeps who, when, which version of which plan, and what applied before. The record cannot be changed or deleted.
--   * What a seller chooses alone from the open plans is written down in the same way.
--   * The database refuses a new plan, price or extra capacity of a seller without an acceptance, whichever way it comes.
-- Not touched: agreements that run now, orders and the percentage each order was made with, plans, rights and goods. A renewal in time on the
-- same terms, a pause, and the end of an agreement work as before. Nothing is written when this is installed.
-- After a rollback the acceptances are still there; a second installation goes on with them.
begin;

create table if not exists engine.seller_offer (
  offer_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  membership_id uuid not null,
  kind text not null check (kind in ('start', 'change', 'renew')),
  plan_id uuid not null references engine.commercial_plan(plan_id) on delete restrict,
  plan_revision integer not null check (plan_revision > 0),
  price_minor bigint not null check (price_minor >= 0),
  add_ons jsonb not null default '{}' check (jsonb_typeof(add_ons) = 'object'),
  start text not null check (start in ('active', 'trial', 'pending')),
  periods integer not null default 1 check (periods between 1 and 36),
  -- What the seller may sell and where; null leaves the present rights.
  rights jsonb check (jsonb_typeof(rights) = 'array'),
  note text not null default '' check (char_length(note) <= 500),
  -- Exactly what the seller is shown, and what applied when it was offered.
  terms jsonb not null check (jsonb_typeof(terms) = 'object'),
  before jsonb not null check (jsonb_typeof(before) = 'object'),
  subscription_id uuid references engine.commercial_subscription(subscription_id) on delete restrict,
  offered_by uuid not null, offered_at timestamptz not null default now(), expires_at timestamptz not null,
  by_seller boolean not null default false,
  status text not null default 'open' check (status in ('open', 'accepted', 'declined', 'withdrawn')),
  answered_by uuid, answered_account uuid, answered_at timestamptz, reason text not null default '' check (char_length(reason) <= 500),
  foreign key (installation_id, membership_id) references engine.membership(installation_id, membership_id) on delete restrict,
  check ((status = 'open') = (answered_at is null)), check (expires_at > offered_at),
  check (status <> 'accepted' or (answered_by is not null and answered_account is not null and subscription_id is not null)),
  check (kind = 'start' or subscription_id is not null)
);
create unique index if not exists seller_offer_open_idx on engine.seller_offer (membership_id) where status = 'open';
create index if not exists seller_offer_membership_idx on engine.seller_offer (membership_id, offered_at desc);
create index if not exists seller_offer_installation_idx on engine.seller_offer (installation_id, offered_at desc);
alter table engine.seller_offer enable row level security;

create or replace function engine.guard_offer() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if tg_op = 'DELETE' or old.status <> 'open' or new.status = 'open'
    or to_jsonb(new) - array['status', 'answered_by', 'answered_account', 'answered_at', 'reason', 'subscription_id'] is distinct from to_jsonb(old) - array['status', 'answered_by', 'answered_account', 'answered_at', 'reason', 'subscription_id']
    or (old.subscription_id is not null and new.subscription_id is distinct from old.subscription_id) then perform engine.fail('409', 'offer_is_final'); end if;
  return new;
end $$;
create or replace trigger seller_offer_guard before update or delete on engine.seller_offer for each row execute function engine.guard_offer();

create function engine.plan_step(p engine.commercial_plan) returns interval language sql immutable set search_path = pg_catalog, engine as $$
  select case p.billing_interval when 'month' then interval '1 month' when 'year' then interval '1 year' end
$$;
-- What applies to a seller now, for the offer and for the record of the acceptance.
create function engine.terms_now(p_installation uuid, p_membership uuid) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('licence', (select engine.subscription_json(s) from engine.commercial_subscription s where s.membership_id = p_membership and s.subject_type = 'participant' and s.status <> 'cancelled'),
    'withoutPlan', not exists (select 1 from engine.commercial_subscription s where s.membership_id = p_membership and s.status <> 'cancelled') and (not engine.sells_plans(p_installation) or engine.has_earlier_terms(p_membership)))
$$;
create function engine.offer_json(o engine.seller_offer) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('offerId', o.offer_id, 'membershipId', o.membership_id, 'kind', o.kind, 'planId', o.plan_id, 'revision', o.plan_revision, 'terms', o.terms, 'before', o.before, 'rights', o.rights, 'note', o.note,
    'offeredAt', o.offered_at, 'expiresAt', o.expires_at, 'bySeller', o.by_seller, 'answeredAt', o.answered_at, 'reason', o.reason, 'subscriptionId', o.subscription_id,
    'state', case when o.status = 'open' and o.expires_at <= now() then 'expired' when o.status = 'open' and o.kind <> 'renew' and exists (select 1 from engine.commercial_plan p where p.plan_id = o.plan_id and p.status <> 'active')
      and not exists (select 1 from engine.commercial_subscription s where s.subscription_id = o.subscription_id and s.plan_id = o.plan_id) then 'outdated' else o.status end)
$$;
create function engine.seller_name(p_membership uuid) returns text language sql stable set search_path = pg_catalog, engine as $$
  select coalesce((select display_name from engine.participant_profile where membership_id = p_membership), 'Participant')
$$;
-- Only the person the membership belongs to. Helpers of a shop cannot bind it.
create function engine.answers_for(p_membership uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select auth.uid() is not null and exists (select 1 from engine.membership where membership_id = p_membership and status = 'active' and account_id = engine.actor_account(auth.uid()))
$$;

create function engine.make_offer(p_installation uuid, p_membership uuid, p_kind text, p engine.commercial_plan, p_price bigint, p_add_ons jsonb, p_start text, p_periods integer, p_rights jsonb, p_note text, p_days integer, p_subscription uuid, p_by uuid)
returns engine.seller_offer language plpgsql set search_path = pg_catalog, engine as $$
declare o engine.seller_offer; v_bad text; v_account uuid; v_name text; v_free timestamptz;
begin
  if p_kind = 'start' and p_start not in ('pending', 'trial', 'active') then perform engine.fail('400', 'invalid_start'); end if;
  if p_kind = 'start' and p_start = 'trial' and p.trial_days = 0 then perform engine.fail('422', 'plan_has_no_trial'); end if;
  if p_days is null or p_days not between 1 and 90 then perform engine.fail('400', 'invalid_offer_days'); end if;
  if char_length(btrim(coalesce(p_note, ''))) > 500 then perform engine.fail('400', 'invalid_note'); end if;
  if p_kind = 'start' or p_rights is not null then
    -- The same checks as at the acceptance, without keeping anything.
    begin
      perform engine.apply_grants((select business_id from engine.marketplace where installation_id = p_installation), p_installation, p_membership, p_rights, false); raise exception using errcode = 'VU001';
    exception when sqlstate 'VU001' then null; end;
  end if;
  if jsonb_typeof(p_add_ons) is distinct from 'object' then perform engine.fail('400', 'invalid_add_ons'); end if;
  select string_agg(k, ',') into v_bad from jsonb_each(p_add_ons) e(k, v) where k <> 'listings' or jsonb_typeof(v) <> 'number' or v::text !~ '^[0-9]{1,9}$';
  if v_bad is not null then perform engine.fail('400', 'invalid_add_ons', v_bad); end if;
  update engine.seller_offer set status = 'withdrawn', answered_at = now(), answered_by = p_by, reason = 'replaced' where membership_id = p_membership and status = 'open';
  select m.account_id, k.name into v_account, v_name from engine.membership m join engine.marketplace k using (installation_id) where m.membership_id = p_membership;
  insert into engine.seller_offer (installation_id, membership_id, kind, plan_id, plan_revision, price_minor, add_ons, start, periods, rights, note, terms, before, subscription_id, offered_by, expires_at)
  values (p_installation, p_membership, p_kind, p.plan_id, p.revision, p_price, p_add_ons, p_start, p_periods, p_rights, btrim(coalesce(p_note, '')),
    engine.plan_json(p) - array['status', 'features', 'exclusiveAllowed', 'selfServe'] || jsonb_build_object('priceMinor', p_price, 'planPriceMinor', p.price_minor, 'addOns', p_add_ons, 'start', p_start, 'periods', p_periods,
      'extras', (select i.add_ons from engine.bill_issuer i where i.issuer_type = 'marketplace' and i.issuer_id = p_installation), 'taxBps', (select i.tax_bps from engine.bill_issuer i where i.issuer_type = 'marketplace' and i.issuer_id = p_installation), 'commissionBase', 'goods_after_discount_without_delivery'),
    engine.terms_now(p_installation, p_membership), p_subscription, p_by, now() + make_interval(days => p_days)) returning * into o;
  perform engine.tell(v_account, p_installation, 'offer_new', o.offer_id, left(p.name, 160));
  insert into engine.commercial_event (business_id, installation_id, subscription_id, actor, action, detail) values (null, p_installation, p_subscription, p_by, 'participant.offered', jsonb_build_object('offerId', o.offer_id, 'planId', p.plan_id, 'revision', p.revision, 'membershipId', p_membership, 'kind', p_kind));
  return o;
end $$;

-- The owner offers a plan. For a seller who has an agreement it is a change of that agreement.
create function public.voiceup_engine_seller_offer(p_installation_id uuid, p_membership_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.commercial_plan; s engine.commercial_subscription; v_price bigint;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if not engine.can_issue(auth.uid(), 'marketplace', p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  perform engine.only_keys(p_input, array['planId', 'rights', 'start', 'priceMinor', 'note', 'days']);
  if not engine.marketplace_feature(p_installation_id, 'participant-plans') then perform engine.fail('403', 'feature_not_licensed', 'participant-plans'); end if;
  perform engine.business_lock((select business_id from engine.marketplace where installation_id = p_installation_id));
  if not exists (select 1 from engine.membership where installation_id = p_installation_id and membership_id = p_membership_id and status = 'active' and role_key <> 'installation-admin') then perform engine.fail('404', 'membership_not_found'); end if;
  if p_input ? 'priceMinor' and coalesce(p_input ->> 'priceMinor', '') !~ '^[0-9]{1,15}$' then perform engine.fail('400', 'invalid_price'); end if;
  if p_input ? 'days' and coalesce(p_input ->> 'days', '') !~ '^[0-9]{1,3}$' then perform engine.fail('400', 'invalid_offer_days'); end if;
  begin select * into p from engine.commercial_plan where plan_id = (p_input ->> 'planId')::uuid and issuer_type = 'marketplace' and issuer_id = p_installation_id and status = 'active';
  exception when invalid_text_representation then perform engine.fail('400', 'invalid_plan'); end;
  if p.plan_id is null then perform engine.fail('404', 'plan_not_found'); end if;
  select * into s from engine.commercial_subscription where membership_id = p_membership_id and subject_type = 'participant' and status <> 'cancelled';
  v_price := coalesce((p_input ->> 'priceMinor')::bigint, p.price_minor);
  return engine.offer_json(engine.make_offer(p_installation_id, p_membership_id, case when s.subscription_id is null then 'start' else 'change' end, p, v_price, coalesce(s.add_ons, '{}'),
    case when s.subscription_id is null then coalesce(p_input ->> 'start', 'active') else 'active' end, 1, p_input -> 'rights', p_input ->> 'note', coalesce((p_input ->> 'days')::integer, 14), s.subscription_id, auth.uid()));
end $$;

-- The earlier way to give a plan stays, for screens that are still open: it offers.
create or replace function public.voiceup_engine_commercial_subscribe_participant(p_installation_id uuid, p_membership_id uuid, p_plan_id uuid, p_rights jsonb, p_start text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.can_issue(auth.uid(), 'marketplace', p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  if not engine.marketplace_feature(p_installation_id, 'participant-plans') then perform engine.fail('403', 'feature_not_licensed', 'participant-plans'); end if;
  if not exists (select 1 from engine.membership where installation_id = p_installation_id and membership_id = p_membership_id and status = 'active' and role_key <> 'installation-admin') then perform engine.fail('404', 'membership_not_found'); end if;
  if not exists (select 1 from engine.commercial_plan where plan_id = p_plan_id and issuer_type = 'marketplace' and issuer_id = p_installation_id and status = 'active') then perform engine.fail('404', 'plan_not_found'); end if;
  if exists (select 1 from engine.commercial_subscription where installation_id = p_installation_id and membership_id = p_membership_id and status <> 'cancelled') then perform engine.fail('409', 'participant_already_subscribed'); end if;
  return public.voiceup_engine_seller_offer(p_installation_id, p_membership_id, jsonb_build_object('planId', p_plan_id, 'rights', p_rights, 'start', coalesce(p_start, 'active')));
end $$;

create function public.voiceup_engine_seller_answer(p_offer_id uuid, p_accept boolean, p_reason text default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.seller_offer; p engine.commercial_plan; s engine.commercial_subscription; v_business uuid; v_step interval; v_sub uuid; v_admin uuid; v_state text;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into o from engine.seller_offer where offer_id = p_offer_id;
  if not found or not engine.answers_for(o.membership_id) then perform engine.fail('404', 'offer_not_found'); end if;
  if p_accept is null then perform engine.fail('400', 'answer_required'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) > 500 then perform engine.fail('400', 'invalid_note'); end if;
  select business_id into v_business from engine.marketplace where installation_id = o.installation_id; perform engine.business_lock(v_business);
  select * into o from engine.seller_offer where offer_id = p_offer_id for update;
  -- The same answer twice is one answer.
  if o.status = (case when p_accept then 'accepted' else 'declined' end) then return engine.offer_json(o) || jsonb_build_object('replayed', true); end if;
  v_state := engine.offer_json(o) ->> 'state'; if o.status <> 'open' then perform engine.fail('409', 'offer_closed', v_state); end if;
  if not p_accept then
    update engine.seller_offer set status = 'declined', answered_at = now(), answered_by = auth.uid(), answered_account = engine.actor_account(auth.uid()), reason = btrim(coalesce(p_reason, '')) where offer_id = p_offer_id returning * into o;
    perform engine.log_commerce(null, o.installation_id, o.subscription_id, 'participant.offer_declined', jsonb_build_object('offerId', o.offer_id, 'planId', o.plan_id, 'membershipId', o.membership_id));
  else
    if v_state <> 'open' then perform engine.fail('409', 'offer_closed', v_state); end if;
    if not engine.marketplace_live(o.installation_id) then perform engine.fail('403', 'issuer_licence_inactive'); end if;
    if not engine.marketplace_feature(o.installation_id, 'participant-plans') then perform engine.fail('403', 'feature_not_licensed', 'participant-plans'); end if;
    select * into p from engine.commercial_plan where plan_id = o.plan_id; v_step := engine.plan_step(p);
    if o.kind = 'start' then
      if exists (select 1 from engine.commercial_subscription where membership_id = o.membership_id and status <> 'cancelled') then perform engine.fail('409', 'offer_closed', 'outdated'); end if;
      v_sub := engine.start_subscription(p, null, o.installation_id, o.membership_id, o.start, o.price_minor);
      update engine.commercial_subscription set created_by = o.offered_by where subscription_id = v_sub;
    else
      select * into s from engine.commercial_subscription where subscription_id = o.subscription_id for update;
      if s.status = 'cancelled' then perform engine.fail('409', 'offer_closed', 'outdated'); end if;
      v_sub := s.subscription_id; v_state := engine.subscription_state(s);
    end if;
    update engine.seller_offer set status = 'accepted', answered_at = now(), answered_by = auth.uid(), answered_account = engine.actor_account(auth.uid()), subscription_id = v_sub where offer_id = p_offer_id returning * into o;
    if o.kind <> 'start' then
      -- A running period keeps its end; the price counts from the next one. Time starts now where none was running.
      if v_state = 'expired' or (s.period_end is null and v_step is not null and s.status in ('active', 'trial')) then s.period_start := now(); s.period_end := now() + v_step * o.periods; if s.status = 'trial' then s.status := 'active'; end if;
      elsif v_step is null then s.period_end := null; if s.status = 'trial' then s.status := 'active'; end if; end if;
      update engine.commercial_subscription set plan_id = o.plan_id, agreed_price_minor = o.price_minor, add_ons = o.add_ons, status = s.status, period_start = s.period_start, period_end = s.period_end, version = version + 1 where subscription_id = v_sub;
      update engine.billing set next_plan_id = null, next_add_ons = null where subscription_id = v_sub;
    end if;
    if o.rights is not null then
      perform engine.apply_grants(v_business, o.installation_id, o.membership_id, o.rights, false);
      update engine.licence_grant set granted_by = o.offered_by where membership_id = o.membership_id and status = 'active' and granted_at = now();
    end if;
    perform engine.log_commerce(null, o.installation_id, v_sub, 'participant.subscribed', jsonb_build_object('planId', o.plan_id, 'revision', o.plan_revision, 'membershipId', o.membership_id, 'offerId', o.offer_id, 'kind', o.kind, 'acceptedAt', o.answered_at));
  end if;
  for v_admin in select m.account_id from engine.membership m where m.installation_id = o.installation_id and m.role_key = 'installation-admin' and m.status = 'active' loop
    perform engine.tell(v_admin, o.installation_id, case when p_accept then 'offer_accepted' else 'offer_declined' end, o.offer_id, left(engine.seller_name(o.membership_id), 160));
  end loop;
  return engine.offer_json(o) || jsonb_build_object('licence', (select engine.subscription_json(x) from engine.commercial_subscription x where x.subscription_id = v_sub), 'replayed', false);
end $$;

create function public.voiceup_engine_seller_withdraw_offer(p_offer_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare o engine.seller_offer;
begin
  select * into o from engine.seller_offer where offer_id = p_offer_id;
  if not found or auth.uid() is null or not engine.can_issue(auth.uid(), 'marketplace', o.installation_id) then perform engine.fail('404', 'offer_not_found'); end if;
  perform engine.business_lock((select business_id from engine.marketplace where installation_id = o.installation_id));
  select * into o from engine.seller_offer where offer_id = p_offer_id for update; if o.status <> 'open' then perform engine.fail('409', 'offer_closed', o.status); end if;
  update engine.seller_offer set status = 'withdrawn', answered_at = now(), answered_by = auth.uid(), reason = 'withdrawn' where offer_id = p_offer_id returning * into o;
  perform engine.tell((select account_id from engine.membership where membership_id = o.membership_id), o.installation_id, 'offer_withdrawn', o.offer_id, left(o.terms ->> 'name', 160));
  perform engine.log_commerce(null, o.installation_id, o.subscription_id, 'participant.offer_withdrawn', jsonb_build_object('offerId', o.offer_id));
  return engine.offer_json(o);
end $$;

-- The owner sees every offer of the marketplace; a seller only the own ones, with what applies now.
create function public.voiceup_engine_seller_offers(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can_issue(auth.uid(), 'marketplace', p_installation_id);
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(x.j order by x.at desc) from (select o.offered_at at, engine.offer_json(o) || jsonb_build_object('name', engine.seller_name(o.membership_id), 'mine', engine.answers_for(o.membership_id), 'marketplace', m.name, 'now', engine.terms_now(o.installation_id, o.membership_id)) j
    from engine.seller_offer o join engine.marketplace m using (installation_id) where o.installation_id = p_installation_id and (v_admin or engine.answers_for(o.membership_id)) order by o.offered_at desc limit 200) x), '[]');
end $$;

-- What a seller chooses alone is an acceptance too.
create function engine.seller_chose(s engine.commercial_subscription, p_plan uuid, p_price bigint, p_add_ons jsonb, p_when text) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare p engine.commercial_plan;
begin
  if s.subject_type <> 'participant' then return; end if;
  if not engine.answers_for(s.membership_id) then perform engine.fail('403', 'seller_acceptance_required'); end if;
  select * into p from engine.commercial_plan where plan_id = p_plan;
  insert into engine.seller_offer (installation_id, membership_id, kind, plan_id, plan_revision, price_minor, add_ons, start, terms, before, subscription_id, offered_by, expires_at, by_seller, status, answered_by, answered_account, answered_at)
  values (s.installation_id, s.membership_id, 'change', p.plan_id, p.revision, p_price, p_add_ons, 'active', engine.plan_json(p) - array['status', 'features', 'exclusiveAllowed', 'selfServe'] || jsonb_build_object('priceMinor', p_price, 'planPriceMinor', p.price_minor, 'addOns', p_add_ons, 'start', 'active', 'periods', 1, 'when', p_when),
    engine.terms_now(s.installation_id, s.membership_id), s.subscription_id, auth.uid(), now() + interval '1 day', true, 'accepted', auth.uid(), engine.actor_account(auth.uid()), now());
end $$;

-- The last line: no new plan, price or extra capacity for a seller without an acceptance. A change that was billed before this was installed and is paid now still counts.
create function engine.guard_seller_terms() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if new.subject_type <> 'participant' then return new; end if;
  if tg_op = 'INSERT' then
    if not exists (select 1 from engine.seller_offer o where o.membership_id = new.membership_id and o.status = 'open' and o.expires_at > now() and o.kind = 'start' and o.plan_id = new.plan_id and o.price_minor = new.agreed_price_minor and engine.answers_for(o.membership_id))
    then perform engine.fail('403', 'seller_acceptance_required'); end if;
    return new;
  end if;
  if (new.plan_id, new.agreed_price_minor, new.add_ons) is distinct from (old.plan_id, old.agreed_price_minor, old.add_ons)
    and not exists (select 1 from engine.seller_offer o where o.subscription_id = new.subscription_id and o.status = 'accepted' and o.plan_id = new.plan_id and o.price_minor = new.agreed_price_minor and o.add_ons = new.add_ons)
    and not exists (select 1 from engine.bill b where b.subscription_id = new.subscription_id and b.status = 'paid' and b.change ->> 'planId' = new.plan_id::text and (b.change ->> 'priceMinor')::bigint = new.agreed_price_minor and b.change -> 'addOns' = new.add_ons)
  then perform engine.fail('403', 'seller_acceptance_required'); end if;
  return new;
end $$;
create trigger commercial_subscription_seller_terms before insert or update of plan_id, agreed_price_minor, add_ons on engine.commercial_subscription for each row execute function engine.guard_seller_terms();

-- Additions to existing functions; everything else in them stays as it is.
do $$
declare e record; v text;
begin
  for e in select * from (values
    ('public.voiceup_engine_commercial_change(uuid,text,jsonb,integer)',
      E'  v_step := case p.billing_interval when ''month'' then interval ''1 month'' when ''year'' then interval ''1 year'' end;\n',
      E'  v_step := case p.billing_interval when ''month'' then interval ''1 month'' when ''year'' then interval ''1 year'' end;\n'
      || E'  if s.subject_type = ''participant'' and (p_action in (''change_plan'', ''add_ons'') or (p_action = ''renew'' and s.status = ''active'' and v_step is not null and v_state = ''expired'')) then\n    return engine.subscription_json(s) || jsonb_build_object(''offer'', engine.offer_change(s, p, p_action, p_input));\n  end if;\n'),
    -- Free days that were agreed are not cut short when the paid time is confirmed early.
    ('public.voiceup_engine_commercial_change(uuid,text,jsonb,integer)', 's.status := ''active''; s.period_start := now(); s.period_end := now() + v_step;',
      's.period_end := case when s.subject_type = ''participant'' and v_state = ''trial'' and s.period_end > now() then s.period_end else now() end + v_step; s.status := ''active''; s.period_start := now();'),
    ('public.voiceup_engine_billing_change(uuid,uuid,jsonb,text,bigint,integer)', E'  if p_when = ''end'' then\n',
      E'  if s.subject_type = ''participant'' and not engine.answers_for(s.membership_id) then perform engine.fail(''403'', ''seller_acceptance_required''); end if;\n  if p_when = ''end'' then\n'),
    ('public.voiceup_engine_billing_change(uuid,uuid,jsonb,text,bigint,integer)', 'update engine.billing set next_plan_id = p_plan_id, next_add_ons = p_add_ons, ends = false where subscription_id = s.subscription_id;',
      'perform engine.seller_chose(s, p_plan_id, (q ->> ''priceMinor'')::bigint, p_add_ons, ''end''); update engine.billing set next_plan_id = p_plan_id, next_add_ons = p_add_ons, ends = false where subscription_id = s.subscription_id;'),
    ('public.voiceup_engine_billing_change(uuid,uuid,jsonb,text,bigint,integer)', E'  if v_now > 0 then\n', E'  perform engine.seller_chose(s, p_plan_id, (q ->> ''priceMinor'')::bigint, p_add_ons, ''now'');\n  if v_now > 0 then\n'),
    -- A change that the owner planned alone before this was installed becomes an offer; the next bill has the terms that apply.
    ('public.voiceup_engine_billing_tick(integer)', E'      select * into p from engine.commercial_plan where plan_id = coalesce(g.next_plan_id, s.plan_id);',
      E'      if s.subject_type = ''participant'' and g.next_plan_id is not null and not exists (select 1 from engine.seller_offer x where x.subscription_id = s.subscription_id and x.status = ''accepted'' and x.plan_id = g.next_plan_id and x.add_ons = coalesce(g.next_add_ons, s.add_ons)) then\n'
      || E'        perform engine.offer_planned(s, g); update engine.billing set next_plan_id = null, next_add_ons = null where subscription_id = s.subscription_id returning * into g;\n      end if;\n      select * into p from engine.commercial_plan where plan_id = coalesce(g.next_plan_id, s.plan_id);'),
    ('public.voiceup_engine_market_participants(uuid)', '''earlier'', engine.sells_plans(m.installation_id) and engine.has_earlier_terms(m.membership_id))',
      '''earlier'', engine.sells_plans(m.installation_id) and engine.has_earlier_terms(m.membership_id), ''offer'', (select engine.offer_json(o) from engine.seller_offer o where o.membership_id = m.membership_id and not o.by_seller order by o.offered_at desc, o.status = ''open'' desc limit 1))')) x(f, a, b)
  loop
    v := pg_get_functiondef(e.f::regprocedure);
    if (length(v) - length(replace(v, e.a, ''))) <> length(e.a) then raise exception '% is not the expected version', e.f; end if;
    execute replace(v, e.a, e.b);
  end loop;
end $$;

create function engine.offer_change(s engine.commercial_subscription, p engine.commercial_plan, p_action text, p_input jsonb) returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare n engine.commercial_plan := p; v_price bigint := s.agreed_price_minor; v_add_ons jsonb := s.add_ons; v_periods text := coalesce(p_input ->> 'periods', '1');
begin
  if v_periods !~ '^[0-9]{1,2}$' or v_periods::integer not between 1 and 36 then perform engine.fail('400', 'invalid_periods'); end if;
  if p_action = 'change_plan' then
    begin select * into n from engine.commercial_plan where plan_id = (p_input ->> 'planId')::uuid and issuer_type = p.issuer_type and issuer_id is not distinct from p.issuer_id and status = 'active';
    exception when invalid_text_representation then perform engine.fail('400', 'invalid_plan'); end;
    if n.plan_id is null then perform engine.fail('404', 'plan_not_found'); end if;
    if p_input ? 'agreedPriceMinor' and coalesce(p_input ->> 'agreedPriceMinor', '') !~ '^[0-9]{1,15}$' then perform engine.fail('400', 'invalid_price'); end if;
    v_price := coalesce((p_input ->> 'agreedPriceMinor')::bigint, n.price_minor);
  elsif p_action = 'add_ons' then v_add_ons := p_input -> 'addOns'; end if;
  return engine.offer_json(engine.make_offer(s.installation_id, s.membership_id, case when p_action = 'renew' then 'renew' else 'change' end, n, v_price, v_add_ons, 'active', v_periods::integer, null, null, 14, s.subscription_id, auth.uid()));
end $$;
create function engine.offer_planned(s engine.commercial_subscription, g engine.billing) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare n engine.commercial_plan;
begin
  select * into n from engine.commercial_plan where plan_id = g.next_plan_id;
  perform engine.make_offer(s.installation_id, s.membership_id, 'change', n, case when n.plan_id = s.plan_id then s.agreed_price_minor else n.price_minor end, coalesce(g.next_add_ons, s.add_ons), 'active', 1, null, null, 14, s.subscription_id, n.created_by);
end $$;

do $$ declare f record; r text; begin
  revoke all on engine.seller_offer from public;
  foreach r in array array['anon', 'authenticated', 'service_role'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.seller_offer from %I', r); end if; end loop;
  for f in select p.oid::regprocedure sig, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname in ('voiceup_engine_seller_offer', 'voiceup_engine_seller_answer', 'voiceup_engine_seller_withdraw_offer', 'voiceup_engine_seller_offers'))
        or (n.nspname = 'engine' and p.proname in ('guard_offer', 'plan_step', 'terms_now', 'offer_json', 'answers_for', 'seller_name', 'make_offer', 'seller_chose', 'guard_seller_terms', 'offer_change', 'offer_planned')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if; end loop;
    if f.nspname = 'public' and exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
commit;
