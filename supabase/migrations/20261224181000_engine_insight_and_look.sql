-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): a marketplace's own look, visits counted without persons, figures by any choice, saved reports and boards, watches on figures,
-- one entry for the scheduler with a record of every run, a health screen, a limit on hurried writing and changing many goods at once.
-- A ready design (or an exported one) now also brings the look, help topics, papers to ask for, levels and gifts. Extends 20261224180000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.visit_count (
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, day date not null, kind text not null check (kind in ('visit', 'look')), subject text not null default '' check (char_length(subject) <= 40), n bigint not null default 0,
  primary key (installation_id, kind, day, subject)
);
create table engine.saved_report (
  report_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, own boolean not null,
  name text not null check (char_length(btrim(name)) between 1 and 80), input jsonb not null, place integer not null default 0, shared boolean not null default false, created_at timestamptz not null default now(), check (not (own and shared))
);
create index saved_report_idx on engine.saved_report (installation_id, account_id);
create table engine.figure_watch (
  watch_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, member uuid references engine.participant_profile(membership_id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 80), input jsonb not null, test text not null check (test in ('below', 'above', 'falls', 'rises')), value numeric not null check (value between 0 and 1000000000000), hit boolean not null default false, last_value numeric, checked_at timestamptz
);
create index figure_watch_idx on engine.figure_watch (checked_at nulls first);
create table engine.work_beat (work text primary key check (char_length(work) <= 40), at timestamptz not null default now(), good_at timestamptz, ms integer not null default 0, result jsonb, problem text check (char_length(problem) <= 300), failed_in_a_row integer not null default 0);
create table engine.page_fault (installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, day date not null, area text not null check (area in ('home', 'account', 'seller', 'provider', 'admin')), code text not null check (code ~ '^[A-Za-z0-9_.-]{1,60}$'), n integer not null default 1, last_at timestamptz not null default now(), primary key (installation_id, day, area, code));
create table engine.speed_setting (one boolean primary key default true check (one), writes_a_minute integer not null check (writes_a_minute between 30 and 100000));
insert into engine.speed_setting values (true, 240);
do $$ declare t text; r text; begin
  foreach t in array array['visit_count', 'saved_report', 'figure_watch', 'work_beat', 'page_fault', 'speed_setting'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
-- ---------------------------------------------------------------- the look
create function engine.light(p_hex text) returns numeric language sql immutable set search_path = pg_catalog as $$
  select 0.2126 * c[1] + 0.7152 * c[2] + 0.0722 * c[3] from (select array_agg(case when v <= 0.03928 then v / 12.92 else power((v + 0.055) / 1.055, 2.4) end order by n) c from (select n, ('x' || substr(p_hex, n * 2, 2))::bit(8)::integer / 255.0 v from generate_series(1, 3) n) x) y
$$;
create function engine.contrast(p_a text, p_b text) returns numeric language sql immutable set search_path = pg_catalog, engine as $$ select round((greatest(engine.light(p_a), engine.light(p_b)) + 0.05) / (least(engine.light(p_a), engine.light(p_b)) + 0.05), 2) $$;
create function public.voiceup_engine_market_save_look(p_installation_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare k text; v jsonb;
begin
  perform engine.require_operator(p_installation_id); perform engine.only_keys(p_input, array['color', 'tagline', 'paper', 'accent', 'type', 'corners', 'logo']);
  foreach k in array array['color', 'paper', 'accent'] loop if p_input ? k and coalesce(p_input ->> k, '') !~ '^#[0-9a-fA-F]{6}$' then perform engine.fail('400', 'invalid_branding', k); end if; end loop;
  if char_length(coalesce(p_input ->> 'tagline', '')) > 160 then perform engine.fail('400', 'invalid_branding', 'tagline'); end if;
  if coalesce(p_input ->> 'type', 'plain') not in ('plain', 'serif', 'round') or coalesce(p_input ->> 'corners', 'soft') not in ('soft', 'square', 'round') then perform engine.fail('400', 'invalid_branding', 'type'); end if;
  if p_input ->> 'logo' is not null and not exists (select 1 from engine.site_image where installation_id = p_installation_id and image_id::text = p_input ->> 'logo') then perform engine.fail('404', 'image_not_found'); end if;
  -- White words on the main colour, dark words on the paper, and the main colour used for links on the paper must all be easy to read.
  if engine.contrast(coalesce(p_input ->> 'color', '#14382c'), '#ffffff') < 4.5 then perform engine.fail('422', 'hard_to_read', 'color'); end if;
  if engine.contrast(coalesce(p_input ->> 'paper', '#ffffff'), '#1b1b1f') < 11 or engine.contrast(coalesce(p_input ->> 'color', '#14382c'), coalesce(p_input ->> 'paper', '#ffffff')) < 4.5 then perform engine.fail('422', 'hard_to_read', 'paper'); end if;
  v := jsonb_strip_nulls(p_input); update engine.marketplace set branding = v where installation_id = p_installation_id; perform engine.log_trade(p_installation_id, 'profile', p_installation_id, 'look_changed', v - 'logo'); return v;
end $$;
-- ---------------------------------------------------------------- visits
create function public.voiceup_engine_market_count_visit(p_installation_id uuid, p_listing_id uuid) returns void language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.marketplace_live(p_installation_id) or not exists (select 1 from engine.marketplace where installation_id = p_installation_id) then return; end if;
  if p_listing_id is not null and not exists (select 1 from engine.listing where listing_id = p_listing_id and installation_id = p_installation_id and status = 'published') then return; end if;
  -- One number per day. No person, address or device is written down.
  insert into engine.visit_count values (p_installation_id, (now() at time zone 'Asia/Kolkata')::date, case when p_listing_id is null then 'visit' else 'look' end, coalesce(p_listing_id::text, ''), 1) on conflict (installation_id, kind, day, subject) do update set n = engine.visit_count.n + 1;
end $$;
-- ---------------------------------------------------------------- figures
create function engine.figure_facts(p_installation uuid, p_member uuid, p_measure text, p_currency text, p_from timestamptz, p_to timestamptz) returns table (at timestamptz, place text[], category text[], member uuid, listing uuid, kind text, status text, amount numeric, who uuid) language sql stable set search_path = pg_catalog, engine as $$
  with o as (select t.*, l.category lc, l.kind lk from engine.trade_order t left join engine.listing l using (listing_id) where p_measure in ('orders', 'sales', 'average', 'buyers', 'new_buyers', 'cancelled', 'commission') and t.installation_id = p_installation and (p_member is null or t.membership_id = p_member) and t.created_at >= p_from and t.created_at < p_to)
  select created_at, territory, lc, membership_id, listing_id, lk, o.status, case when p_measure in ('sales', 'average') then amount_minor when p_measure = 'commission' then marketplace_commission_minor else 1 end, buyer_account from o
    where (p_measure = 'cancelled') = (o.status = 'cancelled') and (p_measure not in ('sales', 'average', 'commission') or currency = p_currency)
      and (p_measure <> 'new_buyers' or not exists (select 1 from engine.trade_order e where e.installation_id = p_installation and e.buyer_account = o.buyer_account and e.status <> 'cancelled' and e.created_at < o.created_at and (p_member is null or e.membership_id = p_member)))
  union all select r.created_at, t.territory, l.category, t.membership_id, t.listing_id, l.kind, r.status, case when p_measure = 'refunded' then r.refund_minor else 1 end, t.buyer_account from engine.return_request r join engine.trade_order t using (order_id) left join engine.listing l using (listing_id)
    where p_measure in ('returned', 'refunded') and t.installation_id = p_installation and (p_member is null or t.membership_id = p_member) and r.created_at >= p_from and r.created_at < p_to and r.status not in ('withdrawn', 'rejected') and (p_measure = 'returned' or (r.status = 'closed' and t.currency = p_currency))
  union all select v.created_at, t.territory, l.category, v.membership_id, v.listing_id, l.kind, v.status, v.rating, t.buyer_account from engine.review v join engine.trade_order t using (order_id) left join engine.listing l on l.listing_id = v.listing_id
    where p_measure = 'rating' and v.installation_id = p_installation and (p_member is null or v.membership_id = p_member) and v.created_at >= p_from and v.created_at < p_to and v.status = 'published'
  union all select q.created_at, q.territory, q.category, null, null, null, q.status, 1, q.buyer_account from engine.buyer_requirement q where p_measure = 'requests' and p_member is null and q.installation_id = p_installation and q.created_at >= p_from and q.created_at < p_to
  union all select (c.day + time '12:00') at time zone 'Asia/Kolkata', '{}', l.category, l.membership_id, l.listing_id, l.kind, null, c.n, null from engine.visit_count c left join engine.listing l on c.kind = 'look' and l.listing_id = nullif(c.subject, '')::uuid
    where p_measure in ('visits', 'looks') and c.installation_id = p_installation and c.kind = case p_measure when 'visits' then 'visit' else 'look' end and (p_member is null or l.membership_id = p_member) and c.day >= (p_from at time zone 'Asia/Kolkata')::date and c.day < (p_to at time zone 'Asia/Kolkata')::date
$$;
create function engine.figure_ask(p_input jsonb) returns jsonb language plpgsql stable set search_path = pg_catalog, engine as $$
declare v_from timestamptz; v_to timestamptz; m text := p_input ->> 'measure'; b text := coalesce(p_input ->> 'by', 'none'); d integer;
begin
  perform engine.only_keys(p_input, array['measure', 'by', 'days', 'from', 'to', 'category', 'territory', 'currency', 'compare', 'most']);
  if coalesce(m, '') <> all(array['orders', 'sales', 'average', 'buyers', 'new_buyers', 'cancelled', 'commission', 'returned', 'refunded', 'rating', 'requests', 'visits', 'looks', 'conversion']) then perform engine.fail('400', 'invalid_report', 'measure'); end if;
  if b <> all(array['none', 'day', 'week', 'month', 'category', 'place', 'seller', 'listing', 'kind', 'status']) or (m in ('visits', 'conversion') and b not in ('none', 'day', 'week', 'month')) or (m = 'looks' and b in ('place', 'status')) or (m = 'requests' and b in ('seller', 'listing', 'kind')) then perform engine.fail('400', 'invalid_report', 'by'); end if;
  begin
    d := coalesce((p_input ->> 'days')::integer, 30); if d not between 1 and 400 or coalesce((p_input ->> 'most')::integer, 50) not between 1 and 200 or coalesce(p_input ->> 'currency', 'INR') !~ '^[A-Z]{3}$' then perform engine.fail('400', 'invalid_report', 'days'); end if;
    if p_input ? 'from' then v_from := (p_input ->> 'from')::date::timestamp at time zone 'Asia/Kolkata'; v_to := ((p_input ->> 'to')::date + 1)::timestamp at time zone 'Asia/Kolkata';
    else v_to := ((now() at time zone 'Asia/Kolkata')::date + 1)::timestamp at time zone 'Asia/Kolkata'; v_from := v_to - make_interval(days => d); end if;
  exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then perform engine.fail('400', 'invalid_report', 'days'); end;
  if v_from is null or v_to is null or v_to <= v_from or v_to - v_from > interval '400 days' then perform engine.fail('400', 'invalid_report', 'days'); end if;
  return jsonb_build_object('measure', m, 'by', b, 'from', v_from, 'to', v_to, 'currency', coalesce(p_input ->> 'currency', 'INR'), 'category', case when p_input ? 'category' then to_jsonb(engine.text_path(p_input -> 'category')) else '[]' end, 'territory', case when p_input ? 'territory' then to_jsonb(engine.text_path(p_input -> 'territory')) else '[]' end, 'compare', coalesce((p_input ->> 'compare')::boolean, false), 'most', coalesce((p_input ->> 'most')::integer, 50));
end $$;
create function engine.figure_rows(p_installation uuid, p_member uuid, a jsonb, p_measure text, p_from timestamptz, p_to timestamptz) returns table (key text, value numeric, n bigint) language sql stable set search_path = pg_catalog, engine as $$
  select x.k, case p_measure when 'average' then round(avg(amount)) when 'rating' then round(avg(amount), 2) when 'buyers' then count(distinct who) when 'new_buyers' then count(distinct who) else sum(amount) end, count(*)
  from (select f.*, case a ->> 'by' when 'none' then '' when 'day' then (f.at at time zone 'Asia/Kolkata')::date::text when 'week' then date_trunc('week', f.at at time zone 'Asia/Kolkata')::date::text when 'month' then date_trunc('month', f.at at time zone 'Asia/Kolkata')::date::text
      when 'category' then array_to_string(f.category, '/') when 'place' then array_to_string(f.place, '/') when 'seller' then f.member::text when 'listing' then f.listing::text when 'kind' then f.kind when 'status' then f.status end k
    from engine.figure_facts(p_installation, p_member, p_measure, a ->> 'currency', p_from, p_to) f
    where (jsonb_array_length(a -> 'category') = 0 or engine.covers(engine.text_path(a -> 'category'), f.category)) and (jsonb_array_length(a -> 'territory') = 0 or engine.covers(engine.text_path(a -> 'territory'), f.place))) x group by x.k
$$;
/* One figure: its total, its rows, and the same for the period before it. */
create function engine.figure(p_installation uuid, p_member uuid, a jsonb) returns jsonb language plpgsql stable set search_path = pg_catalog, engine as $$
declare v_from timestamptz := (a ->> 'from')::timestamptz; v_to timestamptz := (a ->> 'to')::timestamptz; v_old timestamptz := v_from - (v_to - v_from); v_time boolean := a ->> 'by' in ('day', 'week', 'month'); v_rows jsonb; v_before jsonb := '[]'; m text := a ->> 'measure'; w jsonb := a || '{"by":"none"}'; v_total numeric; v_total_old numeric;
begin
  if m = 'conversion' then
    select coalesce(jsonb_agg(jsonb_build_object('key', coalesce(v.key, o.key), 'value', case when v.value > 0 then round(coalesce(o.n, 0) * 100.0 / v.value, 2) end) order by coalesce(v.key, o.key)), '[]') into v_rows from engine.figure_rows(p_installation, p_member, a, 'visits', v_from, v_to) v full join engine.figure_rows(p_installation, p_member, a, 'orders', v_from, v_to) o using (key);
    select round((select n from engine.figure_rows(p_installation, p_member, w, 'orders', v_from, v_to)) * 100.0 / nullif((select value from engine.figure_rows(p_installation, p_member, w, 'visits', v_from, v_to)), 0), 2) into v_total;
    if (a ->> 'compare')::boolean then select round((select n from engine.figure_rows(p_installation, p_member, w, 'orders', v_old, v_from)) * 100.0 / nullif((select value from engine.figure_rows(p_installation, p_member, w, 'visits', v_old, v_from)), 0), 2) into v_total_old; end if;
  else
    select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'value', r.value, 'n', r.n, 'name', case a ->> 'by' when 'seller' then (select display_name from engine.participant_profile where membership_id::text = r.key) when 'listing' then (select title from engine.listing where listing_id::text = r.key) end)
      || case when (a ->> 'compare')::boolean and not v_time then jsonb_build_object('before', coalesce(b.value, 0)) else '{}' end order by case when v_time then r.key end, r.value desc, r.key), '[]') into v_rows
      from (select * from engine.figure_rows(p_installation, p_member, a, m, v_from, v_to) order by case when v_time then key end, value desc, key limit case when v_time then 400 else (a ->> 'most')::integer end) r left join engine.figure_rows(p_installation, p_member, a, m, case when (a ->> 'compare')::boolean then v_old else v_from end, v_from) b on b.key = r.key;
    select value into v_total from engine.figure_rows(p_installation, p_member, w, m, v_from, v_to);
    if (a ->> 'compare')::boolean then select value into v_total_old from engine.figure_rows(p_installation, p_member, w, m, v_old, v_from); end if;
  end if;
  if (a ->> 'compare')::boolean and v_time and m <> 'conversion' then select coalesce(jsonb_agg(jsonb_build_object('key', key, 'value', value) order by key), '[]') into v_before from engine.figure_rows(p_installation, p_member, a, m, v_old, v_from); end if;
  return jsonb_build_object('measure', m, 'by', a ->> 'by', 'from', v_from, 'to', v_to, 'currency', case when m in ('sales', 'average', 'commission', 'refunded') then a ->> 'currency' end, 'total', case when m in ('average', 'rating', 'conversion') then v_total else coalesce(v_total, 0) end, 'before', case when (a ->> 'compare')::boolean then case when m in ('average', 'rating', 'conversion') then v_total_old else coalesce(v_total_old, 0) end end, 'rows', v_rows, 'earlier', v_before);
end $$;
/* Whose figures: a seller's own, or the marketplace's for its owner and for helpers with that duty, inside their area. */
create function engine.figure_member(p_installation uuid, p_own boolean, a jsonb) returns uuid language plpgsql stable set search_path = pg_catalog, engine as $$
declare v uuid;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_own then v := engine.coupon_member(p_installation); if v is null then perform engine.fail('403', 'selling_role_required'); end if; return v; end if;
  if engine.is_installation_admin_any_state(auth.uid(), p_installation) or engine.may(p_installation, 'reports') then return null; end if;
  if not engine.has_duty(p_installation, 'reports') then perform engine.fail('404', 'marketplace_not_found'); end if;
  if jsonb_array_length(a -> 'territory') = 0 or not engine.may(p_installation, 'reports', engine.text_path(a -> 'territory')) or a ->> 'measure' in ('visits', 'looks', 'conversion') then perform engine.fail('403', 'outside_your_area'); end if; return null;
end $$;
create function public.voiceup_engine_market_figures(p_installation_id uuid, p_input jsonb, p_own boolean default false) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare a jsonb := engine.figure_ask(p_input);
begin return engine.figure(p_installation_id, engine.figure_member(p_installation_id, coalesce(p_own, false), a), a); end $$;
create function public.voiceup_engine_market_reports(p_installation_id uuid, p_own boolean default false) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); v_all boolean := not coalesce(p_own, false) and engine.has_duty(p_installation_id, 'reports');
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  return jsonb_build_object('reports', coalesce((select jsonb_agg(jsonb_build_object('reportId', report_id, 'name', name, 'input', input, 'shared', shared, 'mine', account_id = v_me) order by place, created_at) from engine.saved_report where installation_id = p_installation_id and own = coalesce(p_own, false) and (account_id = v_me or (shared and v_all))), '[]'),
    'watches', coalesce((select jsonb_agg(jsonb_build_object('watchId', watch_id, 'name', name, 'input', input, 'test', test, 'value', value, 'hit', hit, 'lastValue', last_value, 'checkedAt', checked_at) order by name) from engine.figure_watch where installation_id = p_installation_id and account_id = v_me and (member is not null) = coalesce(p_own, false)), '[]'));
end $$;
create function public.voiceup_engine_market_save_report(p_installation_id uuid, p_report_id uuid, p_input jsonb, p_own boolean default false) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); r engine.saved_report; a jsonb;
begin
  if p_input is null then delete from engine.saved_report where report_id = p_report_id and installation_id = p_installation_id and account_id = v_me returning * into r; if not found then perform engine.fail('404', 'report_not_found'); end if; return jsonb_build_object('removed', true); end if;
  perform engine.only_keys(p_input, array['name', 'input', 'place', 'shared']); a := engine.figure_ask(p_input -> 'input'); perform engine.figure_member(p_installation_id, coalesce(p_own, false), a);
  if coalesce((p_input ->> 'shared')::boolean, false) and not engine.is_operator(p_installation_id) then perform engine.fail('403', 'owner_only'); end if;
  begin
    if p_report_id is null then
      perform pg_advisory_xact_lock(hashtextextended('report:' || v_me || p_installation_id, 0)); if (select count(*) from engine.saved_report where installation_id = p_installation_id and account_id = v_me) >= 40 then perform engine.fail('429', 'too_many_reports'); end if;
      insert into engine.saved_report (installation_id, account_id, own, name, input, place, shared) values (p_installation_id, v_me, coalesce(p_own, false), btrim(p_input ->> 'name'), p_input -> 'input', coalesce((p_input ->> 'place')::integer, (select coalesce(max(place), 0) + 1 from engine.saved_report where installation_id = p_installation_id and account_id = v_me)), coalesce((p_input ->> 'shared')::boolean, false)) returning * into r;
    else update engine.saved_report set name = btrim(p_input ->> 'name'), input = p_input -> 'input', place = coalesce((p_input ->> 'place')::integer, place), shared = coalesce((p_input ->> 'shared')::boolean, shared) where report_id = p_report_id and installation_id = p_installation_id and account_id = v_me returning * into r; if not found then perform engine.fail('404', 'report_not_found'); end if; end if;
  exception when check_violation or not_null_violation or invalid_text_representation then perform engine.fail('400', 'invalid_report', 'name'); end;
  return jsonb_build_object('reportId', r.report_id);
end $$;
create function public.voiceup_engine_market_save_watch(p_installation_id uuid, p_watch_id uuid, p_input jsonb, p_own boolean default false) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); a jsonb; v uuid; v_id uuid;
begin
  if p_input is null then delete from engine.figure_watch where watch_id = p_watch_id and installation_id = p_installation_id and account_id = v_me returning watch_id into v_id; if v_id is null then perform engine.fail('404', 'watch_not_found'); end if; return jsonb_build_object('removed', true); end if;
  perform engine.only_keys(p_input, array['name', 'input', 'test', 'value']); a := engine.figure_ask((p_input -> 'input') || '{"by":"none"}'); if (p_input -> 'input') ? 'from' then perform engine.fail('400', 'invalid_report', 'days'); end if; v := engine.figure_member(p_installation_id, coalesce(p_own, false), a);
  perform pg_advisory_xact_lock(hashtextextended('watch:' || v_me || p_installation_id, 0)); if (select count(*) from engine.figure_watch where installation_id = p_installation_id and account_id = v_me) >= 20 then perform engine.fail('429', 'too_many_reports'); end if;
  begin insert into engine.figure_watch (installation_id, account_id, member, name, input, test, value) values (p_installation_id, v_me, v, btrim(p_input ->> 'name'), (p_input -> 'input') || '{"by":"none"}', p_input ->> 'test', (p_input ->> 'value')::numeric) returning watch_id into v_id;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_watch'); end; return jsonb_build_object('watchId', v_id);
end $$;
/* Tells once when a figure passes its line, and again only after it has come back. */
create function engine.watch_tick(p_limit integer) returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare w engine.figure_watch; f jsonb; v numeric; b numeric; v_hit boolean; n integer := 0; told integer := 0;
begin
  for w in select * from engine.figure_watch where checked_at is null or checked_at < now() - interval '50 minutes' order by checked_at nulls first limit p_limit for update skip locked loop
    -- Someone who left the marketplace is not told its figures any more.
    if w.member is not null and not exists (select 1 from engine.membership where membership_id = w.member and status = 'active') or (w.member is null and not exists (select 1 from engine.membership m where m.installation_id = w.installation_id and m.account_id = w.account_id and m.role_key = 'installation-admin' and m.status = 'active' union all select 1 from engine.staff s join engine.staff_role r using (role_id) where s.installation_id = w.installation_id and s.account_id = w.account_id and s.status = 'active' and 'reports' = any(r.duties))) then update engine.figure_watch set checked_at = now() where watch_id = w.watch_id; continue; end if;
    f := engine.figure(w.installation_id, w.member, engine.figure_ask(w.input || '{"compare":true}')); v := (f ->> 'total')::numeric; b := (f ->> 'before')::numeric; n := n + 1;
    v_hit := coalesce(case w.test when 'below' then v < w.value when 'above' then v > w.value when 'falls' then b > 0 and v < b * (100 - w.value) / 100 else b > 0 and v > b * (100 + w.value) / 100 end, false);
    if v_hit and not w.hit then insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (w.account_id, w.installation_id, 'figure_line', w.watch_id, w.name); told := told + 1; end if;
    update engine.figure_watch set hit = v_hit, last_value = v, checked_at = now() where watch_id = w.watch_id;
  end loop; return jsonb_build_object('looked', n, 'told', told);
end $$;
-- ---------------------------------------------------------------- the scheduler's one entry, and how things are
create function public.voiceup_engine_run_due() returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare w text; r jsonb; v_out jsonb := '{}'; v_problem text; v_start timestamptz;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('engine.run_due', 0)) then return jsonb_build_object('busy', true); end if;
  foreach w in array array['workflow', 'stock', 'selling', 'trust', 'rewards', 'billing', 'watches', 'retention'] loop
    v_start := clock_timestamp(); r := null; v_problem := null;
    -- One kind of work that fails is written down and does not stop the others.
    begin
      r := case w when 'workflow' then public.voiceup_engine_workflow_tick() when 'stock' then public.voiceup_engine_stock_tick() when 'selling' then public.voiceup_engine_selling_tick() when 'trust' then public.voiceup_engine_trust_tick() when 'rewards' then public.voiceup_engine_rewards_tick() when 'billing' then public.voiceup_engine_billing_tick() when 'watches' then engine.watch_tick(200) else public.voiceup_engine_retention_tick() end;
    exception when others then v_problem := left(sqlstate || ' ' || sqlerrm, 300); end;
    insert into engine.work_beat values (w, now(), case when v_problem is null then now() end, extract(milliseconds from clock_timestamp() - v_start)::integer + (extract(epoch from date_trunc('minute', clock_timestamp() - v_start)) * 1000)::integer, r, v_problem, case when v_problem is null then 0 else 1 end)
      on conflict (work) do update set at = excluded.at, good_at = coalesce(excluded.good_at, engine.work_beat.good_at), ms = excluded.ms, result = excluded.result, problem = excluded.problem, failed_in_a_row = case when excluded.problem is null then 0 else engine.work_beat.failed_in_a_row + 1 end;
    v_out := v_out || jsonb_build_object(w, coalesce(r, jsonb_build_object('failed', true)));
  end loop; return v_out;
end $$;
create function public.voiceup_engine_market_fault(p_installation_id uuid, p_area text, p_code text) returns void language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if auth.uid() is null or not exists (select 1 from engine.marketplace where installation_id = p_installation_id) or (select count(*) from engine.page_fault where installation_id = p_installation_id and day = current_date) >= 200 then return; end if;
  insert into engine.page_fault (installation_id, day, area, code) values (p_installation_id, current_date, p_area, p_code) on conflict (installation_id, day, area, code) do update set n = least(engine.page_fault.n + 1, 1000000), last_at = now();
exception when check_violation or not_null_violation then return; end $$;
create function public.voiceup_engine_market_health(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id);
  return jsonb_build_object('work', coalesce((select jsonb_agg(jsonb_build_object('work', work, 'at', at, 'goodAt', good_at, 'failed', failed_in_a_row) order by work) from engine.work_beat), '[]'),
    'waiting', (select jsonb_object_agg(k, jsonb_build_object('n', n, 'since', since)) from (
      select 'listings' k, count(*) n, min(updated_at) since from engine.listing where installation_id = p_installation_id and status = 'pending'
      union all select 'applications', count(*), min(created_at) from engine.participant_application where installation_id = p_installation_id and status = 'pending'
      union all select 'help', count(*), min(waits_since) from engine.help_request where installation_id = p_installation_id and status = 'open'
      union all select 'cases', count(*), min(d.created_at) from engine.dispute d join engine.trade_order o using (order_id) where o.installation_id = p_installation_id and d.status = 'open'
      union all select 'orders', count(*), min(created_at) from engine.trade_order where installation_id = p_installation_id and status = 'placed' and created_at < now() - interval '1 day'
      union all select 'messagesOut', count(*), min(y.created_at) from engine.connection_delivery y join engine.connection c using (connection_id) where c.installation_id = p_installation_id and y.status = 'waiting' and y.tries > 0) x),
    'failed', (select jsonb_object_agg(k, n) from (select 'messagesOut' k, count(*) n from engine.connection_delivery y join engine.connection c using (connection_id) where c.installation_id = p_installation_id and y.status = 'failed' and y.created_at > now() - interval '7 days'
      union all select 'automations', count(*) from engine.workflow_run where installation_id = p_installation_id and status = 'failed' and created_at > now() - interval '7 days'
      union all select 'payments', count(*) from engine.payment_intent i join engine.trade_order o using (order_id) where o.installation_id = p_installation_id and i.status in ('failed', 'review') and i.created_at > now() - interval '7 days') x),
    'faults', coalesce((select jsonb_agg(jsonb_build_object('area', area, 'code', code, 'n', n, 'at', last_at) order by last_at desc) from (select area, code, sum(n) n, max(last_at) last_at from engine.page_fault where installation_id = p_installation_id and day > current_date - 7 group by 1, 2 order by 4 desc limit 20) f), '[]'));
end $$;
create function public.voiceup_engine_platform_health(p_writes_a_minute integer default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.is_platform_admin() then perform engine.fail('403', 'platform_admin_required'); end if;
  if p_writes_a_minute is not null then begin update engine.speed_setting set writes_a_minute = p_writes_a_minute; exception when check_violation then perform engine.fail('400', 'invalid_setting'); end; end if;
  return jsonb_build_object('at', now(), 'writesAMinute', (select writes_a_minute from engine.speed_setting), 'size', pg_database_size(current_database()), 'people', (select count(*) from pg_stat_activity where datname = current_database() and state = 'active'),
    'work', coalesce((select jsonb_agg(jsonb_build_object('work', work, 'at', at, 'goodAt', good_at, 'ms', ms, 'problem', problem, 'failed', failed_in_a_row) order by work) from engine.work_beat), '[]'),
    'counts', (select jsonb_build_object('marketplaces', (select count(*) from engine.marketplace), 'orders', (select count(*) from engine.trade_order where created_at > now() - interval '1 day'), 'messagesWaiting', (select count(*) from engine.connection_delivery where status = 'waiting'), 'messagesFailed', (select count(*) from engine.connection_delivery where status = 'failed' and created_at > now() - interval '7 days'), 'automationsFailed', (select count(*) from engine.workflow_run where status = 'failed' and created_at > now() - interval '7 days'), 'paymentsToCheck', (select count(*) from engine.payment_intent where status = 'review'), 'faults', (select coalesce(sum(n), 0) from engine.page_fault where day > current_date - 7))),
    'largest', (select coalesce(jsonb_agg(jsonb_build_object('name', relname, 'size', size)), '[]') from (select c.relname, pg_total_relation_size(c.oid) size from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'engine' and c.relkind = 'r' order by 2 desc limit 5) t));
end $$;
-- ---------------------------------------------------------------- hurried writing
create index trade_event_actor_idx on engine.trade_event (actor, created_at desc);
create or replace function engine.log_trade(p_installation uuid, p_type text, p_id uuid, p_action text, p_detail jsonb default '{}') returns void language plpgsql set search_path = pg_catalog, engine as $$
declare v_most integer;
begin
  -- Every change passes here. A person who changes far more than anyone could by hand has to wait a moment.
  if auth.uid() is not null then
    select writes_a_minute into v_most from engine.speed_setting;
    if v_most is not null and (select count(*) from (select 1 from engine.trade_event where actor = auth.uid() and created_at > now() - interval '1 minute' and created_at < now() limit v_most) x) >= v_most then perform engine.fail('429', 'slow_down'); end if;
  end if;
  insert into engine.trade_event (installation_id, subject_type, subject_id, actor, action, detail) values (p_installation, p_type, p_id, auth.uid(), p_action, coalesce(p_detail, '{}'));
end $$;
-- ---------------------------------------------------------------- changing many goods at once
create function public.voiceup_engine_market_bulk_change(p_installation_id uuid, p_listings jsonb, p_change jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare e record; l engine.listing; n integer := 0; v_category text[]; v_place text[]; v_look boolean := p_change ?| array['category', 'territory', 'addWords'];
begin
  if jsonb_typeof(p_listings) is distinct from 'array' or jsonb_array_length(p_listings) not between 1 and 200 then perform engine.fail('400', 'invalid_input'); end if;
  perform engine.only_keys(p_change, array['category', 'territory', 'addWords', 'stock', 'taxBps', 'returnDays', 'minQuantity', 'withdraw']); if p_change = '{}' then perform engine.fail('400', 'invalid_input'); end if;
  if p_change ? 'category' then v_category := engine.text_path(p_change -> 'category'); end if; if p_change ? 'territory' then v_place := engine.text_path(p_change -> 'territory'); end if;
  for e in select distinct on (x ->> 'listingId') (x ->> 'listingId')::uuid id, (x ->> 'revision')::integer revision from jsonb_array_elements(p_listings) x order by x ->> 'listingId' loop
    if e.revision is null then perform engine.fail('400', 'invalid_input'); end if; l := engine.my_listing(e.id, e.revision); if l.installation_id <> p_installation_id then perform engine.fail('404', 'listing_not_found'); end if;
    begin
      if v_look then perform engine.require_right(p_installation_id, l.membership_id, coalesce(v_place, l.territory), coalesce(v_category, l.category)); end if;
      if p_change ? 'stock' then
        if l.kind <> 'product' or exists (select 1 from engine.listing_variant where listing_id = e.id and active) or exists (select 1 from engine.stock_lot where listing_id = e.id) then perform engine.fail('422', 'stock_kept_elsewhere', l.title); end if;
      end if;
      if p_change ?| array['taxBps', 'returnDays', 'minQuantity'] then
        insert into engine.listing_terms (listing_id, tax_bps, return_days, min_quantity) values (e.id, coalesce((p_change ->> 'taxBps')::integer, 0), coalesce((p_change ->> 'returnDays')::integer, 0), coalesce((p_change ->> 'minQuantity')::integer, 1))
          on conflict (listing_id) do update set tax_bps = coalesce((p_change ->> 'taxBps')::integer, engine.listing_terms.tax_bps), return_days = coalesce((p_change ->> 'returnDays')::integer, engine.listing_terms.return_days), min_quantity = coalesce((p_change ->> 'minQuantity')::integer, engine.listing_terms.min_quantity);
      end if;
      -- What buyers read is looked at again by the marketplace; stock and terms are the seller's own.
      update engine.listing set category = coalesce(v_category, category), territory = coalesce(v_place, territory), description = case when p_change ? 'addWords' then btrim(description || E'\n\n' || (p_change ->> 'addWords')) else description end, stock = case when p_change ? 'stock' then (p_change ->> 'stock')::integer else stock end,
        status = case when p_change ->> 'withdraw' = 'true' then 'withdrawn' when v_look and status = 'published' then 'pending' else status end, revision = revision + 1, updated_at = now() where listing_id = e.id;
    exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('422', 'change_does_not_fit', l.title); end;
    perform engine.log_trade(p_installation_id, 'listing', e.id, 'changed_together', p_change); n := n + 1;
  end loop; return jsonb_build_object('changed', n);
end $$;
-- ---------------------------------------------------------------- a design brings more with it
create or replace function public.voiceup_engine_market_restore(p_installation_id uuid, p_sections jsonb, p_trial boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_kinds text[] := array['pageImages', 'look', 'collections', 'records', 'pages', 'forms', 'manufacturers', 'products', 'synonyms', 'workflows', 'memberPlans', 'plans', 'coupons', 'policies', 'helpTopics', 'trustNeeds', 'rewardSetting', 'rewardLevels', 'gifts', 'supplySetting']; k text; x jsonb; v_old text; v_new text; v_rows jsonb := '[]'; v_wait jsonb; v_next jsonb; v_code text; v_detail text; v_pass integer; v_moved boolean;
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
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders', 'trustNeeds', 'sellerPapers', 'visitPacks', 'exchanges', 'look', 'helpTopics', 'rewardSetting', 'rewardLevels', 'gifts', 'visits', 'savedReports'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders', 'sellerPapers', 'enquiries', 'visitPacks', 'exchanges'] when 'buyer' then array['points', 'choices', 'seen', 'enquiries', 'myVisitPacks', 'urgentRequests'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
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
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_look', 'voiceup_engine_market_count_visit', 'voiceup_engine_market_figures', 'voiceup_engine_market_reports', 'voiceup_engine_market_save_report', 'voiceup_engine_market_save_watch', 'voiceup_engine_run_due', 'voiceup_engine_market_fault', 'voiceup_engine_market_health', 'voiceup_engine_platform_health', 'voiceup_engine_market_bulk_change']::text[])) or (n.nspname = 'engine' and p.proname = any(array['light', 'contrast', 'figure_facts', 'figure_ask', 'figure_rows', 'figure', 'figure_member', 'watch_tick']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_count_visit') then array['authenticated', 'anon'] else case when f.proname in ('voiceup_engine_run_due') then array['service_role'] else array['authenticated'] end end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
