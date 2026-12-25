-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): points, levels and gifts, invitations, partners who recommend, packages, promoted goods with a plain label,
-- offers to people who have not been back, and suggestions only for people who switched them on. Extends 20261224176000.
-- One level only: a person can invite or recommend, but nobody earns from the people below. There is no place in these tables for a second level.
-- No money moves here. Points become a coupon of this marketplace; what a partner earned is written down, and paid outside.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.reward_setting (
  installation_id uuid primary key references engine.marketplace(installation_id) on delete restrict, active boolean not null default true, currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'), minor_per_point integer not null default 10000 check (minor_per_point between 1 and 100000000),
  point_worth_minor integer not null default 100 check (point_worth_minor between 1 and 1000000), least_points integer not null default 50 check (least_points between 1 and 1000000), rest_days integer check (rest_days between 30 and 3650),
  friend_points integer not null default 0 check (friend_points between 0 and 100000), inviter_points integer not null default 0 check (inviter_points between 0 and 100000), invite_least_minor bigint not null default 0 check (invite_least_minor >= 0), invite_month_cap integer not null default 20 check (invite_month_cap between 1 and 1000),
  partner_bps integer not null default 0 check (partner_bps between 0 and 5000), partner_days integer not null default 30 check (partner_days between 1 and 90), terms text not null default '' check (char_length(terms) <= 2000)
);
create table engine.point_entry (
  entry_id bigint generated always as identity primary key, installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, points integer not null check (points <> 0),
  kind text not null check (kind in ('order', 'order_back', 'invite', 'invited', 'gift', 'gift_back', 'coupon', 'given', 'ended')), source_key text not null, note text not null default '' check (char_length(note) <= 200), at timestamptz not null default clock_timestamp(), unique (installation_id, account_id, kind, source_key)
);
create table engine.reward_level (level_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 60), points integer not null check (points between 1 and 100000000), unique (installation_id, points));
create table engine.gift (
  gift_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 120), about text not null default '' check (char_length(about) <= 1000),
  points integer check (points between 1 and 100000000), level_id uuid references engine.reward_level(level_id) on delete restrict, stock integer check (stock >= 0), active boolean not null default true, check ((points is null) <> (level_id is null))
);
create table engine.gift_claim (
  claim_id uuid primary key default gen_random_uuid(), gift_id uuid not null references engine.gift(gift_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, points integer not null, contact jsonb not null, status text not null default 'asked' check (status in ('asked', 'sent', 'refused')), note text check (char_length(note) <= 500), at timestamptz not null default now()
);
create unique index gift_claim_level_idx on engine.gift_claim (gift_id, account_id) where points = 0 and status <> 'refused';
create table engine.invite_link (installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, code text not null check (code ~ '^[A-Z0-9]{8}$'), primary key (installation_id, account_id), unique (installation_id, code));
create table engine.invite_use (
  installation_id uuid not null, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, inviter uuid not null references public.voiceup_accounts(account_id) on delete restrict, status text not null default 'arrived' check (status in ('arrived', 'held', 'rewarded', 'refused')), order_id uuid references engine.trade_order(order_id) on delete restrict, why text, at timestamptz not null default now(),
  primary key (installation_id, account_id), check (account_id <> inviter)
);
create index invite_use_inviter_idx on engine.invite_use (installation_id, inviter, at desc);
create table engine.partner (
  partner_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 80), about text not null default '' check (char_length(about) <= 1000),
  code text not null check (code ~ '^[A-Z0-9]{8}$'), bps integer not null default 0 check (bps between 0 and 5000), status text not null default 'asked' check (status in ('asked', 'active', 'ended')), at timestamptz not null default now(), unique (installation_id, account_id), unique (installation_id, code)
);
create table engine.partner_visit (installation_id uuid not null, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, partner_id uuid not null references engine.partner(partner_id) on delete restrict, until timestamptz not null, primary key (installation_id, account_id));
create table engine.partner_order (order_id uuid primary key references engine.trade_order(order_id) on delete restrict, partner_id uuid not null references engine.partner(partner_id) on delete restrict, bps integer not null, currency text not null, earned_minor bigint not null default 0, status text not null default 'waiting' check (status in ('waiting', 'earned', 'lost')), at timestamptz not null default now());
create index partner_order_idx on engine.partner_order (partner_id, at desc);
create table engine.partner_payment (payment_id uuid primary key default gen_random_uuid(), partner_id uuid not null references engine.partner(partner_id) on delete restrict, amount_minor bigint not null check (amount_minor > 0), currency text not null check (currency ~ '^[A-Z]{3}$'), reference text not null check (char_length(btrim(reference)) between 1 and 120), creation_key text not null, at timestamptz not null default now(), unique (partner_id, creation_key));
create table engine.bundle (
  bundle_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 120), off_bps integer not null check (off_bps between 0 and 9000), active boolean not null default true, revision integer not null default 1
);
create table engine.bundle_item (bundle_id uuid not null references engine.bundle(bundle_id) on delete cascade, listing_id uuid not null references engine.listing(listing_id) on delete restrict, quantity integer not null check (quantity between 1 and 1000), primary key (bundle_id, listing_id));
create index bundle_item_listing_idx on engine.bundle_item (listing_id);
create table engine.promotion_setting (installation_id uuid primary key references engine.marketplace(installation_id) on delete restrict, open boolean not null default false, day_minor bigint not null default 0 check (day_minor >= 0), currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'), places integer not null default 3 check (places between 1 and 6));
create table engine.promotion (
  promotion_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, listing_id uuid not null references engine.listing(listing_id) on delete restrict, kind text not null check (kind in ('chosen', 'sponsored')), from_day date not null, days integer not null check (days between 1 and 90),
  price_minor bigint not null default 0 check (price_minor >= 0), currency text not null default 'INR', status text not null default 'asked' check (status in ('asked', 'running', 'refused', 'stopped')), note text check (char_length(note) <= 500), shown bigint not null default 0, opened bigint not null default 0, at timestamptz not null default now()
);
create index promotion_running_idx on engine.promotion (installation_id, from_day) where status = 'running';
create table engine.person_choice (account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, offers boolean not null default false, personal boolean not null default false, at timestamptz not null default now(), primary key (account_id, installation_id));
create table engine.person_choice_history (entry_id bigint generated always as identity primary key, account_id uuid not null, installation_id uuid not null, offers boolean not null, personal boolean not null, at timestamptz not null default clock_timestamp());
create table engine.seen_item (account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, listing_id uuid not null references engine.listing(listing_id) on delete restrict, times integer not null default 1, at timestamptz not null default clock_timestamp(), primary key (account_id, listing_id));
create table engine.offer_sent (entry_id bigint generated always as identity primary key, installation_id uuid not null, account_id uuid not null, message text not null, at timestamptz not null default now());
create index offer_sent_idx on engine.offer_sent (installation_id, account_id, at desc);
do $$ declare t text; r text; begin
  foreach t in array array['reward_setting', 'point_entry', 'reward_level', 'gift', 'gift_claim', 'invite_link', 'invite_use', 'partner', 'partner_visit', 'partner_order', 'partner_payment', 'bundle', 'bundle_item', 'promotion_setting', 'promotion', 'person_choice', 'person_choice_history', 'seen_item', 'offer_sent'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
alter table engine.coupon add column only_account uuid references public.voiceup_accounts(account_id) on delete restrict;
alter table engine.ledger_entry drop constraint ledger_entry_kind_check;
alter table engine.ledger_entry add constraint ledger_entry_kind_check check (kind in ('commission', 'commission_returned', 'coupon_repaid', 'coupon_repaid_returned', 'settlement', 'promotion'));
alter table engine.ledger_entry drop constraint ledger_entry_check1;
alter table engine.ledger_entry add constraint ledger_entry_check1 check ((kind in ('settlement', 'promotion')) = (order_id is null));
do $$ declare t text; begin foreach t in array array['point_entry', 'person_choice_history'] loop execute format('create trigger %I before update or delete on engine.%I for each row execute function engine.append_only()', t || '_append_only', t); end loop; end $$;

create function engine.new_code(p_length integer) returns text language sql volatile set search_path = pg_catalog as $$
  -- Letters and digits that are not mistaken for each other.
  select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + get_byte(b, i) % 32, 1), '') from (select uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()) b) x, generate_series(8, 7 + p_length) i
$$;
create function engine.points_of(p_installation uuid, p_account uuid) returns integer language sql stable set search_path = pg_catalog, engine as $$ select coalesce(sum(points), 0)::integer from engine.point_entry where installation_id = p_installation and account_id = p_account $$;
create function engine.points_ever(p_installation uuid, p_account uuid) returns integer language sql stable set search_path = pg_catalog, engine as $$ select coalesce(sum(points) filter (where kind in ('order', 'order_back', 'invite', 'invited')), 0)::integer from engine.point_entry where installation_id = p_installation and account_id = p_account $$;
create function engine.give_points(p_installation uuid, p_account uuid, p_points integer, p_kind text, p_source text, p_note text) returns void language sql set search_path = pg_catalog, engine as $$
  insert into engine.point_entry (installation_id, account_id, points, kind, source_key, note) select p_installation, p_account, p_points, p_kind, p_source, left(p_note, 200) where p_points <> 0 on conflict do nothing
$$;
create function engine.phone_of(p_account uuid, p_installation uuid) returns setof text language sql stable set search_path = pg_catalog, engine as $$ select distinct right(regexp_replace(d.contact ->> 'phone', '\D', '', 'g'), 10) from engine.trade_order o join engine.order_detail d using (order_id) where o.buyer_account = p_account and o.installation_id = p_installation and d.contact ->> 'phone' is not null $$;

create function engine.growth_order() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare r engine.reward_setting; v_left bigint; v_points integer; i engine.invite_use; v_why text; v engine.partner_visit;
begin
  if tg_op = 'INSERT' then
    select x.* into v from engine.partner_visit x join engine.partner p using (partner_id) where x.installation_id = new.installation_id and x.account_id = new.buyer_account and x.until > now() and p.status = 'active' and p.account_id <> new.buyer_account and p.bps > 0;
    if found then insert into engine.partner_order (order_id, partner_id, bps, currency) select new.order_id, v.partner_id, p.bps, new.currency from engine.partner p where p.partner_id = v.partner_id; end if;
    return null;
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then update engine.partner_order set status = 'lost', earned_minor = 0 where order_id = new.order_id; return null; end if;
  if new.status <> 'completed' or old.status = 'completed' then return null; end if;
  v_left := new.amount_minor - engine.refunded(new.order_id);
  update engine.partner_order set status = 'earned', earned_minor = round(v_left * bps / 10000.0) where order_id = new.order_id;
  select * into r from engine.reward_setting where installation_id = new.installation_id and active; if not found or r.currency <> new.currency then return null; end if;
  v_points := (v_left / r.minor_per_point)::integer; perform engine.give_points(new.installation_id, new.buyer_account, v_points, 'order', new.order_id::text, new.title);
  -- An invitation counts with the first finished order that is large enough.
  select * into i from engine.invite_use where installation_id = new.installation_id and account_id = new.buyer_account and status = 'arrived' for update;
  if i.account_id is not null and v_left >= r.invite_least_minor then
    v_why := case when exists (select 1 from engine.phone_of(i.account_id, i.installation_id) a join engine.phone_of(i.inviter, i.installation_id) b on a = b) then 'same_phone'
      when (select count(*) from engine.invite_use where installation_id = i.installation_id and inviter = i.inviter and status = 'rewarded' and at > now() - interval '30 days') >= r.invite_month_cap then 'many_in_a_month' end;
    update engine.invite_use set status = case when v_why is null then 'rewarded' else 'held' end, why = v_why, order_id = new.order_id where installation_id = i.installation_id and account_id = i.account_id;
    if v_why is null then perform engine.reward_invite(i.installation_id, i.account_id, i.inviter); else perform engine.tell_operators(i.installation_id, 'invite_held', new.order_id, new.title); end if;
  end if;
  return null;
end $$;
create function engine.reward_invite(p_installation uuid, p_friend uuid, p_inviter uuid) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare r engine.reward_setting;
begin
  select * into r from engine.reward_setting where installation_id = p_installation;
  perform engine.give_points(p_installation, p_inviter, r.inviter_points, 'invite', p_friend::text, ''); perform engine.give_points(p_installation, p_friend, r.friend_points, 'invited', p_inviter::text, '');
  insert into engine.notice (account_id, installation_id, kind, subject_id, title) select x, p_installation, 'points_given', p_installation, p::text from (values (p_inviter, r.inviter_points), (p_friend, r.friend_points)) v(x, p) where p > 0;
end $$;
create trigger growth_order after insert or update of status on engine.trade_order for each row execute function engine.growth_order();
-- Points and a partner's share go back with the money, in proportion.
create function engine.growth_refund() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare o engine.trade_order; e engine.point_entry; v_after bigint; v_before bigint;
begin
  select * into o from engine.trade_order where order_id = new.order_id; if o.status <> 'completed' or o.amount_minor = 0 then return null; end if;
  v_after := o.amount_minor - engine.refunded(o.order_id); v_before := v_after + new.amount_minor;
  update engine.partner_order set earned_minor = round(v_after * bps / 10000.0) where order_id = o.order_id and status = 'earned';
  select * into e from engine.point_entry where installation_id = o.installation_id and account_id = o.buyer_account and kind = 'order' and source_key = o.order_id::text;
  if found then perform engine.give_points(o.installation_id, o.buyer_account, (engine.share_of(e.points, o.amount_minor, v_after) - engine.share_of(e.points, o.amount_minor, v_before))::integer, 'order_back', new.refund_id::text, o.title); end if;
  return null;
end $$;
create trigger growth_refund after insert on engine.order_refund for each row execute function engine.growth_refund();

create function public.voiceup_engine_market_rewards(p_installation_id uuid) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); r engine.reward_setting; v_code text; v_ever integer; p engine.partner;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; select * into r from engine.reward_setting where installation_id = p_installation_id and active;
  select * into p from engine.partner where installation_id = p_installation_id and account_id = v_me;
  if r.installation_id is null then return jsonb_build_object('on', false); end if;
  if r.inviter_points + r.friend_points > 0 then insert into engine.invite_link values (p_installation_id, v_me, engine.new_code(8)) on conflict do nothing; select code into v_code from engine.invite_link where installation_id = p_installation_id and account_id = v_me; end if; v_ever := engine.points_ever(p_installation_id, v_me);
  return jsonb_build_object('on', true, 'points', engine.points_of(p_installation_id, v_me), 'ever', v_ever, 'currency', r.currency, 'minorPerPoint', r.minor_per_point, 'worthMinor', r.point_worth_minor, 'leastPoints', r.least_points, 'restDays', r.rest_days, 'terms', r.terms, 'friendPoints', r.friend_points, 'inviterPoints', r.inviter_points, 'inviteLeastMinor', r.invite_least_minor, 'code', v_code,
    'invited', (select jsonb_build_object('arrived', count(*), 'rewarded', count(*) filter (where status = 'rewarded')) from engine.invite_use where installation_id = p_installation_id and inviter = v_me),
    'level', (select name from engine.reward_level where installation_id = p_installation_id and points <= v_ever order by points desc limit 1), 'next', (select jsonb_build_object('name', name, 'points', points) from engine.reward_level where installation_id = p_installation_id and points > v_ever order by points limit 1),
    'gifts', coalesce((select jsonb_agg(jsonb_build_object('giftId', g.gift_id, 'name', g.name, 'about', g.about, 'points', g.points, 'level', l.name, 'levelPoints', l.points, 'left', g.stock, 'claimed', exists (select 1 from engine.gift_claim c where c.gift_id = g.gift_id and c.account_id = v_me and c.points = 0 and c.status <> 'refused')) order by coalesce(g.points, l.points)) from engine.gift g left join engine.reward_level l using (level_id) where g.installation_id = p_installation_id and g.active), '[]'),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('name', g.name, 'status', c.status, 'note', c.note, 'at', c.at) order by c.at desc) from engine.gift_claim c join engine.gift g using (gift_id) where g.installation_id = p_installation_id and c.account_id = v_me), '[]'),
    'entries', coalesce((select jsonb_agg(jsonb_build_object('points', e.points, 'kind', e.kind, 'note', e.note, 'at', e.at) order by e.entry_id desc) from (select * from engine.point_entry where installation_id = p_installation_id and account_id = v_me order by entry_id desc limit 30) e), '[]'),
    'partnerBps', r.partner_bps, 'partner', case when p.partner_id is not null then jsonb_build_object('status', p.status, 'code', p.code, 'bps', p.bps, 'orders', (select count(*) from engine.partner_order where partner_id = p.partner_id), 'money', engine.partner_money(p.partner_id)) end);
end $$;
create function engine.partner_money(p_partner uuid) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('currency', c, 'earnedMinor', e, 'paidMinor', p)), '[]') from (select currency c, sum(e)::bigint e, sum(p)::bigint p from (select currency, earned_minor e, 0 p from engine.partner_order where partner_id = p_partner and status = 'earned' union all select currency, 0, amount_minor from engine.partner_payment where partner_id = p_partner) x group by currency) y
$$;
create function public.voiceup_engine_market_reward_desk(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id);
  return jsonb_build_object('setting', (select engine.camel(to_jsonb(r) - 'installation_id') from engine.reward_setting r where r.installation_id = p_installation_id), 'pointsOut', (select coalesce(sum(points), 0) from engine.point_entry where installation_id = p_installation_id),
    'levels', coalesce((select jsonb_agg(jsonb_build_object('levelId', level_id, 'name', name, 'points', points) order by points) from engine.reward_level where installation_id = p_installation_id), '[]'), 'gifts', coalesce((select jsonb_agg(engine.camel(to_jsonb(g) - 'installation_id') order by g.name) from engine.gift g where g.installation_id = p_installation_id), '[]'),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('claimId', c.claim_id, 'gift', g.name, 'contact', c.contact, 'at', c.at) order by c.at) from engine.gift_claim c join engine.gift g using (gift_id) where g.installation_id = p_installation_id and c.status = 'asked'), '[]'),
    'held', coalesce((select jsonb_agg(jsonb_build_object('accountId', i.account_id, 'friend', engine.account_email(i.account_id), 'inviter', engine.account_email(i.inviter), 'why', i.why, 'at', i.at) order by i.at) from engine.invite_use i where i.installation_id = p_installation_id and i.status = 'held'), '[]'),
    'partners', coalesce((select jsonb_agg(jsonb_build_object('partnerId', p.partner_id, 'name', p.name, 'about', p.about, 'code', p.code, 'bps', p.bps, 'status', p.status, 'orders', (select count(*) from engine.partner_order x where x.partner_id = p.partner_id), 'money', engine.partner_money(p.partner_id)) order by p.status, p.name) from engine.partner p where p.installation_id = p_installation_id), '[]'),
    'promotion', (select engine.camel(to_jsonb(s) - 'installation_id') from engine.promotion_setting s where s.installation_id = p_installation_id));
end $$;
create function public.voiceup_engine_market_save_rewards(p_installation_id uuid, p_what text, p_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_id uuid;
begin
  perform engine.require_operator(p_installation_id);
  begin
    if p_what = 'setting' then
      perform engine.only_keys(p_input, array['active', 'currency', 'minorPerPoint', 'pointWorthMinor', 'leastPoints', 'restDays', 'friendPoints', 'inviterPoints', 'inviteLeastMinor', 'inviteMonthCap', 'partnerBps', 'partnerDays', 'terms']);
      insert into engine.reward_setting values (p_installation_id, coalesce((p_input ->> 'active')::boolean, true), coalesce(p_input ->> 'currency', 'INR'), coalesce((p_input ->> 'minorPerPoint')::integer, 10000), coalesce((p_input ->> 'pointWorthMinor')::integer, 100), coalesce((p_input ->> 'leastPoints')::integer, 50), (p_input ->> 'restDays')::integer, coalesce((p_input ->> 'friendPoints')::integer, 0), coalesce((p_input ->> 'inviterPoints')::integer, 0), coalesce((p_input ->> 'inviteLeastMinor')::bigint, 0), coalesce((p_input ->> 'inviteMonthCap')::integer, 20), coalesce((p_input ->> 'partnerBps')::integer, 0), coalesce((p_input ->> 'partnerDays')::integer, 30), coalesce(p_input ->> 'terms', ''))
        on conflict (installation_id) do update set active = excluded.active, currency = excluded.currency, minor_per_point = excluded.minor_per_point, point_worth_minor = excluded.point_worth_minor, least_points = excluded.least_points, rest_days = excluded.rest_days, friend_points = excluded.friend_points, inviter_points = excluded.inviter_points, invite_least_minor = excluded.invite_least_minor, invite_month_cap = excluded.invite_month_cap, partner_bps = excluded.partner_bps, partner_days = excluded.partner_days, terms = excluded.terms;
      -- A point must never be worth more than what it is given for.
      if exists (select 1 from engine.reward_setting where installation_id = p_installation_id and point_worth_minor >= minor_per_point) then perform engine.fail('422', 'points_worth_too_much'); end if; v_id := p_installation_id;
    elsif p_what = 'level' then
      if p_input is null then delete from engine.reward_level l where l.level_id = p_id and l.installation_id = p_installation_id and not exists (select 1 from engine.gift g where g.level_id = l.level_id); if not found then perform engine.fail('422', 'level_in_use'); end if; return jsonb_build_object('removed', true); end if;
      insert into engine.reward_level (installation_id, name, points) values (p_installation_id, btrim(p_input ->> 'name'), (p_input ->> 'points')::integer) returning level_id into v_id;
    elsif p_what = 'gift' then
      perform engine.only_keys(p_input, array['name', 'about', 'points', 'levelId', 'stock', 'active']); if p_input ->> 'levelId' is not null and not exists (select 1 from engine.reward_level where level_id::text = p_input ->> 'levelId' and installation_id = p_installation_id) then perform engine.fail('400', 'invalid_reward'); end if;
      if p_id is null then insert into engine.gift (installation_id, name, about, points, level_id, stock) values (p_installation_id, btrim(p_input ->> 'name'), coalesce(p_input ->> 'about', ''), (p_input ->> 'points')::integer, (p_input ->> 'levelId')::uuid, (p_input ->> 'stock')::integer) returning gift_id into v_id;
      else update engine.gift set name = btrim(coalesce(p_input ->> 'name', name)), stock = case when p_input ? 'stock' then (p_input ->> 'stock')::integer else stock end, active = coalesce((p_input ->> 'active')::boolean, active) where gift_id = p_id and installation_id = p_installation_id returning gift_id into v_id; end if;
    elsif p_what = 'promotion' then
      perform engine.only_keys(p_input, array['open', 'dayMinor', 'currency', 'places']); insert into engine.promotion_setting values (p_installation_id, (p_input ->> 'open')::boolean, (p_input ->> 'dayMinor')::bigint, coalesce(p_input ->> 'currency', 'INR'), coalesce((p_input ->> 'places')::integer, 3)) on conflict (installation_id) do update set open = excluded.open, day_minor = excluded.day_minor, currency = excluded.currency, places = excluded.places; v_id := p_installation_id;
    end if;
  exception when unique_violation then perform engine.fail('409', 'reward_exists'); when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_reward'); end;
  if v_id is null then perform engine.fail('404', 'reward_not_found'); end if; perform engine.log_trade(p_installation_id, 'marketplace', p_installation_id, 'rewards_' || p_what, coalesce(p_input, '{}')); return jsonb_build_object('id', v_id);
end $$;
-- Someone arrived with a code: a friend's invitation, or a partner's link.
create function public.voiceup_engine_market_arrive(p_installation_id uuid, p_code text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); v_code text := upper(btrim(coalesce(p_code, ''))); i engine.invite_link; p engine.partner; r engine.reward_setting;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; select * into r from engine.reward_setting where installation_id = p_installation_id and active; if not found then return jsonb_build_object('kind', null); end if;
  select * into p from engine.partner where installation_id = p_installation_id and code = v_code and status = 'active' and account_id <> v_me;
  if found then insert into engine.partner_visit values (p_installation_id, v_me, p.partner_id, now() + make_interval(days => r.partner_days)) on conflict (installation_id, account_id) do update set partner_id = excluded.partner_id, until = excluded.until; return jsonb_build_object('kind', 'partner', 'name', p.name); end if;
  select * into i from engine.invite_link where installation_id = p_installation_id and code = v_code and account_id <> v_me;
  if found and not exists (select 1 from engine.trade_order where installation_id = p_installation_id and buyer_account = v_me) and not exists (select 1 from engine.invite_use where installation_id = p_installation_id and account_id = i.account_id and inviter = v_me) then insert into engine.invite_use (installation_id, account_id, inviter) values (p_installation_id, v_me, i.account_id) on conflict do nothing; if found then return jsonb_build_object('kind', 'friend', 'points', r.friend_points); end if; end if;
  return jsonb_build_object('kind', null);
end $$;
create function public.voiceup_engine_market_invite_step(p_installation_id uuid, p_account_id uuid, p_reward boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare i engine.invite_use;
begin
  perform engine.require_operator(p_installation_id); update engine.invite_use set status = case when p_reward then 'rewarded' else 'refused' end where installation_id = p_installation_id and account_id = p_account_id and status = 'held' returning * into i; if not found or p_reward is null then perform engine.fail('404', 'invitation_not_found'); end if;
  if p_reward then perform engine.reward_invite(p_installation_id, i.account_id, i.inviter); end if; return jsonb_build_object('rewarded', p_reward);
end $$;
create function public.voiceup_engine_market_redeem(p_installation_id uuid, p_points integer, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); r engine.reward_setting; c engine.coupon;
begin
  perform engine.require_trading(p_installation_id, 'listings'); select * into r from engine.reward_setting where installation_id = p_installation_id and active; if not found then perform engine.fail('404', 'reward_not_found'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if; perform pg_advisory_xact_lock(hashtextextended('engine.points:' || p_installation_id::text || v_me::text, 0));
  select k.* into c from engine.point_entry e join engine.coupon k on k.coupon_id::text = e.note where e.installation_id = p_installation_id and e.account_id = v_me and e.kind = 'coupon' and e.source_key = p_idempotency_key;
  if not found then
    if p_points is null or p_points < r.least_points or p_points > engine.points_of(p_installation_id, v_me) then perform engine.fail('422', 'not_enough_points', r.least_points::text); end if;
    insert into engine.coupon (installation_id, code, kind, value, currency, max_uses, max_per_buyer, ends_at, only_account, created_by) values (p_installation_id, 'P' || engine.new_code(9), 'amount', p_points::bigint * r.point_worth_minor, r.currency, 1, 1, now() + interval '180 days', v_me, auth.uid()) returning * into c;
    perform engine.give_points(p_installation_id, v_me, -p_points, 'coupon', p_idempotency_key, c.coupon_id::text);
  end if;
  return jsonb_build_object('code', c.code, 'valueMinor', c.value, 'currency', c.currency, 'endsAt', c.ends_at);
end $$;
create function public.voiceup_engine_market_claim_gift(p_gift_id uuid, p_contact jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); g engine.gift; v_contact jsonb; c engine.gift_claim;
begin
  select * into g from engine.gift where gift_id = p_gift_id for update; if v_me is null or not found or not g.active then perform engine.fail('404', 'reward_not_found'); end if; perform pg_advisory_xact_lock(hashtextextended('engine.points:' || g.installation_id::text || v_me::text, 0)); v_contact := engine.check_contact(p_contact, true);
  if g.stock = 0 then perform engine.fail('409', 'gift_gone'); end if;
  if g.points is not null and engine.points_of(g.installation_id, v_me) < g.points then perform engine.fail('422', 'not_enough_points', g.points::text); end if;
  if g.level_id is not null and engine.points_ever(g.installation_id, v_me) < (select points from engine.reward_level where level_id = g.level_id) then perform engine.fail('422', 'not_enough_points'); end if;
  begin insert into engine.gift_claim (gift_id, account_id, points, contact) values (p_gift_id, v_me, coalesce(g.points, 0), v_contact) returning * into c; exception when unique_violation then perform engine.fail('409', 'gift_claimed'); end;
  update engine.gift set stock = stock - 1 where gift_id = p_gift_id; perform engine.give_points(g.installation_id, v_me, -coalesce(g.points, 0), 'gift', c.claim_id::text, g.name); perform engine.tell_operators(g.installation_id, 'gift_asked', c.claim_id, g.name); return jsonb_build_object('claimId', c.claim_id);
end $$;
create function public.voiceup_engine_market_claim_step(p_claim_id uuid, p_sent boolean, p_note text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare c engine.gift_claim; g engine.gift;
begin
  select * into c from engine.gift_claim where claim_id = p_claim_id for update; select * into g from engine.gift where gift_id = c.gift_id; if c.claim_id is null or not engine.is_operator(g.installation_id) or p_sent is null then perform engine.fail('404', 'claim_not_found'); end if;
  if c.status <> 'asked' then perform engine.fail('409', 'claim_closed'); end if; if not p_sent and char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  update engine.gift_claim set status = case when p_sent then 'sent' else 'refused' end, note = nullif(btrim(coalesce(p_note, '')), ''), contact = '{}' where claim_id = p_claim_id;
  if not p_sent then update engine.gift set stock = stock + 1 where gift_id = g.gift_id; perform engine.give_points(g.installation_id, c.account_id, c.points, 'gift_back', p_claim_id::text, g.name); end if;
  perform engine.tell(c.account_id, g.installation_id, case when p_sent then 'gift_sent' else 'gift_refused' end, p_claim_id, g.name); return jsonb_build_object('sent', p_sent);
end $$;
create function public.voiceup_engine_market_partner(p_installation_id uuid, p_partner_id uuid, p_step text, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); p engine.partner; r engine.reward_setting; v_due bigint;
begin
  if p_step = 'ask' then
    perform engine.require_trading(p_installation_id, 'listings'); select * into r from engine.reward_setting where installation_id = p_installation_id and active and partner_bps > 0; if not found then perform engine.fail('404', 'reward_not_found'); end if;
    begin insert into engine.partner (installation_id, account_id, name, about, code) values (p_installation_id, v_me, btrim(p_input ->> 'name'), coalesce(p_input ->> 'about', ''), engine.new_code(8)) on conflict (installation_id, account_id) do nothing returning * into p; exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_reward'); end;
    if p.partner_id is not null then perform engine.tell_operators(p_installation_id, 'partner_asked', p.partner_id, p.name); end if; return jsonb_build_object('status', coalesce(p.status, 'asked'));
  end if;
  perform engine.require_operator(p_installation_id); select * into p from engine.partner where partner_id = p_partner_id and installation_id = p_installation_id for update; if not found then perform engine.fail('404', 'partner_not_found'); end if;
  if p_step = 'accept' then update engine.partner set status = 'active', bps = coalesce((p_input ->> 'bps')::integer, (select partner_bps from engine.reward_setting where installation_id = p_installation_id), 0) where partner_id = p_partner_id; perform engine.tell(p.account_id, p_installation_id, 'partner_in', p_partner_id, p.name);
  elsif p_step = 'end' then update engine.partner set status = 'ended' where partner_id = p_partner_id;
  elsif p_step = 'paid' then
    select (x ->> 'earnedMinor')::bigint - (x ->> 'paidMinor')::bigint into v_due from jsonb_array_elements(engine.partner_money(p_partner_id)) x where x ->> 'currency' = p_input ->> 'currency';
    if not exists (select 1 from engine.partner_payment where partner_id = p_partner_id and creation_key = p_input ->> 'key') then
      if coalesce((p_input ->> 'amountMinor')::bigint, 0) <= 0 or (p_input ->> 'amountMinor')::bigint > coalesce(v_due, 0) then perform engine.fail('422', 'more_than_due', v_due::text); end if;
      begin insert into engine.partner_payment (partner_id, amount_minor, currency, reference, creation_key) values (p_partner_id, (p_input ->> 'amountMinor')::bigint, p_input ->> 'currency', btrim(p_input ->> 'reference'), p_input ->> 'key'); exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_reward'); end;
    end if;
  else perform engine.fail('400', 'invalid_step'); end if;
  return jsonb_build_object('done', true);
end $$;

create function public.voiceup_engine_market_my_bundles(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('bundleId', b.bundle_id, 'name', b.name, 'offBps', b.off_bps, 'active', b.active, 'revision', b.revision, 'items', (select jsonb_agg(jsonb_build_object('listingId', i.listing_id, 'title', l.title, 'quantity', i.quantity) order by l.title) from engine.bundle_item i join engine.listing l using (listing_id) where i.bundle_id = b.bundle_id)) order by b.name), '[]') from engine.bundle b where b.installation_id = p_installation_id and engine.owns_membership(b.membership_id)
$$;
create function public.voiceup_engine_market_save_bundle(p_installation_id uuid, p_bundle_id uuid, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare b engine.bundle; v_member uuid := engine.my_selling_membership(p_installation_id, 'product'); x jsonb;
begin
  perform engine.require_trading(p_installation_id, 'listings'); if v_member is null then perform engine.fail('403', 'selling_role_required'); end if; perform engine.only_keys(p_input, array['name', 'offBps', 'items', 'active']);
  if jsonb_typeof(p_input -> 'items') is distinct from 'array' or jsonb_array_length(p_input -> 'items') not between 2 and 12 then perform engine.fail('400', 'invalid_bundle'); end if;
  begin
    if p_bundle_id is null then insert into engine.bundle (installation_id, membership_id, name, off_bps) values (p_installation_id, v_member, btrim(p_input ->> 'name'), (p_input ->> 'offBps')::integer) returning * into b;
    else update engine.bundle set name = btrim(p_input ->> 'name'), off_bps = (p_input ->> 'offBps')::integer, active = coalesce((p_input ->> 'active')::boolean, active), revision = revision + 1 where bundle_id = p_bundle_id and membership_id = v_member and revision = p_expected_revision returning * into b; if not found then perform engine.fail('409', 'bundle_revision_conflict'); end if; delete from engine.bundle_item where bundle_id = p_bundle_id; end if;
    for x in select e from jsonb_array_elements(p_input -> 'items') e loop
      if not exists (select 1 from engine.listing l where l.listing_id::text = x ->> 'listingId' and l.membership_id = v_member and l.kind = 'product' and not exists (select 1 from engine.listing_variant v where v.listing_id = l.listing_id and v.active) and not exists (select 1 from engine.rental_terms h where h.listing_id = l.listing_id)) then perform engine.fail('422', 'bundle_item_not_possible'); end if;
      insert into engine.bundle_item values (b.bundle_id, (x ->> 'listingId')::uuid, (x ->> 'quantity')::integer);
    end loop;
  exception when unique_violation or check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_bundle'); end;
  return jsonb_build_object('bundleId', b.bundle_id, 'revision', b.revision);
end $$;
create function public.voiceup_engine_market_bundles(p_listing_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('bundleId', b.bundle_id, 'name', b.name, 'offBps', b.off_bps, 'items', (select jsonb_agg(jsonb_build_object('listingId', i.listing_id, 'title', l.title, 'quantity', i.quantity, 'priceMinor', l.price_minor, 'currency', l.currency) order by l.title) from engine.bundle_item i join engine.listing l using (listing_id) where i.bundle_id = b.bundle_id))), '[]')
  from engine.bundle b join engine.bundle_item mine on mine.bundle_id = b.bundle_id and mine.listing_id = p_listing_id where b.active and engine.marketplace_live(b.installation_id) and not exists (select 1 from engine.bundle_item i join engine.listing l using (listing_id) where i.bundle_id = b.bundle_id and (l.status <> 'published' or l.stock < i.quantity))
$$;
create or replace function engine.price_cart(p_installation uuid, p_account uuid, p_territory text[], p_code text, p_methods jsonb) returns jsonb language plpgsql stable
set search_path = pg_catalog, engine as $$
declare v_lines jsonb; c engine.coupon; v_eligible bigint := 0; v_off bigint := 0; v_coupon_problem text; v_shares jsonb; v_goods bigint; v_delivery bigint; v_currency text; v_uses integer; v_mine integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object('listingId', x.listing_id, 'variantId', x.variant_id, 'title', x.title, 'option', x.label, 'kind', x.kind, 'membershipId', x.membership_id, 'seller', x.display_name,
      'category', to_jsonb(x.category), 'quantity', x.quantity, 'minQuantity', x.min_quantity, 'stock', x.left_in_stock, 'unitMinor', x.unit, 'wasMinor', x.was, 'why', x.why, 'grossMinor', x.unit * x.quantity, 'currency', x.currency, 'taxBps', x.tax_bps,
      'returnDays', x.return_days, 'problem', x.problem) order by x.display_name, x.membership_id, x.added_at, x.listing_id, x.variant_id), '[]') into v_lines
  from (
    select i.listing_id, i.variant_id, i.quantity, i.added_at, l.title, l.kind, l.membership_id, l.category, l.currency, p.display_name, v.label, coalesce(t.min_quantity, 1) min_quantity,
      lp.tax_bps, coalesce(t.return_days, 0) return_days, case when i.variant_id is null then l.stock else v.stock end - engine.held(i.listing_id, i.variant_id, p_account) left_in_stock,
      least(lp.unit, bo.unit) unit, lp.was, case when bo.unit < lp.unit then 'bundle' else lp.why end why,
      case when l.status <> 'published' or m.status <> 'active' or (i.variant_id is not null and not v.active) or (i.variant_id is null and exists (select 1 from engine.listing_variant o where o.listing_id = l.listing_id and o.active))
          or exists (select 1 from engine.service_schedule s where s.listing_id = l.listing_id) or exists (select 1 from engine.rental_terms h where h.listing_id = l.listing_id) or not engine.marketplace_feature(p_installation, 'listings') then 'unavailable'
        when p_territory is not null and not (engine.covers(l.territory, p_territory) and engine.participant_covers(p_installation, l.membership_id, p_territory, l.category)
          and engine.membership_scope_covers(l.membership_id, p_territory)) then 'not_delivered_here'
        when i.quantity < coalesce(t.min_quantity, 1) then 'min_quantity'
        when case when i.variant_id is null then l.stock else v.stock end - engine.held(i.listing_id, i.variant_id, p_account) < i.quantity then 'insufficient_stock' end problem
    from engine.cart_item i join engine.listing l using (listing_id) join engine.participant_profile p on p.membership_id = l.membership_id join engine.membership m on m.membership_id = l.membership_id
      left join engine.listing_variant v on v.variant_id = i.variant_id left join engine.listing_terms t on t.listing_id = l.listing_id cross join lateral engine.live_price(i.listing_id, i.variant_id, i.quantity, p_territory, p_account) lp
      -- A package counts while the basket holds all of it; its reduction does not add to another one.
      cross join lateral (select round(lp.was * (10000 - coalesce(max(b.off_bps), 0)) / 10000.0)::bigint unit from engine.bundle b join engine.bundle_item mine on mine.bundle_id = b.bundle_id and mine.listing_id = i.listing_id where b.active and i.variant_id is null
        and not exists (select 1 from engine.bundle_item bi where bi.bundle_id = b.bundle_id and not exists (select 1 from engine.cart_item ci where ci.account_id = p_account and ci.installation_id = p_installation and ci.listing_id = bi.listing_id and ci.quantity >= bi.quantity))) bo
    where i.installation_id = p_installation and i.account_id = p_account) x;
  v_currency := v_lines -> 0 ->> 'currency';
  if nullif(btrim(coalesce(p_code, '')), '') is not null then
    select * into c from engine.coupon where installation_id = p_installation and code = upper(btrim(p_code)) and (only_account is null or only_account = p_account) and status = 'active' and starts_at <= now() and (ends_at is null or ends_at > now());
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
create or replace function public.voiceup_engine_market_coupons(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage'); v_member uuid := engine.coupon_member(p_installation_id);
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('couponId', c.coupon_id, 'code', c.code, 'kind', c.kind, 'value', c.value, 'currency', c.currency, 'minMinor', c.min_minor, 'endsAt', c.ends_at, 'maxUses', c.max_uses,
      'status', case when c.status = 'active' and c.ends_at <= now() then 'ended' else c.status end, 'fundedByMarketplace', c.membership_id is null, 'uses', (select count(*) from engine.checkout k where k.coupon_id = c.coupon_id),
      'givenMinor', (select coalesce(sum(k.discount_minor), 0) from engine.checkout k where k.coupon_id = c.coupon_id)) order by c.created_at desc)
    from engine.coupon c where c.only_account is null and c.installation_id = p_installation_id and ((v_admin and c.membership_id is null) or c.membership_id = v_member)), '[]');
end $$;

create function public.voiceup_engine_market_promotions(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.is_operator(p_installation_id);
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return jsonb_build_object('setting', (select jsonb_build_object('open', open, 'dayMinor', day_minor, 'currency', currency) from engine.promotion_setting where installation_id = p_installation_id), 'promotions', coalesce((select jsonb_agg(jsonb_build_object('promotionId', p.promotion_id, 'listingId', p.listing_id, 'title', l.title, 'seller', q.display_name, 'kind', p.kind, 'fromDay', p.from_day, 'days', p.days, 'priceMinor', p.price_minor, 'currency', p.currency, 'note', p.note, 'shown', p.shown, 'opened', p.opened,
    'status', case when p.status = 'running' and p.from_day + p.days <= current_date then 'over' else p.status end) order by p.status = 'asked' desc, p.at desc) from engine.promotion p join engine.listing l using (listing_id) join engine.participant_profile q using (membership_id) where p.installation_id = p_installation_id and (v_admin or engine.owns_membership(l.membership_id))), '[]'));
end $$;
create function public.voiceup_engine_market_promote(p_listing_id uuid, p_from date, p_days integer, p_seen_price_minor bigint) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare g record; s engine.promotion_setting; p engine.promotion; v_price bigint;
begin
  select * into g from engine.my_goods(p_listing_id); if g.side is null then perform engine.fail('404', 'listing_not_found'); end if; if (g.l).status <> 'published' then perform engine.fail('422', 'listing_not_published'); end if; perform engine.require_trading((g.l).installation_id, 'listings');
  select * into s from engine.promotion_setting where installation_id = (g.l).installation_id; if g.side = 'seller' and s.open is distinct from true then perform engine.fail('422', 'promotion_closed'); end if;
  if g.side = 'operator' and not engine.is_operator((g.l).installation_id) then perform engine.fail('404', 'listing_not_found'); end if;
  v_price := case g.side when 'seller' then s.day_minor * p_days else 0 end; if v_price is distinct from p_seen_price_minor then perform engine.fail('409', 'price_changed', v_price::text); end if;
  if p_from < current_date or p_from > current_date + 180 or exists (select 1 from engine.promotion x where x.listing_id = p_listing_id and x.status in ('asked', 'running') and daterange(x.from_day, x.from_day + x.days) && daterange(p_from, p_from + p_days)) then perform engine.fail('409', 'promoted_already'); end if;
  begin insert into engine.promotion (installation_id, listing_id, kind, from_day, days, price_minor, currency, status) values ((g.l).installation_id, p_listing_id, case g.side when 'seller' then 'sponsored' else 'chosen' end, p_from, p_days, v_price, coalesce(s.currency, (g.l).currency), case g.side when 'seller' then 'asked' else 'running' end) returning * into p;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_promotion'); end;
  if g.side = 'seller' then perform engine.tell_operators((g.l).installation_id, 'promotion_asked', p.promotion_id, (g.l).title); end if; return jsonb_build_object('promotionId', p.promotion_id, 'status', p.status);
end $$;
create function public.voiceup_engine_market_promotion_step(p_promotion_id uuid, p_step text, p_note text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.promotion; l engine.listing;
begin
  select * into p from engine.promotion where promotion_id = p_promotion_id for update; select * into l from engine.listing where listing_id = p.listing_id; if p.promotion_id is null or not (engine.is_operator(p.installation_id) or (p_step = 'stop' and engine.owns_membership(l.membership_id))) then perform engine.fail('404', 'promotion_not_found'); end if;
  if p_step = 'accept' and p.status = 'asked' then
    update engine.promotion set status = 'running', from_day = greatest(from_day, current_date) where promotion_id = p_promotion_id;
    -- What the seller owes for it joins the seller's account with the marketplace, once.
    insert into engine.ledger_entry (installation_id, account, membership_id, kind, source_key, amount_minor, currency, reference, recorded_by) select p.installation_id, 'seller', l.membership_id, 'promotion', p_promotion_id::text, p.price_minor, p.currency, left(l.title, 120), auth.uid() where p.price_minor > 0 on conflict do nothing;
  elsif p_step = 'refuse' and p.status = 'asked' then if char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if; update engine.promotion set status = 'refused', note = btrim(p_note) where promotion_id = p_promotion_id;
  elsif p_step = 'stop' and p.status in ('asked', 'running') then update engine.promotion set status = 'stopped' where promotion_id = p_promotion_id;
  else perform engine.fail('422', 'step_not_allowed'); end if;
  perform engine.tell(engine.member_account(l.membership_id), p.installation_id, 'promotion_' || p_step, p_promotion_id, l.title); return jsonb_build_object('done', true);
end $$;
-- Up to a few promoted goods, always with their label. Everybody sees the same ones within an hour; nothing about the visitor is used or kept.
create function public.voiceup_engine_market_promoted(p_installation_id uuid) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, engine as $$
declare v_ids uuid[]; v_rows jsonb;
begin
  if not engine.marketplace_feature(p_installation_id, 'listings') then return '[]'; end if;
  select array_agg(promotion_id), jsonb_agg(jsonb_build_object('promotionId', promotion_id, 'kind', kind, 'listingId', listing_id, 'title', title, 'priceMinor', price, 'currency', cur, 'seller', seller) order by kind, turn) into v_ids, v_rows from (select x.*, row_number() over (partition by kind order by turn) n from (
    select p.promotion_id, p.kind, l.listing_id, l.title, l.price_minor price, l.currency cur, q.display_name seller, md5(p.promotion_id::text || date_trunc('hour', now())::text) turn from engine.promotion p join engine.listing l using (listing_id) join engine.participant_profile q using (membership_id) join engine.membership m using (membership_id)
    where p.installation_id = p_installation_id and p.status = 'running' and current_date >= p.from_day and current_date < p.from_day + p.days and l.status = 'published' and m.status = 'active' and (l.stock is null or l.stock > 0)) x) y where n <= coalesce((select places from engine.promotion_setting where installation_id = p_installation_id), 3);
  update engine.promotion set shown = shown + 1 where promotion_id = any(v_ids); return coalesce(v_rows, '[]');
end $$;
create function public.voiceup_engine_market_promo_open(p_promotion_id uuid) returns void language sql security definer set search_path = pg_catalog, engine as $$ update engine.promotion set opened = opened + 1 where promotion_id = p_promotion_id and status = 'running' and opened < shown $$;

create function public.voiceup_engine_market_choices(p_installation_id uuid, p_offers boolean, p_personal boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); c engine.person_choice;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; if not engine.marketplace_live(p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  select * into c from engine.person_choice where account_id = v_me and installation_id = p_installation_id;
  if p_offers is not null and p_personal is not null and (p_offers, p_personal) is distinct from (coalesce(c.offers, false), coalesce(c.personal, false)) then
    insert into engine.person_choice values (v_me, p_installation_id, p_offers, p_personal) on conflict (account_id, installation_id) do update set offers = excluded.offers, personal = excluded.personal, at = now() returning * into c;
    insert into engine.person_choice_history (account_id, installation_id, offers, personal) values (v_me, p_installation_id, p_offers, p_personal);
    -- Switching suggestions off forgets what they were made from, at once.
    if not p_personal then delete from engine.seen_item s using engine.listing l where s.listing_id = l.listing_id and l.installation_id = p_installation_id and s.account_id = v_me; end if;
  end if;
  return jsonb_build_object('offers', coalesce(c.offers, false), 'personal', coalesce(c.personal, false));
end $$;
create function public.voiceup_engine_market_seen(p_listing_id uuid) returns void language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid());
begin
  insert into engine.seen_item (account_id, listing_id) select v_me, l.listing_id from engine.listing l join engine.person_choice c on c.installation_id = l.installation_id and c.account_id = v_me and c.personal where l.listing_id = p_listing_id and l.status = 'published' on conflict (account_id, listing_id) do update set times = least(engine.seen_item.times + 1, 1000), at = clock_timestamp();
  delete from engine.seen_item where account_id = v_me and listing_id in (select listing_id from engine.seen_item where account_id = v_me order by at desc offset 100);
end $$;
-- Fixed rules, not AI: goods of the categories this person looked at or bought in, what others buy most first, without what was bought already.
create function public.voiceup_engine_market_for_you(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  with me as (select c.account_id from engine.person_choice c where c.account_id = engine.actor_account(auth.uid()) and c.installation_id = p_installation_id and c.personal),
    likes as (select category, sum(w) w from (select l.category, s.times w from me join engine.seen_item s using (account_id) join engine.listing l using (listing_id) where l.installation_id = p_installation_id union all select l.category, 3 from me join engine.trade_order o on o.buyer_account = me.account_id join engine.listing l using (listing_id) where o.installation_id = p_installation_id and o.status <> 'cancelled') x group by category)
  select coalesce(jsonb_agg(jsonb_build_object('listingId', listing_id, 'title', title, 'priceMinor', price_minor, 'currency', currency) order by w desc, sold desc, listing_id), '[]') from (select l.listing_id, l.title, l.price_minor, l.currency, k.w, (select count(*) from engine.trade_order o where o.listing_id = l.listing_id and o.status <> 'cancelled') sold from likes k join engine.listing l on l.category = k.category and l.installation_id = p_installation_id
    where l.status = 'published' and (l.stock is null or l.stock > 0) and engine.participant_covers(p_installation_id, l.membership_id, l.territory, l.category) and not exists (select 1 from me join engine.trade_order o on o.buyer_account = me.account_id where o.listing_id = l.listing_id) order by k.w desc, 6 desc limit 8) y
$$;
create function public.voiceup_engine_market_winback(p_installation_id uuid, p_days integer, p_message text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_ids uuid[]; v_all bigint;
begin
  perform engine.require_operator(p_installation_id); if p_days is null or p_days not between 14 and 730 then perform engine.fail('400', 'invalid_period'); end if;
  select count(*), array_agg(b.a) filter (where c.offers and not exists (select 1 from engine.offer_sent s where s.installation_id = p_installation_id and s.account_id = b.a and s.at > now() - interval '30 days')) into v_all, v_ids from (select buyer_account a, max(created_at) at from engine.trade_order where installation_id = p_installation_id and status <> 'cancelled' group by 1) b left join engine.person_choice c on c.account_id = b.a and c.installation_id = p_installation_id where b.at < now() - make_interval(days => p_days);
  if p_message is not null and v_ids is not null then
    if char_length(btrim(p_message)) not between 3 and 160 then perform engine.fail('400', 'invalid_message'); end if;
    insert into engine.offer_sent (installation_id, account_id, message) select p_installation_id, x, btrim(p_message) from unnest(v_ids) x; insert into engine.notice (account_id, installation_id, kind, subject_id, title) select x, p_installation_id, 'offer', p_installation_id, btrim(p_message) from unnest(v_ids) x;
  end if;
  return jsonb_build_object('away', v_all, 'mayWrite', coalesce(cardinality(v_ids), 0), 'sent', p_message is not null);
end $$;
-- Points left alone for the time the marketplace set come to an end.
create function public.voiceup_engine_rewards_tick() returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare n integer;
begin
  insert into engine.point_entry (installation_id, account_id, points, kind, source_key) select e.installation_id, e.account_id, -sum(e.points), 'ended', max(e.entry_id)::text from engine.point_entry e join engine.reward_setting r using (installation_id) where r.rest_days is not null group by e.installation_id, e.account_id, r.rest_days having sum(e.points) > 0 and max(e.at) < now() - make_interval(days => r.rest_days) on conflict do nothing;
  get diagnostics n = row_count; return jsonb_build_object('ended', n);
end $$;
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions'] when 'buyer' then array['points', 'choices', 'seen'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
    when 'rewards' then 'select r.installation_id::text, engine.camel(to_jsonb(r)) || jsonb_build_object(''levels'', (select jsonb_agg(engine.camel(to_jsonb(l)) order by l.points) from engine.reward_level l where l.installation_id = $1), ''gifts'', (select jsonb_agg(engine.camel(to_jsonb(g)) order by g.name) from engine.gift g where g.installation_id = $1)) from engine.reward_setting r where r.installation_id = $1'
    when 'points' then 'select lpad(e.entry_id::text, 20, ''0''), engine.camel(to_jsonb(e) - ''account_id'' - ''source_key'')' || case p_scope when 'buyer' then '' else ' || jsonb_build_object(''buyer'', engine.export_label($5, e.account_id))' end || ' from engine.point_entry e where e.installation_id = $1' || case p_scope when 'buyer' then ' and e.account_id = $2' else '' end
    when 'choices' then 'select lpad(h.entry_id::text, 20, ''0''), jsonb_build_object(''offers'', h.offers, ''personal'', h.personal, ''at'', h.at) from engine.person_choice_history h where h.installation_id = $1 and h.account_id = $2'
    when 'seen' then 'select i.listing_id::text, jsonb_build_object(''title'', l.title, ''times'', i.times, ''at'', i.at) from engine.seen_item i join engine.listing l using (listing_id) where l.installation_id = $1 and i.account_id = $2'
    when 'partners' then 'select p.partner_id::text, engine.camel(to_jsonb(p) - ''account_id'') || jsonb_build_object(''money'', engine.partner_money(p.partner_id)) from engine.partner p where p.installation_id = $1'
    when 'bundles' then 'select b.bundle_id::text, engine.camel(to_jsonb(b)) || jsonb_build_object(''items'', (select jsonb_agg(engine.camel(to_jsonb(i) - ''bundle_id'')) from engine.bundle_item i where i.bundle_id = b.bundle_id)) from engine.bundle b where b.installation_id = $1' || replace(s.mine, 'l.membership_id', 'b.membership_id')
    when 'promotions' then 'select p.promotion_id::text, engine.camel(to_jsonb(p)) from engine.promotion p join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'placePrices' then 'select p.price_id::text, engine.camel(to_jsonb(p)) from engine.place_price p join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'sales' then 'select p.listing_id::text, engine.camel(to_jsonb(p)) from engine.sale p join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'placeRules' then 'select r.rule_id::text, engine.camel(to_jsonb(r) - ''changed_by'') from engine.place_rule r where r.installation_id = $1'
    when 'buyerGroups' then 'select g.group_id::text, engine.camel(to_jsonb(g)) || jsonb_build_object(''members'', (select count(*) from engine.buyer_group_member m where m.group_id = g.group_id and m.status = ''in'')) from engine.buyer_group g where g.installation_id = $1'
    when 'staff' then 'select s.staff_id::text, jsonb_build_object(''role'', r.name, ''duties'', r.duties, ''territory'', s.territory, ''status'', s.status) from engine.staff s join engine.staff_role r using (role_id) where s.installation_id = $1'
    when 'listingFiles' then 'select m.media_id::text, engine.camel(to_jsonb(m) - ''content'' - ''small'' - ''decided_by'') || jsonb_build_object(''content'', encode(m.content, ''base64'')) from engine.listing_media m join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'listingWords' then 'select w.listing_id::text, jsonb_build_object(''listingId'', w.listing_id, ''live'', w.live, ''waiting'', w.waiting) from engine.listing_words w join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine end from s
$$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_rewards', 'voiceup_engine_market_reward_desk', 'voiceup_engine_market_save_rewards', 'voiceup_engine_market_arrive', 'voiceup_engine_market_invite_step', 'voiceup_engine_market_redeem', 'voiceup_engine_market_claim_gift', 'voiceup_engine_market_claim_step', 'voiceup_engine_market_partner', 'voiceup_engine_market_my_bundles', 'voiceup_engine_market_save_bundle', 'voiceup_engine_market_bundles', 'voiceup_engine_market_promotions', 'voiceup_engine_market_promote', 'voiceup_engine_market_promotion_step', 'voiceup_engine_market_promoted', 'voiceup_engine_market_promo_open', 'voiceup_engine_market_choices', 'voiceup_engine_market_seen', 'voiceup_engine_market_for_you', 'voiceup_engine_market_winback', 'voiceup_engine_rewards_tick']::text[])) or (n.nspname = 'engine' and p.proname = any(array['new_code', 'points_of', 'points_ever', 'give_points', 'phone_of', 'growth_order', 'reward_invite', 'growth_refund', 'partner_money']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_promoted', 'voiceup_engine_market_promo_open', 'voiceup_engine_market_bundles') then array['authenticated', 'anon'] else case when f.proname in ('voiceup_engine_rewards_tick') then array['service_role'] else array['authenticated'] end end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
