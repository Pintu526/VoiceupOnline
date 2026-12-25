-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): a seller's own helpers with duties, sales over the counter, waiting for a free time, files with help requests, help pages people can read first,
-- notes about work on the service, and support from one level to the next (marketplace to SaaS business to VoiceUp). Extends 20261224183000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.seller_helper (
  helper_id uuid primary key default gen_random_uuid(), membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict, email text not null check (email = lower(btrim(email)) and email ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' and char_length(email) <= 254),
  duties text[] not null check (cardinality(duties) between 1 and 4 and duties <@ array['goods', 'orders', 'talk', 'money']), account_id uuid references public.voiceup_accounts(account_id) on delete restrict, status text not null default 'invited' check (status in ('invited', 'active', 'declined', 'ended')), revision integer not null default 1, at timestamptz not null default now()
);
create unique index seller_helper_one_idx on engine.seller_helper (membership_id, email) where status in ('invited', 'active');
create index seller_helper_account_idx on engine.seller_helper (account_id) where status = 'active';
create table engine.counter_sale (
  sale_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict, number integer not null, items jsonb not null, total_minor bigint not null check (total_minor >= 0), currency text not null,
  method text not null check (method in ('cash', 'upi', 'card', 'other')), reference text not null default '' check (char_length(reference) <= 80), sold_by uuid not null references public.voiceup_accounts(account_id) on delete restrict, at timestamptz not null default now(), undone_at timestamptz, creation_key text not null check (char_length(creation_key) between 8 and 128), unique (membership_id, number), unique (membership_id, creation_key)
);
create index counter_sale_idx on engine.counter_sale (membership_id, at desc);
create table engine.slot_wait (listing_id uuid not null references engine.listing(listing_id) on delete cascade, account_id uuid not null references public.voiceup_accounts(account_id) on delete cascade, day date not null, at timestamptz not null default clock_timestamp(), told_at timestamptz, primary key (listing_id, account_id, day));
create table engine.help_file (file_id uuid primary key default gen_random_uuid(), request_id uuid not null references engine.help_request(request_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, by_desk boolean not null, name text not null check (char_length(btrim(name)) between 1 and 120), mime text not null check (mime in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')), size integer not null check (size between 1 and 1048576), content bytea not null, at timestamptz not null default now());
create index help_file_idx on engine.help_file (request_id, at);
create table engine.help_article (article_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, title jsonb not null, body jsonb not null, topic text not null default '' check (char_length(topic) <= 60), place integer not null default 0 check (place between 0 and 1000), live boolean not null default false, helped integer not null default 0, not_helped integer not null default 0, revision integer not null default 1, updated_at timestamptz not null default now());
create index help_article_idx on engine.help_article (installation_id, place);
create table engine.service_note (note_id uuid primary key default gen_random_uuid(), business_id uuid references engine.saas_business(business_id) on delete restrict, installation_id uuid references engine.marketplace(installation_id) on delete restrict, kind text not null check (kind in ('problem', 'work', 'solved')), words jsonb not null, starts_at timestamptz not null default now(), ends_at timestamptz, created_by uuid not null, at timestamptz not null default now(), check (business_id is null or installation_id is null), check (ends_at is null or ends_at > starts_at));
create table engine.desk_request (request_id uuid primary key default gen_random_uuid(), level text not null check (level in ('business', 'platform')), business_id uuid not null references engine.saas_business(business_id) on delete restrict, installation_id uuid references engine.marketplace(installation_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, title text not null check (char_length(btrim(title)) between 3 and 160), status text not null default 'open' check (status in ('open', 'answered', 'solved')), creation_key text not null check (char_length(creation_key) between 8 and 128), at timestamptz not null default now(), waits_since timestamptz default now(), check ((level = 'business') = (installation_id is not null)), unique (account_id, creation_key));
create index desk_request_idx on engine.desk_request (level, business_id, status, at);
create table engine.desk_message (message_id bigint generated always as identity primary key, request_id uuid not null references engine.desk_request(request_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, by_desk boolean not null, body text not null check (char_length(btrim(body)) between 1 and 4000), at timestamptz not null default now());
create index desk_message_idx on engine.desk_message (request_id, message_id);
do $$ declare t text; r text; begin
  foreach t in array array['seller_helper', 'counter_sale', 'slot_wait', 'help_file', 'help_article', 'service_note', 'desk_request', 'desk_message'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
/* Three short texts, English always. */
create function engine.words_ok(p jsonb, p_most integer) returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(jsonb_typeof(p) = 'object' and char_length(btrim(p ->> 'en')) between 1 and p_most and not exists (select 1 from jsonb_each(p) e where e.key not in ('en', 'hi', 'or') or jsonb_typeof(e.value) <> 'string' or char_length(e.value #>> '{}') > p_most), false)
$$;
-- ---------------------------------------------------------------- a seller's helpers
create function engine.helps_with(p_membership uuid) returns engine.seller_helper language sql stable set search_path = pg_catalog, engine as $$ select h from engine.seller_helper h join engine.membership m using (membership_id) where h.membership_id = p_membership and h.status = 'active' and m.status = 'active' and h.account_id = engine.actor_account(auth.uid()) limit 1 $$;
/* The owner of a shop may do everything; a helper only what the duties say. */
create function engine.helper_may(p_membership uuid, p_duty text) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(engine.member_account(p_membership) = engine.actor_account(auth.uid()), false) or coalesce(p_duty = any((engine.helps_with(p_membership)).duties), false)
$$;
create or replace function engine.owns_membership(p_membership uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select exists (select 1 from engine.membership where membership_id = p_membership and status = 'active' and account_id = engine.actor_account(auth.uid())) or (engine.helps_with(p_membership)).helper_id is not null
$$;
create or replace function engine.my_selling_membership(p_installation uuid, p_kind text) returns uuid language sql stable set search_path = pg_catalog, engine as $$
  select m.membership_id from engine.membership m
  join engine.installation i on i.installation_id = m.installation_id and i.status = 'active'
  join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version
  where m.installation_id = p_installation and m.status = 'active' and (m.account_id = engine.actor_account(auth.uid()) or exists (select 1 from engine.seller_helper h where h.membership_id = m.membership_id and h.status = 'active' and h.account_id = engine.actor_account(auth.uid())))
    and m.role_key <> 'installation-admin'
    and coalesce(v.roles -> m.role_key, '[]') ? engine.portal_action(case p_kind when 'product' then 'seller' when 'service' then 'provider' end)
  order by m.account_id <> engine.actor_account(auth.uid()), m.created_at limit 1
$$;
create or replace function engine.portal_access(p_user uuid, p_installation uuid, p_portal text)
returns table (role_key text, scope_path text[]) language sql stable set search_path = pg_catalog, engine as $$
  select m.role_key, m.scope_path
  from engine.installation i
  join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version
  join engine.membership m on m.installation_id = i.installation_id and m.status = 'active'
  where i.installation_id = p_installation and i.status = 'active' and m.account_id = engine.actor_account(p_user)
    and engine.portal_action(p_portal) is not null
    and (p_portal <> 'admin' or cardinality(m.scope_path) = 0)
    and (m.role_key = 'installation-admin'
      or coalesce(v.roles -> m.role_key, '[]'::jsonb) ? engine.portal_action(p_portal)
      or (p_portal <> 'admin' and engine.role_predates_portals(v.application_id, v.version, m.role_key)
          and exists (select 1 from engine.portal_confirmation c where c.membership_id = m.membership_id and c.portal = p_portal)))
  union all
  -- A seller's helper comes in by the shop that was entrusted to them.
  select m.role_key, m.scope_path from engine.installation i join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version join engine.membership m on m.installation_id = i.installation_id and m.status = 'active' join engine.seller_helper h on h.membership_id = m.membership_id and h.status = 'active'
  where i.installation_id = p_installation and i.status = 'active' and h.account_id = engine.actor_account(p_user) and p_portal in ('seller', 'provider') and coalesce(v.roles -> m.role_key, '[]'::jsonb) ? engine.portal_action(p_portal)
$$;
/* What a helper changes is checked where it is written, whichever function wrote it. Arguments: the duty, and how the row names its shop. */
create function engine.helper_guard() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare r jsonb := to_jsonb(case when tg_op = 'DELETE' then old else new end); m uuid; h engine.seller_helper;
begin
  if auth.uid() is null then return null; end if;
  m := case tg_argv[1] when 'membership' then (r ->> 'membership_id')::uuid when 'listing' then (select membership_id from engine.listing where listing_id = (r ->> 'listing_id')::uuid) when 'order' then (select membership_id from engine.trade_order where order_id = (r ->> 'order_id')::uuid) else (select l.membership_id from engine.enquiry e join engine.listing l using (listing_id) where e.enquiry_id = (r ->> 'enquiry_id')::uuid) end;
  if m is null then return null; end if; h := engine.helps_with(m); if h.helper_id is null then return null; end if;
  -- As a buyer the same person is an ordinary buyer.
  if tg_argv[1] = 'order' and exists (select 1 from engine.trade_order where order_id = (r ->> 'order_id')::uuid and buyer_account = h.account_id) or (tg_table_name = 'trade_order' and (r ->> 'buyer_account')::uuid = h.account_id) or (tg_table_name in ('enquiry_message', 'trade_message') and coalesce((r ->> 'by_seller')::boolean, r ->> 'side' = 'seller') = false) then return null; end if;
  if not tg_argv[0] = any(h.duties) then perform engine.fail('403', case tg_argv[0] when 'owner' then 'owner_only' else 'not_your_duty' end, tg_argv[0]); end if; return null;
end $$;
create trigger helper_goods after insert or update of title, description, category, territory, price_minor, status on engine.listing for each row execute function engine.helper_guard('goods', 'membership');
create trigger helper_goods_price after insert or update or delete on engine.place_price for each row execute function engine.helper_guard('goods', 'listing');
create trigger helper_goods_sale after insert or update or delete on engine.sale for each row execute function engine.helper_guard('goods', 'listing');
create trigger helper_goods_media after insert or delete on engine.listing_media for each row execute function engine.helper_guard('goods', 'listing');
create trigger helper_goods_bundle after insert or update on engine.bundle for each row execute function engine.helper_guard('goods', 'membership');
create trigger helper_orders after update on engine.trade_order for each row execute function engine.helper_guard('orders', 'membership');
create trigger helper_orders_parcel after insert or update on engine.parcel for each row execute function engine.helper_guard('orders', 'order');
create trigger helper_talk after insert on engine.enquiry_message for each row execute function engine.helper_guard('talk', 'enquiry');
create trigger helper_talk_order after insert on engine.trade_message for each row execute function engine.helper_guard('orders', 'order');
create trigger helper_money after insert on engine.order_payment for each row execute function engine.helper_guard('money', 'order');
create trigger helper_money_back after insert or update on engine.order_refund for each row execute function engine.helper_guard('money', 'order');
create trigger helper_money_coupon after insert or update on engine.coupon for each row execute function engine.helper_guard('money', 'membership');
create trigger helper_owner_name after insert or update on engine.participant_profile for each row execute function engine.helper_guard('owner', 'membership');
create trigger helper_owner_business after insert or update on engine.seller_business for each row execute function engine.helper_guard('owner', 'membership');
create trigger helper_owner_connection after insert or update on engine.connection for each row execute function engine.helper_guard('owner', 'membership');
create trigger helper_owner_agreement after insert or update on engine.supply_agreement for each row execute function engine.helper_guard('owner', 'membership');
create trigger helper_owner_maker after insert or update on engine.maker_claim for each row execute function engine.helper_guard('owner', 'membership');
create trigger helper_owner_paper after insert or update on engine.trust_paper for each row execute function engine.helper_guard('owner', 'membership');
create or replace function engine.order_side(o engine.trade_order) returns text language sql stable set search_path = pg_catalog, engine as $$
  select case when o.buyer_account = engine.actor_account(auth.uid()) then 'buyer' when engine.owns_membership(o.membership_id) and (engine.helper_may(o.membership_id, 'orders') or engine.helper_may(o.membership_id, 'money')) then 'seller'
    when engine.may(o.installation_id, 'cases', o.territory) and exists (select 1 from engine.dispute d where d.order_id = o.order_id) then 'operator' end
$$;
create or replace function engine.customer_side(p_installation uuid, p_own boolean) returns uuid language plpgsql stable set search_path = pg_catalog, engine as $$
declare v uuid;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if not coalesce(p_own, false) then perform engine.require_operator(p_installation); return null; end if;
  v := engine.coupon_member(p_installation); if v is null then perform engine.fail('403', 'selling_role_required'); end if; if not (engine.helper_may(v, 'orders') or engine.helper_may(v, 'money')) then perform engine.fail('403', 'not_your_duty', 'orders'); end if; return v;
end $$;
create or replace function public.voiceup_engine_market_orders(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage'); v_me uuid := engine.actor_account(auth.uid());
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(x.j order by x.created_at desc) from (select o.created_at, jsonb_build_object('orderId', o.order_id, 'title', o.title, 'seller', p.display_name, 'quantity', o.quantity,
      'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'revision', o.revision, 'scheduledFor', o.scheduled_for, 'fromQuotation', o.quotation_id is not null, 'at', o.created_at,
      'my', case when o.buyer_account = v_me then 'buyer' when engine.owns_membership(o.membership_id) then 'seller' else 'admin' end)
      || case when v_admin or engine.owns_membership(o.membership_id) then jsonb_build_object('commissionMinor', o.marketplace_commission_minor) else '{}' end j
    from engine.trade_order o join engine.participant_profile p using (membership_id)
    where o.installation_id = p_installation_id and (v_admin or o.buyer_account = v_me or o.membership_id in (select m.membership_id from engine.membership m where m.installation_id = p_installation_id and (m.account_id = v_me or m.membership_id in (select h.membership_id from engine.seller_helper h where h.account_id = v_me)) and engine.owns_membership(m.membership_id) and (engine.helper_may(m.membership_id, 'orders') or engine.helper_may(m.membership_id, 'money')))) /* whose orders is asked once per shop, not once per order */ order by o.created_at desc limit 200) x), '[]');
end $$;
create or replace function engine.pays_for(s engine.commercial_subscription) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select auth.uid() is not null and case s.subject_type when 'saas_business' then engine.saas_can(auth.uid(), s.business_id, 'commerce') when 'marketplace' then engine.is_installation_admin_any_state(auth.uid(), s.installation_id) else engine.member_account(s.membership_id) = engine.actor_account(auth.uid()) end
$$;
/* A helper with the duty also hears what the shop hears. */
create function engine.tell_helpers() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare v_member uuid; v_duty text;
begin
  if new.kind ~ '^(order_|booking_|parcel_|return_|exchange|payment|dispute)' then select membership_id into v_member from engine.trade_order where order_id = new.subject_id; v_duty := case when new.kind ~ '^payment' then 'money' else 'orders' end;
  elsif new.kind in ('stock_low', 'stock_expired', 'question_new') then select membership_id into v_member from engine.listing where listing_id = new.subject_id; v_duty := case when new.kind = 'question_new' then 'talk' else 'goods' end; end if;
  if v_member is not null and engine.member_account(v_member) = new.account_id then insert into engine.notice (account_id, installation_id, kind, subject_id, title) select h.account_id, new.installation_id, new.kind, new.subject_id, new.title from engine.seller_helper h where h.membership_id = v_member and h.status = 'active' and v_duty = any(h.duties) and h.account_id is distinct from engine.actor_account(auth.uid()); end if; return null;
end $$;
create trigger notice_helpers after insert on engine.notice for each row execute function engine.tell_helpers();
create function public.voiceup_engine_market_team(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); v uuid := engine.coupon_member(p_installation_id); h engine.seller_helper;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; h := engine.helps_with(v);
  return jsonb_build_object('owner', v is not null and h.helper_id is null, 'duties', case when v is null then '[]' when h.helper_id is null then '["goods", "orders", "talk", "money"]' else to_jsonb(h.duties) end, 'shop', (select display_name from engine.participant_profile where membership_id = v),
    'people', case when v is not null and h.helper_id is null then coalesce((select jsonb_agg(jsonb_build_object('helperId', helper_id, 'email', email, 'duties', to_jsonb(duties), 'status', status, 'revision', revision) order by status, email) from engine.seller_helper where membership_id = v and status in ('invited', 'active')), '[]') else '[]' end,
    'invitations', coalesce((select jsonb_agg(jsonb_build_object('helperId', x.helper_id, 'shop', p.display_name, 'duties', to_jsonb(x.duties))) from engine.seller_helper x join engine.participant_profile p using (membership_id) where p.installation_id = p_installation_id and x.status = 'invited' and x.email = engine.my_verified_email()), '[]'),
    'helping', coalesce((select jsonb_agg(jsonb_build_object('helperId', x.helper_id, 'shop', p.display_name, 'duties', to_jsonb(x.duties))) from engine.seller_helper x join engine.participant_profile p using (membership_id) where p.installation_id = p_installation_id and x.status = 'active' and x.account_id = v_me), '[]'));
end $$;
create function public.voiceup_engine_market_team_save(p_installation_id uuid, p_helper_id uuid, p_email text, p_duties text[], p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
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
create function public.voiceup_engine_market_team_step(p_helper_id uuid, p_step text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare h engine.seller_helper; v_me uuid := engine.actor_account(auth.uid()); v_inst uuid; v_owner boolean; v text;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; select * into h from engine.seller_helper where helper_id = p_helper_id for update; v_owner := engine.member_account(h.membership_id) = v_me; select installation_id into v_inst from engine.participant_profile where membership_id = h.membership_id;
  v := case when p_step in ('accept', 'decline') and h.status = 'invited' and h.email = engine.my_verified_email() then case p_step when 'accept' then 'active' else 'declined' end when p_step = 'end' and h.status in ('invited', 'active') and (v_owner or h.account_id = v_me) then 'ended' end;
  if v is null then perform engine.fail('404', 'person_not_found'); end if; if v = 'active' and v_owner then perform engine.fail('422', 'that_is_you'); end if;
  update engine.seller_helper set status = v, account_id = case when v = 'active' then v_me else account_id end, revision = revision + 1 where helper_id = p_helper_id; perform engine.log_trade(v_inst, 'profile', h.membership_id, 'helper_' || v, jsonb_build_object('helperId', p_helper_id));
  if not v_owner then perform engine.tell(engine.member_account(h.membership_id), v_inst, 'helper_answer', h.membership_id, h.email); end if; return jsonb_build_object('status', v);
end $$;
-- ---------------------------------------------------------------- sales over the counter
create function public.voiceup_engine_market_counter_sell(p_installation_id uuid, p_input jsonb, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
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
create function public.voiceup_engine_market_counter_undo(p_sale_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare s engine.counter_sale; x jsonb; y jsonb; b engine.stock_lot;
begin
  select * into s from engine.counter_sale where sale_id = p_sale_id for update; if s.sale_id is null or not engine.owns_membership(s.membership_id) then perform engine.fail('404', 'sale_not_found'); end if; if not engine.helper_may(s.membership_id, 'money') then perform engine.fail('403', 'not_your_duty', 'money'); end if;
  if s.undone_at is not null then return jsonb_build_object('undone', true); end if; if s.at < now() - interval '30 days' then perform engine.fail('422', 'too_late_to_change'); end if;
  for x in select e from jsonb_array_elements(s.items) e order by e ->> 'listingId', e ->> 'variantId' loop
    perform 1 from engine.listing where listing_id = (x ->> 'listingId')::uuid for update;
    for y in select * from jsonb_array_elements(x -> 'lots') loop update engine.stock_lot set quantity = quantity + (y ->> 'quantity')::integer where lot_id = (y ->> 'lotId')::uuid returning * into b; perform engine.stock_note(b, (y ->> 'quantity')::integer, 'returned', null, 'counter', 'uncounter:' || s.sale_id || b.lot_id); end loop;
    perform engine.shift_stock((x ->> 'listingId')::uuid, (x ->> 'variantId')::uuid, (x ->> 'quantity')::integer);
  end loop;
  update engine.counter_sale set undone_at = now() where sale_id = p_sale_id; perform engine.log_trade(s.installation_id, 'profile', s.membership_id, 'counter_undone', jsonb_build_object('saleId', p_sale_id)); return jsonb_build_object('undone', true);
end $$;
create function public.voiceup_engine_market_counter_desk(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.my_selling_membership(p_installation_id, 'product');
begin
  if v is null then perform engine.fail('403', 'selling_role_required'); end if;
  return jsonb_build_object('goods', coalesce((select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'code', p.code, 'priceMinor', l.price_minor, 'currency', l.currency, 'stock', l.stock, 'options', coalesce((select jsonb_agg(jsonb_build_object('variantId', w.variant_id, 'label', w.label, 'priceMinor', w.price_minor, 'stock', w.stock) order by w.label) from engine.listing_variant w where w.listing_id = l.listing_id and w.active), '[]')) order by l.title) from engine.listing l left join engine.product_offer pf using (listing_id) left join engine.product p using (product_id) where l.membership_id = v and l.kind = 'product' and l.status = 'published'), '[]'),
    'sales', case when engine.helper_may(v, 'orders') or engine.helper_may(v, 'money') then coalesce((select jsonb_agg(jsonb_build_object('saleId', sale_id, 'number', number, 'items', (select jsonb_agg(e - 'lots') from jsonb_array_elements(items) e), 'totalMinor', total_minor, 'currency', currency, 'method', method, 'reference', reference, 'at', at, 'undone', undone_at is not null) order by at desc) from (select * from engine.counter_sale where membership_id = v order by at desc limit 50) s), '[]') else '[]' end,
    'days', coalesce((select jsonb_agg(jsonb_build_object('day', d, 'method', method, 'currency', currency, 'totalMinor', t, 'n', n) order by d desc, method) from (select (at at time zone 'Asia/Kolkata')::date d, method, currency, sum(total_minor) t, count(*) n from engine.counter_sale where membership_id = v and undone_at is null and at > now() - interval '31 days' and (engine.helper_may(v, 'orders') or engine.helper_may(v, 'money')) group by 1, 2, 3) x), '[]'));
end $$;
-- ---------------------------------------------------------------- waiting for a free time
create function public.voiceup_engine_market_wait_for(p_listing_id uuid, p_day date, p_on boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.actor_account(auth.uid()); l engine.listing;
begin
  if v is null then perform engine.fail('401', 'authentication_required'); end if; select * into l from engine.listing where listing_id = p_listing_id and status = 'published' and kind = 'service'; if not found or not engine.marketplace_live(l.installation_id) then perform engine.fail('404', 'listing_not_found'); end if;
  if p_on is null then null; elsif not p_on then delete from engine.slot_wait where listing_id = p_listing_id and account_id = v and day = p_day;
  else
    if p_day is null or p_day < (now() at time zone 'Asia/Kolkata')::date or p_day > current_date + 366 then perform engine.fail('400', 'invalid_day'); end if; if (select count(*) from engine.slot_wait where account_id = v and told_at is null and day >= current_date) >= 20 then perform engine.fail('429', 'too_many_requests'); end if;
    insert into engine.slot_wait (listing_id, account_id, day) values (p_listing_id, v, p_day) on conflict (listing_id, account_id, day) do update set told_at = null, at = clock_timestamp() where engine.slot_wait.told_at is not null; end if;
  return coalesce((select jsonb_agg(day order by day) from engine.slot_wait where listing_id = p_listing_id and account_id = v and told_at is null and day >= current_date), '[]');
end $$;
/* Looked at when everything is done: a booking that only moved, or was taken by somebody else at once, frees nothing. The first to wait is told, then the next after an hour. */
create function engine.slot_freed() returns trigger language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_day date; w engine.slot_wait; l engine.listing;
begin
  select (old.starts_at at time zone s.timezone)::date into v_day from engine.service_schedule s where s.listing_id = old.listing_id; if v_day is null or not exists (select 1 from engine.slot_wait where listing_id = old.listing_id and day = v_day and told_at is null) or not exists (select 1 from engine.service_slots(old.listing_id, v_day, 1) z where z.starts_at = old.starts_at and z.places > 0) then return null; end if;
  select * into w from engine.slot_wait where listing_id = old.listing_id and day = v_day and told_at is null and account_id is distinct from engine.actor_account(auth.uid()) order by at limit 1 for update skip locked; if w.account_id is null then return null; end if;
  update engine.slot_wait set told_at = now() where listing_id = w.listing_id and account_id = w.account_id and day = w.day; select * into l from engine.listing where listing_id = old.listing_id; insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (w.account_id, l.installation_id, 'slot_free', l.listing_id, left(l.title || ' · ' || to_char(v_day, 'YYYY-MM-DD'), 160)); return null;
end $$;
create constraint trigger slot_freed after update on engine.booking deferrable initially deferred for each row when (old.status = 'booked' and (new.status = 'cancelled' or new.starts_at is distinct from old.starts_at)) execute function engine.slot_freed();
create function engine.slot_tick() returns integer language plpgsql set search_path = pg_catalog, engine as $$
declare r record; w engine.slot_wait; n integer := 0;
begin
  -- Whoever was told an hour ago and did not book: the next one hears of it while the day still has a free time.
  for r in select x.listing_id, x.day, max(x.told_at) last from engine.slot_wait x where x.day >= current_date group by 1, 2 having bool_or(x.told_at is null) and max(x.told_at) between now() - interval '1 day' and now() - interval '1 hour' limit 100 loop
    if exists (select 1 from engine.service_slots(r.listing_id, r.day, 1) z where z.places > 0) then select * into w from engine.slot_wait where listing_id = r.listing_id and day = r.day and told_at is null order by at limit 1 for update skip locked;
      if w.account_id is not null then update engine.slot_wait set told_at = now() where listing_id = w.listing_id and account_id = w.account_id and day = w.day; insert into engine.notice (account_id, installation_id, kind, subject_id, title) select w.account_id, l.installation_id, 'slot_free', l.listing_id, left(l.title || ' · ' || to_char(r.day, 'YYYY-MM-DD'), 160) from engine.listing l where l.listing_id = r.listing_id; n := n + 1; end if; end if;
  end loop; delete from engine.slot_wait where day < current_date - 30; return n;
end $$;
create or replace function engine.message_tidy() returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare a integer; b integer;
begin
  delete from engine.message_out where finished_at < now() - interval '90 days'; get diagnostics a = row_count; update engine.ai_run set status = 'failed', problem = 'no_answer', cost_minor = estimate_minor, finished_at = now() where status = 'asked' and at < now() - interval '15 minutes'; get diagnostics b = row_count; return jsonb_build_object('removed', a, 'closed', b, 'freeTimes', engine.slot_tick());
end $$;
-- ---------------------------------------------------------------- files with a help request, and pages to read first
create function public.voiceup_engine_market_help_file(p_request_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare h engine.help_request := engine.my_help(p_request_id); v bytea; v_me uuid := engine.actor_account(auth.uid()); v_id uuid;
begin
  perform engine.only_keys(p_input, array['name', 'mime', 'content']); if h.status = 'solved' then perform engine.fail('422', 'request_solved'); end if; if length(coalesce(p_input ->> 'content', '')) > 1440000 then perform engine.fail('413', 'file_too_large'); end if;
  begin v := decode(p_input ->> 'content', 'base64'); exception when others then perform engine.fail('400', 'invalid_file'); end; if not engine.bytes_are(p_input ->> 'mime', v) then perform engine.fail('400', 'invalid_file'); end if; if (select count(*) from engine.help_file where request_id = p_request_id) >= 10 then perform engine.fail('429', 'too_many_files'); end if;
  begin insert into engine.help_file (request_id, account_id, by_desk, name, mime, size, content) values (p_request_id, v_me, h.account_id is distinct from v_me, btrim(p_input ->> 'name'), p_input ->> 'mime', length(v), v) returning file_id into v_id; exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_file'); end; return jsonb_build_object('fileId', v_id);
end $$;
create function public.voiceup_engine_market_help_files(p_request_id uuid, p_file_id uuid default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.my_help(p_request_id); if p_file_id is not null then return (select jsonb_build_object('name', name, 'mime', mime, 'content', encode(content, 'base64')) from engine.help_file where request_id = p_request_id and file_id = p_file_id); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('fileId', file_id, 'name', name, 'desk', by_desk, 'size', size, 'at', at) order by at) from engine.help_file where request_id = p_request_id), '[]');
end $$;
create function public.voiceup_engine_market_articles(p_installation_id uuid, p_desk boolean default false) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if p_desk then perform engine.require_whole_duty(p_installation_id, 'help'); elsif not engine.marketplace_live(p_installation_id) then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('articleId', article_id, 'title', title, 'body', body, 'topic', topic) || case when p_desk then jsonb_build_object('live', live, 'place', place, 'helped', helped, 'notHelped', not_helped, 'revision', revision) else '{}' end order by place, title ->> 'en') from engine.help_article where installation_id = p_installation_id and (p_desk or live)), '[]');
end $$;
create function public.voiceup_engine_market_save_article(p_installation_id uuid, p_article_id uuid, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare a engine.help_article;
begin
  perform engine.require_whole_duty(p_installation_id, 'help'); if p_article_id is not null then select * into a from engine.help_article where article_id = p_article_id and installation_id = p_installation_id for update; if a.article_id is null then perform engine.fail('404', 'article_not_found'); end if; if a.revision is distinct from p_expected_revision then perform engine.fail('409', 'article_revision_conflict', a.revision::text); end if; end if;
  if p_input is null and p_article_id is not null then delete from engine.help_article where article_id = p_article_id; return jsonb_build_object('removed', true); end if;
  perform engine.only_keys(p_input, array['title', 'body', 'topic', 'place', 'live']); if not engine.words_ok(p_input -> 'title', 160) or not engine.words_ok(p_input -> 'body', 8000) then perform engine.fail('400', 'invalid_article'); end if; if p_article_id is null and (select count(*) from engine.help_article where installation_id = p_installation_id) >= 300 then perform engine.fail('429', 'too_many_articles'); end if;
  begin
    if p_article_id is null then insert into engine.help_article (installation_id, title, body, topic, place, live) values (p_installation_id, p_input -> 'title', p_input -> 'body', btrim(coalesce(p_input ->> 'topic', '')), coalesce((p_input ->> 'place')::integer, 0), coalesce((p_input ->> 'live')::boolean, false)) returning * into a;
    else update engine.help_article set title = p_input -> 'title', body = p_input -> 'body', topic = btrim(coalesce(p_input ->> 'topic', '')), place = coalesce((p_input ->> 'place')::integer, 0), live = coalesce((p_input ->> 'live')::boolean, false), revision = revision + 1, updated_at = now() where article_id = p_article_id returning * into a; end if;
  exception when check_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_article'); end; return jsonb_build_object('articleId', a.article_id, 'revision', a.revision);
end $$;
create function public.voiceup_engine_market_article_helped(p_article_id uuid, p_helped boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if; update engine.help_article set helped = helped + (p_helped is true)::integer, not_helped = not_helped + (p_helped is false)::integer where article_id = p_article_id and live; return jsonb_build_object('counted', found); end $$;
-- ---------------------------------------------------------------- notes about the service
create function engine.may_note(p_level text, p_id uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$ select auth.uid() is not null and coalesce(case p_level when 'platform' then p_id is null and engine.is_platform_admin() when 'business' then engine.saas_can(auth.uid(), p_id, 'manage') when 'marketplace' then engine.is_operator(p_id) end, false) $$;
create function public.voiceup_engine_service_notes(p_level text, p_id uuid, p_note_id uuid default null, p_input jsonb default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.may_note(p_level, p_id) then perform engine.fail('404', 'service_not_found'); end if;
  if p_input is not null then perform engine.only_keys(p_input, array['kind', 'words', 'startsAt', 'endsAt']); if not engine.words_ok(p_input -> 'words', 500) then perform engine.fail('400', 'invalid_note'); end if;
    begin
      if p_note_id is null then insert into engine.service_note (business_id, installation_id, kind, words, starts_at, ends_at, created_by) values (case when p_level = 'business' then p_id end, case when p_level = 'marketplace' then p_id end, p_input ->> 'kind', p_input -> 'words', coalesce((p_input ->> 'startsAt')::timestamptz, now()), (p_input ->> 'endsAt')::timestamptz, auth.uid());
      else update engine.service_note set kind = p_input ->> 'kind', words = p_input -> 'words', starts_at = coalesce((p_input ->> 'startsAt')::timestamptz, starts_at), ends_at = (p_input ->> 'endsAt')::timestamptz where note_id = p_note_id and business_id is not distinct from case when p_level = 'business' then p_id end and installation_id is not distinct from case when p_level = 'marketplace' then p_id end; if not found then perform engine.fail('404', 'note_not_found'); end if; end if;
    exception when check_violation or not_null_violation or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_note'); end; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('noteId', note_id, 'kind', kind, 'words', words, 'startsAt', starts_at, 'endsAt', ends_at) order by starts_at desc) from (select * from engine.service_note where business_id is not distinct from case when p_level = 'business' then p_id end and installation_id is not distinct from case when p_level = 'marketplace' then p_id end order by starts_at desc limit 50) x), '[]');
end $$;
/* What concerns this marketplace now or within a week, from all three levels. */
create function public.voiceup_engine_market_service_notes(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('noteId', n.note_id, 'kind', n.kind, 'words', n.words, 'startsAt', n.starts_at, 'endsAt', n.ends_at, 'soon', n.starts_at > now()) order by n.starts_at desc), '[]') from engine.service_note n join engine.marketplace m on m.installation_id = p_installation_id
  where (n.installation_id = m.installation_id or n.business_id = m.business_id or (n.installation_id is null and n.business_id is null)) and n.starts_at < now() + interval '7 days' and coalesce(n.ends_at, case when n.kind = 'solved' then n.starts_at + interval '1 day' else 'infinity' end) > now()
$$;
-- ---------------------------------------------------------------- support from the level above
create function engine.desk_side(r engine.desk_request) returns text language sql stable set search_path = pg_catalog, engine as $$
  select case when auth.uid() is null then null when r.level = 'business' and engine.saas_can(auth.uid(), r.business_id, 'manage') then 'desk' when r.level = 'platform' and engine.is_platform_admin() then 'desk' when r.level = 'business' and engine.is_installation_admin_any_state(auth.uid(), r.installation_id) then 'asker' when r.level = 'platform' and engine.saas_can(auth.uid(), r.business_id, 'read') then 'asker' end
$$;
create function public.voiceup_engine_desk_ask(p_level text, p_business_id uuid, p_installation_id uuid, p_title text, p_body text, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.actor_account(auth.uid()); r engine.desk_request; v_business uuid := p_business_id;
begin
  if v is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_level = 'business' then select business_id into v_business from engine.marketplace where installation_id = p_installation_id; if v_business is null or not engine.is_installation_admin_any_state(auth.uid(), p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  elsif p_level = 'platform' then if p_installation_id is not null or not engine.saas_can(auth.uid(), p_business_id, 'read') then perform engine.fail('404', 'business_not_found'); end if; else perform engine.fail('400', 'invalid_request'); end if;
  perform pg_advisory_xact_lock(hashtextextended('desk:' || v, 0)); select * into r from engine.desk_request where account_id = v and creation_key = p_idempotency_key; if found then return jsonb_build_object('requestId', r.request_id); end if; if (select count(*) from engine.desk_request where account_id = v and at > now() - interval '1 day') >= 20 then perform engine.fail('429', 'too_many_requests'); end if;
  begin insert into engine.desk_request (level, business_id, installation_id, account_id, title, creation_key) values (p_level, v_business, case when p_level = 'business' then p_installation_id end, v, btrim(p_title), p_idempotency_key) returning * into r; insert into engine.desk_message (request_id, account_id, by_desk, body) values (r.request_id, v, false, btrim(p_body)); exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_request'); end; return jsonb_build_object('requestId', r.request_id);
end $$;
create function public.voiceup_engine_desk_requests(p_level text, p_business_id uuid, p_installation_id uuid, p_desk boolean) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('requestId', r.request_id, 'title', r.title, 'status', r.status, 'from', case when r.level = 'business' then (select name from engine.marketplace where installation_id = r.installation_id) else (select name from engine.saas_business where business_id = r.business_id) end, 'at', r.at, 'waitsSince', r.waits_since) order by r.status = 'solved', r.status <> 'open', r.waits_since, r.at desc)
    from (select * from engine.desk_request d where d.level = p_level and (p_business_id is null or d.business_id = p_business_id) and (p_installation_id is null or d.installation_id = p_installation_id) and engine.desk_side(d) = case when p_desk then 'desk' else 'asker' end order by d.at desc limit 100) r), '[]');
end $$;
create function public.voiceup_engine_desk_thread(p_request_id uuid, p_body text default null, p_solved boolean default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.desk_request; v_side text;
begin
  select * into r from engine.desk_request where request_id = p_request_id for update; v_side := engine.desk_side(r); if r.request_id is null or v_side is null then perform engine.fail('404', 'request_not_found'); end if;
  if p_body is not null then begin insert into engine.desk_message (request_id, account_id, by_desk, body) values (p_request_id, engine.actor_account(auth.uid()), v_side = 'desk', btrim(p_body)); exception when check_violation then perform engine.fail('400', 'invalid_request'); end; update engine.desk_request set status = case v_side when 'desk' then 'answered' else 'open' end, waits_since = case when v_side = 'asker' then coalesce(case when status = 'open' then waits_since end, now()) end where request_id = p_request_id returning * into r;
    if v_side = 'desk' and r.installation_id is not null then perform engine.tell(r.account_id, r.installation_id, 'desk_answer', r.request_id, r.title); end if; end if;
  if p_solved then update engine.desk_request set status = 'solved', waits_since = null where request_id = p_request_id returning * into r; end if;
  return jsonb_build_object('title', r.title, 'status', r.status, 'desk', v_side = 'desk', 'messages', (select jsonb_agg(jsonb_build_object('desk', by_desk, 'body', body, 'at', at) order by message_id) from engine.desk_message where request_id = p_request_id));
end $$;
-- ---------------------------------------------------------------- records leave with an export; a design brings its help pages
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders', 'trustNeeds', 'sellerPapers', 'visitPacks', 'exchanges', 'look', 'helpTopics', 'rewardSetting', 'rewardLevels', 'gifts', 'visits', 'savedReports', 'customerNotes', 'makerClaims', 'messageSetting', 'messagesSent', 'helperUses', 'remarks', 'layout', 'helpPages', 'helpFiles', 'serviceNotes', 'supportAsked'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders', 'sellerPapers', 'enquiries', 'visitPacks', 'exchanges', 'myCustomerNotes', 'team', 'counterSales'] when 'buyer' then array['points', 'choices', 'seen', 'enquiries', 'myVisitPacks', 'urgentRequests', 'messageChoices', 'myHelpFiles', 'waitingFor'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
    when 'helpPages' then 'select a.article_id::text, engine.camel(to_jsonb(a)) from engine.help_article a where a.installation_id = $1'
    when 'helpFiles' then 'select f.file_id::text, engine.camel(to_jsonb(f) - ''content'' - ''account_id'') from engine.help_file f join engine.help_request q using (request_id) where q.installation_id = $1'
    when 'myHelpFiles' then 'select f.file_id::text, engine.camel(to_jsonb(f) - ''content'' - ''account_id'') || jsonb_build_object(''content'', encode(f.content, ''base64'')) from engine.help_file f join engine.help_request q using (request_id) where q.installation_id = $1 and q.account_id = $2'
    when 'serviceNotes' then 'select n.note_id::text, engine.camel(to_jsonb(n) - ''created_by'') from engine.service_note n where n.installation_id = $1'
    when 'supportAsked' then 'select r.request_id::text, jsonb_build_object(''title'', r.title, ''status'', r.status, ''at'', r.at, ''messages'', (select jsonb_agg(jsonb_build_object(''desk'', m.by_desk, ''body'', m.body, ''at'', m.at) order by m.message_id) from engine.desk_message m where m.request_id = r.request_id)) from engine.desk_request r where r.installation_id = $1'
    when 'team' then 'select l.helper_id::text, jsonb_build_object(''email'', l.email, ''duties'', l.duties, ''status'', l.status, ''at'', l.at) from engine.seller_helper l join engine.participant_profile p using (membership_id) where p.installation_id = $1' || s.mine
    when 'counterSales' then 'select l.sale_id::text, engine.camel(to_jsonb(l) - ''sold_by'' - ''creation_key'') from engine.counter_sale l where l.installation_id = $1' || s.mine
    when 'waitingFor' then 'select w.listing_id::text || w.day, jsonb_build_object(''title'', l.title, ''day'', w.day) from engine.slot_wait w join engine.listing l using (listing_id) where l.installation_id = $1 and w.account_id = $2'
    when 'messageSetting' then 'select ''messages'', engine.camel(to_jsonb(m) - ''updated_by'') from engine.message_setting m where m.installation_id = $1'
    when 'messagesSent' then 'select o.message_id::text, jsonb_build_object(''channel'', o.channel, ''kind'', o.kind, ''notice'', o.notice_kind, ''status'', o.status, ''at'', o.created_at, ''buyer'', engine.export_label($5, o.account_id)) from engine.message_out o where o.installation_id = $1 and o.kind <> ''code'''
    when 'helperUses' then 'select r.run_id::text, engine.camel(to_jsonb(r) - ''account_id'' - ''request_key'') from engine.ai_run r where r.installation_id = $1'
    when 'remarks' then 'select r.remark_id::text, engine.camel(to_jsonb(r) - ''account_id'' - ''done_by'') from engine.remark r where r.installation_id = $1'
    when 'layout' then 'select l.portal, engine.camel(to_jsonb(l)) from engine.portal_layout l where l.installation_id = $1'
    when 'messageChoices' then 'select c.channel, engine.camel(to_jsonb(c) - ''account_id'' - ''code_hash'' - ''code_until'' - ''tries'') from engine.message_choice c where c.installation_id = $1 and c.account_id = $2'
    when 'customerNotes' then 'select s.account_id::text, jsonb_build_object(''buyer'', s.account_id, ''note'', s.note, ''marks'', s.marks, ''at'', s.updated_at) from engine.customer_note s where s.installation_id = $1 and s.member is null'
    when 'myCustomerNotes' then 'select l.account_id::text, jsonb_build_object(''note'', l.note, ''marks'', l.marks, ''at'', l.updated_at) from (select *, member membership_id from engine.customer_note where member is not null) l where l.installation_id = $1' || s.mine
    when 'makerClaims' then 'select c.manufacturer_id::text || c.membership_id, engine.camel(to_jsonb(c)) from engine.maker_claim c join engine.manufacturer m using (manufacturer_id) where m.installation_id = $1'
    when 'look' then 'select ''look'', m.branding from engine.marketplace m where m.installation_id = $1 and m.branding <> ''{}'''
    when 'helpTopics' then 'select ''help'', engine.camel(to_jsonb(h)) from engine.help_setting h where h.installation_id = $1'
    when 'rewardSetting' then 'select ''rewards'', engine.camel(to_jsonb(r)) from engine.reward_setting r where r.installation_id = $1'
    when 'rewardLevels' then 'select l.level_id::text, engine.camel(to_jsonb(l)) from engine.reward_level l where l.installation_id = $1'
    when 'gifts' then 'select g.gift_id::text, engine.camel(to_jsonb(g)) from engine.gift g where g.installation_id = $1'
    when 'visits' then 'select v.kind || v.day || v.subject, engine.camel(to_jsonb(v)) from engine.visit_count v where v.installation_id = $1'
    when 'savedReports' then 'select r.report_id::text, engine.camel(to_jsonb(r) - ''account_id'') from engine.saved_report r where r.installation_id = $1'
    when 'visitPacks' then 'select p.pack_id::text, engine.camel(to_jsonb(p)) || jsonb_build_object(''sold'', (select count(*) from engine.owned_pack o where o.pack_id = p.pack_id)) from engine.visit_pack p join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'exchanges' then 'select e.return_id::text, engine.camel(to_jsonb(e)) from engine.exchange e join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'myVisitPacks' then 'select o.owned_id::text, engine.camel(to_jsonb(o) - ''account_id'' - ''creation_key'') || jsonb_build_object(''name'', p.name) from engine.owned_pack o join engine.visit_pack p using (pack_id) join engine.listing l using (listing_id) where l.installation_id = $1 and o.account_id = $2'
    when 'urgentRequests' then 'select q.request_id::text, engine.camel(to_jsonb(q) - ''account_id'') from engine.now_request q where q.installation_id = $1 and q.account_id = $2'
    when 'trustNeeds' then 'select n.need_id::text, engine.camel(to_jsonb(n)) from engine.trust_need n where n.installation_id = $1'
    when 'sellerPapers' then 'select x.paper_id::text, engine.camel(to_jsonb(x) - ''content'' - ''decided_by'') || jsonb_build_object(''need'', n.name' || case p_scope when 'seller' then ', ''content'', encode(x.content, ''base64'')' else '' end || ') from engine.trust_paper x join engine.trust_need n using (need_id) join engine.participant_profile l using (membership_id) where n.installation_id = $1' || s.mine
    when 'enquiries' then 'select e.enquiry_id::text, jsonb_build_object(''title'', l.title, ''messages'', (select jsonb_agg(jsonb_build_object(''seller'', m.by_seller, ''body'', m.body, ''at'', m.at) order by m.message_id) from engine.enquiry_message m where m.enquiry_id = e.enquiry_id)) from engine.enquiry e join engine.listing l using (listing_id) where e.installation_id = $1' || case p_scope when 'buyer' then ' and e.account_id = $2' else s.mine end
    when 'supplies' then 'select f.listing_id::text, engine.camel(to_jsonb(f)) || jsonb_build_object(''resellers'', (select count(*) from engine.resale r where r.source_listing_id = f.listing_id and r.status = ''active'')) from engine.supply_offer f join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'dropOrders' then 'select d.order_id::text, engine.camel(to_jsonb(d)) from engine.drop_order d join engine.trade_order l using (order_id) where l.installation_id = $1' || s.mine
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
create or replace function public.voiceup_engine_market_restore(p_installation_id uuid, p_sections jsonb, p_trial boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_kinds text[] := array['pageImages', 'look', 'collections', 'records', 'pages', 'forms', 'manufacturers', 'products', 'synonyms', 'workflows', 'memberPlans', 'plans', 'coupons', 'policies', 'helpTopics', 'trustNeeds', 'rewardSetting', 'rewardLevels', 'gifts', 'supplySetting', 'layout', 'helpPages']; k text; x jsonb; v_old text; v_new text; v_rows jsonb := '[]'; v_wait jsonb; v_next jsonb; v_code text; v_detail text; v_pass integer; v_moved boolean;
begin
  perform engine.require_operator(p_installation_id); perform engine.require_trading(p_installation_id, 'listings');
  if jsonb_typeof(p_sections) is distinct from 'object' or p_trial is null or exists (select 1 from jsonb_each(p_sections) e where e.key <> all(v_kinds) or jsonb_typeof(e.value) <> 'array') then perform engine.fail('400', 'invalid_import'); end if;
  if octet_length(p_sections::text) > 12000000 or (select sum(jsonb_array_length(value)) from jsonb_each(p_sections)) > 5000 then perform engine.fail('413', 'import_too_large'); end if;
  perform pg_advisory_xact_lock(hashtextextended('restore:' || p_installation_id, 0));
  begin
    foreach k in array v_kinds loop
      v_wait := coalesce((select jsonb_agg(e order by n) from jsonb_array_elements(coalesce(p_sections -> k, '[]')) with ordinality q(e, n) where jsonb_typeof(e) = 'object' and case k when 'collections' then e -> 'live' = 'true' when 'forms' then e -> 'live' = 'true' when 'products' then e ->> 'status' = 'approved' when 'coupons' then e ->> 'status' = 'active' and e ->> 'membershipId' is null when 'memberPlans' then e ->> 'membershipId' is null and e -> 'active' = 'true' when 'plans' then e ->> 'status' = 'active' when 'trustNeeds' then coalesce(e -> 'active', 'true') = 'true' when 'gifts' then coalesce(e -> 'active', 'true') = 'true' else true end), '[]');
      -- Things may point at each other in any order: what still waits for another is tried again after it.
      for v_pass in 1..12 loop
        v_next := '[]'; v_moved := false;
        for x in select * from jsonb_array_elements(v_wait) loop
          v_old := left(coalesce(x ->> 'imageId', x ->> 'itemId', x ->> 'formId', x ->> 'manufacturerId', x ->> 'productId', x ->> 'synonymId', x ->> 'workflowId', x ->> 'planId', x ->> 'couponId', x ->> 'needId', x ->> 'levelId', x ->> 'giftId', x ->> 'policyKey', x ->> 'key', x ->> 'slug', md5(x::text)), 200);
          if k <> 'pages' and exists (select 1 from engine.restored where installation_id = p_installation_id and kind = k and old_id = v_old) then v_rows := v_rows || jsonb_build_object('section', k, 'name', engine.restore_name(k, x), 'result', 'exists'); continue; end if;
          begin
            v_new := engine.restore_one(p_installation_id, k, x); v_moved := true;
            insert into engine.restored (installation_id, kind, old_id, new_id) select p_installation_id, k, v_old, coalesce(v_new, case k when 'pageImages' then (select image_id::text from engine.site_image where installation_id = p_installation_id and sha256 = x ->> 'sha256') else v_old end) on conflict do nothing;
            v_rows := v_rows || jsonb_build_object('section', k, 'name', engine.restore_name(k, x), 'result', case when v_new is null then 'exists' else 'new' end);
          exception when others then
            get stacked diagnostics v_code = message_text, v_detail = pg_exception_detail; if sqlstate not like 'EN%' then v_code := 'invalid_row'; v_detail := null; end if;
            if v_code in ('waits_for_another', 'collection_not_found', 'part_points_nowhere') then v_next := v_next || (x || jsonb_build_object('_why', v_code, '_at', v_detail)); else v_rows := v_rows || jsonb_build_object('section', k, 'name', engine.restore_name(k, x), 'result', 'refused', 'code', v_code, 'detail', v_detail); end if;
          end;
        end loop;
        v_wait := v_next; exit when jsonb_array_length(v_wait) = 0 or not v_moved;
      end loop;
      for x in select * from jsonb_array_elements(v_wait) loop v_rows := v_rows || jsonb_build_object('section', k, 'name', engine.restore_name(k, x), 'result', 'refused', 'code', x ->> '_why', 'detail', x ->> '_at'); end loop;
    end loop;
    -- A trial does everything and then takes it all back, so what it says is what will happen.
    if p_trial then raise exception 'trial' using errcode = 'EN000'; end if;
  exception when sqlstate 'EN000' then null; end;
  if not p_trial then perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'design_imported', jsonb_build_object('new', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'result' = 'new'))); end if;
  return jsonb_build_object('applied', not p_trial, 'new', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'result' = 'new'), 'exists', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'result' = 'exists'), 'refused', (select count(*) from jsonb_array_elements(v_rows) r where r ->> 'result' = 'refused'), 'rows', v_rows);
end $$;
create or replace function engine.restore_one(p_installation uuid, p_kind text, x jsonb) returns text language plpgsql set search_path = pg_catalog, engine as $$
declare r jsonb; v text; v_links jsonb := '{}'; l jsonb; m record; v_page jsonb; v_id uuid;
begin
  case p_kind
  when 'pageImages' then
    if exists (select 1 from engine.site_image where installation_id = p_installation and sha256 = x ->> 'sha256') then return null; end if;
    return public.voiceup_engine_market_add_image(p_installation, x ->> 'name', x ->> 'mime', x ->> 'content') ->> 'imageId';
  when 'collections' then
    if exists (select 1 from engine.collection where installation_id = p_installation and key = x ->> 'key') then return null; end if;
    perform public.voiceup_engine_market_save_collection(p_installation, x ->> 'key', x -> 'definition', 0); return x ->> 'key';
  when 'records' then
    -- One's own file brought back: the record is still here under its own name.
    if exists (select 1 from engine.collection_item i join engine.collection c using (collection_id) where c.installation_id = p_installation and i.item_id::text = x ->> 'itemId') then return null; end if;
    for l in select * from jsonb_array_elements(coalesce(x -> 'links', '[]')) loop
      select new_id into v from engine.restored where installation_id = p_installation and kind = 'records' and old_id = l ->> 'to'; if v is null then perform engine.fail('422', 'waits_for_another'); end if;
      v_links := jsonb_set(v_links, array[l ->> 'key'], coalesce(v_links -> (l ->> 'key'), '[]') || to_jsonb(v));
    end loop;
    r := public.voiceup_engine_market_save_record(p_installation, x ->> 'collection', null, x -> 'answers', v_links, null);
    if x ->> 'status' <> 'shown' then perform public.voiceup_engine_market_record_step((r ->> 'itemId')::uuid, 'hidden', 1); end if; return r ->> 'itemId';
  when 'pages' then
    select page_id into v_id from engine.site_page where installation_id = p_installation and slug = x ->> 'slug';
    if v_id is not null and not exists (select 1 from engine.restored where installation_id = p_installation and kind = 'pageDraft' and old_id = x ->> 'slug') then return null; end if;
    v_page := case when jsonb_typeof(x -> 'content') = 'object' then x -> 'content' else x -> 'draft' end;
    -- Pictures have new names here.
    for m in select old_id, new_id from engine.restored where installation_id = p_installation and kind = 'pageImages' loop v_page := replace(v_page::text, '"' || m.old_id || '"', '"' || m.new_id || '"')::jsonb; end loop;
    if v_id is null then v_id := (public.voiceup_engine_market_save_page(p_installation, null, x ->> 'slug', v_page, (x ->> 'menuPlace')::integer, null) ->> 'pageId')::uuid; end if;
    if x -> 'live' = 'true' then perform public.voiceup_engine_market_publish_page(v_id, true, (select revision from engine.site_page where page_id = v_id)); end if; return v_id::text;
  when 'forms' then
    if exists (select 1 from engine.field_form where installation_id = p_installation and entity = x ->> 'entity' and category = array(select jsonb_array_elements_text(x -> 'category')) and latest_version > 0) then return null; end if;
    return public.voiceup_engine_market_save_form(p_installation, x ->> 'entity', x -> 'category', x -> 'fields', 0) ->> 'formId';
  when 'manufacturers' then
    if exists (select 1 from engine.manufacturer where installation_id = p_installation and lower(name) = lower(x ->> 'name')) then return null; end if;
    return public.voiceup_engine_market_save_manufacturer(p_installation, null, engine.keys_of(x, array['name', 'country', 'website', 'note', 'brands']) || jsonb_build_object('verified', x ->> 'verifiedAt' is not null), null) ->> 'manufacturerId';
  when 'products' then
    if exists (select 1 from engine.product where installation_id = p_installation and status in ('approved', 'proposed') and (code = x ->> 'code' or (x ->> 'code' is null and lower(title) = lower(x ->> 'title')))) then return null; end if;
    return public.voiceup_engine_market_save_product(p_installation, null, engine.keys_of(x, array['title', 'description', 'category', 'brand', 'model', 'code', 'facts']), null) ->> 'productId';
  when 'synonyms' then
    select array_agg(w order by w)::text into v from jsonb_array_elements_text(x -> 'words') w; if exists (select 1 from engine.search_synonym s where s.installation_id = p_installation and (select array_agg(w order by w)::text from unnest(s.words) w) = v) then return null; end if;
    perform public.voiceup_engine_market_search_settings(p_installation, coalesce((select jsonb_agg(to_jsonb(words)) from engine.search_synonym where installation_id = p_installation), '[]') || jsonb_build_array(x -> 'words')); return v;
  when 'workflows' then
    r := x -> 'versions' -> (greatest(coalesce((x ->> 'liveVersion')::integer, jsonb_array_length(x -> 'versions')), 1) - 1); if exists (select 1 from engine.workflow where installation_id = p_installation and key = r ->> 'key') then return null; end if;
    return public.voiceup_engine_market_save_workflow(p_installation, r, null) ->> 'workflowId';
  when 'memberPlans' then
    if exists (select 1 from engine.member_plan where installation_id = p_installation and membership_id is null and lower(name) = lower(x ->> 'name')) then return null; end if;
    return public.voiceup_engine_market_save_member_plan(p_installation, 'marketplace', null, engine.keys_of(x, array['name', 'about', 'priceMinor', 'currency', 'every', 'offBps']), null) ->> 'planId';
  when 'plans' then
    if exists (select 1 from engine.commercial_plan where issuer_type = 'marketplace' and issuer_id = p_installation and plan_key = x ->> 'planKey') then return null; end if;
    return public.voiceup_engine_commercial_create_plan('marketplace', p_installation, engine.keys_of(x, array['name', 'priceMinor', 'currency', 'trialDays', 'graceDays', 'commissionBps', 'limits', 'features']) || jsonb_build_object('key', x ->> 'planKey', 'interval', x ->> 'billingInterval')) ->> 'planId';
  when 'coupons' then
    if exists (select 1 from engine.coupon where installation_id = p_installation and code = x ->> 'code') then return null; end if;
    return public.voiceup_engine_market_create_coupon(p_installation, engine.keys_of(x, array['code', 'kind', 'value', 'currency', 'category', 'minMinor', 'maxOffMinor', 'firstOrderOnly', 'maxUses', 'maxPerBuyer', 'endsAt'])) ->> 'couponId';
  when 'look' then
    r := x - '_why' - '_at'; if r ? 'logo' then r := r || jsonb_build_object('logo', (select new_id from engine.restored where installation_id = p_installation and kind = 'pageImages' and old_id = x ->> 'logo')); end if;
    perform public.voiceup_engine_market_save_look(p_installation, jsonb_strip_nulls(r)); return 'look';
  when 'helpPages' then
    if exists (select 1 from engine.help_article where installation_id = p_installation and title ->> 'en' = x -> 'title' ->> 'en') then return null; end if; return public.voiceup_engine_market_save_article(p_installation, null, engine.keys_of(x, array['title', 'body', 'topic', 'place', 'live']), null) ->> 'articleId';
  when 'layout' then
    if exists (select 1 from engine.portal_layout where installation_id = p_installation and portal = x ->> 'portal') then return null; end if; perform public.voiceup_engine_market_layout(p_installation, x ->> 'portal', engine.keys_of(x, array['sections', 'hidden'])); return x ->> 'portal';
  when 'helpTopics' then perform public.voiceup_engine_market_help_settings(p_installation, engine.keys_of(x, array['answerHours', 'topics'])); return 'help';
  when 'supplySetting' then perform public.voiceup_engine_market_drop_setting(p_installation, engine.keys_of(x, array['open', 'nameSupplier', 'supplierBps'])); return 'supply';
  when 'trustNeeds' then
    if exists (select 1 from engine.trust_need where installation_id = p_installation and lower(name) = lower(x ->> 'name')) then return null; end if;
    return public.voiceup_engine_market_save_need(p_installation, null, engine.keys_of(x, array['name', 'help', 'kind', 'needed', 'public', 'dated'])) ->> 'needId';
  when 'rewardSetting' then
    if exists (select 1 from engine.reward_setting where installation_id = p_installation) then return null; end if; perform public.voiceup_engine_market_save_rewards(p_installation, 'setting', null, engine.keys_of(x, array['active', 'currency', 'minorPerPoint', 'pointWorthMinor', 'leastPoints', 'restDays', 'friendPoints', 'inviterPoints', 'inviteLeastMinor', 'inviteMonthCap', 'partnerBps', 'partnerDays', 'terms'])); return 'rewards';
  when 'rewardLevels' then
    if exists (select 1 from engine.reward_level where installation_id = p_installation and (lower(name) = lower(x ->> 'name') or points = (x ->> 'points')::integer)) then return null; end if; return public.voiceup_engine_market_save_rewards(p_installation, 'level', null, engine.keys_of(x, array['name', 'points'])) ->> 'id';
  when 'gifts' then
    if exists (select 1 from engine.gift where installation_id = p_installation and lower(name) = lower(x ->> 'name')) then return null; end if; r := engine.keys_of(x, array['name', 'about', 'points', 'stock']);
    if x ->> 'levelId' is not null then select new_id into v from engine.restored where installation_id = p_installation and kind = 'rewardLevels' and old_id = x ->> 'levelId'; if v is null then perform engine.fail('422', 'waits_for_another'); end if; r := r || jsonb_build_object('levelId', v); end if;
    return public.voiceup_engine_market_save_rewards(p_installation, 'gift', null, r) ->> 'id';
  when 'policies' then
    if exists (select 1 from engine.policy_version where installation_id = p_installation and policy_key = x ->> 'policyKey') then return null; end if;
    perform public.voiceup_engine_market_save_policy(p_installation, x ->> 'policyKey', engine.keys_of(x, array['body', 'neededTo', 'reviewedBy']), 0); return x ->> 'policyKey';
  end case;
end $$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_team', 'voiceup_engine_market_team_save', 'voiceup_engine_market_team_step', 'voiceup_engine_market_counter_sell', 'voiceup_engine_market_counter_undo', 'voiceup_engine_market_counter_desk', 'voiceup_engine_market_wait_for', 'voiceup_engine_market_help_file', 'voiceup_engine_market_help_files', 'voiceup_engine_market_articles', 'voiceup_engine_market_save_article', 'voiceup_engine_market_article_helped', 'voiceup_engine_service_notes', 'voiceup_engine_market_service_notes', 'voiceup_engine_desk_ask', 'voiceup_engine_desk_requests', 'voiceup_engine_desk_thread']::text[])) or (n.nspname = 'engine' and p.proname = any(array['words_ok', 'helps_with', 'helper_may', 'helper_guard', 'tell_helpers', 'slot_freed', 'slot_tick', 'may_note', 'desk_side']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_articles', 'voiceup_engine_market_service_notes') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
