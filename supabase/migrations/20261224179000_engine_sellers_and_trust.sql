-- VoiceUp Engine PROPOSED forward migration (25 Dec 2026): papers a marketplace asks its sellers for, pausing one seller, a page for each seller and a way to find them, private people who sell a few things,
-- talking before an order, and buyers' requests with delivery terms, invited suppliers and an open board of offers. Extends 20261224178000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
begin;

create table engine.seller_pause (membership_id uuid primary key references engine.participant_profile(membership_id) on delete restrict, reason text not null check (char_length(btrim(reason)) between 1 and 500), by_account uuid not null, at timestamptz not null default now());
create table engine.trust_need (
  need_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, name text not null check (char_length(btrim(name)) between 1 and 120), help text not null default '' check (char_length(help) <= 500),
  kind text not null default 'both' check (kind in ('product', 'service', 'both')), needed boolean not null default true, public boolean not null default false, dated boolean not null default false, active boolean not null default true, unique (installation_id, name)
);
create table engine.trust_paper (
  paper_id uuid primary key default gen_random_uuid(), need_id uuid not null references engine.trust_need(need_id) on delete restrict, membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict, mime text not null check (mime in ('application/pdf', 'image/png', 'image/jpeg', 'image/webp')), size integer not null check (size between 1 and 1048576), sha256 text not null, content bytea not null,
  number text not null default '' check (char_length(number) <= 80), valid_until date, status text not null default 'waiting' check (status in ('waiting', 'accepted', 'refused', 'replaced')), note text check (char_length(note) <= 500), told_at timestamptz, at timestamptz not null default clock_timestamp(), decided_by uuid, decided_at timestamptz
);
create index trust_paper_idx on engine.trust_paper (membership_id, need_id, at desc);
create table engine.private_rule (installation_id uuid primary key references engine.marketplace(installation_id) on delete restrict, open boolean not null default false, most integer not null default 5 check (most between 1 and 100), most_minor bigint check (most_minor > 0));
create table engine.private_seller (membership_id uuid primary key references engine.participant_profile(membership_id) on delete restrict, at timestamptz not null default now());
create table engine.request_extra (requirement_id uuid primary key references engine.buyer_requirement(requirement_id) on delete restrict, sending text not null default 'either' check (sending in ('supplier', 'buyer', 'either')), unloading boolean not null default false, insured boolean not null default false, board boolean not null default false, note text not null default '' check (char_length(note) <= 500));
create table engine.request_invite (requirement_id uuid not null references engine.buyer_requirement(requirement_id) on delete restrict, membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict, at timestamptz not null default now(), primary key (requirement_id, membership_id));
create table engine.enquiry (enquiry_id uuid primary key default gen_random_uuid(), installation_id uuid not null references engine.marketplace(installation_id) on delete restrict, listing_id uuid not null references engine.listing(listing_id) on delete restrict, account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict, last_at timestamptz not null default now(), waits_for text not null default 'seller' check (waits_for in ('seller', 'buyer')), unique (listing_id, account_id));
create table engine.enquiry_message (message_id bigint generated always as identity primary key, enquiry_id uuid not null references engine.enquiry(enquiry_id) on delete restrict, by_seller boolean not null, body text not null check (char_length(btrim(body)) between 1 and 2000), at timestamptz not null default clock_timestamp());
create index enquiry_message_idx on engine.enquiry_message (enquiry_id, message_id);
do $$ declare t text; r text; begin
  foreach t in array array['seller_pause', 'trust_need', 'trust_paper', 'private_rule', 'private_seller', 'request_extra', 'request_invite', 'enquiry', 'enquiry_message'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
create or replace function engine.participant_covers(p_installation uuid, p_membership uuid, p_territory text[], p_category text[]) returns boolean
language sql stable set search_path = pg_catalog, engine as $$
  select not exists (select 1 from engine.seller_pause z where z.membership_id = p_membership) and engine.marketplace_covers(p_installation, p_territory, p_category) and case
    when exists (select 1 from engine.commercial_subscription s where s.membership_id = p_membership and s.subject_type = 'participant' and s.status <> 'cancelled') then
      exists (select 1 from engine.commercial_subscription s join engine.licence_grant g on g.membership_id = s.membership_id and g.status = 'active'
        where s.membership_id = p_membership and engine.subscription_live(s)
          and engine.covers(g.territory, p_territory) and engine.covers(g.category, p_category))
    else not exists (select 1 from engine.commercial_plan p where p.issuer_type = 'marketplace' and p.issuer_id = p_installation and p.status = 'active') end
$$;
create function public.voiceup_engine_market_pause_seller(p_membership_id uuid, p_pause boolean, p_reason text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.participant_profile;
begin
  select * into p from engine.participant_profile where membership_id = p_membership_id; if not found or p_pause is null or not engine.is_operator(p.installation_id) then perform engine.fail('404', 'participant_not_found'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  -- New sales stop; orders already placed go on, so no buyer is left without an answer.
  if p_pause then insert into engine.seller_pause values (p_membership_id, btrim(p_reason), auth.uid()) on conflict (membership_id) do update set reason = excluded.reason; else delete from engine.seller_pause where membership_id = p_membership_id; end if;
  perform engine.log_trade(p.installation_id, 'profile', p_membership_id, case when p_pause then 'paused' else 'resumed' end, jsonb_build_object('reason', btrim(p_reason))); perform engine.tell(engine.member_account(p_membership_id), p.installation_id, case when p_pause then 'seller_paused' else 'seller_resumed' end, p_membership_id, btrim(p_reason));
  return jsonb_build_object('paused', p_pause);
end $$;

create function engine.papers_missing(p_membership uuid) returns text[] language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(array_agg(n.name order by n.name), '{}') from engine.participant_profile p join engine.membership m using (membership_id) join engine.trust_need n on n.installation_id = p.installation_id and n.active and n.needed and (n.kind = 'both' or engine.selling_role(p.installation_id, n.kind) = m.role_key)
  where p.membership_id = p_membership and not exists (select 1 from engine.trust_paper x where x.need_id = n.need_id and x.membership_id = p_membership and x.status = 'accepted' and (x.valid_until is null or x.valid_until >= current_date))
$$;
create or replace function public.voiceup_engine_market_verify_participant(p_installation_id uuid, p_membership_id uuid, p_verified boolean, p_reason text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.can(auth.uid(), p_installation_id, 'engine.installation.manage') then perform engine.fail('404', 'marketplace_not_found'); end if;
  if char_length(btrim(coalesce(p_reason, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  if p_verified and cardinality(engine.papers_missing(p_membership_id)) > 0 then perform engine.fail('422', 'papers_missing', array_to_string(engine.papers_missing(p_membership_id), ', ')); end if;
  update engine.participant_profile set verified_by = case when p_verified then auth.uid() end, verified_at = case when p_verified then now() end
    where installation_id = p_installation_id and membership_id = p_membership_id;
  if not found then perform engine.fail('404', 'participant_not_found'); end if;
  perform engine.log_trade(p_installation_id, 'profile', p_membership_id, case when p_verified then 'verified' else 'verification_removed' end, jsonb_build_object('reason', btrim(p_reason)));
  return jsonb_build_object('membershipId', p_membership_id, 'verified', coalesce(p_verified, false));
end $$;
create function public.voiceup_engine_market_trust(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.is_operator(p_installation_id); v_mine uuid[] := array(select membership_id from engine.participant_profile where installation_id = p_installation_id and engine.owns_membership(membership_id));
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return jsonb_build_object('needs', coalesce((select jsonb_agg(jsonb_build_object('needId', n.need_id, 'name', n.name, 'help', n.help, 'kind', n.kind, 'needed', n.needed, 'public', n.public, 'dated', n.dated) order by n.name) from engine.trust_need n where n.installation_id = p_installation_id and n.active and (v_admin or n.kind = 'both' or exists (select 1 from unnest(v_mine) y join engine.membership m on m.membership_id = y where m.role_key = engine.selling_role(p_installation_id, n.kind)))), '[]'),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('membershipId', m, 'missing', to_jsonb(engine.papers_missing(m)), 'paused', (select reason from engine.seller_pause where membership_id = m), 'verified', (select verified_at is not null from engine.participant_profile where membership_id = m))) from unnest(v_mine) m), '[]'),
    'papers', coalesce((select jsonb_agg(jsonb_build_object('paperId', x.paper_id, 'needId', x.need_id, 'need', n.name, 'seller', p.display_name, 'number', x.number, 'validUntil', x.valid_until, 'status', x.status, 'note', x.note, 'at', x.at, 'mine', x.membership_id = any(v_mine)) order by x.at desc) from engine.trust_paper x join engine.trust_need n using (need_id) join engine.participant_profile p using (membership_id) where n.installation_id = p_installation_id and x.status <> 'replaced' and (x.membership_id = any(v_mine) or (v_admin and x.status = 'waiting'))), '[]'),
    'sellers', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('membershipId', p.membership_id, 'name', p.display_name, 'verified', p.verified_at is not null, 'paused', z.reason, 'private', exists (select 1 from engine.private_seller v where v.membership_id = p.membership_id), 'missing', to_jsonb(engine.papers_missing(p.membership_id))) order by p.display_name) from engine.participant_profile p join engine.membership m using (membership_id) left join engine.seller_pause z using (membership_id) where p.installation_id = p_installation_id and m.status = 'active'), '[]') end,
    'private', (select jsonb_build_object('open', open, 'most', most, 'mostMinor', most_minor) from engine.private_rule where installation_id = p_installation_id));
end $$;
create function public.voiceup_engine_market_save_need(p_installation_id uuid, p_need_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare n engine.trust_need;
begin
  perform engine.require_operator(p_installation_id);
  if p_input is null then update engine.trust_need set active = false, name = name || ' · ' || left(need_id::text, 8) where need_id = p_need_id and installation_id = p_installation_id and active returning * into n;
  else
    perform engine.only_keys(p_input, array['name', 'help', 'kind', 'needed', 'public', 'dated']);
    begin insert into engine.trust_need (installation_id, name, help, kind, needed, public, dated) values (p_installation_id, btrim(p_input ->> 'name'), coalesce(p_input ->> 'help', ''), coalesce(p_input ->> 'kind', 'both'), coalesce((p_input ->> 'needed')::boolean, true), coalesce((p_input ->> 'public')::boolean, false), coalesce((p_input ->> 'dated')::boolean, false)) returning * into n;
    exception when unique_violation then perform engine.fail('409', 'need_exists'); when check_violation or not_null_violation or invalid_text_representation then perform engine.fail('400', 'invalid_need'); end;
  end if;
  if n.need_id is null then perform engine.fail('404', 'need_not_found'); end if; perform engine.log_trade(p_installation_id, 'marketplace', p_installation_id, 'trust_need', to_jsonb(n)); return jsonb_build_object('needId', n.need_id);
end $$;
create function public.voiceup_engine_market_add_paper(p_need_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare n engine.trust_need; v_member uuid; v bytea; x engine.trust_paper;
begin
  select * into n from engine.trust_need where need_id = p_need_id and active; if found then select p.membership_id into v_member from engine.participant_profile p join engine.membership m using (membership_id) where p.installation_id = n.installation_id and engine.owns_membership(p.membership_id) and (n.kind = 'both' or engine.selling_role(n.installation_id, n.kind) = m.role_key) limit 1; end if;
  if v_member is null then perform engine.fail('404', 'need_not_found'); end if; perform engine.only_keys(p_input, array['mime', 'content', 'number', 'validUntil']);
  if length(coalesce(p_input ->> 'content', '')) > 1440000 then perform engine.fail('413', 'file_too_large'); end if;
  begin v := decode(p_input ->> 'content', 'base64'); exception when others then perform engine.fail('400', 'invalid_file'); end; if not engine.bytes_are(p_input ->> 'mime', v) then perform engine.fail('400', 'invalid_file'); end if;
  if (select count(*) from engine.trust_paper where membership_id = v_member and at > now() - interval '1 day') >= 20 then perform engine.fail('429', 'too_many_files'); end if;
  begin insert into engine.trust_paper (need_id, membership_id, mime, size, sha256, content, number, valid_until) values (p_need_id, v_member, p_input ->> 'mime', length(v), encode(sha256(v), 'hex'), v, btrim(coalesce(p_input ->> 'number', '')), nullif(p_input ->> 'validUntil', '')::date) returning * into x;
  exception when check_violation or not_null_violation or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_file'); end;
  if n.dated and x.valid_until is null then perform engine.fail('422', 'date_needed'); end if; if x.valid_until < current_date then perform engine.fail('422', 'paper_out_of_date'); end if;
  update engine.trust_paper set status = 'replaced', content = '\x00', size = 1 where need_id = p_need_id and membership_id = v_member and paper_id <> x.paper_id and status in ('waiting', 'refused');
  perform engine.tell_operators(n.installation_id, 'paper_waiting', x.paper_id, n.name); return jsonb_build_object('paperId', x.paper_id);
end $$;
create function public.voiceup_engine_market_paper_step(p_paper_id uuid, p_accept boolean, p_note text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare x engine.trust_paper; n engine.trust_need;
begin
  select * into x from engine.trust_paper where paper_id = p_paper_id for update; select * into n from engine.trust_need where need_id = x.need_id; if x.paper_id is null or p_accept is null or not engine.is_operator(n.installation_id) then perform engine.fail('404', 'paper_not_found'); end if;
  if x.status <> 'waiting' then perform engine.fail('409', 'paper_closed'); end if; if not p_accept and char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  if p_accept then update engine.trust_paper set status = 'replaced' where need_id = x.need_id and membership_id = x.membership_id and status = 'accepted'; end if;
  update engine.trust_paper set status = case when p_accept then 'accepted' else 'refused' end, note = nullif(btrim(coalesce(p_note, '')), ''), decided_by = auth.uid(), decided_at = now() where paper_id = p_paper_id;
  perform engine.log_trade(n.installation_id, 'profile', x.membership_id, case when p_accept then 'paper_accepted' else 'paper_refused' end, jsonb_build_object('need', n.name)); perform engine.tell(engine.member_account(x.membership_id), n.installation_id, case when p_accept then 'paper_accepted' else 'paper_refused' end, p_paper_id, n.name);
  return jsonb_build_object('accepted', p_accept, 'missing', to_jsonb(engine.papers_missing(x.membership_id)));
end $$;
create function public.voiceup_engine_market_paper_file(p_paper_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select jsonb_build_object('mime', x.mime, 'content', encode(x.content, 'base64')) from engine.trust_paper x join engine.trust_need n using (need_id) where x.paper_id = p_paper_id and x.status <> 'replaced' and (engine.owns_membership(x.membership_id) or engine.is_operator(n.installation_id) or (n.public and x.status = 'accepted' and (x.valid_until is null or x.valid_until >= current_date) and engine.marketplace_live(n.installation_id)))
$$;
-- Two weeks before a paper ends its owner hears about it; when a needed one has ended, the verified mark goes.
create function public.voiceup_engine_trust_tick() returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r record; v_soon integer := 0; v_gone integer := 0;
begin
  for r in update engine.trust_paper x set told_at = now() from engine.trust_need n where n.need_id = x.need_id and x.status = 'accepted' and x.told_at is null and x.valid_until < current_date + 14 returning x.membership_id, x.paper_id, n.installation_id, n.name loop insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (engine.member_account(r.membership_id), r.installation_id, 'paper_ending', r.paper_id, r.name); v_soon := v_soon + 1; end loop;
  for r in select p.* from engine.participant_profile p where p.verified_at is not null and exists (select 1 from engine.trust_paper x where x.membership_id = p.membership_id and x.status = 'accepted' and x.valid_until < current_date) and cardinality(engine.papers_missing(p.membership_id)) > 0 for update loop
    update engine.participant_profile set verified_at = null, verified_by = null where membership_id = r.membership_id; insert into engine.notice (account_id, installation_id, kind, subject_id, title) values (engine.member_account(r.membership_id), r.installation_id, 'paper_ended', r.membership_id, r.display_name); v_gone := v_gone + 1;
  end loop;
  return jsonb_build_object('soon', v_soon, 'gone', v_gone);
end $$;

-- A seller's own page. The number is a listing or the seller.
create function public.voiceup_engine_market_seller(p_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare p engine.participant_profile;
begin
  select x.* into p from engine.participant_profile x join engine.membership m using (membership_id) where m.status = 'active' and x.membership_id = coalesce((select membership_id from engine.listing where listing_id = p_id and status = 'published'), p_id);
  if not found or not engine.marketplace_feature(p.installation_id, 'listings') then perform engine.fail('404', 'participant_not_found'); end if;
  return jsonb_build_object('membershipId', p.membership_id, 'name', p.display_name, 'about', p.about, 'verified', p.verified_at is not null, 'private', exists (select 1 from engine.private_seller where membership_id = p.membership_id), 'resting', exists (select 1 from engine.seller_pause where membership_id = p.membership_id), 'since', (select created_at from engine.membership where membership_id = p.membership_id),
    'rating', (select round(avg(rating), 1) from engine.review where membership_id = p.membership_id and status = 'published'), 'reviews', (select count(*) from engine.review where membership_id = p.membership_id and status = 'published'), 'completed', (select count(*) from engine.trade_order where membership_id = p.membership_id and status = 'completed'),
    'papers', coalesce((select jsonb_agg(jsonb_build_object('paperId', x.paper_id, 'name', n.name, 'number', x.number, 'validUntil', x.valid_until) order by n.name) from engine.trust_paper x join engine.trust_need n using (need_id) where x.membership_id = p.membership_id and n.public and n.active and x.status = 'accepted' and (x.valid_until is null or x.valid_until >= current_date)), '[]'),
    'listings', coalesce((select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'kind', l.kind, 'priceMinor', l.price_minor, 'currency', l.currency) order by l.updated_at desc) from (select * from engine.listing l where l.membership_id = p.membership_id and l.status = 'published' and engine.participant_covers(p.installation_id, p.membership_id, l.territory, l.category) order by l.updated_at desc limit 24) l), '[]'));
end $$;
create function public.voiceup_engine_market_sellers(p_installation_id uuid, p_q text, p_category jsonb, p_kind text) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_category text[] := case when jsonb_typeof(p_category) = 'array' then engine.text_path(p_category) else '{}' end;
begin
  if not engine.marketplace_feature(p_installation_id, 'listings') then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('membershipId', x.membership_id, 'name', x.display_name, 'about', x.about, 'verified', x.verified_at is not null, 'private', x.private, 'goods', x.goods, 'rating', x.rating, 'completed', x.completed) order by x.verified_at is not null desc, x.rating desc nulls last, x.completed desc, x.display_name) from (
    select p.*, exists (select 1 from engine.private_seller v where v.membership_id = p.membership_id) private, (select count(*) from engine.listing l where l.membership_id = p.membership_id and l.status = 'published' and engine.covers(v_category, l.category)) goods, (select round(avg(r.rating), 1) from engine.review r where r.membership_id = p.membership_id and r.status = 'published') rating, (select count(*) from engine.trade_order o where o.membership_id = p.membership_id and o.status = 'completed') completed
    from engine.participant_profile p join engine.membership m using (membership_id) where p.installation_id = p_installation_id and m.status = 'active' and not exists (select 1 from engine.seller_pause z where z.membership_id = p.membership_id) and (p_kind is null or m.role_key = engine.selling_role(p_installation_id, p_kind)) and (coalesce(btrim(p_q), '') = '' or position(lower(btrim(p_q)) in lower(p.display_name || ' ' || p.about)) > 0)
      and (v_category = '{}' or exists (select 1 from engine.listing l where l.membership_id = p.membership_id and l.status = 'published' and engine.covers(v_category, l.category))) limit 200) x), '[]');
end $$;

create function public.voiceup_engine_market_private_rule(p_installation_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  if p_input is not null then perform engine.require_operator(p_installation_id); begin insert into engine.private_rule values (p_installation_id, (p_input ->> 'open')::boolean, (p_input ->> 'most')::integer, (p_input ->> 'mostMinor')::bigint) on conflict (installation_id) do update set open = excluded.open, most = excluded.most, most_minor = excluded.most_minor; exception when check_violation or not_null_violation or invalid_text_representation then perform engine.fail('400', 'invalid_rule'); end; end if;
  return coalesce((select jsonb_build_object('open', open and engine.marketplace_live(p_installation_id), 'most', most, 'mostMinor', most_minor) from engine.private_rule where installation_id = p_installation_id), jsonb_build_object('open', false));
end $$;
-- A private person starts selling at once, within the limits. The marketplace still looks at each thing before it shows.
create function public.voiceup_engine_market_sell_privately(p_installation_id uuid, p_name text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); v_member uuid;
begin
  perform engine.require_trading(p_installation_id, 'listings'); if not exists (select 1 from engine.private_rule where installation_id = p_installation_id and open) or engine.selling_role(p_installation_id, 'product') is null then perform engine.fail('403', 'private_closed'); end if;
  if engine.my_selling_membership(p_installation_id, 'product') is not null then perform engine.fail('409', 'already_participant'); end if;
  if exists (select 1 from engine.membership where installation_id = p_installation_id and account_id = v_me and role_key = engine.selling_role(p_installation_id, 'product') and status <> 'active') then perform engine.fail('403', 'private_closed'); end if; perform engine.require_policies(v_me, p_installation_id, 'sell');
  begin insert into engine.membership (installation_id, account_id, role_key, granted_by) values (p_installation_id, v_me, engine.selling_role(p_installation_id, 'product'), auth.uid()) returning membership_id into v_member; insert into engine.participant_profile (installation_id, membership_id, display_name) values (p_installation_id, v_member, btrim(p_name)); exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_profile'); end;
  insert into engine.private_seller values (v_member); perform engine.log_trade(p_installation_id, 'profile', v_member, 'private_seller'); return jsonb_build_object('membershipId', v_member);
end $$;
create function engine.private_kept() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare r engine.private_rule;
begin
  if not exists (select 1 from engine.private_seller where membership_id = new.membership_id) or new.status not in ('pending', 'published') then return new; end if; select * into r from engine.private_rule where installation_id = new.installation_id;
  if (select count(*) from engine.listing where membership_id = new.membership_id and status in ('pending', 'published') and listing_id <> new.listing_id) >= r.most then perform engine.fail('422', 'private_limit', r.most::text); end if;
  if new.price_minor > r.most_minor then perform engine.fail('422', 'private_price', r.most_minor::text); end if; return new;
end $$;
create trigger private_kept before insert or update of status, price_minor on engine.listing for each row execute function engine.private_kept();

create function public.voiceup_engine_market_ask_about(p_listing_id uuid, p_body text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; e engine.enquiry; v_me uuid := engine.actor_account(auth.uid());
begin
  select * into l from engine.listing where listing_id = p_listing_id and status = 'published'; if not found then perform engine.fail('404', 'listing_not_found'); end if; perform engine.require_trading(l.installation_id, 'listings'); if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if;
  if (select count(*) from engine.enquiry where account_id = v_me and last_at > now() - interval '1 day') >= 20 and not exists (select 1 from engine.enquiry where account_id = v_me and listing_id = p_listing_id) then perform engine.fail('429', 'too_many_messages'); end if;
  insert into engine.enquiry (installation_id, listing_id, account_id) values (l.installation_id, p_listing_id, v_me) on conflict (listing_id, account_id) do update set last_at = now(), waits_for = 'seller' returning * into e;
  return public.voiceup_engine_market_enquiry(e.enquiry_id, p_body);
end $$;
create function public.voiceup_engine_market_enquiry(p_enquiry_id uuid, p_body text) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, engine as $$
declare e engine.enquiry; l engine.listing; v_seller boolean;
begin
  select * into e from engine.enquiry where enquiry_id = p_enquiry_id for update; select * into l from engine.listing where listing_id = e.listing_id; v_seller := engine.owns_membership(l.membership_id);
  if e.enquiry_id is null or auth.uid() is null or not (v_seller or e.account_id = engine.actor_account(auth.uid())) then perform engine.fail('404', 'enquiry_not_found'); end if;
  if p_body is not null then
    if (select count(*) from engine.enquiry_message where enquiry_id = p_enquiry_id and at > now() - interval '1 hour') >= 60 then perform engine.fail('429', 'too_many_messages'); end if;
    begin insert into engine.enquiry_message (enquiry_id, by_seller, body) values (p_enquiry_id, v_seller, btrim(p_body)); exception when check_violation then perform engine.fail('400', 'invalid_message'); end;
    update engine.enquiry set last_at = now(), waits_for = case when v_seller then 'buyer' else 'seller' end where enquiry_id = p_enquiry_id; perform engine.tell(case when v_seller then e.account_id else engine.member_account(l.membership_id) end, e.installation_id, 'enquiry_new', p_enquiry_id, l.title);
  end if;
  return jsonb_build_object('enquiryId', p_enquiry_id, 'title', l.title, 'my', case when v_seller then 'seller' else 'buyer' end, 'messages', coalesce((select jsonb_agg(jsonb_build_object('seller', by_seller, 'body', body, 'at', at) order by message_id) from (select * from engine.enquiry_message where enquiry_id = p_enquiry_id order by message_id desc limit 200) x), '[]'));
end $$;
create function public.voiceup_engine_market_enquiries(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('enquiryId', e.enquiry_id, 'listingId', e.listing_id, 'title', l.title, 'my', case when engine.owns_membership(l.membership_id) then 'seller' else 'buyer' end, 'with', case when engine.owns_membership(l.membership_id) then null else p.display_name end, 'waits', e.waits_for = case when engine.owns_membership(l.membership_id) then 'seller' else 'buyer' end, 'at', e.last_at) order by e.last_at desc), '[]')
  from engine.enquiry e join engine.listing l using (listing_id) join engine.participant_profile p using (membership_id) where e.installation_id = p_installation_id and auth.uid() is not null and (e.account_id = engine.actor_account(auth.uid()) or engine.owns_membership(l.membership_id))
$$;

create function public.voiceup_engine_market_save_request_extra(p_requirement_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.buyer_requirement;
begin
  select * into r from engine.buyer_requirement where requirement_id = p_requirement_id and buyer_account = engine.actor_account(auth.uid()) for update; if not found then perform engine.fail('404', 'requirement_not_found'); end if; if r.status <> 'open' then perform engine.fail('422', 'requirement_closed'); end if;
  perform engine.only_keys(p_input, array['sending', 'unloading', 'insured', 'board', 'note']);
  -- Whether offers are shown to each other is settled before the first one arrives.
  if exists (select 1 from engine.quotation where requirement_id = p_requirement_id) then perform engine.fail('422', 'requirement_has_quotations'); end if;
  begin insert into engine.request_extra values (p_requirement_id, coalesce(p_input ->> 'sending', 'either'), coalesce((p_input ->> 'unloading')::boolean, false), coalesce((p_input ->> 'insured')::boolean, false), coalesce((p_input ->> 'board')::boolean, false), coalesce(p_input ->> 'note', '')) on conflict (requirement_id) do update set sending = excluded.sending, unloading = excluded.unloading, insured = excluded.insured, board = excluded.board, note = excluded.note;
  exception when check_violation or invalid_text_representation then perform engine.fail('400', 'invalid_requirement'); end; return jsonb_build_object('saved', true);
end $$;
create function public.voiceup_engine_market_invite_supplier(p_requirement_id uuid, p_membership_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.buyer_requirement;
begin
  select * into r from engine.buyer_requirement where requirement_id = p_requirement_id and buyer_account = engine.actor_account(auth.uid()); if not found then perform engine.fail('404', 'requirement_not_found'); end if; if r.status <> 'open' or r.expires_at <= now() then perform engine.fail('422', 'requirement_closed'); end if;
  if not exists (select 1 from engine.participant_profile where membership_id = p_membership_id and installation_id = r.installation_id) or not engine.participant_covers(r.installation_id, p_membership_id, r.territory, r.category) then perform engine.fail('422', 'supplier_not_possible'); end if;
  if (select count(*) from engine.request_invite where requirement_id = p_requirement_id) >= 20 then perform engine.fail('429', 'too_many_invitations'); end if;
  insert into engine.request_invite values (p_requirement_id, p_membership_id) on conflict do nothing; if found then perform engine.tell(engine.member_account(p_membership_id), r.installation_id, 'request_for_you', p_requirement_id, r.title); end if; return jsonb_build_object('invited', true);
end $$;
-- What stands beside a request: delivery terms, and on an open board the lowest offer and one's own place, never a name.
create function public.voiceup_engine_market_request_extras(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_object_agg(r.requirement_id, jsonb_strip_nulls(jsonb_build_object('sending', x.sending, 'unloading', x.unloading, 'insured', x.insured, 'board', x.board, 'note', nullif(x.note, ''), 'invited', exists (select 1 from engine.request_invite i where i.requirement_id = r.requirement_id and engine.owns_membership(i.membership_id)),
    'offers', case when x.board then b.n end, 'lowestMinor', case when x.board then b.low end, 'place', case when x.board then (select count(*) + 1 from engine.quotation o join engine.quotation q on q.requirement_id = o.requirement_id and engine.owns_membership(q.membership_id) and q.status = 'submitted' where o.requirement_id = r.requirement_id and o.status = 'submitted' and o.price_minor < q.price_minor having bool_or(true) or exists (select 1 from engine.quotation q where q.requirement_id = r.requirement_id and engine.owns_membership(q.membership_id) and q.status = 'submitted')) end))), '{}')
  from engine.buyer_requirement r left join engine.request_extra x using (requirement_id) left join lateral (select count(*) n, min(price_minor) low from engine.quotation where requirement_id = r.requirement_id and status = 'submitted') b on true
  where r.installation_id = p_installation_id and auth.uid() is not null and (x.requirement_id is not null or exists (select 1 from engine.request_invite i where i.requirement_id = r.requirement_id)) and (r.buyer_account = engine.actor_account(auth.uid()) or engine.eligible_supplier(r) is not null)
$$;
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case p_scope when 'marketplace' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'placeRules', 'buyerGroups', 'staff', 'rewards', 'points', 'partners', 'bundles', 'promotions', 'supplies', 'dropOrders', 'trustNeeds', 'sellerPapers'] when 'seller' then array['listingFiles', 'listingWords', 'placePrices', 'sales', 'bundles', 'promotions', 'supplies', 'dropOrders', 'sellerPapers', 'enquiries'] when 'buyer' then array['points', 'choices', 'seen', 'enquiries'] else '{}'::text[] end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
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
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_pause_seller', 'voiceup_engine_market_trust', 'voiceup_engine_market_save_need', 'voiceup_engine_market_add_paper', 'voiceup_engine_market_paper_step', 'voiceup_engine_market_paper_file', 'voiceup_engine_trust_tick', 'voiceup_engine_market_seller', 'voiceup_engine_market_sellers', 'voiceup_engine_market_private_rule', 'voiceup_engine_market_sell_privately', 'voiceup_engine_market_ask_about', 'voiceup_engine_market_enquiry', 'voiceup_engine_market_enquiries', 'voiceup_engine_market_save_request_extra', 'voiceup_engine_market_invite_supplier', 'voiceup_engine_market_request_extras']::text[])) or (n.nspname = 'engine' and p.proname = any(array['papers_missing', 'private_kept']::text[])) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' then foreach r in array case when f.proname in ('voiceup_engine_market_seller', 'voiceup_engine_market_sellers', 'voiceup_engine_market_paper_file') then array['authenticated', 'anon'] else case when f.proname in ('voiceup_engine_trust_tick') then array['service_role'] else array['authenticated'] end end loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
    end loop; end if;
  end loop;
end $$;
commit;
