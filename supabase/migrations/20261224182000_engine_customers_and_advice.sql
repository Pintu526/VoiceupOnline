-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): a marketplace's and a seller's customers with notes, what each side should look at next by fixed rules, stock that runs out or lies still,
-- bank statements matched to payments, questions for people who apply to sell, makers who answer for their own record, copying one's own goods
-- to another marketplace, switching parts of the shop off, and how a SaaS business grows month by month. Extends 20261224181000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.customer_note (
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, member uuid references engine.participant_profile(membership_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  note text not null default '' check (char_length(note) <= 2000), marks text[] not null default '{}' check (cardinality(marks) <= 10), revision integer not null default 1, updated_by uuid not null, updated_at timestamptz not null default now()
);
-- A seller's notes are the seller's own; the marketplace has its own.
create unique index customer_note_idx on engine.customer_note (installation_id, account_id, coalesce(member, '00000000-0000-0000-0000-000000000000'::uuid));
create table engine.maker_claim (manufacturer_id uuid not null references engine.manufacturer(manufacturer_id) on delete restrict, membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict, status text not null default 'waiting' check (status in ('waiting', 'confirmed', 'refused')), note text check (char_length(note) <= 500), at timestamptz not null default now(), primary key (manufacturer_id, membership_id));
create unique index maker_claim_one_idx on engine.maker_claim (manufacturer_id) where status = 'confirmed';
create table engine.shop_part (installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, part text not null check (part in ('requests', 'now', 'sellers', 'enquiries', 'compare', 'services')), primary key (installation_id, part));
do $$ declare t text; r text; begin
  foreach t in array array['customer_note', 'maker_claim', 'shop_part'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
alter table engine.field_form drop constraint field_form_entity_check;
alter table engine.field_form add constraint field_form_entity_check check (entity in ('listing', 'request', 'application'));
alter table engine.field_answer drop constraint field_answer_entity_check;
alter table engine.field_answer add constraint field_answer_entity_check check (entity in ('listing', 'request', 'application'));
-- ---------------------------------------------------------------- customers
/* Whose customers: a seller's own, or the marketplace's for its owner. */
create function engine.customer_side(p_installation uuid, p_own boolean) returns uuid language plpgsql stable set search_path = pg_catalog, engine as $$
declare v uuid;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if not coalesce(p_own, false) then perform engine.require_operator(p_installation); return null; end if;
  v := engine.coupon_member(p_installation); if v is null then perform engine.fail('403', 'selling_role_required'); end if; return v;
end $$;
create function public.voiceup_engine_market_customers(p_installation_id uuid, p_input jsonb, p_own boolean default false) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.customer_side(p_installation_id, p_own); q text := lower(btrim(coalesce(p_input ->> 'q', ''))); v_sort text := coalesce(p_input ->> 'sort', 'last'); v_skip integer; r jsonb;
begin
  perform engine.only_keys(p_input, array['q', 'sort', 'mark', 'away', 'skip']); if v_sort not in ('last', 'most', 'orders') or char_length(q) > 80 then perform engine.fail('400', 'invalid_filter'); end if;
  begin v_skip := greatest(coalesce((p_input ->> 'skip')::integer, 0), 0); perform (p_input ->> 'away')::integer; exception when invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_filter'); end;
  with o as (select t.buyer_account a, count(*) filter (where t.status <> 'cancelled') n, coalesce(sum(t.amount_minor) filter (where t.status <> 'cancelled' and t.currency = 'INR'), 0) total, max(t.created_at) last, min(t.created_at) first,
      (array_agg(d.contact order by t.created_at desc) filter (where d.contact is not null))[1] c, (array_agg(t.territory order by t.created_at desc))[1] place
    from engine.trade_order t left join engine.order_detail d using (order_id) where t.installation_id = p_installation_id and (v is null or t.membership_id = v) group by 1),
  x as (select o.*, s.note, coalesce(s.marks, '{}') marks from o left join engine.customer_note s on s.installation_id = p_installation_id and s.account_id = o.a and s.member is not distinct from v
    where (q = '' or lower(coalesce(c ->> 'name', '')) like '%' || replace(replace(q, '%', ''), '_', '') || '%' or replace(coalesce(c ->> 'phone', ''), ' ', '') like '%' || replace(replace(q, '%', ''), ' ', '') || '%') and (p_input ->> 'mark' is null or p_input ->> 'mark' = any(coalesce(s.marks, '{}'))) and (p_input ->> 'away' is null or o.last < now() - make_interval(days => (p_input ->> 'away')::integer)))
  select jsonb_build_object('total', (select count(*) from x), 'marks', coalesce((select jsonb_agg(distinct k) from engine.customer_note s, unnest(s.marks) k where s.installation_id = p_installation_id and s.member is not distinct from v), '[]'),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('accountId', a, 'name', c ->> 'name', 'phone', c ->> 'phone', 'town', c ->> 'city', 'place', to_jsonb(place), 'orders', n, 'totalMinor', total, 'last', last, 'first', first, 'marks', to_jsonb(marks), 'note', coalesce(note, '') <> '') order by k) from (select *, row_number() over (order by case v_sort when 'most' then total when 'orders' then n end desc nulls last, last desc) k from x) y where k > v_skip and k <= v_skip + 50), '[]')) into r; return r;
end $$;
create function public.voiceup_engine_market_customer(p_installation_id uuid, p_account_id uuid, p_own boolean default false) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.customer_side(p_installation_id, p_own); s engine.customer_note;
begin
  if not exists (select 1 from engine.trade_order where installation_id = p_installation_id and buyer_account = p_account_id and (v is null or membership_id = v)) then perform engine.fail('404', 'customer_not_found'); end if;
  select * into s from engine.customer_note where installation_id = p_installation_id and account_id = p_account_id and member is not distinct from v;
  return jsonb_build_object('note', coalesce(s.note, ''), 'marks', coalesce(to_jsonb(s.marks), '[]'), 'revision', s.revision, 'points', case when v is null then (select coalesce(sum(points), 0) from engine.point_entry where installation_id = p_installation_id and account_id = p_account_id) end, 'offers', case when v is null then (select offers from engine.person_choice where installation_id = p_installation_id and account_id = p_account_id) end,
    'returns', (select count(*) from engine.return_request r join engine.trade_order t using (order_id) where t.installation_id = p_installation_id and t.buyer_account = p_account_id and (v is null or t.membership_id = v) and r.status not in ('withdrawn', 'rejected')),
    'orders', (select jsonb_agg(jsonb_build_object('orderId', order_id, 'title', title, 'quantity', quantity, 'amountMinor', amount_minor, 'currency', currency, 'status', status, 'at', created_at) order by created_at desc) from (select * from engine.trade_order where installation_id = p_installation_id and buyer_account = p_account_id and (v is null or membership_id = v) order by created_at desc limit 50) t));
end $$;
create function public.voiceup_engine_market_note_customer(p_installation_id uuid, p_account_id uuid, p_input jsonb, p_expected_revision integer, p_own boolean default false) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.customer_side(p_installation_id, p_own); s engine.customer_note; m text[];
begin
  if not exists (select 1 from engine.trade_order where installation_id = p_installation_id and buyer_account = p_account_id and (v is null or membership_id = v)) then perform engine.fail('404', 'customer_not_found'); end if; perform engine.only_keys(p_input, array['note', 'marks']);
  select coalesce(array_agg(distinct btrim(e)), '{}') into m from jsonb_array_elements_text(coalesce(p_input -> 'marks', '[]')) e where char_length(btrim(e)) between 1 and 40; perform pg_advisory_xact_lock(hashtextextended('customer:' || p_installation_id || p_account_id, 0));
  select * into s from engine.customer_note where installation_id = p_installation_id and account_id = p_account_id and member is not distinct from v; if s.revision is distinct from p_expected_revision then perform engine.fail('409', 'note_revision_conflict', coalesce(s.revision::text, '')); end if;
  begin
    if s.revision is null then insert into engine.customer_note (installation_id, member, account_id, note, marks, updated_by) values (p_installation_id, v, p_account_id, btrim(coalesce(p_input ->> 'note', '')), m, auth.uid()); return jsonb_build_object('revision', 1); end if;
    update engine.customer_note set note = btrim(coalesce(p_input ->> 'note', '')), marks = m, revision = revision + 1, updated_by = auth.uid(), updated_at = now() where installation_id = p_installation_id and account_id = p_account_id and member is not distinct from v returning * into s; return jsonb_build_object('revision', s.revision);
  exception when check_violation then perform engine.fail('400', 'invalid_note'); end;
end $$;
-- ---------------------------------------------------------------- what to look at next, by fixed rules
create function public.voiceup_engine_market_advice(p_installation_id uuid, p_own boolean default false) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.customer_side(p_installation_id, p_own);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('kind', kind, 'n', n, 'title', title, 'id', id) order by weight, n desc) from (
    select 'accept' kind, 1 weight, count(*) n, min(title) title, (array_agg(order_id::text order by created_at))[1] id from engine.trade_order where installation_id = p_installation_id and (v is null or membership_id = v) and status = 'placed' and created_at < now() - interval '12 hours' having count(*) > 0
    union all select 'soldOut', 2, l.n, l.title, l.id from (select l.listing_id::text id, l.title, count(o.order_id) n from engine.listing l join engine.trade_order o using (listing_id) where l.installation_id = p_installation_id and (v is null or l.membership_id = v) and l.status = 'published' and l.stock = 0 and o.status <> 'cancelled' and o.created_at > now() - interval '60 days' group by 1, 2 order by 3 desc limit 3) l
    union all select 'runsOut', 3, l.days, l.title, l.id from (select l.listing_id::text id, l.title, ceil(l.stock * 30.0 / sum(o.quantity))::bigint days from engine.listing l join engine.trade_order o using (listing_id) where l.installation_id = p_installation_id and (v is null or l.membership_id = v) and l.status = 'published' and l.stock > 0 and o.status <> 'cancelled' and o.created_at > now() - interval '30 days' group by l.listing_id, l.title, l.stock having l.stock * 30.0 / sum(o.quantity) < 7 order by 3 limit 3) l
    union all select 'answer', 4, count(*), min(l.title), null from engine.enquiry e join engine.listing l using (listing_id) where e.installation_id = p_installation_id and (v is null or l.membership_id = v) and (select m.by_seller from engine.enquiry_message m where m.enquiry_id = e.enquiry_id order by m.message_id desc limit 1) = false and e.last_at < now() - interval '12 hours' having count(*) > 0
    union all select 'picture', 5, count(*), min(l.title), (array_agg(l.listing_id::text))[1] from engine.listing l where l.installation_id = p_installation_id and (v is null or l.membership_id = v) and l.status = 'published' and not exists (select 1 from engine.listing_media m where m.listing_id = l.listing_id and m.kind = 'picture' and m.status <> 'refused') having count(*) > 0
    union all select 'words', 6, count(*), min(l.title), (array_agg(l.listing_id::text))[1] from engine.listing l where l.installation_id = p_installation_id and (v is null or l.membership_id = v) and l.status = 'published' and char_length(l.description) < 40 having count(*) > 0
    union all select 'returns', 7, l.n, l.title, l.id from (select l.listing_id::text id, l.title, count(r.return_id) n from engine.listing l join engine.trade_order o using (listing_id) left join engine.return_request r on r.order_id = o.order_id and r.status not in ('withdrawn', 'rejected') where l.installation_id = p_installation_id and (v is null or l.membership_id = v) and o.status in ('fulfilled', 'completed') and o.created_at > now() - interval '90 days' group by 1, 2 having count(o.order_id) >= 5 and count(r.return_id) * 5 >= count(o.order_id) limit 3) l
    union all select 'looked', 8, l.n, l.title, l.id from (select l.listing_id::text id, l.title, sum(c.n)::bigint n from engine.visit_count c join engine.listing l on c.kind = 'look' and l.listing_id = c.subject::uuid where c.installation_id = p_installation_id and c.kind = 'look' and (v is null or l.membership_id = v) and c.day > current_date - 30 and l.status = 'published' and not exists (select 1 from engine.trade_order o where o.listing_id = l.listing_id and o.created_at > now() - interval '30 days') group by 1, 2 having sum(c.n) >= 20 order by 3 desc limit 3) l
    union all select 'searched', 9, s.n, s.words, null from (select c.words, sum(c.times) n from engine.search_count c where v is null and c.installation_id = p_installation_id and c.day > current_date - 30 and c.found = 0 group by 1 having sum(c.times) >= 3 order by 2 desc limit 5) s
    union all select 'approve', 1, count(*), min(title), null from engine.listing where v is null and installation_id = p_installation_id and status = 'pending' and updated_at < now() - interval '1 day' having count(*) > 0
    union all select 'noOffer', 4, count(*), min(q.title), null from engine.buyer_requirement q where v is null and q.installation_id = p_installation_id and q.status = 'open' and q.expires_at > now() and q.created_at < now() - interval '1 day' and not exists (select 1 from engine.quotation z where z.requirement_id = q.requirement_id) having count(*) > 0) x), '[]');
end $$;
create function public.voiceup_engine_market_stock_outlook(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.my_selling_membership(p_installation_id, 'product');
begin
  if v is null then perform engine.fail('403', 'selling_role_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('listingId', listing_id, 'title', title, 'stock', stock, 'sold', sold, 'before', before, 'lastSold', last, 'daysLeft', case when sold > 0 then floor(stock * 30.0 / sold) end, 'valueMinor', stock * price_minor, 'currency', currency) order by case when sold > 0 then stock * 30.0 / sold end nulls last, title) from (
    select l.listing_id, l.title, l.stock, l.price_minor, l.currency, coalesce(sum(o.quantity) filter (where o.created_at > now() - interval '30 days'), 0) sold, coalesce(sum(o.quantity) filter (where o.created_at <= now() - interval '30 days' and o.created_at > now() - interval '60 days'), 0) before, max(o.created_at) last
    from engine.listing l left join engine.trade_order o on o.listing_id = l.listing_id and o.status <> 'cancelled' where l.membership_id = v and l.kind = 'product' and l.status = 'published' and l.stock is not null group by l.listing_id) x), '[]');
end $$;
-- ---------------------------------------------------------------- a bank statement beside the recorded payments
create function public.voiceup_engine_market_match_statement(p_installation_id uuid, p_rows jsonb, p_own boolean default false) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.customer_side(p_installation_id, p_own);
begin
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 2000 or exists (select 1 from jsonb_array_elements(p_rows) r where jsonb_typeof(r) <> 'object' or coalesce(r ->> 'amountMinor', '') !~ '^[1-9][0-9]{0,12}$' or char_length(coalesce(r ->> 'reference', '')) > 200 or not engine.is_date(coalesce(r ->> 'day', ''))) then perform engine.fail('400', 'invalid_statement'); end if;
  -- Nothing is stored and nothing is changed: a person decides about what does not fit.
  return (with r as (select n::integer n, (x ->> 'day')::date d, (x ->> 'amountMinor')::bigint a, regexp_replace(lower(x ->> 'reference'), '[^a-z0-9]', '', 'g') f, x ->> 'reference' shown from jsonb_array_elements(p_rows) with ordinality q(x, n)),
    p as (select y.payment_id, y.order_id, y.amount_minor a, y.created_at::date d, regexp_replace(lower(y.reference), '[^a-z0-9]', '', 'g') f, t.title from engine.order_payment y join engine.trade_order t using (order_id) where t.installation_id = p_installation_id and (v is null or t.membership_id = v) and y.kind = 'received' and y.method <> 'cash' and y.created_at::date between (select min(d) - 7 from r) and (select max(d) + 7 from r)),
    named as (select distinct on (r.n) r.n, p.payment_id, p.a = r.a same from r join p on char_length(p.f) >= 6 and (r.f like '%' || p.f || '%' or (char_length(r.f) >= 6 and p.f like '%' || r.f || '%')) order by r.n, p.a = r.a desc, abs(p.d - r.d), p.payment_id),
    taken as (select distinct on (payment_id) * from named order by payment_id, same desc, n),
    guess as (select r.n, min(p.payment_id::text)::uuid payment_id, count(*) c from r join p on p.a = r.a and abs(p.d - r.d) <= 3 where r.n not in (select n from taken) and p.payment_id not in (select payment_id from taken) group by 1)
    select jsonb_build_object('rows', (select jsonb_agg(jsonb_build_object('n', r.n, 'day', r.d, 'amountMinor', r.a, 'reference', r.shown, 'result', case when k.same then 'matched' when k.same = false then 'amount' when g.c = 1 then 'likely' when g.c > 1 then 'several' else 'unknown' end, 'orderId', z.order_id, 'title', z.title, 'recordedMinor', z.a) order by r.n) from r left join taken k using (n) left join guess g using (n) left join p z on z.payment_id = coalesce(k.payment_id, case when g.c = 1 then g.payment_id end)),
      'missing', coalesce((select jsonb_agg(jsonb_build_object('orderId', order_id, 'title', title, 'amountMinor', a, 'day', d) order by d) from p where payment_id not in (select payment_id from taken) and payment_id not in (select payment_id from guess where c = 1) and d between (select min(d) from r) and (select max(d) from r)), '[]')));
end $$;
-- ---------------------------------------------------------------- questions for people who apply
create or replace function public.voiceup_engine_market_save_form(p_installation_id uuid, p_entity text, p_category jsonb, p_fields jsonb, p_expected_version integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_category text[]; q engine.field_form; v_problem text; v_key text;
begin
  perform engine.require_operator(p_installation_id);
  if p_entity is null or p_entity not in ('listing', 'request', 'application') or (p_entity = 'application' and p_category is distinct from '[]'::jsonb) then perform engine.fail('400', 'invalid_input'); end if;
  v_category := case when p_category = '[]' then '{}' else engine.text_path(p_category) end;
  if cardinality(v_category) > 0 and not exists (select 1 from engine.marketplace m join engine.saas_category c using (business_id) where m.installation_id = p_installation_id and c.path = v_category) then perform engine.fail('422', 'category_not_offered'); end if;
  v_problem := engine.form_problem(p_fields);
  if v_problem is not null then perform engine.fail('422', 'form_invalid', v_problem); end if;
  perform pg_advisory_xact_lock(hashtextextended('form:' || p_installation_id || p_entity, 0));
  -- A key may mean only one thing along any path of categories.
  select f ->> 'key' into v_key from jsonb_array_elements(p_fields) f where exists (select 1 from engine.field_form o join engine.field_form_version v on v.form_id = o.form_id and v.version = o.live_version, jsonb_array_elements(v.fields) g
    where o.installation_id = p_installation_id and o.entity = p_entity and o.category <> v_category and engine.overlaps(o.category, v_category) and g ->> 'key' = f ->> 'key') limit 1;
  if v_key is not null then perform engine.fail('422', 'field_used_elsewhere', v_key); end if;
  insert into engine.field_form (installation_id, entity, category) values (p_installation_id, p_entity, v_category) on conflict do nothing;
  select * into q from engine.field_form where installation_id = p_installation_id and entity = p_entity and category = v_category for update;
  if q.latest_version is distinct from coalesce(p_expected_version, 0) then perform engine.fail('409', 'form_version_conflict', q.latest_version::text); end if;
  insert into engine.field_form_version (form_id, version, fields, created_by) values (q.form_id, q.latest_version + 1, p_fields, auth.uid());
  update engine.field_form set latest_version = latest_version + 1, live_version = latest_version + 1, updated_at = now() where form_id = q.form_id;
  return jsonb_build_object('formId', q.form_id, 'version', q.latest_version + 1);
end $$;
create or replace function public.voiceup_engine_market_apply(p_installation_id uuid, p_kind text, p_display_name text, p_about text default '')
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_account uuid := engine.actor_account(auth.uid()); v_id uuid;
begin
  perform engine.require_trading(p_installation_id, 'listings');
  if v_account is null then perform engine.fail('422', 'actor_account_required'); end if;
  if p_kind is null or p_kind not in ('product', 'service') or engine.selling_role(p_installation_id, p_kind) is null then perform engine.fail('422', 'portal_not_offered'); end if;
  if p_kind = 'service' and not engine.part_on(p_installation_id, 'services') then perform engine.fail('422', 'portal_not_offered'); end if;
  if engine.my_selling_membership(p_installation_id, p_kind) is not null then perform engine.fail('409', 'already_participant'); end if;
  if (select count(*) from engine.participant_application where account_id = v_account and created_at > now() - interval '1 day') >= 20 then perform engine.fail('429', 'too_many_applications'); end if;
  begin
    insert into engine.participant_application (installation_id, account_id, kind, display_name, about) values (p_installation_id, v_account, p_kind, btrim(p_display_name), coalesce(p_about, '')) returning application_id into v_id;
  exception when unique_violation then perform engine.fail('409', 'application_pending'); when check_violation or not_null_violation then perform engine.fail('400', 'invalid_profile'); end;
  -- Questions the marketplace asks have to be answered: market_apply_with brings the answers in the same step.
  if coalesce(current_setting('engine.with_answers', true), '') <> 'yes' then perform engine.keep_answers('application', v_id, p_installation_id, '{}', '{}'); end if;
  perform engine.log_trade(p_installation_id, 'application', v_id, 'submitted');
  return jsonb_build_object('applicationId', v_id, 'status', 'pending');
end $$;
create function public.voiceup_engine_market_apply_with(p_installation_id uuid, p_kind text, p_display_name text, p_about text, p_answers jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r jsonb;
begin
  perform set_config('engine.with_answers', 'yes', true); r := public.voiceup_engine_market_apply(p_installation_id, p_kind, p_display_name, p_about); perform set_config('engine.with_answers', '', true);
  perform engine.keep_answers('application', (r ->> 'applicationId')::uuid, p_installation_id, '{}', coalesce(p_answers, '{}')); return r;
end $$;
create or replace function public.voiceup_engine_market_answers(p_subject_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare a engine.field_answer; l engine.listing; r engine.buyer_requirement; v_operator boolean; v_category text[];
begin
  select * into a from engine.field_answer where subject_id = p_subject_id;
  if not found then return '[]'; end if;
  v_operator := auth.uid() is not null and engine.can(auth.uid(), a.installation_id, 'engine.installation.manage');
  if a.entity = 'application' then
    v_category := '{}'; if not (v_operator or exists (select 1 from engine.participant_application q where q.application_id = p_subject_id and q.account_id = engine.actor_account(auth.uid()))) then return '[]'; end if;
  elsif a.entity = 'listing' then
    select * into l from engine.listing where listing_id = p_subject_id; v_category := l.category;
    if not (v_operator or engine.owns_membership(l.membership_id) or (l.status = 'published' and engine.marketplace_live(l.installation_id))) then return '[]'; end if;
  else
    select * into r from engine.buyer_requirement where requirement_id = p_subject_id; v_category := r.category;
    if auth.uid() is null or not (v_operator or r.buyer_account = engine.actor_account(auth.uid()) or engine.eligible_supplier(r) is not null) then return '[]'; end if;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('field', f, 'answer', a.answers -> (f ->> 'key')) order by n) from jsonb_array_elements(engine.form_fields(a.installation_id, a.entity, v_category)) with ordinality x(f, n) where a.answers ? (f ->> 'key')), '[]');
end $$;
-- ---------------------------------------------------------------- makers answer for their own record
create function public.voiceup_engine_market_makers(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.my_selling_membership(p_installation_id, 'product'); v_admin boolean := engine.is_operator(p_installation_id);
begin
  if v is null and not v_admin then perform engine.fail('403', 'selling_role_required'); end if;
  return jsonb_build_object('makers', coalesce((select jsonb_agg(jsonb_build_object('manufacturerId', m.manufacturer_id, 'name', m.name, 'verified', m.verified_at is not null, 'mine', (select status from engine.maker_claim c where c.manufacturer_id = m.manufacturer_id and c.membership_id = v), 'taken', exists (select 1 from engine.maker_claim c where c.manufacturer_id = m.manufacturer_id and c.status = 'confirmed' and c.membership_id is distinct from v)) order by m.name) from engine.manufacturer m where m.installation_id = p_installation_id), '[]'),
    'claims', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('manufacturerId', c.manufacturer_id, 'membershipId', c.membership_id, 'maker', m.name, 'seller', p.display_name, 'note', c.note, 'at', c.at) order by c.at) from engine.maker_claim c join engine.manufacturer m using (manufacturer_id) join engine.participant_profile p using (membership_id) where m.installation_id = p_installation_id and c.status = 'waiting'), '[]') end);
end $$;
create function public.voiceup_engine_market_claim_maker(p_installation_id uuid, p_manufacturer_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v uuid := engine.my_selling_membership(p_installation_id, 'product'); m engine.manufacturer;
begin
  perform engine.require_trading(p_installation_id, 'listings'); if v is null then perform engine.fail('403', 'selling_role_required'); end if; perform engine.only_keys(p_input, array['name', 'country', 'website', 'note']);
  if p_manufacturer_id is null then
    if (select count(*) from engine.maker_claim where membership_id = v) >= 20 then perform engine.fail('429', 'too_many_claims'); end if;
    begin insert into engine.manufacturer (installation_id, name, country, website) values (p_installation_id, btrim(p_input ->> 'name'), nullif(p_input ->> 'country', ''), nullif(p_input ->> 'website', '')) returning * into m; exception when unique_violation then perform engine.fail('409', 'manufacturer_exists'); when check_violation or not_null_violation then perform engine.fail('400', 'invalid_manufacturer'); end;
  else select * into m from engine.manufacturer where manufacturer_id = p_manufacturer_id and installation_id = p_installation_id; if not found then perform engine.fail('404', 'manufacturer_not_found'); end if; end if;
  begin insert into engine.maker_claim (manufacturer_id, membership_id, note) values (m.manufacturer_id, v, left(btrim(coalesce(p_input ->> 'note', '')), 500)) on conflict (manufacturer_id, membership_id) do update set status = 'waiting', note = excluded.note, at = now() where engine.maker_claim.status = 'refused'; if not found then perform engine.fail('409', 'claimed_already'); end if; end;
  perform engine.tell_operators(p_installation_id, 'maker_claimed', m.manufacturer_id, m.name); return jsonb_build_object('manufacturerId', m.manufacturer_id, 'status', 'waiting');
end $$;
create function public.voiceup_engine_market_maker_step(p_manufacturer_id uuid, p_membership_id uuid, p_confirm boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare m engine.manufacturer;
begin
  select * into m from engine.manufacturer where manufacturer_id = p_manufacturer_id for update; if m.manufacturer_id is null or p_confirm is null then perform engine.fail('404', 'manufacturer_not_found'); end if; perform engine.require_operator(m.installation_id);
  begin update engine.maker_claim set status = case when p_confirm then 'confirmed' else 'refused' end where manufacturer_id = p_manufacturer_id and membership_id = p_membership_id and status = 'waiting'; if not found then perform engine.fail('409', 'claim_closed'); end if; exception when unique_violation then perform engine.fail('409', 'claimed_already'); end;
  if p_confirm then update engine.manufacturer set verified_at = coalesce(verified_at, now()), revision = revision + 1 where manufacturer_id = p_manufacturer_id; end if;
  perform engine.log_trade(m.installation_id, 'profile', p_membership_id, case when p_confirm then 'maker_confirmed' else 'maker_refused' end, jsonb_build_object('maker', m.name)); perform engine.tell(engine.member_account(p_membership_id), m.installation_id, case when p_confirm then 'maker_confirmed' else 'maker_refused' end, p_manufacturer_id, m.name); return jsonb_build_object('confirmed', p_confirm);
end $$;
-- ---------------------------------------------------------------- one's own goods in another marketplace
create function public.voiceup_engine_market_copy_goods(p_from uuid, p_to uuid, p_listing_ids uuid[]) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; r jsonb; v_rows jsonb := '[]'; v uuid; v_code text; v_place text[];
begin
  if p_from = p_to or cardinality(p_listing_ids) not between 1 and 100 then perform engine.fail('400', 'invalid_input'); end if; perform engine.require_trading(p_to, 'listings');
  for l in select * from engine.listing where listing_id = any(p_listing_ids) and installation_id = p_from and status in ('published', 'pending') order by listing_id loop
    if not engine.owns_membership(l.membership_id) then perform engine.fail('404', 'listing_not_found'); end if; v := engine.my_selling_membership(p_to, l.kind); if v is null then perform engine.fail('403', 'selling_role_required'); end if;
    if exists (select 1 from engine.listing where membership_id = v and title = l.title and status in ('published', 'pending')) then v_rows := v_rows || jsonb_build_object('title', l.title, 'result', 'exists'); continue; end if;
    begin
      -- The place narrows to where the other marketplace may sell; everything goes through its own approval.
      select case when engine.covers(g.territory, l.territory) then l.territory else g.territory end into v_place from engine.licence_grant g where g.installation_id = p_to and g.membership_id is null and g.status = 'active' and engine.overlaps(g.territory, l.territory) and engine.overlaps(g.category, l.category) order by cardinality(g.territory) limit 1;
      r := public.voiceup_engine_market_save_listing(p_to, null, jsonb_build_object('kind', l.kind, 'title', l.title, 'description', l.description, 'category', to_jsonb(l.category), 'territory', to_jsonb(coalesce(v_place, l.territory)), 'priceMinor', l.price_minor, 'currency', l.currency) || case when l.kind = 'product' then jsonb_build_object('stock', 0) else '{}' end, null);
      insert into engine.listing_media (listing_id, kind, place, mime, size, sha256, content, small, alt) select (r ->> 'listingId')::uuid, kind, place, mime, size, sha256, content, small, alt from engine.listing_media where listing_id = l.listing_id and kind = 'picture' and status <> 'refused';
      v_rows := v_rows || jsonb_build_object('title', l.title, 'result', 'copied');
    exception when others then if sqlstate not like 'EN%' then raise; end if; get stacked diagnostics v_code = message_text; v_rows := v_rows || jsonb_build_object('title', l.title, 'result', 'refused', 'code', v_code); end;
  end loop; return jsonb_build_object('rows', v_rows);
end $$;
-- ---------------------------------------------------------------- parts of the shop the owner switches off
create function engine.part_on(p_installation uuid, p_part text) returns boolean language sql stable set search_path = pg_catalog, engine as $$ select not exists (select 1 from engine.shop_part where installation_id = p_installation and part = p_part) $$;
create function public.voiceup_engine_market_parts(p_installation_id uuid, p_off text[] default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if p_off is not null then perform engine.require_operator(p_installation_id); delete from engine.shop_part where installation_id = p_installation_id; begin insert into engine.shop_part select distinct p_installation_id, x from unnest(p_off) x; exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_part'); end; perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'parts_changed', to_jsonb(p_off)); end if;
  return coalesce((select jsonb_agg(part order by part) from engine.shop_part where installation_id = p_installation_id), '[]');
end $$;
create or replace function public.voiceup_engine_market_browse(p_slug text, p_filter jsonb default '{}') returns jsonb language plpgsql volatile security definer
set search_path = pg_catalog, engine as $$
declare v_inst uuid := engine.browse_place(p_slug); v_rows jsonb; v_total bigint; v_offset integer; v_groups jsonb; v_words text[]; v_near jsonb; v_corrected jsonb; v_sort text; v_ids uuid[];
begin
  -- Refusals of the parts live in browse_place (marketplace_not_found, installation_unavailable, marketplace_live) and find_listings (invalid_filter).
  begin v_offset := least(greatest(coalesce((p_filter ->> 'offset')::integer, 0), 0), 10000); exception when invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_filter'); end;
  v_words := engine.search_words(p_filter ->> 'q'); v_groups := engine.search_groups(v_inst, p_filter ->> 'q', false); v_sort := coalesce(p_filter ->> 'sort', case when cardinality(v_words) > 0 then 'best' else 'new' end);
  for i in 1..2 loop
    select max(x.total), array_agg(x.listing_id order by x.place) into v_total, v_ids from (select f.listing_id, count(*) over () total, row_number() over (order by case when v_sort = 'best' then f.score end desc nulls last, case when v_sort = 'price-asc' then l.price_minor end asc, case when v_sort = 'price-desc' then l.price_minor end desc, case when v_sort in ('rating', 'best') then f.rating end desc nulls last,
        case when v_sort = 'popular' then (select count(*) from engine.trade_order o where o.listing_id = f.listing_id and o.status <> 'cancelled' and o.created_at > now() - interval '60 days') end desc nulls last, l.updated_at desc, f.listing_id) place
      from engine.find_listings(v_inst, p_filter, v_groups) f join engine.listing l using (listing_id)) x where x.place > v_offset and x.place <= v_offset + 24;
    exit when i = 2 or v_ids is not null or cardinality(v_words) = 0 or v_offset > 0 or p_filter ->> 'exact' = 'true';
    v_near := engine.search_groups(v_inst, p_filter ->> 'q', true); exit when v_near = v_groups; v_groups := v_near; v_corrected := v_near;
  end loop;
  if v_total is null then select count(*) into v_total from engine.find_listings(v_inst, p_filter, v_groups); end if;
  if v_total = 0 then v_corrected := null; end if;
  if cardinality(v_words) > 0 and v_offset = 0 and (select count(*) from engine.search_count where installation_id = v_inst and day = current_date) < 5000 then
    insert into engine.search_count (installation_id, words, found) values (v_inst, left(array_to_string(v_words, ' '), 100), case when v_corrected is null then v_total else 0 end) on conflict (installation_id, day, words) do update set times = engine.search_count.times + 1, found = excluded.found;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'kind', l.kind, 'title', l.title, 'description', l.description, 'category', to_jsonb(l.category), 'territory', to_jsonb(l.territory), 'priceMinor', l.price_minor, 'currency', l.currency, 'available', l.kind = 'service' or l.stock > 0, 'seller', p.display_name, 'verified', p.verified_at is not null,
      'rating', r.rating, 'reviews', coalesce(r.n, 0), 'options', (select count(*) from engine.listing_variant v where v.listing_id = l.listing_id and v.active), 'bookable', exists (select 1 from engine.service_schedule s where s.listing_id = l.listing_id),
      'productId', q.product_id, 'brand', b.name, 'condition', o.condition, 'offers', case when q.product_id is not null then (select count(*) from engine.product_offer z join engine.listing y using (listing_id) where z.product_id = q.product_id and y.status = 'published') end) order by x.n), '[]') into v_rows
  from unnest(v_ids) with ordinality x(id, n) join engine.listing l on l.listing_id = x.id join engine.participant_profile p using (membership_id) left join engine.product_offer o on o.listing_id = l.listing_id left join engine.product q on q.product_id = o.product_id and q.status = 'approved' left join engine.brand b using (brand_id)
    left join lateral (select round(avg(v.rating), 1) rating, count(*) n from engine.review v where v.listing_id = l.listing_id and v.status = 'published') r on true; -- limit 24, above
  return jsonb_build_object('total', v_total, 'listings', v_rows, 'installationId', v_inst, 'corrected', v_corrected, 'reverse', engine.marketplace_feature(v_inst, 'reverse-marketplace') and engine.part_on(v_inst, 'requests'), 'off', (select coalesce(jsonb_agg(part order by part), '[]') from engine.shop_part where installation_id = v_inst),
    'categories', coalesce((select jsonb_agg(jsonb_build_object('path', to_jsonb(c.path), 'labels', c.labels) order by c.path) from engine.marketplace m join engine.saas_category c using (business_id)
      where m.installation_id = v_inst and exists (select 1 from engine.licence_grant g where g.installation_id = v_inst and g.membership_id is null and g.status = 'active' and engine.overlaps(g.category, c.path))), '[]'));
end $$;
create or replace function public.voiceup_engine_market_post_requirement(p_installation_id uuid, p_input jsonb, p_idempotency_key text) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare v_buyer uuid := engine.actor_account(auth.uid()); r engine.buyer_requirement; v_category text[]; v_territory text[]; v_days integer;
begin
  perform engine.require_trading(p_installation_id, 'reverse-marketplace');
  if not engine.part_on(p_installation_id, 'requests') then perform engine.fail('403', 'part_is_off'); end if; if v_buyer is null then perform engine.fail('422', 'actor_account_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  perform engine.only_keys(p_input, array['title', 'details', 'category', 'territory', 'quantity', 'budgetMinor', 'shareBudget', 'currency', 'neededBy', 'openDays']);
  perform pg_advisory_xact_lock(hashtextextended('engine.requirement:' || p_installation_id::text || v_buyer::text, 0));
  select * into r from engine.buyer_requirement where installation_id = p_installation_id and buyer_account = v_buyer and creation_key = p_idempotency_key;
  if found then return jsonb_build_object('requirementId', r.requirement_id, 'replayed', true); end if;
  if (select count(*) from engine.buyer_requirement where installation_id = p_installation_id and buyer_account = v_buyer and status = 'open' and expires_at > now()) >= 20 then
    perform engine.fail('429', 'too_many_open_requirements');
  end if;
  v_category := engine.text_path(p_input -> 'category'); v_territory := engine.text_path(p_input -> 'territory');
  perform engine.require_right(p_installation_id, null, v_territory, v_category);
  begin
    v_days := coalesce((p_input ->> 'openDays')::integer, 14);
    if v_days not between 1 and 90 then perform engine.fail('400', 'invalid_requirement', 'openDays'); end if;
    insert into engine.buyer_requirement (installation_id, buyer_account, title, details, category, territory, quantity, budget_minor, share_budget, currency, needed_by, expires_at, creation_key)
    values (p_installation_id, v_buyer, btrim(p_input ->> 'title'), coalesce(p_input ->> 'details', ''), v_category, v_territory, (p_input ->> 'quantity')::integer, (p_input ->> 'budgetMinor')::bigint,
      coalesce((p_input ->> 'shareBudget')::boolean, false), p_input ->> 'currency', (p_input ->> 'neededBy')::date, now() + make_interval(days => v_days), p_idempotency_key) returning * into r;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then
    perform engine.fail('400', 'invalid_requirement'); end;
  perform engine.log_trade(p_installation_id, 'requirement', r.requirement_id, 'posted');
  return jsonb_build_object('requirementId', r.requirement_id, 'expiresAt', r.expires_at, 'replayed', false);
end $$;
create or replace function public.voiceup_engine_market_ask_about(p_listing_id uuid, p_body text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; e engine.enquiry; v_me uuid := engine.actor_account(auth.uid());
begin
  select * into l from engine.listing where listing_id = p_listing_id and status = 'published'; if not found then perform engine.fail('404', 'listing_not_found'); end if; perform engine.require_trading(l.installation_id, 'listings'); if not engine.part_on(l.installation_id, 'enquiries') then perform engine.fail('403', 'part_is_off'); end if; if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if;
  if (select count(*) from engine.enquiry where account_id = v_me and last_at > now() - interval '1 day') >= 20 and not exists (select 1 from engine.enquiry where account_id = v_me and listing_id = p_listing_id) then perform engine.fail('429', 'too_many_messages'); end if;
  insert into engine.enquiry (installation_id, listing_id, account_id) values (l.installation_id, p_listing_id, v_me) on conflict (listing_id, account_id) do update set last_at = now(), waits_for = 'seller' returning * into e;
  return public.voiceup_engine_market_enquiry(e.enquiry_id, p_body);
end $$;
create or replace function public.voiceup_engine_market_sellers(p_installation_id uuid, p_q text, p_category jsonb, p_kind text) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_category text[] := case when jsonb_typeof(p_category) = 'array' then engine.text_path(p_category) else '{}' end;
begin
  if not engine.part_on(p_installation_id, 'sellers') then return '[]'; end if;
  if not engine.marketplace_feature(p_installation_id, 'listings') then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('membershipId', x.membership_id, 'name', x.display_name, 'about', x.about, 'verified', x.verified_at is not null, 'private', x.private, 'goods', x.goods, 'rating', x.rating, 'completed', x.completed) order by x.verified_at is not null desc, x.rating desc nulls last, x.completed desc, x.display_name) from (
    select p.*, exists (select 1 from engine.private_seller v where v.membership_id = p.membership_id) private, (select count(*) from engine.listing l where l.membership_id = p.membership_id and l.status = 'published' and engine.covers(v_category, l.category)) goods, (select round(avg(r.rating), 1) from engine.review r where r.membership_id = p.membership_id and r.status = 'published') rating, (select count(*) from engine.trade_order o where o.membership_id = p.membership_id and o.status = 'completed') completed
    from engine.participant_profile p join engine.membership m using (membership_id) where p.installation_id = p_installation_id and m.status = 'active' and not exists (select 1 from engine.seller_pause z where z.membership_id = p.membership_id) and (p_kind is null or m.role_key = engine.selling_role(p_installation_id, p_kind)) and (coalesce(btrim(p_q), '') = '' or position(lower(btrim(p_q)) in lower(p.display_name || ' ' || p.about)) > 0)
      and (v_category = '{}' or exists (select 1 from engine.listing l where l.membership_id = p.membership_id and l.status = 'published' and engine.covers(v_category, l.category))) limit 200) x), '[]');
end $$;
-- ---------------------------------------------------------------- how a SaaS business grows
create function public.voiceup_engine_saas_growth(p_business_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.saas_can(auth.uid(), p_business_id, 'commerce') then perform engine.fail('404', 'business_not_found'); end if;
  return (with s as (select c.subscription_id, c.created_at born, case p.billing_interval when 'month' then c.agreed_price_minor when 'year' then round(c.agreed_price_minor / 12.0)::bigint else 0 end monthly, p.currency, p.name plan, c.status, (select min(e.created_at) from engine.commercial_event e where e.subscription_id = c.subscription_id and e.action = 'licence.cancel') ended from engine.commercial_subscription c join engine.commercial_plan p using (plan_id) join engine.marketplace m on m.installation_id = c.installation_id where c.subject_type = 'marketplace' and m.business_id = p_business_id),
    m as (select (date_trunc('month', now() at time zone 'Asia/Kolkata') - make_interval(months => k)) at time zone 'Asia/Kolkata' a, (date_trunc('month', now() at time zone 'Asia/Kolkata') - make_interval(months => k - 1)) at time zone 'Asia/Kolkata' b from generate_series(0, 11) k)
    select jsonb_build_object('months', (select jsonb_agg(jsonb_build_object('month', (a at time zone 'Asia/Kolkata')::date, 'new', (select count(*) from s where born >= a and born < b), 'ended', (select count(*) from s where ended >= a and ended < b), 'active', (select count(*) from s where born < b and (ended is null or ended >= b)), 'monthlyMinor', (select coalesce(sum(monthly), 0)::bigint from s where currency = 'INR' and born < b and (ended is null or ended >= b))) order by a) from m),
      'plans', coalesce((select jsonb_agg(jsonb_build_object('plan', plan, 'licences', n, 'monthlyMinor', v, 'currency', currency) order by v desc) from (select plan, currency, count(*) n, sum(monthly)::bigint v from s where status <> 'cancelled' group by 1, 2) x), '[]')));
end $$;
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders', 'trustNeeds', 'sellerPapers', 'visitPacks', 'exchanges', 'look', 'helpTopics', 'rewardSetting', 'rewardLevels', 'gifts', 'visits', 'savedReports', 'customerNotes', 'makerClaims'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders', 'sellerPapers', 'enquiries', 'visitPacks', 'exchanges', 'myCustomerNotes'] when 'buyer' then array['points', 'choices', 'seen', 'enquiries', 'myVisitPacks', 'urgentRequests'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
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

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_customers', 'voiceup_engine_market_customer', 'voiceup_engine_market_note_customer', 'voiceup_engine_market_advice', 'voiceup_engine_market_stock_outlook', 'voiceup_engine_market_match_statement', 'voiceup_engine_market_apply_with', 'voiceup_engine_market_makers', 'voiceup_engine_market_claim_maker', 'voiceup_engine_market_maker_step', 'voiceup_engine_market_copy_goods', 'voiceup_engine_market_parts', 'voiceup_engine_saas_growth']::text[])) or (n.nspname = 'engine' and p.proname = any(array['customer_side', 'part_on']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_parts') then array['authenticated', 'anon'] else array['authenticated'] end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
