-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): automations. A marketplace owner turns on a workflow, and marketplace
-- events start runs of it. Extends 20261224151000. Isolated: not in the active migrations folder, not applied to any hosted database.
--
-- A workflow is data checked here, never code. Events only queue a run, so an automation can neither delay nor break an order.
-- voiceup_engine_workflow_tick does the work; it is for the service role and must be called by a scheduler, which this file does
-- not install. Nothing here sends email, SMS or WhatsApp, or moves money. src/engine/workflow/kernel.ts holds the same rules
-- for the editor and the simulation; engineAutomation.test.mjs runs both on the same cases.
begin;

create table engine.workflow (
  workflow_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  key text not null check (key ~ '^[a-z][a-z0-9-]{0,39}$'),
  name text not null,
  latest_version integer not null default 0,
  live_version integer,
  trigger_type text,
  event text,
  every_minutes integer,
  next_at timestamptz,
  live_by uuid,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (installation_id, key),
  check ((live_version is null) = (live_by is null)),
  check ((live_version is null) = (event is null))
);
create index workflow_event_idx on engine.workflow (installation_id, event) where live_version is not null;
create table engine.workflow_version (
  workflow_id uuid not null references engine.workflow(workflow_id) on delete restrict,
  version integer not null check (version > 0),
  definition jsonb not null,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  primary key (workflow_id, version)
);
create table engine.workflow_run (
  run_id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null,
  version integer not null,
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  event text not null,
  subject_id uuid not null,
  source_key text not null check (char_length(source_key) <= 200),
  depth integer not null default 1,
  status text not null default 'running' check (status in ('running', 'waiting', 'asking', 'paused', 'failed', 'done', 'stopped', 'cancelled')),
  step text not null,
  since timestamptz not null default now(),
  wake_at timestamptz,
  tries integer not null default 0,
  paused_from text check (paused_from in ('running', 'waiting', 'asking')),
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  foreign key (workflow_id, version) references engine.workflow_version(workflow_id, version) on delete restrict,
  unique (workflow_id, source_key),
  check ((status = 'paused') = (paused_from is not null))
);
create index workflow_run_due_idx on engine.workflow_run (wake_at) where status in ('running', 'waiting', 'asking');
create index workflow_run_list_idx on engine.workflow_run (installation_id, created_at desc);
create table engine.workflow_history (
  history_id bigint generated always as identity primary key,
  run_id uuid not null references engine.workflow_run(run_id) on delete restrict,
  at timestamptz not null,
  step text not null,
  what text not null,
  detail text,
  actor uuid
);
create index workflow_history_run_idx on engine.workflow_history (run_id, history_id);
-- One row per step that acted. Its key is what makes a repeated try harmless.
create table engine.workflow_action (
  run_id uuid not null references engine.workflow_run(run_id) on delete restrict,
  step text not null,
  action text not null,
  input jsonb not null,
  done_at timestamptz not null default now(),
  primary key (run_id, step)
);
create table engine.workflow_task (
  task_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  run_id uuid not null references engine.workflow_run(run_id) on delete restrict,
  for_role text not null check (for_role in ('buyer', 'seller', 'marketplace-owner')),
  account_id uuid references public.voiceup_accounts(account_id) on delete restrict,
  title text not null,
  subject_id uuid not null,
  order_id uuid,
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid,
  check ((status = 'done') = (done_at is not null))
);
create table engine.order_mark (
  order_id uuid not null references engine.trade_order(order_id) on delete restrict,
  mark text not null check (mark in ('urgent', 'large', 'first-order', 'watch')),
  created_at timestamptz not null default now(),
  primary key (order_id, mark)
);

do $$ declare t text; r text; begin
  foreach t in array array['workflow_version', 'workflow_history', 'workflow_action'] loop
    execute format('create trigger %I before update or delete on engine.%I for each row execute function engine.append_only()', t || '_append_only', t);
  end loop;
  foreach t in array array['workflow', 'workflow_version', 'workflow_run', 'workflow_history', 'workflow_action', 'workflow_task', 'order_mark'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------- what a workflow may say

create function engine.workflow_fields(p_event text) returns jsonb language sql immutable set search_path = pg_catalog as $$
  select case p_event
    when 'order.placed' then '{"orderId":"string","status":"string","amountMinor":"number","currency":"string","buyerOrders":"number"}'
    when 'order.delivered' then '{"orderId":"string","status":"string","amountMinor":"number","currency":"string"}'
    when 'booking.made' then '{"orderId":"string","status":"string","hoursUntilStart":"number","partySize":"number"}'
    when 'return.requested' then '{"orderId":"string","status":"string","amountMinor":"number","quantity":"number"}'
    when 'case.opened' then '{"orderId":"string","status":"string","amountMinor":"number"}'
    when 'listing.sent' then '{"listingId":"string","status":"string","priceMinor":"number","sellerVerified":"boolean"}'
    when 'stock.changed' then '{"listingId":"string","status":"string","stock":"number"}'
    when 'request.posted' then '{"requirementId":"string","status":"string","quotations":"number","budgetMinor":"number"}'
    when 'task.created' then '{"taskId":"string","status":"string"}' end::jsonb
$$;
create function engine.workflow_role_fits(p_event text, p_role text) returns boolean language sql immutable set search_path = pg_catalog, engine as $$
  select case p_role when 'marketplace-owner' then true when 'buyer' then engine.workflow_fields(p_event) ?| array['orderId', 'requirementId'] when 'seller' then engine.workflow_fields(p_event) ?| array['orderId', 'listingId'] else false end
$$;
create function engine.workflow_whole(p jsonb, p_min numeric, p_max numeric) returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(case when jsonb_typeof(p) = 'number' then p::text::numeric = trunc(p::text::numeric) and p::text::numeric between p_min and p_max end, false)
$$;
create function engine.workflow_text_ok(p jsonb, p_max integer, p_fields jsonb) returns boolean language sql immutable set search_path = pg_catalog as $$
  select coalesce(jsonb_typeof(p) = 'string' and (p #>> '{}') ~ '\S' and char_length(p #>> '{}') <= p_max
    and not exists (select 1 from regexp_matches(p #>> '{}', '\{([^{}]*)\}', 'g') m where not p_fields ? m[1]), false)
$$;
create function engine.workflow_condition_ok(c jsonb, p_fields jsonb, p_depth integer) returns boolean language plpgsql immutable set search_path = pg_catalog, engine as $$
declare g text; v_type text; x jsonb;
begin
  if jsonb_typeof(c) is distinct from 'object' or p_depth > 4 then return false; end if;
  g := case when c ? 'all' then 'all' when c ? 'any' then 'any' end;
  if g is not null then
    if (select count(*) from jsonb_object_keys(c)) <> 1 or jsonb_typeof(c -> g) <> 'array' or jsonb_array_length(c -> g) not between 1 and 10 then return false; end if;
    for x in select * from jsonb_array_elements(c -> g) loop if not engine.workflow_condition_ok(x, p_fields, p_depth + 1) then return false; end if; end loop;
    return true;
  end if;
  if c ? 'not' then return (select count(*) from jsonb_object_keys(c)) = 1 and engine.workflow_condition_ok(c -> 'not', p_fields, p_depth + 1); end if;
  if (select array_agg(k order by k) from jsonb_object_keys(c) k) is distinct from array['field', 'is', 'value'] or jsonb_typeof(c -> 'field') <> 'string' then return false; end if;
  v_type := p_fields ->> (c ->> 'field');
  return coalesce(jsonb_typeof(c -> 'is') = 'string' and (c ->> 'is' in ('=', '!=') or (v_type = 'number' and c ->> 'is' in ('>', '>=', '<', '<='))) and jsonb_typeof(c -> 'value') = v_type, false);
end $$;

-- Checks an untrusted document completely and returns the first problem, or null when it may be stored and run.
create function engine.workflow_problem(d jsonb) returns text language plpgsql immutable set search_path = pg_catalog, engine as $$
declare f jsonb; s jsonb; i integer := 0; k text[]; v_type text; v_ids text[] := '{}'; v_from text[] := '{}'; v_to text[] := '{}'; v_left text[]; v_next text[]; v_event text; a text; x text;
begin
  if jsonb_typeof(d) is distinct from 'object' or (select array_agg(q order by q) from jsonb_object_keys(d) q) is distinct from array['key', 'name', 'schema', 'start', 'steps', 'trigger', 'version'] then return 'fields'; end if;
  if d -> 'schema' <> '"engine.workflow/v1"' then return 'schema'; end if;
  if jsonb_typeof(d -> 'key') <> 'string' or d ->> 'key' !~ '^[a-z][a-z0-9-]{0,39}$' then return 'key'; end if;
  if not engine.workflow_whole(d -> 'version', 1, 1000000) then return 'version'; end if;
  if not engine.workflow_text_ok(d -> 'name', 80, '{}') and not (jsonb_typeof(d -> 'name') = 'string' and d ->> 'name' ~ '\S' and char_length(d ->> 'name') <= 80) then return 'name'; end if;
  if jsonb_typeof(d -> 'trigger') <> 'object' or jsonb_typeof(d #> '{trigger,type}') is distinct from 'string' or jsonb_typeof(d #> '{trigger,event}') is distinct from 'string' then return 'trigger'; end if;
  v_event := d #>> '{trigger,event}'; f := engine.workflow_fields(v_event);
  if f is null or d #>> '{trigger,type}' not in ('event', 'manual', 'schedule') then return 'trigger'; end if;
  if (select array_agg(q order by q) from jsonb_object_keys(d -> 'trigger') q) is distinct from (case d #>> '{trigger,type}' when 'schedule' then array['event', 'everyMinutes', 'type'] else array['event', 'type'] end) then return 'trigger'; end if;
  if d #>> '{trigger,type}' = 'schedule' and not engine.workflow_whole(d #> '{trigger,everyMinutes}', 15, 129600) then return 'trigger.everyMinutes'; end if;
  if jsonb_typeof(d -> 'steps') <> 'array' or jsonb_array_length(d -> 'steps') not between 1 and 50 then return 'steps'; end if;
  for s in select * from jsonb_array_elements(d -> 'steps') loop
    x := 'steps[' || i || ']'; i := i + 1;
    if jsonb_typeof(s) <> 'object' or jsonb_typeof(s -> 'type') is distinct from 'string' or jsonb_typeof(s -> 'id') is distinct from 'string' or s ->> 'id' !~ '^[a-z][a-z0-9-]{0,39}$' then return x; end if;
    if s ->> 'id' = any(v_ids) then return x || '.id'; end if;
    v_ids := v_ids || (s ->> 'id'); v_type := s ->> 'type';
    select array_agg(q order by q) into k from jsonb_object_keys(s) q where q not in ('id', 'type') and not (v_type = 'do' and q in ('retry', 'failed'));
    if k is distinct from (case v_type when 'if' then array['no', 'when', 'yes'] when 'wait' then array['minutes', 'next'] when 'do' then array['action', 'next', 'with']
        when 'ask' then array['late', 'minutes', 'no', 'question', 'who', 'yes'] when 'end' then array['result'] end) or v_type not in ('if', 'wait', 'do', 'ask', 'end') then return x; end if;
    foreach a in array array['yes', 'no', 'next', 'late', 'failed'] loop
      if s ? a then if jsonb_typeof(s -> a) <> 'string' then return x || '.' || a; end if; v_from := v_from || (s ->> 'id'); v_to := v_to || (s ->> a); end if;
    end loop;
    if v_type = 'if' and not engine.workflow_condition_ok(s -> 'when', f, 1) then return x || '.when'; end if;
    if v_type in ('wait', 'ask') and not engine.workflow_whole(s -> 'minutes', 1, 129600) then return x || '.minutes'; end if;
    if v_type = 'ask' and not (jsonb_typeof(s -> 'who') = 'string' and engine.workflow_role_fits(v_event, s ->> 'who')) then return x || '.who'; end if;
    if v_type = 'ask' and not engine.workflow_text_ok(s -> 'question', 300, f) then return x || '.question'; end if;
    if v_type = 'end' and s -> 'result' not in ('"done"', '"stopped"') then return x || '.result'; end if;
    if v_type = 'do' then
      a := case when jsonb_typeof(s -> 'action') = 'string' then s ->> 'action' end;
      if jsonb_typeof(s -> 'with') <> 'object' then return x || '.with'; end if;
      select array_agg(q order by q) into k from jsonb_object_keys(s -> 'with') q;
      if not coalesce(case a
          when 'notify' then k = array['message', 'to'] and jsonb_typeof(s #> '{with,to}') = 'string' and engine.workflow_role_fits(v_event, s #>> '{with,to}') and engine.workflow_text_ok(s #> '{with,message}', 160, f)
          when 'create_task' then k = array['for', 'title'] and jsonb_typeof(s #> '{with,for}') = 'string' and engine.workflow_role_fits(v_event, s #>> '{with,for}') and engine.workflow_text_ok(s #> '{with,title}', 160, f)
          when 'cancel_order' then k = array['reason'] and f ? 'orderId' and engine.workflow_text_ok(s #> '{with,reason}', 300, f)
          when 'hold_listing' then k = array['reason'] and f ? 'listingId' and engine.workflow_text_ok(s #> '{with,reason}', 300, f)
          when 'mark' then k = array['as'] and f ? 'orderId' and s #> '{with,as}' in ('"urgent"', '"large"', '"first-order"', '"watch"') end, false) then return x || '.action'; end if;
      if s ? 'retry' and not (jsonb_typeof(s -> 'retry') = 'object' and (select array_agg(q order by q) from jsonb_object_keys(s -> 'retry') q where q <> 'doubling') is not distinct from array['minutes', 'times']
          and coalesce(jsonb_typeof(s #> '{retry,doubling}'), 'boolean') = 'boolean' and engine.workflow_whole(s #> '{retry,times}', 1, 10) and engine.workflow_whole(s #> '{retry,minutes}', 1, 1440)) then return x || '.retry'; end if;
    end if;
  end loop;
  if jsonb_typeof(d -> 'start') <> 'string' or d ->> 'start' <> all(v_ids) then return 'start'; end if;
  if exists (select 1 from unnest(v_to) t where t <> all(v_ids)) then return 'dangling'; end if;
  if (with recursive seen(id) as (select d ->> 'start' union select e.t from seen join unnest(v_from, v_to) e(f, t) on e.f = seen.id) select count(*) from seen) <> cardinality(v_ids) then return 'unreachable'; end if;
  -- Take away steps that lead only to steps already taken away; whatever cannot be taken away is a loop.
  v_left := v_ids;
  loop
    select coalesce(array_agg(id), '{}') into v_next from unnest(v_left) id where exists (select 1 from unnest(v_from, v_to) e(f, t) where e.f = id and e.t = any(v_left));
    exit when cardinality(v_next) = 0;
    if cardinality(v_next) = cardinality(v_left) then return 'loop'; end if;
    v_left := v_next;
  end loop;
  -- The only action that causes an event creates a task, so a workflow started by tasks may not create one.
  if v_event = 'task.created' and exists (select 1 from jsonb_array_elements(d -> 'steps') q where q ->> 'action' = 'create_task') then return 'chain'; end if;
  return null;
end $$;

-- ---------------------------------------------------------------- what a workflow sees

create function engine.workflow_order(p_event text, p_subject uuid) returns uuid language sql stable set search_path = pg_catalog, engine as $$
  select case when p_event in ('order.placed', 'order.delivered', 'booking.made') then p_subject
    when p_event = 'return.requested' then (select order_id from engine.return_request where return_id = p_subject)
    when p_event = 'case.opened' then (select order_id from engine.dispute where dispute_id = p_subject)
    when p_event = 'task.created' then (select order_id from engine.workflow_task where task_id = p_subject) end
$$;
create function engine.workflow_facts(p_event text, p_subject uuid, p_now timestamptz) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select case
    when p_event in ('order.placed', 'order.delivered') then (select jsonb_build_object('orderId', o.order_id, 'status', o.status, 'amountMinor', o.amount_minor, 'currency', o.currency)
      || case when p_event = 'order.placed' then jsonb_build_object('buyerOrders', (select count(*) from engine.trade_order b where b.installation_id = o.installation_id and b.buyer_account = o.buyer_account and (b.created_at, b.order_id) < (o.created_at, o.order_id))) else '{}' end
      from engine.trade_order o where o.order_id = p_subject)
    when p_event = 'booking.made' then (select jsonb_build_object('orderId', o.order_id, 'status', o.status, 'hoursUntilStart', floor(extract(epoch from b.starts_at - p_now) / 3600)::integer, 'partySize', b.party_size) from engine.booking b join engine.trade_order o using (order_id) where o.order_id = p_subject)
    when p_event = 'return.requested' then (select jsonb_build_object('orderId', r.order_id, 'status', r.status, 'amountMinor', o.amount_minor, 'quantity', r.quantity) from engine.return_request r join engine.trade_order o using (order_id) where r.return_id = p_subject)
    when p_event = 'case.opened' then (select jsonb_build_object('orderId', d.order_id, 'status', d.status, 'amountMinor', o.amount_minor) from engine.dispute d join engine.trade_order o using (order_id) where d.dispute_id = p_subject)
    when p_event = 'listing.sent' then (select jsonb_build_object('listingId', l.listing_id, 'status', l.status, 'priceMinor', l.price_minor, 'sellerVerified', p.verified_at is not null) from engine.listing l join engine.participant_profile p using (membership_id) where l.listing_id = p_subject)
    when p_event = 'stock.changed' then (select jsonb_build_object('listingId', l.listing_id, 'status', l.status, 'stock', l.stock) from engine.listing l where l.listing_id = p_subject)
    when p_event = 'request.posted' then (select jsonb_build_object('requirementId', r.requirement_id, 'status', r.status, 'budgetMinor', r.budget_minor, 'quotations', (select count(*) from engine.quotation q where q.requirement_id = r.requirement_id and q.status in ('submitted', 'accepted'))) from engine.buyer_requirement r where r.requirement_id = p_subject)
    when p_event = 'task.created' then (select jsonb_build_object('taskId', t.task_id, 'status', t.status) from engine.workflow_task t where t.task_id = p_subject) end
$$;
create function engine.workflow_account(p_event text, p_subject uuid, p_role text) returns uuid language sql stable set search_path = pg_catalog, engine as $$
  select case p_role
    when 'buyer' then coalesce((select buyer_account from engine.trade_order where order_id = engine.workflow_order(p_event, p_subject)), (select buyer_account from engine.buyer_requirement where p_event = 'request.posted' and requirement_id = p_subject))
    when 'seller' then engine.member_account(coalesce((select membership_id from engine.trade_order where order_id = engine.workflow_order(p_event, p_subject)), (select membership_id from engine.listing where p_event in ('listing.sent', 'stock.changed') and listing_id = p_subject))) end
$$;
create function engine.workflow_meets(c jsonb, f jsonb) returns boolean language plpgsql immutable set search_path = pg_catalog, engine as $$
declare x jsonb; v jsonb; n numeric; m numeric;
begin
  if c ? 'all' then for x in select * from jsonb_array_elements(c -> 'all') loop if not engine.workflow_meets(x, f) then return false; end if; end loop; return true; end if;
  if c ? 'any' then for x in select * from jsonb_array_elements(c -> 'any') loop if engine.workflow_meets(x, f) then return true; end if; end loop; return false; end if;
  if c ? 'not' then return not engine.workflow_meets(c -> 'not', f); end if;
  v := coalesce(f -> (c ->> 'field'), 'null');
  if c ->> 'is' = '=' then return v = c -> 'value'; elsif c ->> 'is' = '!=' then return v <> c -> 'value'; end if;
  if jsonb_typeof(v) <> 'number' or jsonb_typeof(c -> 'value') <> 'number' then return false; end if; -- an unknown amount never counts as large or small
  n := v::text::numeric; m := (c -> 'value')::text::numeric;
  return case c ->> 'is' when '>' then n > m when '>=' then n >= m when '<' then n < m else n <= m end;
end $$;
create function engine.workflow_fill(p text, f jsonb) returns text language plpgsql immutable set search_path = pg_catalog as $$
declare k text; begin
  for k in select jsonb_object_keys(f) loop p := replace(p, '{' || k || '}', coalesce(f ->> k, '')); end loop; return p;
end $$;

-- ---------------------------------------------------------------- starting runs

create function engine.workflow_start(w engine.workflow, p_subject uuid, p_source text, p_depth integer) returns uuid language plpgsql set search_path = pg_catalog, engine as $$
declare v_step text; v_run uuid;
begin
  select definition ->> 'start' into v_step from engine.workflow_version where workflow_id = w.workflow_id and version = w.live_version;
  insert into engine.workflow_run (workflow_id, version, installation_id, event, subject_id, source_key, depth, step, wake_at)
    values (w.workflow_id, w.live_version, w.installation_id, w.event, p_subject, p_source, p_depth, v_step, now()) on conflict (workflow_id, source_key) do nothing returning run_id into v_run;
  if v_run is not null then insert into engine.workflow_history (run_id, at, step, what, actor) values (v_run, now(), v_step, 'started', auth.uid()); end if;
  return v_run;
end $$;
-- Queues a run for each workflow that is on for this event. The same event twice starts one run. An event caused by a run counts
-- one deeper, and nothing starts below the third level.
create function engine.workflow_event(p_installation uuid, p_event text, p_subject uuid, p_source text) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare w engine.workflow; v_depth integer := coalesce(nullif(current_setting('engine.workflow_depth', true), ''), '0')::integer + 1;
begin
  if v_depth > 3 then return; end if;
  for w in select * from engine.workflow where installation_id = p_installation and event = p_event and trigger_type = 'event' and live_version is not null loop
    perform engine.workflow_start(w, p_subject, p_source, v_depth);
  end loop;
end $$;
create function engine.workflow_hook() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare n jsonb := to_jsonb(new); v_event text := tg_argv[0]; v_subject uuid := (n ->> tg_argv[1])::uuid; v_inst uuid;
begin
  v_inst := coalesce((n ->> 'installation_id')::uuid, (select installation_id from engine.trade_order where order_id = (n ->> 'order_id')::uuid));
  perform engine.workflow_event(v_inst, v_event, v_subject, v_event || ':' || v_subject || case when v_event in ('listing.sent', 'stock.changed') then ':' || (n ->> 'revision') || ':' || coalesce(n ->> 'stock', '') || ':' || txid_current() else '' end);
  return null;
end $$;
create trigger workflow_order_placed after insert on engine.trade_order for each row execute function engine.workflow_hook('order.placed', 'order_id');
create trigger workflow_order_delivered after update of status on engine.trade_order for each row when (new.status = 'fulfilled' and old.status <> 'fulfilled') execute function engine.workflow_hook('order.delivered', 'order_id');
create trigger workflow_booking_made after insert on engine.booking for each row execute function engine.workflow_hook('booking.made', 'order_id');
create trigger workflow_return_requested after insert on engine.return_request for each row execute function engine.workflow_hook('return.requested', 'return_id');
create trigger workflow_case_opened after insert on engine.dispute for each row execute function engine.workflow_hook('case.opened', 'dispute_id');
create trigger workflow_listing_new after insert on engine.listing for each row when (new.status = 'pending') execute function engine.workflow_hook('listing.sent', 'listing_id');
create trigger workflow_listing_sent after update of status on engine.listing for each row when (new.status = 'pending' and old.status <> 'pending') execute function engine.workflow_hook('listing.sent', 'listing_id');
create trigger workflow_stock_changed after update of stock on engine.listing for each row when (new.stock is distinct from old.stock) execute function engine.workflow_hook('stock.changed', 'listing_id');
create trigger workflow_request_posted after insert on engine.buyer_requirement for each row execute function engine.workflow_hook('request.posted', 'requirement_id');
create trigger workflow_task_created after insert on engine.workflow_task for each row execute function engine.workflow_hook('task.created', 'task_id');

-- ---------------------------------------------------------------- running

create function engine.workflow_act(r engine.workflow_run, w engine.workflow, p_step text, p_action text, p_input jsonb) returns void language plpgsql set search_path = pg_catalog, engine as $$
declare v_order uuid := engine.workflow_order(r.event, r.subject_id); v_about uuid := coalesce(v_order, r.subject_id); v_kind text := case when v_order is null then 'workflow_note' else 'workflow_order' end; v_role text; o engine.trade_order; v_done integer;
begin
  -- Acts at most once for one step of one run, however often the step is tried.
  insert into engine.workflow_action (run_id, step, action, input) values (r.run_id, p_step, p_action, p_input) on conflict do nothing;
  get diagnostics v_done = row_count; if v_done = 0 then return; end if;
  if p_action = 'notify' then
    if p_input ->> 'to' = 'marketplace-owner' then perform engine.tell_operators(r.installation_id, v_kind, v_about, p_input ->> 'message');
    else perform engine.tell(engine.workflow_account(r.event, r.subject_id, p_input ->> 'to'), r.installation_id, v_kind, v_about, p_input ->> 'message'); end if;
  elsif p_action = 'create_task' then
    v_role := p_input ->> 'for';
    insert into engine.workflow_task (installation_id, run_id, for_role, account_id, title, subject_id, order_id) values (r.installation_id, r.run_id, v_role, engine.workflow_account(r.event, r.subject_id, v_role), left(p_input ->> 'title', 200), r.subject_id, v_order);
  elsif p_action = 'cancel_order' then
    select * into o from engine.trade_order where order_id = v_order for update;
    if o.status not in ('placed', 'accepted') then perform engine.fail('422', 'order_not_cancellable', o.status); end if;
    update engine.trade_order set status = 'cancelled', revision = revision + 1, updated_at = now() where order_id = v_order;
    if o.listing_id is not null then update engine.listing set stock = stock + o.quantity where listing_id = o.listing_id and stock is not null; end if; -- as voiceup_engine_market_update_order does
    insert into engine.trade_event (installation_id, subject_type, subject_id, actor, action, detail) values (r.installation_id, 'order', v_order, w.live_by, 'cancelled', jsonb_build_object('workflow', w.key, 'runId', r.run_id, 'reason', p_input ->> 'reason'));
  elsif p_action = 'hold_listing' then
    update engine.listing set status = 'pending', review_note = left(p_input ->> 'reason', 500), revision = revision + 1, updated_at = now() where listing_id = r.subject_id and status in ('pending', 'published');
    if not found then perform engine.fail('422', 'listing_not_reviewable'); end if;
    insert into engine.trade_event (installation_id, subject_type, subject_id, actor, action, detail) values (r.installation_id, 'listing', r.subject_id, w.live_by, 'held', jsonb_build_object('workflow', w.key, 'runId', r.run_id, 'reason', p_input ->> 'reason'));
  elsif p_action = 'mark' then insert into engine.order_mark (order_id, mark) values (v_order, p_input ->> 'as') on conflict do nothing; end if;
end $$;

-- Moves one run as far as it can go at p_now. Mirrors advance() in kernel.ts.
create function engine.workflow_advance(p_run uuid, p_now timestamptz) returns text language plpgsql set search_path = pg_catalog, engine as $$
declare r engine.workflow_run; w engine.workflow; d jsonb; s jsonb; f jsonb; v_next text; v_error text; v_state text; v_times integer; v_wait integer;
  procedure_guard integer := 0;
begin
  select * into r from engine.workflow_run where run_id = p_run for update;
  if not found then return null; end if;
  select * into w from engine.workflow where workflow_id = r.workflow_id;
  select definition into d from engine.workflow_version where workflow_id = r.workflow_id and version = r.version;
  perform set_config('engine.workflow_depth', r.depth::text, true);
  loop
    procedure_guard := procedure_guard + 1; if procedure_guard > 200 then raise exception 'workflow did not settle'; end if;
    if r.status in ('waiting', 'asking') then exit when r.wake_at > p_now; else exit when r.status <> 'running'; end if;
    select x into s from jsonb_array_elements(d -> 'steps') x where x ->> 'id' = r.step;
    v_next := null;
    case s ->> 'type'
    when 'end' then r.status := s ->> 'result'; r.wake_at := null; insert into engine.workflow_history (run_id, at, step, what) values (p_run, p_now, r.step, s ->> 'result'); exit;
    when 'wait' then
      if r.status = 'waiting' then insert into engine.workflow_history (run_id, at, step, what) values (p_run, p_now, r.step, 'waited'); v_next := s ->> 'next';
      else r.status := 'waiting'; r.wake_at := p_now + make_interval(mins => (s ->> 'minutes')::integer); insert into engine.workflow_history (run_id, at, step, what) values (p_run, p_now, r.step, 'waiting'); continue; end if;
    when 'ask' then
      if r.status = 'asking' then insert into engine.workflow_history (run_id, at, step, what) values (p_run, p_now, r.step, 'no answer in time'); v_next := s ->> 'late';
      else
        r.status := 'asking'; r.wake_at := p_now + make_interval(mins => (s ->> 'minutes')::integer); insert into engine.workflow_history (run_id, at, step, what, detail) values (p_run, p_now, r.step, 'asked', s ->> 'who');
        if s ->> 'who' = 'marketplace-owner' then perform engine.tell_operators(r.installation_id, 'workflow_question', r.subject_id, w.name);
        else perform engine.tell(engine.workflow_account(r.event, r.subject_id, s ->> 'who'), r.installation_id, 'workflow_question', r.subject_id, w.name); end if;
        continue;
      end if;
    when 'if' then
      f := engine.workflow_facts(r.event, r.subject_id, p_now);
      v_next := case when engine.workflow_meets(s -> 'when', coalesce(f, '{}')) then 'yes' else 'no' end;
      insert into engine.workflow_history (run_id, at, step, what) values (p_run, p_now, r.step, v_next); v_next := s ->> v_next;
    when 'do' then
      f := coalesce(engine.workflow_facts(r.event, r.subject_id, p_now), '{}'); v_error := null;
      begin
        -- The workflow acts with the right of the person who turned it on. If they are no longer an administrator, it stops acting.
        if not engine.is_installation_admin_any_state(w.live_by, r.installation_id) then perform engine.fail('403', 'owner_no_longer_allowed'); end if;
        perform engine.workflow_act(r, w, r.step, s ->> 'action', (select jsonb_object_agg(key, engine.workflow_fill(value, f)) from jsonb_each_text(s -> 'with')));
        insert into engine.workflow_history (run_id, at, step, what, detail) values (p_run, p_now, r.step, 'did', s ->> 'action'); v_next := s ->> 'next';
      exception when others then get stacked diagnostics v_error = message_text, v_state = returned_sqlstate; end;
      if v_error is not null then
        v_times := coalesce((s #>> '{retry,times}')::integer, 0); r.tries := r.tries + 1;
        if v_state not like 'EN4%' and r.tries <= v_times then
          v_wait := least((s #>> '{retry,minutes}')::integer * case when s #> '{retry,doubling}' = 'true' then 2 ^ (r.tries - 1) else 1 end, 1440);
          r.status := 'waiting'; r.wake_at := p_now + make_interval(mins => v_wait);
          insert into engine.workflow_history (run_id, at, step, what, detail) values (p_run, p_now, r.step, 'will try again', left(v_error, 200)); continue;
        end if;
        insert into engine.workflow_history (run_id, at, step, what, detail) values (p_run, p_now, r.step, 'failed', left(v_error, 200)); v_next := s ->> 'failed';
        if v_next is null then r.status := 'failed'; r.wake_at := null; perform engine.tell_operators(r.installation_id, 'workflow_failed', r.subject_id, w.name); exit; end if;
      end if;
    end case;
    r.step := v_next; r.status := 'running'; r.since := p_now; r.wake_at := p_now; r.tries := 0;
  end loop;
  perform set_config('engine.workflow_depth', '', true);
  update engine.workflow_run set status = r.status, step = r.step, since = r.since, wake_at = r.wake_at, tries = r.tries, revision = revision + 1 where run_id = p_run;
  return r.status;
end $$;

-- What a schedule looks at: open records of its kind, oldest first.
create function engine.workflow_subjects(p_installation uuid, p_event text) returns setof uuid language sql stable set search_path = pg_catalog, engine as $$
  select id from (
    select order_id id, created_at from engine.trade_order where p_event in ('order.placed', 'order.delivered') and installation_id = p_installation and status = any(case p_event when 'order.placed' then array['placed', 'accepted'] else array['fulfilled'] end)
    union all select b.order_id, b.starts_at from engine.booking b join engine.trade_order o using (order_id) where p_event = 'booking.made' and o.installation_id = p_installation and b.status = 'booked' and b.starts_at > now()
    union all select r.return_id, r.created_at from engine.return_request r join engine.trade_order o using (order_id) where p_event = 'return.requested' and o.installation_id = p_installation and r.status in ('requested', 'approved')
    union all select d.dispute_id, d.created_at from engine.dispute d join engine.trade_order o using (order_id) where p_event = 'case.opened' and o.installation_id = p_installation and d.status = 'open'
    union all select listing_id, created_at from engine.listing where installation_id = p_installation and ((p_event = 'listing.sent' and status = 'pending') or (p_event = 'stock.changed' and status = 'published' and kind = 'product'))
    union all select requirement_id, created_at from engine.buyer_requirement where p_event = 'request.posted' and installation_id = p_installation and status = 'open' and expires_at > now()
    union all select task_id, created_at from engine.workflow_task where p_event = 'task.created' and installation_id = p_installation and status = 'open') x order by created_at limit 200
$$;

-- Called by a scheduler with the service role, as often as every minute; two callers never take the same run. A paused or unpaid
-- marketplace keeps its runs and continues when it is live again. One broken run cannot stop the others.
create function public.voiceup_engine_workflow_tick(p_limit integer default 50) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare w engine.workflow; v uuid; v_moved integer := 0; v_started integer := 0; v_broken integer := 0;
begin
  for w in select * from engine.workflow where live_version is not null and trigger_type = 'schedule' and next_at <= now() and engine.marketplace_live(installation_id) order by next_at limit 20 for update skip locked loop
    for v in select * from engine.workflow_subjects(w.installation_id, w.event) loop
      if engine.workflow_start(w, v, 'schedule:' || v || ':' || extract(epoch from w.next_at)::bigint, 1) is not null then v_started := v_started + 1; end if;
    end loop;
    update engine.workflow set next_at = now() + make_interval(mins => w.every_minutes) where workflow_id = w.workflow_id;
  end loop;
  for v in select run_id from engine.workflow_run where status in ('running', 'waiting', 'asking') and wake_at <= now() and engine.marketplace_live(installation_id) order by wake_at limit least(greatest(coalesce(p_limit, 50), 1), 500) for update skip locked loop
    begin perform engine.workflow_advance(v, now()); v_moved := v_moved + 1;
    exception when others then v_broken := v_broken + 1; update engine.workflow_run set wake_at = now() + interval '5 minutes' where run_id = v; end;
  end loop;
  return jsonb_build_object('moved', v_moved, 'started', v_started, 'broken', v_broken);
end $$;

-- ---------------------------------------------------------------- the owner's controls

create function engine.require_operator(p_installation uuid) returns void language plpgsql stable set search_path = pg_catalog, engine as $$
begin if auth.uid() is null or not engine.can(auth.uid(), p_installation, 'engine.installation.manage') then perform engine.fail('404', 'marketplace_not_found'); end if; end $$;
create function engine.my_workflow(p_workflow uuid, p_expected_revision integer) returns engine.workflow language plpgsql set search_path = pg_catalog, engine as $$
declare w engine.workflow;
begin
  select * into w from engine.workflow where workflow_id = p_workflow for update;
  if not found or auth.uid() is null or not engine.can(auth.uid(), w.installation_id, 'engine.installation.manage') then perform engine.fail('404', 'workflow_not_found'); end if;
  if w.revision is distinct from p_expected_revision then perform engine.fail('409', 'workflow_revision_conflict', w.revision::text); end if;
  return w;
end $$;

-- Saves a new version. The version that is on stays on until the owner switches.
create function public.voiceup_engine_market_save_workflow(p_installation_id uuid, p_definition jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare w engine.workflow; v_problem text; v_version integer;
begin
  perform engine.require_operator(p_installation_id);
  v_problem := engine.workflow_problem(p_definition);
  if v_problem is not null then perform engine.fail('422', 'workflow_invalid', v_problem); end if;
  perform pg_advisory_xact_lock(hashtextextended('workflow:' || p_installation_id, 0));
  select * into w from engine.workflow where installation_id = p_installation_id and key = p_definition ->> 'key' for update;
  if not found then
    if p_expected_revision is not null then perform engine.fail('404', 'workflow_not_found'); end if;
    if (select count(*) from engine.workflow where installation_id = p_installation_id) >= 30 then perform engine.fail('422', 'too_many_workflows'); end if;
    insert into engine.workflow (installation_id, key, name) values (p_installation_id, p_definition ->> 'key', p_definition ->> 'name') returning * into w;
  elsif w.revision is distinct from p_expected_revision then perform engine.fail('409', 'workflow_revision_conflict', w.revision::text); end if;
  v_version := w.latest_version + 1;
  insert into engine.workflow_version (workflow_id, version, definition, created_by) values (w.workflow_id, v_version, jsonb_set(p_definition, '{version}', to_jsonb(v_version)), auth.uid());
  update engine.workflow set latest_version = v_version, name = p_definition ->> 'name', revision = revision + 1, updated_at = now() where workflow_id = w.workflow_id returning * into w;
  return jsonb_build_object('workflowId', w.workflow_id, 'version', v_version, 'revision', w.revision);
end $$;

-- Turns a version on, or everything off with null. Runs already going finish on the version they began with.
create function public.voiceup_engine_market_set_workflow(p_workflow_id uuid, p_version integer, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare w engine.workflow; t jsonb;
begin
  w := engine.my_workflow(p_workflow_id, p_expected_revision);
  if p_version is not null then
    select definition -> 'trigger' into t from engine.workflow_version where workflow_id = p_workflow_id and version = p_version;
    if not found then perform engine.fail('404', 'workflow_not_found'); end if;
  end if;
  update engine.workflow set live_version = p_version, live_by = case when p_version is not null then auth.uid() end, trigger_type = t ->> 'type', event = t ->> 'event', every_minutes = (t ->> 'everyMinutes')::integer,
    next_at = case when t ->> 'type' = 'schedule' then now() end, revision = revision + 1, updated_at = now() where workflow_id = p_workflow_id returning * into w;
  return jsonb_build_object('workflowId', w.workflow_id, 'liveVersion', w.live_version, 'revision', w.revision);
end $$;

create function public.voiceup_engine_market_run_workflow(p_workflow_id uuid, p_subject_id uuid, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare w engine.workflow; v_run uuid; v_source text;
begin
  select * into w from engine.workflow where workflow_id = p_workflow_id;
  if not found or auth.uid() is null or not engine.can(auth.uid(), w.installation_id, 'engine.installation.manage') then perform engine.fail('404', 'workflow_not_found'); end if;
  if w.trigger_type is distinct from 'manual' then perform engine.fail('422', 'workflow_not_manual'); end if;
  if coalesce(p_idempotency_key, '') !~ '^[A-Za-z0-9_-]{8,128}$' then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if p_subject_id is null or p_subject_id not in (select engine.workflow_subjects(w.installation_id, w.event)) then perform engine.fail('404', 'subject_not_found'); end if;
  v_source := 'manual:' || p_subject_id || ':' || p_idempotency_key; v_run := engine.workflow_start(w, p_subject_id, v_source, 1);
  return jsonb_build_object('runId', coalesce(v_run, (select run_id from engine.workflow_run where workflow_id = p_workflow_id and source_key = v_source)));
end $$;

create function public.voiceup_engine_market_workflows(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id);
  return coalesce((select jsonb_agg(jsonb_build_object('workflowId', w.workflow_id, 'key', w.key, 'name', w.name, 'latestVersion', w.latest_version, 'liveVersion', w.live_version, 'revision', w.revision, 'updatedAt', w.updated_at,
      'definition', v.definition, 'versions', (select jsonb_agg(jsonb_build_object('version', h.version, 'at', h.created_at) order by h.version desc) from engine.workflow_version h where h.workflow_id = w.workflow_id),
      'runs', (select coalesce(jsonb_object_agg(status, n), '{}') from (select status, count(*) n from engine.workflow_run r where r.workflow_id = w.workflow_id group by status) x)) order by w.name)
    from engine.workflow w join engine.workflow_version v on v.workflow_id = w.workflow_id and v.version = w.latest_version where w.installation_id = p_installation_id), '[]');
end $$;
create function public.voiceup_engine_market_workflow_version(p_workflow_id uuid, p_version integer) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare d jsonb;
begin
  select v.definition into d from engine.workflow_version v join engine.workflow w using (workflow_id) where v.workflow_id = p_workflow_id and v.version = p_version and auth.uid() is not null and engine.can(auth.uid(), w.installation_id, 'engine.installation.manage');
  if d is null then perform engine.fail('404', 'workflow_not_found'); end if;
  return d;
end $$;
create function public.voiceup_engine_market_workflow_runs(p_installation_id uuid, p_workflow_id uuid default null, p_before timestamptz default null) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id);
  return coalesce((select jsonb_agg(jsonb_build_object('runId', r.run_id, 'workflowId', r.workflow_id, 'name', w.name, 'version', r.version, 'event', r.event, 'status', r.status, 'step', r.step, 'wakeAt', r.wake_at, 'createdAt', r.created_at, 'revision', r.revision,
      'history', (select coalesce(jsonb_agg(jsonb_build_object('at', h.at, 'step', h.step, 'what', h.what, 'detail', h.detail) order by h.history_id), '[]') from engine.workflow_history h where h.run_id = r.run_id)) order by r.created_at desc, r.run_id)
    from (select * from engine.workflow_run where installation_id = p_installation_id and (p_workflow_id is null or workflow_id = p_workflow_id) and (p_before is null or created_at < p_before) order by created_at desc, run_id limit 30) r join engine.workflow w using (workflow_id)), '[]');
end $$;

create function public.voiceup_engine_market_control_run(p_run_id uuid, p_action text, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.workflow_run; v_what text;
begin
  select * into r from engine.workflow_run where run_id = p_run_id for update;
  if not found or auth.uid() is null or not engine.can(auth.uid(), r.installation_id, 'engine.installation.manage') then perform engine.fail('404', 'run_not_found'); end if;
  if r.revision is distinct from p_expected_revision then perform engine.fail('409', 'run_revision_conflict', r.revision::text); end if;
  if p_action = 'pause' and r.status in ('running', 'waiting', 'asking') then v_what := 'paused'; r.paused_from := r.status; r.status := 'paused'; r.since := now();
  -- Time spent paused does not count against a wait or an answer.
  elsif p_action = 'resume' and r.status = 'paused' then v_what := 'resumed'; r.status := r.paused_from; r.paused_from := null; r.wake_at := coalesce(r.wake_at, now()) + (now() - r.since); r.since := now();
  elsif p_action = 'cancel' and r.status not in ('done', 'stopped', 'cancelled') then v_what := 'cancelled'; r.status := 'cancelled'; r.paused_from := null; r.wake_at := null;
  elsif p_action = 'retry' and r.status = 'failed' then v_what := 'tried again by hand'; r.status := 'running'; r.tries := 0; r.wake_at := now(); r.since := now();
  else perform engine.fail('422', 'run_step_not_possible', r.status); end if;
  insert into engine.workflow_history (run_id, at, step, what, actor) values (p_run_id, now(), r.step, v_what, auth.uid());
  update engine.workflow_run set status = r.status, paused_from = r.paused_from, wake_at = r.wake_at, since = r.since, tries = r.tries, revision = revision + 1 where run_id = p_run_id;
  return jsonb_build_object('runId', p_run_id, 'status', r.status, 'revision', r.revision + 1);
end $$;

-- ---------------------------------------------------------------- questions and tasks, for whoever they are meant for

create function engine.workflow_is_mine(p_installation uuid, p_role text, p_account uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select auth.uid() is not null and case p_role when 'marketplace-owner' then engine.can(auth.uid(), p_installation, 'engine.installation.manage') else p_account is not null and p_account = engine.actor_account(auth.uid()) end
$$;
create function public.voiceup_engine_market_tasks(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return jsonb_build_object(
    'questions', coalesce((select jsonb_agg(jsonb_build_object('runId', r.run_id, 'step', r.step, 'question', engine.workflow_fill(s ->> 'question', coalesce(engine.workflow_facts(r.event, r.subject_id, now()), '{}')), 'dueAt', r.wake_at,
        'orderId', case when s ->> 'who' <> 'marketplace-owner' then engine.workflow_order(r.event, r.subject_id) end) order by r.wake_at)
      from engine.workflow_run r join engine.workflow_version v using (workflow_id, version), jsonb_array_elements(v.definition -> 'steps') s
      where r.installation_id = p_installation_id and r.status = 'asking' and r.wake_at > now() and s ->> 'id' = r.step and engine.workflow_is_mine(r.installation_id, s ->> 'who', engine.workflow_account(r.event, r.subject_id, s ->> 'who'))), '[]'),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object('taskId', t.task_id, 'title', t.title, 'createdAt', t.created_at, 'orderId', case when t.for_role <> 'marketplace-owner' then t.order_id end) order by t.created_at)
      from (select * from engine.workflow_task where installation_id = p_installation_id and status = 'open' and engine.workflow_is_mine(installation_id, for_role, account_id) order by created_at limit 100) t), '[]'));
end $$;
create function public.voiceup_engine_market_answer_workflow(p_run_id uuid, p_step text, p_yes boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare r engine.workflow_run; s jsonb;
begin
  select * into r from engine.workflow_run where run_id = p_run_id for update;
  if found then select x into s from engine.workflow_version v, jsonb_array_elements(v.definition -> 'steps') x where v.workflow_id = r.workflow_id and v.version = r.version and x ->> 'id' = r.step; end if;
  if s is null or s ->> 'type' <> 'ask' or not engine.workflow_is_mine(r.installation_id, s ->> 'who', engine.workflow_account(r.event, r.subject_id, s ->> 'who')) then perform engine.fail('404', 'question_not_found'); end if;
  if p_yes is null or r.status <> 'asking' or r.step is distinct from p_step or r.wake_at <= now() then perform engine.fail('422', 'question_closed'); end if;
  insert into engine.workflow_history (run_id, at, step, what, detail, actor) values (p_run_id, now(), r.step, case when p_yes then 'approved' else 'refused' end, s ->> 'who', auth.uid());
  update engine.workflow_run set status = 'running', step = s ->> case when p_yes then 'yes' else 'no' end, since = now(), wake_at = now(), tries = 0, revision = revision + 1 where run_id = p_run_id;
  return jsonb_build_object('runId', p_run_id, 'answered', p_yes);
end $$;
create function public.voiceup_engine_market_finish_task(p_task_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare t engine.workflow_task;
begin
  select * into t from engine.workflow_task where task_id = p_task_id for update;
  if not found or not engine.workflow_is_mine(t.installation_id, t.for_role, t.account_id) then perform engine.fail('404', 'task_not_found'); end if;
  update engine.workflow_task set status = 'done', done_at = now(), done_by = auth.uid() where task_id = p_task_id and status = 'open';
  return jsonb_build_object('taskId', p_task_id, 'status', 'done');
end $$;

-- ---------------------------------------------------------------- grants

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_workflow_tick', 'voiceup_engine_market_save_workflow', 'voiceup_engine_market_set_workflow', 'voiceup_engine_market_run_workflow', 'voiceup_engine_market_workflows', 'voiceup_engine_market_workflow_version',
          'voiceup_engine_market_workflow_runs', 'voiceup_engine_market_control_run', 'voiceup_engine_market_tasks', 'voiceup_engine_market_answer_workflow', 'voiceup_engine_market_finish_task']))
        or (n.nspname = 'engine' and (p.proname like 'workflow\_%' or p.proname in ('my_workflow', 'require_operator'))) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    r := case when f.proname = 'voiceup_engine_workflow_tick' then 'service_role' when f.nspname = 'public' then 'authenticated' end;
    if r is not null and exists (select 1 from pg_roles where rolname = r) then execute format('grant execute on function %s to %I', f.sig, r); end if;
  end loop;
end $$;

commit;
