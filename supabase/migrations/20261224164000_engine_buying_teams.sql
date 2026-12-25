-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): buying for an organisation. Teams, budgets, approval limits, requests for
-- quotations with their full history, approved suppliers, agreements and purchase orders. Extends 20261224163000.
-- Isolated: not in the active migrations folder, not applied to any hosted database.
--
-- A team's request becomes an ordinary buyer's request after approval, so suppliers, quotations and orders stay as they are.
-- What the team approved is enforced where the order is made: nobody can choose a dearer quotation or a blocked supplier.
begin;

create table engine.buying_team (
  team_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  two_from_minor bigint check (two_from_minor >= 0),
  approved_only boolean not null default false,
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  next_request integer not null default 1,
  next_order integer not null default 1,
  revision integer not null default 1,
  created_by uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  created_at timestamptz not null default now()
);
create table engine.buying_member (
  team_id uuid not null references engine.buying_team(team_id) on delete restrict,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  role text not null check (role in ('admin', 'approver', 'requester', 'viewer')),
  limit_minor bigint check (limit_minor >= 0),
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (team_id, account_id)
);
create index buying_member_account_idx on engine.buying_member (account_id) where active;
create table engine.buying_invite (
  invite_id uuid primary key default gen_random_uuid(),
  team_id uuid not null references engine.buying_team(team_id) on delete restrict,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  role text not null check (role in ('admin', 'approver', 'requester', 'viewer')),
  limit_minor bigint check (limit_minor >= 0),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'withdrawn')),
  created_at timestamptz not null default now()
);
create unique index buying_invite_open_idx on engine.buying_invite (team_id, email) where status = 'pending';
create table engine.buying_budget (
  budget_id uuid primary key default gen_random_uuid(),
  team_id uuid not null references engine.buying_team(team_id) on delete restrict,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  amount_minor bigint not null check (amount_minor between 1 and 1000000000000000),
  starts date not null, ends date not null, check (ends >= starts),
  strict boolean not null default true,
  active boolean not null default true
);
create table engine.requisition (
  requisition_id uuid primary key default gen_random_uuid(),
  team_id uuid not null references engine.buying_team(team_id) on delete restrict,
  number integer not null,
  requester uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  details text not null default '' check (char_length(details) <= 4000),
  category text[] not null check (cardinality(category) between 1 and 6),
  territory text[] not null check (cardinality(territory) between 1 and 7),
  quantity integer not null check (quantity between 1 and 1000000),
  amount_minor bigint not null check (amount_minor between 1 and 1000000000000),
  approved_minor bigint,
  needed_by date,
  budget_id uuid references engine.buying_budget(budget_id) on delete restrict,
  status text not null default 'waiting' check (status in ('waiting', 'approved', 'refused', 'quoting', 'ordered', 'cancelled')),
  round integer not null default 1,
  requirement_id uuid unique references engine.buyer_requirement(requirement_id) on delete restrict,
  order_id uuid unique references engine.trade_order(order_id) on delete restrict,
  revision integer not null default 1,
  creation_key text not null check (char_length(creation_key) between 8 and 128),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (team_id, number), unique (team_id, requester, creation_key)
);
create index requisition_budget_idx on engine.requisition (budget_id) where budget_id is not null;
create table engine.requisition_event (
  event_id bigint generated always as identity primary key,
  requisition_id uuid not null references engine.requisition(requisition_id) on delete restrict,
  round integer not null,
  account_id uuid not null,
  action text not null check (action in ('asked', 'approved', 'recommended', 'refused', 'raised', 'quotations_asked', 'ordered', 'cancelled')),
  amount_minor bigint,
  over_budget boolean not null default false,
  note text not null default '' check (char_length(note) <= 1000),
  at timestamptz not null default now()
);
create unique index requisition_event_once_idx on engine.requisition_event (requisition_id, round, account_id) where action in ('approved', 'recommended');
create table engine.team_supplier (
  team_id uuid not null references engine.buying_team(team_id) on delete restrict,
  membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict,
  status text not null check (status in ('approved', 'blocked')),
  until date,
  note text not null default '' check (char_length(note) <= 1000),
  decided_by uuid not null, decided_at timestamptz not null default now(),
  primary key (team_id, membership_id)
);
create table engine.supply_agreement (
  agreement_id uuid primary key default gen_random_uuid(),
  team_id uuid not null references engine.buying_team(team_id) on delete restrict,
  membership_id uuid not null references engine.participant_profile(membership_id) on delete restrict,
  title text not null check (char_length(btrim(title)) between 1 and 160),
  terms text not null default '' check (char_length(terms) <= 8000),
  category text[] not null default '{}' check (cardinality(category) <= 6),
  max_unit_minor bigint check (max_unit_minor > 0),
  starts date not null, ends date not null, check (ends >= starts),
  status text not null default 'proposed' check (status in ('proposed', 'agreed', 'declined', 'ended')),
  proposed_by uuid not null, answered_by uuid, answered_at timestamptz, ended_at timestamptz,
  created_at timestamptz not null default now()
);
create table engine.purchase_order (
  order_id uuid primary key references engine.trade_order(order_id) on delete restrict,
  team_id uuid not null references engine.buying_team(team_id) on delete restrict,
  requisition_id uuid not null unique references engine.requisition(requisition_id) on delete restrict,
  number text not null,
  document jsonb not null,
  issued_at timestamptz not null default now(),
  unique (team_id, number)
);
-- Every price a supplier gave and every lower price a buyer asked for.
create table engine.quotation_history (
  entry_id bigint generated always as identity primary key,
  quotation_id uuid not null references engine.quotation(quotation_id) on delete restrict,
  side text not null check (side in ('supplier', 'buyer')),
  revision integer not null,
  price_minor bigint not null, lead_days integer, note text not null default '', status text not null,
  at timestamptz not null default now()
);
create index quotation_history_idx on engine.quotation_history (quotation_id, entry_id);

do $$ declare t text; r text; begin
  foreach t in array array['requisition_event', 'purchase_order', 'quotation_history'] loop
    execute format('create trigger %I before update or delete on engine.%I for each row execute function engine.append_only()', t || '_append_only', t);
  end loop;
  foreach t in array array['buying_team', 'buying_member', 'buying_invite', 'buying_budget', 'requisition', 'requisition_event', 'team_supplier', 'supply_agreement', 'purchase_order', 'quotation_history'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;

-- ---------------------------------------------------------------- shared rules

-- The caller's place in a team. Someone outside, or with another role, learns only that there is nothing here.
create function engine.buying_place(p_team uuid, variadic p_roles text[]) returns engine.buying_member language plpgsql stable set search_path = pg_catalog, engine as $$
declare m engine.buying_member; v_installation uuid;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into m from engine.buying_member where team_id = p_team and account_id = engine.actor_account(auth.uid()) and active;
  if not found or m.role <> all(p_roles) then perform engine.fail('404', 'team_not_found'); end if;
  select installation_id into v_installation from engine.buying_team where team_id = p_team;
  perform engine.require_trading(v_installation, 'reverse-marketplace');
  return m;
end $$;
create function engine.budget_used(p_budget uuid, p_except uuid) returns bigint language sql stable set search_path = pg_catalog, engine as $$
  select coalesce(sum(case when o.order_id is not null then case when o.status = 'cancelled' then 0 else o.amount_minor end else q.approved_minor end), 0)::bigint
  from engine.requisition q left join engine.trade_order o on o.order_id = q.order_id
  where q.budget_id = p_budget and q.requisition_id is distinct from p_except and q.approved_minor is not null and q.status not in ('cancelled', 'refused')
$$;
create function engine.account_email(p_account uuid) returns text language sql stable security definer set search_path = pg_catalog as $$ select u.email from public.voiceup_accounts a join auth.users u on u.id = a.auth_user_id where a.account_id = p_account $$;
create function engine.tell_team(p_team uuid, p_roles text[], p_kind text, p_subject uuid, p_title text) returns void language sql set search_path = pg_catalog, engine as $$
  select engine.tell(m.account_id, t.installation_id, p_kind, p_subject, p_title) from engine.buying_member m join engine.buying_team t using (team_id) where m.team_id = p_team and m.active and m.role = any(p_roles)
$$;
create function engine.supplier_problem(p_team uuid, p_membership uuid) returns text language sql stable set search_path = pg_catalog, engine as $$
  select case when s.status = 'blocked' then 'supplier_blocked' when t.approved_only and (s.status is null or (s.until is not null and s.until < current_date)) then 'supplier_not_approved' end
  from engine.buying_team t left join engine.team_supplier s on s.team_id = t.team_id and s.membership_id = p_membership where t.team_id = p_team
$$;

create function engine.keep_quotation_history() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if tg_op = 'UPDATE' and (new.price_minor, new.lead_days, new.note, new.status) is not distinct from (old.price_minor, old.lead_days, old.note, old.status) then return null; end if;
  insert into engine.quotation_history (quotation_id, side, revision, price_minor, lead_days, note, status) values (new.quotation_id, 'supplier', new.revision, new.price_minor, new.lead_days, new.note, new.status);
  return null;
end $$;
create trigger quotation_history_kept after insert or update on engine.quotation for each row execute function engine.keep_quotation_history();
create function engine.keep_counter_history() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  insert into engine.quotation_history (quotation_id, side, revision, price_minor, note, status) values (new.quotation_id, 'buyer', new.quotation_revision, new.price_minor, new.note, 'asked');
  return null;
end $$;
create trigger quotation_counter_kept after insert or update on engine.quotation_counter for each row execute function engine.keep_counter_history();

-- The one gate for a team's order. It runs inside the ordinary "choose this quotation" action.
create function engine.team_award_guard() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare x engine.requisition; q engine.quotation; v_problem text; v_limit bigint;
begin
  select * into x from engine.requisition where requirement_id = new.requirement_id for update;
  if not found then return new; end if;
  if new.status = 'cancelled' then
    update engine.requisition set status = 'approved', requirement_id = null, revision = revision + 1, updated_at = now() where requisition_id = x.requisition_id and status = 'quoting';
    return new;
  end if;
  select * into q from engine.quotation where requirement_id = new.requirement_id and status = 'accepted';
  if not exists (select 1 from engine.buying_member where team_id = x.team_id and account_id = x.requester and active and role <> 'viewer') then perform engine.fail('403', 'team_member_required'); end if;
  if x.status <> 'quoting' or q.price_minor > x.approved_minor then perform engine.fail('422', 'price_needs_approval', x.approved_minor::text); end if;
  v_problem := engine.supplier_problem(x.team_id, q.membership_id);
  if v_problem is not null then perform engine.fail('422', v_problem); end if;
  select min(a.max_unit_minor) into v_limit from engine.supply_agreement a where a.team_id = x.team_id and a.membership_id = q.membership_id and a.status = 'agreed' and current_date between a.starts and a.ends and engine.covers(a.category, x.category);
  if v_limit is not null and q.price_minor > v_limit * x.quantity then perform engine.fail('422', 'above_agreed_price', (v_limit * x.quantity)::text); end if;
  return new;
end $$;
create trigger team_award_guard before update of status on engine.buyer_requirement for each row when (old.status = 'open' and new.status <> 'open') execute function engine.team_award_guard();
create function engine.team_order_placed() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
declare x engine.requisition; t engine.buying_team; v_number text;
begin
  select r.* into x from engine.requisition r join engine.quotation q on q.requirement_id = r.requirement_id where q.quotation_id = new.quotation_id;
  if not found then return null; end if;
  update engine.buying_team set next_order = next_order + 1 where team_id = x.team_id returning * into t;
  v_number := 'PO-' || to_char(now(), 'YYYY') || '-' || lpad((t.next_order - 1)::text, 5, '0');
  insert into engine.purchase_order (order_id, team_id, requisition_id, number, document) values (new.order_id, x.team_id, x.requisition_id, v_number, jsonb_build_object('number', v_number, 'date', current_date, 'buyer', t.name, 'request', x.number,
    'supplier', (select display_name from engine.participant_profile where membership_id = new.membership_id), 'item', new.title, 'details', x.details, 'quantity', new.quantity, 'amountMinor', new.amount_minor, 'currency', new.currency, 'neededBy', x.needed_by,
    'budget', (select name from engine.buying_budget where budget_id = x.budget_id), 'agreements', coalesce((select jsonb_agg(a.title order by a.title) from engine.supply_agreement a where a.team_id = x.team_id and a.membership_id = new.membership_id and a.status = 'agreed' and current_date between a.starts and a.ends and engine.covers(a.category, x.category)), '[]'),
    'approvals', coalesce((select jsonb_agg(jsonb_build_object('by', engine.account_email(e.account_id), 'at', e.at, 'amountMinor', e.amount_minor) order by e.event_id) from engine.requisition_event e where e.requisition_id = x.requisition_id and e.action in ('approved', 'recommended')), '[]')));
  update engine.requisition set status = 'ordered', order_id = new.order_id, revision = revision + 1, updated_at = now() where requisition_id = x.requisition_id;
  insert into engine.requisition_event (requisition_id, round, account_id, action, amount_minor) values (x.requisition_id, x.round, x.requester, 'ordered', new.amount_minor);
  perform engine.tell_team(x.team_id, array['admin'], 'team_ordered', new.order_id, v_number || ' · ' || x.title);
  return null;
end $$;
create trigger team_order_placed after insert on engine.trade_order for each row when (new.quotation_id is not null) execute function engine.team_order_placed();
create function engine.agreement_kept() returns trigger language plpgsql set search_path = pg_catalog, engine as $$
begin
  if (to_jsonb(new) - array['status', 'answered_by', 'answered_at', 'ended_at']) is distinct from (to_jsonb(old) - array['status', 'answered_by', 'answered_at', 'ended_at']) then perform engine.fail('409', 'agreement_cannot_change'); end if;
  return new;
end $$;
create trigger agreement_kept before update on engine.supply_agreement for each row execute function engine.agreement_kept();

-- ---------------------------------------------------------------- the team

create function public.voiceup_engine_buying_save_team(p_installation_id uuid, p_team_id uuid, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); t engine.buying_team;
begin
  perform engine.require_trading(p_installation_id, 'reverse-marketplace');
  if v_me is null then perform engine.fail('422', 'actor_account_required'); end if;
  perform engine.only_keys(p_input, array['name', 'twoFromMinor', 'approvedOnly', 'currency']);
  begin
    if p_team_id is null then
      perform pg_advisory_xact_lock(hashtextextended('team:' || v_me, 0));
      if (select count(*) from engine.buying_team where installation_id = p_installation_id and created_by = v_me) >= 10 then perform engine.fail('429', 'too_many_teams'); end if;
      insert into engine.buying_team (installation_id, name, two_from_minor, approved_only, currency, created_by) values (p_installation_id, btrim(p_input ->> 'name'), (p_input ->> 'twoFromMinor')::bigint, coalesce((p_input ->> 'approvedOnly')::boolean, false), p_input ->> 'currency', v_me) returning * into t;
      insert into engine.buying_member (team_id, account_id, role) values (t.team_id, v_me, 'admin');
    else
      perform engine.buying_place(p_team_id, 'admin');
      select * into t from engine.buying_team where team_id = p_team_id and installation_id = p_installation_id for update;
      if not found then perform engine.fail('404', 'team_not_found'); end if;
      if t.revision is distinct from p_expected_revision then perform engine.fail('409', 'team_revision_conflict', t.revision::text); end if;
      update engine.buying_team set name = btrim(p_input ->> 'name'), two_from_minor = (p_input ->> 'twoFromMinor')::bigint, approved_only = coalesce((p_input ->> 'approvedOnly')::boolean, false), revision = revision + 1 where team_id = p_team_id returning * into t;
    end if;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then perform engine.fail('400', 'invalid_team'); end;
  return jsonb_build_object('teamId', t.team_id, 'revision', t.revision);
end $$;
create function public.voiceup_engine_buying_invite(p_team_id uuid, p_email text, p_role text, p_limit_minor bigint) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_id uuid;
begin
  perform engine.buying_place(p_team_id, 'admin');
  if (select count(*) from engine.buying_invite where team_id = p_team_id and status = 'pending') >= 50 then perform engine.fail('429', 'too_many_invitations'); end if;
  begin
    insert into engine.buying_invite (team_id, email, role, limit_minor) values (p_team_id, lower(btrim(p_email)), p_role, p_limit_minor)
    on conflict (team_id, email) where status = 'pending' do update set role = excluded.role, limit_minor = excluded.limit_minor returning invite_id into v_id;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_invitation'); end;
  return jsonb_build_object('inviteId', v_id);
end $$;
create function public.voiceup_engine_buying_join(p_invite_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare i engine.buying_invite; v_me uuid := engine.actor_account(auth.uid());
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into i from engine.buying_invite where invite_id = p_invite_id and status = 'pending' and email = engine.my_verified_email() for update;
  if not found then perform engine.fail('404', 'invitation_not_found'); end if;
  update engine.buying_invite set status = 'accepted' where invite_id = p_invite_id;
  insert into engine.buying_member (team_id, account_id, role, limit_minor) values (i.team_id, v_me, i.role, i.limit_minor)
  on conflict (team_id, account_id) do update set role = excluded.role, limit_minor = excluded.limit_minor, active = true, updated_at = now();
  return jsonb_build_object('teamId', i.team_id);
end $$;
create function public.voiceup_engine_buying_set_member(p_team_id uuid, p_account_id uuid, p_role text, p_limit_minor bigint, p_active boolean) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.buying_place(p_team_id, 'admin');
  perform 1 from engine.buying_team where team_id = p_team_id for update;
  begin update engine.buying_member set role = p_role, limit_minor = p_limit_minor, active = p_active, updated_at = now() where team_id = p_team_id and account_id = p_account_id;
    if not found then perform engine.fail('404', 'member_not_found'); end if;
  exception when check_violation or not_null_violation then perform engine.fail('400', 'invalid_member'); end;
  if not exists (select 1 from engine.buying_member where team_id = p_team_id and role = 'admin' and active) then perform engine.fail('422', 'last_admin'); end if;
  return jsonb_build_object('accountId', p_account_id);
end $$;
create function public.voiceup_engine_buying_save_budget(p_team_id uuid, p_budget_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare b engine.buying_budget;
begin
  perform engine.buying_place(p_team_id, 'admin');
  perform engine.only_keys(p_input, array['name', 'amountMinor', 'starts', 'ends', 'strict', 'active']);
  begin
    if p_budget_id is null then insert into engine.buying_budget (team_id, name, amount_minor, starts, ends, strict) values (p_team_id, btrim(p_input ->> 'name'), (p_input ->> 'amountMinor')::bigint, (p_input ->> 'starts')::date, (p_input ->> 'ends')::date, coalesce((p_input ->> 'strict')::boolean, true)) returning * into b;
    else update engine.buying_budget set name = btrim(p_input ->> 'name'), amount_minor = (p_input ->> 'amountMinor')::bigint, starts = (p_input ->> 'starts')::date, ends = (p_input ->> 'ends')::date, strict = coalesce((p_input ->> 'strict')::boolean, true), active = coalesce((p_input ->> 'active')::boolean, true)
      where budget_id = p_budget_id and team_id = p_team_id returning * into b;
      if not found then perform engine.fail('404', 'budget_not_found'); end if;
    end if;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_budget'); end;
  return jsonb_build_object('budgetId', b.budget_id);
end $$;
create function public.voiceup_engine_buying_supplier(p_team_id uuid, p_membership_id uuid, p_status text, p_until date, p_note text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.buying_place(p_team_id, 'admin');
  if not exists (select 1 from engine.participant_profile p join engine.buying_team t using (installation_id) where t.team_id = p_team_id and p.membership_id = p_membership_id) then perform engine.fail('404', 'supplier_not_found'); end if;
  if p_status is null then delete from engine.team_supplier where team_id = p_team_id and membership_id = p_membership_id; return jsonb_build_object('status', null); end if;
  begin insert into engine.team_supplier (team_id, membership_id, status, until, note, decided_by) values (p_team_id, p_membership_id, p_status, p_until, btrim(coalesce(p_note, '')), auth.uid())
    on conflict (team_id, membership_id) do update set status = excluded.status, until = excluded.until, note = excluded.note, decided_by = excluded.decided_by, decided_at = now();
  exception when check_violation then perform engine.fail('400', 'invalid_supplier'); end;
  return jsonb_build_object('status', p_status);
end $$;

-- ---------------------------------------------------------------- requests and approval

create function public.voiceup_engine_buying_request(p_team_id uuid, p_input jsonb, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare m engine.buying_member := engine.buying_place(p_team_id, 'admin', 'approver', 'requester'); t engine.buying_team; x engine.requisition;
begin
  perform engine.only_keys(p_input, array['title', 'details', 'category', 'territory', 'quantity', 'amountMinor', 'neededBy', 'budgetId']);
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  select * into t from engine.buying_team where team_id = p_team_id for update;
  select * into x from engine.requisition where team_id = p_team_id and requester = m.account_id and creation_key = p_idempotency_key;
  if found then return jsonb_build_object('requisitionId', x.requisition_id, 'number', x.number, 'replayed', true); end if;
  if p_input ->> 'budgetId' is not null and not exists (select 1 from engine.buying_budget where budget_id::text = p_input ->> 'budgetId' and team_id = p_team_id and active and current_date between starts and ends) then perform engine.fail('422', 'budget_not_available'); end if;
  perform engine.require_right(t.installation_id, null, engine.text_path(p_input -> 'territory'), engine.text_path(p_input -> 'category'));
  begin
    insert into engine.requisition (team_id, number, requester, title, details, category, territory, quantity, amount_minor, needed_by, budget_id, creation_key)
    values (p_team_id, t.next_request, m.account_id, btrim(p_input ->> 'title'), btrim(coalesce(p_input ->> 'details', '')), engine.text_path(p_input -> 'category'), engine.text_path(p_input -> 'territory'), (p_input ->> 'quantity')::integer, (p_input ->> 'amountMinor')::bigint, (p_input ->> 'neededBy')::date, (p_input ->> 'budgetId')::uuid, p_idempotency_key) returning * into x;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_request'); end;
  update engine.buying_team set next_request = next_request + 1 where team_id = p_team_id;
  insert into engine.requisition_event (requisition_id, round, account_id, action, amount_minor) values (x.requisition_id, 1, m.account_id, 'asked', x.amount_minor);
  perform engine.tell_team(p_team_id, array['admin', 'approver'], 'team_waiting', x.requisition_id, x.title);
  return jsonb_build_object('requisitionId', x.requisition_id, 'number', x.number, 'replayed', false);
end $$;
create function engine.my_requisition(p_requisition uuid, p_expected_revision integer, variadic p_roles text[]) returns engine.requisition language plpgsql set search_path = pg_catalog, engine as $$
declare x engine.requisition;
begin
  select * into x from engine.requisition where requisition_id = p_requisition;
  if not found then perform engine.fail('404', 'request_not_found'); end if;
  perform engine.buying_place(x.team_id, variadic p_roles);
  -- The same order as choosing a quotation: the buyer's request first, then the team's.
  perform 1 from engine.buyer_requirement where requirement_id = x.requirement_id for update;
  select * into x from engine.requisition where requisition_id = p_requisition for update;
  if x.revision is distinct from p_expected_revision then perform engine.fail('409', 'request_revision_conflict', x.revision::text); end if;
  return x;
end $$;
create function public.voiceup_engine_buying_decide(p_requisition_id uuid, p_expected_revision integer, p_approve boolean, p_note text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare x engine.requisition := engine.my_requisition(p_requisition_id, p_expected_revision, 'admin', 'approver'); m engine.buying_member := engine.buying_place(x.team_id, 'admin', 'approver'); t engine.buying_team; b engine.buying_budget; v_note text := btrim(coalesce(p_note, '')); v_enough boolean; v_over boolean := false; v_status text;
begin
  if x.status <> 'waiting' then perform engine.fail('422', 'request_closed', x.status); end if;
  -- Nobody approves their own request, whatever their role.
  if x.requester = m.account_id then perform engine.fail('403', 'own_request'); end if;
  if char_length(v_note) > 1000 or p_approve is null then perform engine.fail('400', 'invalid_input'); end if;
  if not p_approve then
    if v_note = '' then perform engine.fail('400', 'reason_required'); end if;
    -- A refused price rise leaves what was approved before.
    v_status := case when x.approved_minor is null then 'refused' when x.requirement_id is null then 'approved' else 'quoting' end;
    insert into engine.requisition_event (requisition_id, round, account_id, action, amount_minor, note) values (x.requisition_id, x.round, m.account_id, 'refused', x.amount_minor, v_note);
    update engine.requisition set status = v_status, amount_minor = coalesce(approved_minor, amount_minor), revision = revision + 1, updated_at = now() where requisition_id = x.requisition_id;
    perform engine.tell(x.requester, (select installation_id from engine.buying_team where team_id = x.team_id), 'team_refused', x.requisition_id, x.title);
    return jsonb_build_object('status', v_status);
  end if;
  select * into t from engine.buying_team where team_id = x.team_id;
  v_enough := m.limit_minor is null or m.limit_minor >= x.amount_minor;
  begin insert into engine.requisition_event (requisition_id, round, account_id, action, amount_minor, note) values (x.requisition_id, x.round, m.account_id, case when v_enough then 'approved' else 'recommended' end, x.amount_minor, v_note);
  exception when unique_violation then perform engine.fail('409', 'already_decided'); end;
  if not exists (select 1 from engine.requisition_event where requisition_id = x.requisition_id and round = x.round and action = 'approved')
    or (select count(*) from engine.requisition_event where requisition_id = x.requisition_id and round = x.round and action in ('approved', 'recommended')) < (case when t.two_from_minor is not null and x.amount_minor >= t.two_from_minor then 2 else 1 end) then
    update engine.requisition set revision = revision + 1, updated_at = now() where requisition_id = x.requisition_id;
    perform engine.tell_team(x.team_id, array['admin', 'approver'], 'team_waiting', x.requisition_id, x.title);
    return jsonb_build_object('status', 'waiting');
  end if;
  if x.budget_id is not null then
    -- Two approvals at the same moment are counted one after the other.
    select * into b from engine.buying_budget where budget_id = x.budget_id for update;
    v_over := engine.budget_used(x.budget_id, x.requisition_id) + x.amount_minor > b.amount_minor;
    if v_over and b."strict" then perform engine.fail('422', 'budget_exceeded', greatest(b.amount_minor - engine.budget_used(x.budget_id, x.requisition_id), 0)::text); end if;
  end if;
  v_status := case when x.requirement_id is null then 'approved' else 'quoting' end;
  update engine.requisition set status = v_status, approved_minor = amount_minor, revision = revision + 1, updated_at = now() where requisition_id = x.requisition_id;
  perform engine.tell(x.requester, t.installation_id, 'team_approved', x.requisition_id, x.title);
  return jsonb_build_object('status', v_status, 'overBudget', v_over);
end $$;
-- What the requester does next: ask suppliers, ask for a higher amount to take a dearer quotation, or cancel.
create function public.voiceup_engine_buying_move(p_requisition_id uuid, p_expected_revision integer, p_action text, p_quotation_id uuid default null, p_note text default null) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare x engine.requisition := engine.my_requisition(p_requisition_id, p_expected_revision, 'admin', 'approver', 'requester'); v_me uuid := engine.actor_account(auth.uid()); t engine.buying_team; r engine.buyer_requirement; q engine.quotation; v jsonb;
begin
  select * into t from engine.buying_team where team_id = x.team_id;
  if x.requester <> v_me and not (p_action = 'cancel' and exists (select 1 from engine.buying_member where team_id = x.team_id and account_id = v_me and role = 'admin')) then perform engine.fail('404', 'request_not_found'); end if;
  select * into r from engine.buyer_requirement where requirement_id = x.requirement_id;
  if p_action = 'ask' then
    if x.status <> 'approved' and not (x.status = 'quoting' and r.expires_at <= now()) then perform engine.fail('422', 'request_closed', x.status); end if;
    update engine.requisition set requirement_id = null, status = 'approved' where requisition_id = x.requisition_id;
    if r.status = 'open' then update engine.buyer_requirement set status = 'cancelled' where requirement_id = r.requirement_id; end if;
    -- Suppliers never see the approved amount.
    v := public.voiceup_engine_market_post_requirement(t.installation_id, jsonb_strip_nulls(jsonb_build_object('title', x.title, 'details', x.details, 'category', x.category, 'territory', x.territory, 'quantity', x.quantity, 'currency', t.currency, 'neededBy', x.needed_by, 'budgetMinor', x.approved_minor, 'shareBudget', false)), 'team:' || x.requisition_id || ':' || x.revision);
    update engine.requisition set status = 'quoting', requirement_id = (v ->> 'requirementId')::uuid, revision = revision + 1, updated_at = now() where requisition_id = x.requisition_id;
    insert into engine.requisition_event (requisition_id, round, account_id, action) values (x.requisition_id, x.round, v_me, 'quotations_asked');
    return jsonb_build_object('status', 'quoting', 'requirementId', v ->> 'requirementId');
  elsif p_action = 'raise' then
    select * into q from engine.quotation where quotation_id = p_quotation_id and requirement_id = x.requirement_id and status = 'submitted';
    if not found or x.status <> 'quoting' then perform engine.fail('404', 'quotation_not_found'); end if;
    if q.price_minor <= x.approved_minor then perform engine.fail('422', 'already_approved'); end if;
    update engine.requisition set status = 'waiting', amount_minor = q.price_minor, round = round + 1, revision = revision + 1, updated_at = now() where requisition_id = x.requisition_id;
    insert into engine.requisition_event (requisition_id, round, account_id, action, amount_minor, note) values (x.requisition_id, x.round + 1, v_me, 'raised', q.price_minor, left(btrim(coalesce(p_note, '')), 1000));
    perform engine.tell_team(x.team_id, array['admin', 'approver'], 'team_waiting', x.requisition_id, x.title);
    return jsonb_build_object('status', 'waiting');
  elsif p_action = 'cancel' then
    if x.status in ('ordered', 'cancelled', 'refused') then perform engine.fail('422', 'request_closed', x.status); end if;
    update engine.requisition set status = 'cancelled', revision = revision + 1, updated_at = now() where requisition_id = x.requisition_id;
    if r.status = 'open' then
      update engine.buyer_requirement set status = 'cancelled' where requirement_id = r.requirement_id;
      update engine.quotation set status = 'declined', updated_at = now() where requirement_id = r.requirement_id and status = 'submitted';
    end if;
    insert into engine.requisition_event (requisition_id, round, account_id, action) values (x.requisition_id, x.round, v_me, 'cancelled');
    return jsonb_build_object('status', 'cancelled');
  end if;
  perform engine.fail('400', 'invalid_action'); return null;
end $$;

-- ---------------------------------------------------------------- agreements

create function public.voiceup_engine_buying_agreement(p_team_id uuid, p_input jsonb) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare a engine.supply_agreement; t engine.buying_team;
begin
  perform engine.buying_place(p_team_id, 'admin');
  select * into t from engine.buying_team where team_id = p_team_id;
  perform engine.only_keys(p_input, array['membershipId', 'title', 'terms', 'category', 'maxUnitMinor', 'starts', 'ends']);
  if not exists (select 1 from engine.participant_profile where membership_id::text = p_input ->> 'membershipId' and installation_id = t.installation_id) then perform engine.fail('404', 'supplier_not_found'); end if;
  begin insert into engine.supply_agreement (team_id, membership_id, title, terms, category, max_unit_minor, starts, ends, proposed_by)
    values (p_team_id, (p_input ->> 'membershipId')::uuid, btrim(p_input ->> 'title'), btrim(coalesce(p_input ->> 'terms', '')), case when coalesce(p_input -> 'category', '[]') = '[]' then '{}' else engine.text_path(p_input -> 'category') end, (p_input ->> 'maxUnitMinor')::bigint, (p_input ->> 'starts')::date, (p_input ->> 'ends')::date, auth.uid()) returning * into a;
  exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or invalid_datetime_format or datetime_field_overflow then perform engine.fail('400', 'invalid_agreement'); end;
  perform engine.tell(engine.member_account(a.membership_id), t.installation_id, 'agreement_proposed', a.agreement_id, a.title);
  return jsonb_build_object('agreementId', a.agreement_id);
end $$;
create function public.voiceup_engine_market_answer_agreement(p_agreement_id uuid, p_action text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare a engine.supply_agreement; t engine.buying_team; v_supplier boolean; v_buyer boolean; v_status text;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into a from engine.supply_agreement where agreement_id = p_agreement_id for update;
  v_supplier := engine.owns_membership(a.membership_id);
  v_buyer := exists (select 1 from engine.buying_member where team_id = a.team_id and account_id = engine.actor_account(auth.uid()) and active and role = 'admin');
  if a.agreement_id is null or not (coalesce(v_supplier, false) or v_buyer) then perform engine.fail('404', 'agreement_not_found'); end if;
  select * into t from engine.buying_team where team_id = a.team_id;
  perform engine.require_trading(t.installation_id, 'reverse-marketplace');
  v_status := case when p_action = 'agree' and v_supplier and a.status = 'proposed' then 'agreed' when p_action = 'decline' and v_supplier and a.status = 'proposed' then 'declined' when p_action = 'end' and a.status in ('proposed', 'agreed') and (v_buyer or a.status = 'agreed') then 'ended' end;
  if v_status is null then perform engine.fail('422', 'agreement_closed', a.status); end if;
  update engine.supply_agreement set status = v_status, answered_by = case when v_status in ('agreed', 'declined') then auth.uid() else answered_by end, answered_at = case when v_status in ('agreed', 'declined') then now() else answered_at end, ended_at = case when v_status = 'ended' then now() end where agreement_id = p_agreement_id;
  perform engine.tell(engine.member_account(a.membership_id), t.installation_id, 'agreement_' || v_status, a.agreement_id, a.title);
  perform engine.tell_team(a.team_id, array['admin'], 'agreement_' || v_status, a.agreement_id, a.title);
  return jsonb_build_object('status', v_status);
end $$;
create function engine.agreement_json(a engine.supply_agreement) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('agreementId', a.agreement_id, 'title', a.title, 'terms', a.terms, 'category', to_jsonb(a.category), 'maxUnitMinor', a.max_unit_minor, 'currency', t.currency, 'starts', a.starts, 'ends', a.ends, 'status', case when a.status = 'agreed' and a.ends < current_date then 'ended' else a.status end, 'answeredAt', a.answered_at,
    'buyer', t.name, 'supplier', p.display_name) from engine.buying_team t, engine.participant_profile p where t.team_id = a.team_id and p.membership_id = a.membership_id
$$;
create function public.voiceup_engine_market_agreements(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(engine.agreement_json(a) order by a.created_at desc), '[]') from engine.supply_agreement a join engine.participant_profile p using (membership_id) where p.installation_id = p_installation_id and auth.uid() is not null and engine.owns_membership(a.membership_id)
$$;

-- ---------------------------------------------------------------- what a member sees

create function engine.requisition_json(x engine.requisition) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('requisitionId', x.requisition_id, 'number', x.number, 'title', x.title, 'details', x.details, 'category', to_jsonb(x.category), 'territory', to_jsonb(x.territory), 'quantity', x.quantity, 'amountMinor', x.amount_minor, 'approvedMinor', x.approved_minor, 'neededBy', x.needed_by, 'budgetId', x.budget_id,
    'status', x.status, 'revision', x.revision, 'mine', x.requester = engine.actor_account(auth.uid()), 'by', engine.account_email(x.requester), 'requirementId', x.requirement_id, 'closed', coalesce((select r.expires_at <= now() from engine.buyer_requirement r where r.requirement_id = x.requirement_id and r.status = 'open'), false), 'orderId', x.order_id, 'createdAt', x.created_at,
    'order', (select o.status from engine.trade_order o where o.order_id = x.order_id), 'purchaseOrder', (select o.document from engine.purchase_order o where o.requisition_id = x.requisition_id),
    'history', (select jsonb_agg(jsonb_build_object('action', e.action, 'by', engine.account_email(e.account_id), 'amountMinor', e.amount_minor, 'note', e.note, 'at', e.at, 'round', e.round) order by e.event_id) from engine.requisition_event e where e.requisition_id = x.requisition_id),
    'quotations', coalesce((select jsonb_agg(jsonb_build_object('quotationId', q.quotation_id, 'supplier', p.display_name, 'verified', p.verified_at is not null, 'priceMinor', q.price_minor, 'leadDays', q.lead_days, 'note', q.note, 'status', q.status, 'revision', q.revision, 'problem', engine.supplier_problem(x.team_id, q.membership_id)) order by q.price_minor, q.lead_days)
      from engine.quotation q join engine.participant_profile p using (membership_id) where q.requirement_id = x.requirement_id and q.status <> 'withdrawn'), '[]'))
$$;
-- How a supplier has served this team. Built from the team's own orders only.
create function engine.supplier_record(p_team uuid, p_membership uuid) returns jsonb language sql stable set search_path = pg_catalog, engine as $$
  select jsonb_build_object('orders', count(*), 'completed', count(*) filter (where o.status = 'completed'), 'cancelled', count(*) filter (where o.status = 'cancelled'), 'spentMinor', coalesce(sum(o.amount_minor) filter (where o.status <> 'cancelled'), 0),
    'delivered', count(f.at), 'onTime', count(*) filter (where f.at <= o.created_at + make_interval(days => q.lead_days)), 'rating', (select round(avg(v.rating), 1) from engine.review v join engine.purchase_order w using (order_id) where w.team_id = p_team and v.membership_id = p_membership))
  from engine.purchase_order w join engine.trade_order o using (order_id) join engine.quotation q using (quotation_id) left join lateral (select min(e.created_at) at from engine.trade_event e where e.subject_id = o.order_id and e.subject_type = 'order' and e.action = 'fulfilled') f on true where w.team_id = p_team and o.membership_id = p_membership
$$;
create function public.voiceup_engine_buying_overview(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid());
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  return jsonb_build_object('available', engine.marketplace_live(p_installation_id) and engine.marketplace_feature(p_installation_id, 'reverse-marketplace'),
    'invites', coalesce((select jsonb_agg(jsonb_build_object('inviteId', i.invite_id, 'team', t.name, 'role', i.role)) from engine.buying_invite i join engine.buying_team t using (team_id) where t.installation_id = p_installation_id and i.status = 'pending' and i.email = engine.my_verified_email()), '[]'),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('teamId', t.team_id, 'name', t.name, 'role', m.role, 'limitMinor', m.limit_minor, 'revision', t.revision, 'twoFromMinor', t.two_from_minor, 'approvedOnly', t.approved_only, 'currency', t.currency,
      'members', case when m.role = 'admin' then (select jsonb_agg(jsonb_build_object('accountId', x.account_id, 'email', engine.account_email(x.account_id), 'role', x.role, 'limitMinor', x.limit_minor, 'active', x.active, 'me', x.account_id = v_me) order by x.updated_at) from engine.buying_member x where x.team_id = t.team_id) else '[]' end,
      'invited', case when m.role = 'admin' then coalesce((select jsonb_agg(jsonb_build_object('email', i.email, 'role', i.role)) from engine.buying_invite i where i.team_id = t.team_id and i.status = 'pending'), '[]') else '[]' end,
      'budgets', coalesce((select jsonb_agg(jsonb_build_object('budgetId', b.budget_id, 'name', b.name, 'amountMinor', b.amount_minor, 'starts', b.starts, 'ends', b.ends, 'strict', b.strict, 'active', b.active) || case when m.role = 'requester' then '{}' else jsonb_build_object('usedMinor', engine.budget_used(b.budget_id, null)) end order by b.starts desc, b.name) from engine.buying_budget b where b.team_id = t.team_id and (b.active or m.role = 'admin')), '[]'),
      'requests', coalesce((select jsonb_agg(engine.requisition_json(q) order by q.number desc) from (select * from engine.requisition x where x.team_id = t.team_id and (m.role <> 'requester' or x.requester = v_me) order by x.number desc limit 200) q), '[]'),
      'suppliers', case when m.role = 'requester' then '[]' else coalesce((select jsonb_agg(jsonb_build_object('membershipId', p.membership_id, 'name', p.display_name, 'verified', p.verified_at is not null, 'status', s.status, 'until', s.until, 'note', s.note, 'record', engine.supplier_record(t.team_id, p.membership_id)) order by p.display_name)
        from engine.participant_profile p join engine.membership k on k.membership_id = p.membership_id and k.status = 'active' left join engine.team_supplier s on s.team_id = t.team_id and s.membership_id = p.membership_id where p.installation_id = p_installation_id), '[]') end,
      'agreements', case when m.role = 'requester' then '[]' else coalesce((select jsonb_agg(engine.agreement_json(a) order by a.created_at desc) from engine.supply_agreement a where a.team_id = t.team_id), '[]') end) order by t.created_at)
      from engine.buying_member m join engine.buying_team t using (team_id) where m.account_id = v_me and m.active and t.installation_id = p_installation_id), '[]'));
end $$;
-- One quotation's history: for its supplier, for the buyer, and for the buyer's team. Never for another supplier.
create function public.voiceup_engine_market_quotation_history(p_quotation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid());
begin
  if v_me is null or not exists (select 1 from engine.quotation q join engine.buyer_requirement r using (requirement_id) where q.quotation_id = p_quotation_id and (r.buyer_account = v_me or engine.owns_membership(q.membership_id)
    or exists (select 1 from engine.requisition x join engine.buying_member m using (team_id) where x.requirement_id = r.requirement_id and m.account_id = v_me and m.active and m.role <> 'requester'))) then perform engine.fail('404', 'quotation_not_found'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('side', h.side, 'priceMinor', h.price_minor, 'leadDays', h.lead_days, 'note', h.note, 'status', h.status, 'at', h.at) order by h.entry_id) from engine.quotation_history h where h.quotation_id = p_quotation_id), '[]');
end $$;

-- ---------------------------------------------------------------- the new records belong in exports too

create or replace function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks', 'forms', 'listingAnswers']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules', 'listingAnswers', 'quotationHistory', 'agreements']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved', 'requestAnswers', 'teams', 'teamBudgets', 'teamRequests', 'teamAgreements', 'purchaseOrders']
    when 'business' then array['business', 'categories', 'team', 'plans', 'marketplaces', 'licences', 'subscriptions', 'events'] end
$$;
create or replace function engine.export_allowed(p_scope text, p_installation uuid, p_business uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select auth.uid() is not null and case p_scope when 'marketplace' then engine.is_installation_admin_any_state(auth.uid(), p_installation)
    when 'business' then engine.saas_can(auth.uid(), p_business, 'manage')
    when 'seller' then exists (select 1 from engine.membership m join engine.participant_profile using (membership_id) where m.installation_id = p_installation and m.account_id = engine.actor_account(auth.uid()))
    when 'buyer' then exists (select 1 from engine.trade_order where installation_id = p_installation and buyer_account = engine.actor_account(auth.uid())) or exists (select 1 from engine.buyer_requirement where installation_id = p_installation and buyer_account = engine.actor_account(auth.uid()))
      or exists (select 1 from engine.buying_member m join engine.buying_team t using (team_id) where t.installation_id = p_installation and m.account_id = engine.actor_account(auth.uid()) and m.active and m.role = 'admin')
    else false end
$$;
create or replace function engine.export_extra(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select '(select membership_id from engine.membership where installation_id = $1 and account_id = $2)' mine, '(select m.team_id from engine.buying_member m join engine.buying_team t using (team_id) where t.installation_id = $1 and m.account_id = $2 and m.active and m.role = ''admin'')' teams)
  select case p_section
    when 'forms' then 'select v.form_id::text || lpad(v.version::text, 6, ''0''), engine.camel(to_jsonb(v) - ''created_by'') || jsonb_build_object(''entity'', f.entity, ''category'', f.category, ''live'', f.live_version = v.version) from engine.field_form_version v join engine.field_form f using (form_id) where f.installation_id = $1'
    when 'listingAnswers' then 'select a.subject_id::text, jsonb_build_object(''listingId'', a.subject_id, ''answers'', a.answers) from engine.field_answer a join engine.listing l on l.listing_id = a.subject_id where a.installation_id = $1' || case p_scope when 'seller' then ' and l.membership_id in ' || s.mine else '' end
    when 'requestAnswers' then 'select a.subject_id::text, jsonb_build_object(''requirementId'', a.subject_id, ''answers'', a.answers) from engine.field_answer a join engine.buyer_requirement r on r.requirement_id = a.subject_id where a.installation_id = $1 and r.buyer_account = $2'
    when 'quotationHistory' then 'select lpad(h.entry_id::text, 20, ''0''), engine.camel(to_jsonb(h)) from engine.quotation_history h join engine.quotation q using (quotation_id) where q.membership_id in ' || s.mine
    when 'agreements' then 'select a.agreement_id::text, engine.agreement_json(a) from engine.supply_agreement a where a.membership_id in ' || s.mine
    when 'teams' then 'select t.team_id::text, engine.camel(to_jsonb(t) - ''created_by'') from engine.buying_team t where t.team_id in ' || s.teams
    when 'teamBudgets' then 'select b.budget_id::text, engine.camel(to_jsonb(b)) from engine.buying_budget b where b.team_id in ' || s.teams
    when 'teamRequests' then 'select x.requisition_id::text, engine.camel(to_jsonb(x) - ''requester'' - ''creation_key'') || jsonb_build_object(''history'', (select jsonb_agg(jsonb_build_object(''action'', e.action, ''amountMinor'', e.amount_minor, ''note'', e.note, ''at'', e.at) order by e.event_id) from engine.requisition_event e where e.requisition_id = x.requisition_id)) from engine.requisition x where x.team_id in ' || s.teams
    when 'teamAgreements' then 'select a.agreement_id::text, engine.agreement_json(a) from engine.supply_agreement a where a.team_id in ' || s.teams
    when 'purchaseOrders' then 'select p.order_id::text, p.document || jsonb_build_object(''orderId'', p.order_id) from engine.purchase_order p where p.team_id in ' || s.teams end from s
$$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, p.proname, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and (p.proname like 'voiceup_engine_buying_%' or p.proname = any(array['voiceup_engine_market_answer_agreement', 'voiceup_engine_market_agreements', 'voiceup_engine_market_quotation_history'])))
        or (n.nspname = 'engine' and p.proname in ('buying_place', 'budget_used', 'account_email', 'tell_team', 'supplier_problem', 'keep_quotation_history', 'keep_counter_history', 'team_award_guard', 'team_order_placed', 'agreement_kept', 'my_requisition', 'agreement_json', 'requisition_json', 'supplier_record', 'export_sections', 'export_extra', 'export_allowed')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' and exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
commit;
