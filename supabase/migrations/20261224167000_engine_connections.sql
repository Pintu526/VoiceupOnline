-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): connections to other systems. Keys with limited rights, signed notices of
-- events with retries, and a log. Extends 20261224166000. Isolated: not in the active migrations folder, not applied to any hosted database.
--
-- A key is shown once and kept only as a hash. Notices carry the kind of event and an id, never names, prices or quotations.
-- Only a server function with the service role can use these; src/engine/connect holds it, and it is not deployed anywhere.
begin;

create table engine.connection (
  connection_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  membership_id uuid references engine.participant_profile(membership_id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  key_sha256 text not null unique check (key_sha256 ~ '^[0-9a-f]{64}$'), key_hint text not null,
  rights text[] not null check (rights <@ array['orders.read', 'listings.read', 'requests.read', 'stock.write']),
  url text check (url ~ '^https://[^\s/@?#]+(/[^\s#]*)?$' and length(url) <= 500),
  events text[] not null default '{}' check (events <@ array['order', 'listing', 'requirement', 'application', 'quotation']),
  signing_secret text not null,
  status text not null default 'on' check (status in ('on', 'paused', 'revoked')),
  failures integer not null default 0,
  minute timestamptz, used integer not null default 0, last_used_at timestamptz,
  created_by uuid not null, created_at timestamptz not null default now(), expires_at timestamptz
);
create index connection_place_idx on engine.connection (installation_id) where status = 'on';
create table engine.connection_delivery (
  delivery_id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references engine.connection(connection_id) on delete restrict,
  event_id bigint not null, body jsonb not null,
  status text not null default 'waiting' check (status in ('waiting', 'delivered', 'failed')),
  tries integer not null default 0, next_at timestamptz not null default now(),
  answer integer, problem text check (char_length(problem) <= 200),
  created_at timestamptz not null default now(), done_at timestamptz,
  unique (connection_id, event_id)
);
create index connection_delivery_due_idx on engine.connection_delivery (next_at) where status = 'waiting';
do $$ declare t text; r text; begin
  foreach t in array array['connection', 'connection_delivery'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- A seller's connection hears only of the seller's own orders and listings.
create function engine.queue_deliveries() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  insert into engine.connection_delivery (connection_id, event_id, body)
  select c.connection_id, new.event_id, jsonb_build_object('id', new.event_id, 'type', new.subject_type || '.' || new.action, 'subjectId', new.subject_id, 'installationId', new.installation_id, 'at', new.created_at)
  from engine.connection c where c.installation_id = new.installation_id and c.status = 'on' and c.url is not null and new.subject_type = any(c.events) and (c.expires_at is null or c.expires_at > now())
    and (c.membership_id is null or case new.subject_type when 'order' then exists (select 1 from engine.trade_order where order_id = new.subject_id and membership_id = c.membership_id) when 'listing' then exists (select 1 from engine.listing where listing_id = new.subject_id and membership_id = c.membership_id) else false end);
  return null;
end $$;
create trigger trade_event_delivered after insert on engine.trade_event for each row execute function engine.queue_deliveries();

create function engine.my_connection(p_connection uuid) returns engine.connection language plpgsql set search_path = pg_catalog, engine as $$
declare c engine.connection;
begin
  select * into c from engine.connection where connection_id = p_connection for update;
  if not found or auth.uid() is null or not (case when c.membership_id is null then engine.can(auth.uid(), c.installation_id, 'engine.installation.manage') else engine.owns_membership(c.membership_id) end) then perform engine.fail('404', 'connection_not_found'); end if;
  return c;
end $$;
create function public.voiceup_engine_market_connect(p_installation_id uuid, p_scope text, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare c engine.connection; v_member uuid; v_key text := 'vek_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''); v_secret text := 'ves_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if p_scope = 'marketplace' then perform engine.require_operator(p_installation_id);
  else
    v_member := coalesce(engine.my_selling_membership(p_installation_id, 'product'), engine.my_selling_membership(p_installation_id, 'service'));
    if p_scope is distinct from 'seller' or v_member is null then perform engine.fail('404', 'seller_not_found'); end if;
  end if;
  perform engine.only_keys(p_input, array['name', 'rights', 'url', 'events', 'days']);
  perform pg_advisory_xact_lock(hashtextextended('connect:' || p_installation_id || coalesce(v_member::text, ''), 0));
  if (select count(*) from engine.connection where installation_id = p_installation_id and membership_id is not distinct from v_member and status <> 'revoked') >= 20 then perform engine.fail('429', 'too_many_connections'); end if;
  begin
    if (p_input ->> 'days')::integer not between 1 and 3650 or (p_scope = 'marketplace' and p_input -> 'rights' ? 'stock.write') or (p_scope = 'seller' and (p_input -> 'rights' ? 'requests.read' or p_input -> 'events' ?| array['requirement', 'application', 'quotation'])) then perform engine.fail('400', 'invalid_connection'); end if;
    insert into engine.connection (installation_id, membership_id, name, key_sha256, key_hint, rights, url, events, signing_secret, created_by, expires_at)
    values (p_installation_id, v_member, btrim(p_input ->> 'name'), encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), right(v_key, 4), array(select jsonb_array_elements_text(coalesce(p_input -> 'rights', '[]'))), nullif(btrim(coalesce(p_input ->> 'url', '')), ''), array(select jsonb_array_elements_text(coalesce(p_input -> 'events', '[]'))), v_secret, auth.uid(), now() + make_interval(days => (p_input ->> 'days')::integer)) returning * into c;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_parameter_value then perform engine.fail('400', 'invalid_connection'); end;
  return jsonb_build_object('connectionId', c.connection_id, 'key', v_key, 'signingSecret', v_secret);
end $$;
create function public.voiceup_engine_market_connections(p_installation_id uuid, p_scope text) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if p_scope = 'marketplace' then perform engine.require_operator(p_installation_id); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('connectionId', c.connection_id, 'name', c.name, 'hint', c.key_hint, 'rights', to_jsonb(c.rights), 'url', c.url, 'events', to_jsonb(c.events), 'status', case when c.status = 'on' and c.expires_at <= now() then 'expired' else c.status end, 'expiresAt', c.expires_at, 'lastUsedAt', c.last_used_at, 'createdAt', c.created_at,
      'deliveries', coalesce((select jsonb_agg(jsonb_build_object('deliveryId', d.delivery_id, 'type', d.body ->> 'type', 'status', d.status, 'tries', d.tries, 'answer', d.answer, 'problem', d.problem, 'at', d.created_at) order by d.event_id desc) from (select * from engine.connection_delivery x where x.connection_id = c.connection_id order by x.event_id desc limit 20) d), '[]')) order by c.created_at desc)
    from engine.connection c where c.installation_id = p_installation_id and case when p_scope = 'marketplace' then c.membership_id is null else auth.uid() is not null and c.membership_id is not null and engine.owns_membership(c.membership_id) end), '[]');
end $$;
create function public.voiceup_engine_market_set_connection(p_connection_id uuid, p_status text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare c engine.connection := engine.my_connection(p_connection_id);
begin
  if c.status = 'revoked' then perform engine.fail('422', 'connection_revoked'); end if;
  if p_status is null or p_status not in ('on', 'paused', 'revoked') then perform engine.fail('400', 'invalid_connection'); end if;
  update engine.connection set status = p_status, failures = 0, signing_secret = case when p_status = 'revoked' then '' else signing_secret end where connection_id = p_connection_id;
  if p_status = 'revoked' then update engine.connection_delivery set status = 'failed', problem = 'revoked', done_at = now() where connection_id = p_connection_id and status = 'waiting'; end if;
  return jsonb_build_object('status', p_status);
end $$;
create function public.voiceup_engine_market_resend(p_delivery_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare d engine.connection_delivery;
begin
  select * into d from engine.connection_delivery where delivery_id = p_delivery_id; if not found then perform engine.fail('404', 'connection_not_found'); end if;
  if (engine.my_connection(d.connection_id)).status <> 'on' then perform engine.fail('422', 'connection_revoked'); end if;
  update engine.connection_delivery set status = 'waiting', tries = 0, next_at = now(), problem = null, done_at = null where delivery_id = p_delivery_id and status = 'failed';
  return jsonb_build_object('waiting', true);
end $$;

-- ---------------------------------------------------------------- the server's side

create function public.voiceup_engine_connection_work(p_limit integer default 20) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v jsonb;
begin
  -- Taken work is offered again after five minutes if nobody reports back.
  with due as (select d.delivery_id from engine.connection_delivery d join engine.connection c using (connection_id) where d.status = 'waiting' and d.next_at <= now() and c.status = 'on' order by d.next_at, d.event_id limit least(greatest(p_limit, 1), 100) for update of d skip locked),
    taken as (update engine.connection_delivery d set tries = tries + 1, next_at = now() + interval '5 minutes' from due where d.delivery_id = due.delivery_id returning d.*)
  select jsonb_agg(jsonb_build_object('deliveryId', t.delivery_id, 'url', c.url, 'secret', c.signing_secret, 'body', t.body) order by t.event_id) into v from taken t join engine.connection c using (connection_id);
  return coalesce(v, '[]');
end $$;
create function public.voiceup_engine_connection_done(p_delivery_id uuid, p_answer integer, p_problem text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare d engine.connection_delivery; c engine.connection; v_ok boolean := coalesce(p_answer between 200 and 299, false);
begin
  select * into d from engine.connection_delivery where delivery_id = p_delivery_id for update;
  if not found or d.status <> 'waiting' then return jsonb_build_object('ignored', true); end if;
  update engine.connection_delivery set answer = p_answer, problem = left(p_problem, 200), status = case when v_ok then 'delivered' when d.tries >= 6 then 'failed' else 'waiting' end, done_at = case when v_ok or d.tries >= 6 then now() end,
    next_at = now() + (array['1 minute', '5 minutes', '30 minutes', '2 hours', '12 hours', '12 hours'])[least(greatest(d.tries, 1), 6)]::interval where delivery_id = p_delivery_id returning * into d;
  update engine.connection set failures = case when v_ok then 0 else failures + 1 end, status = case when not v_ok and failures >= 49 and status = 'on' then 'paused' else status end where connection_id = d.connection_id returning * into c;
  if c.status = 'paused' and c.failures = 50 then insert into engine.notice (account_id, installation_id, kind, subject_id, title) select a.account_id, c.installation_id, 'connection_paused', c.connection_id, c.name from public.voiceup_accounts a where a.auth_user_id = c.created_by; end if;
  return jsonb_build_object('status', d.status);
end $$;
-- One request with a key. Every answer is limited to the key's marketplace or seller; a marketplace key never gets addresses or phones.
create function public.voiceup_engine_connection_call(p_key_sha256 text, p_action text, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare c engine.connection; l engine.listing; v jsonb; v_after text := p_input ->> 'after'; v_limit integer := 100;
begin
  select * into c from engine.connection where key_sha256 = p_key_sha256 for update;
  if not found or c.status <> 'on' or c.expires_at <= now() then perform engine.fail('401', 'key_not_valid'); end if;
  if not engine.marketplace_live(c.installation_id) or (c.membership_id is not null and not exists (select 1 from engine.membership where membership_id = c.membership_id and status = 'active')) then perform engine.fail('503', 'installation_unavailable'); end if;
  if p_action is null or p_action <> all(c.rights) then perform engine.fail('403', 'right_not_given'); end if;
  if c.minute = date_trunc('minute', now()) and c.used >= 120 then perform engine.fail('429', 'too_many_calls'); end if;
  update engine.connection set minute = date_trunc('minute', now()), used = case when minute = date_trunc('minute', now()) then used + 1 else 1 end, last_used_at = now() where connection_id = c.connection_id;
  if p_action = 'orders.read' then
    select jsonb_agg(x.j order by x.k) into v from (select o.order_id::text k, jsonb_build_object('orderId', o.order_id, 'title', o.title, 'quantity', o.quantity, 'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'listingId', o.listing_id, 'createdAt', o.created_at, 'updatedAt', o.updated_at) || case when c.membership_id is null then jsonb_build_object('seller', (select display_name from engine.participant_profile where membership_id = o.membership_id)) else jsonb_build_object('contact', (select contact from engine.order_detail where order_id = o.order_id)) end j
      from engine.trade_order o where o.installation_id = c.installation_id and (c.membership_id is null or o.membership_id = c.membership_id) and (v_after is null or o.order_id::text > v_after) order by o.order_id::text limit v_limit) x;
  elsif p_action = 'listings.read' then
    select jsonb_agg(x.j order by x.k) into v from (select l2.listing_id::text k, jsonb_build_object('listingId', l2.listing_id, 'title', l2.title, 'description', l2.description, 'category', to_jsonb(l2.category), 'priceMinor', l2.price_minor, 'currency', l2.currency, 'stock', l2.stock, 'status', l2.status, 'updatedAt', l2.updated_at) j
      from engine.listing l2 where l2.installation_id = c.installation_id and (c.membership_id is null or l2.membership_id = c.membership_id) and (v_after is null or l2.listing_id::text > v_after) order by l2.listing_id::text limit v_limit) x;
  elsif p_action = 'requests.read' then
    select jsonb_agg(x.j order by x.k) into v from (select r.requirement_id::text k, jsonb_build_object('requirementId', r.requirement_id, 'title', r.title, 'category', to_jsonb(r.category), 'quantity', r.quantity, 'status', r.status, 'quotations', (select count(*) from engine.quotation q where q.requirement_id = r.requirement_id and q.status <> 'withdrawn')) j
      from engine.buyer_requirement r where r.installation_id = c.installation_id and (v_after is null or r.requirement_id::text > v_after) order by r.requirement_id::text limit v_limit) x;
  else -- stock.write: sets a plain number; goods in warehouses are refused by the stock rules when this commits
    select * into l from engine.listing where listing_id::text = p_input ->> 'listingId' and membership_id = c.membership_id and kind = 'product' for update;
    if not found then perform engine.fail('404', 'listing_not_found'); end if;
    if exists (select 1 from engine.listing_variant where listing_id = l.listing_id and active) then perform engine.fail('422', 'option_required'); end if;
    if jsonb_typeof(p_input -> 'stock') is distinct from 'number' or not (p_input ->> 'stock') ~ '^\d{1,9}$' then perform engine.fail('400', 'invalid_stock'); end if;
    update engine.listing set stock = (p_input ->> 'stock')::integer where listing_id = l.listing_id;
    return jsonb_build_object('listingId', l.listing_id, 'stock', (p_input ->> 'stock')::integer);
  end if;
  return jsonb_build_object('rows', coalesce(v, '[]'), 'next', case when jsonb_array_length(coalesce(v, '[]')) = v_limit then coalesce(v -> -1 ->> 'orderId', v -> -1 ->> 'requirementId', v -> -1 ->> 'listingId') end);
end $$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_connect', 'voiceup_engine_market_connections', 'voiceup_engine_market_set_connection', 'voiceup_engine_market_resend', 'voiceup_engine_connection_work', 'voiceup_engine_connection_done', 'voiceup_engine_connection_call'])) or (n.nspname = 'engine' and p.proname in ('queue_deliveries', 'my_connection')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    r := case when f.proname like 'voiceup_engine_connection_%' then 'service_role' else 'authenticated' end;
    if f.nspname = 'public' and exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
  end loop;
end $$;
commit;
