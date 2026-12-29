-- Publishing a plan for sellers never empties a shop and never makes a seller owe anything.
-- Until now the first plan of a marketplace locked out every seller without one: their published goods left the shop at once.
-- Now a seller who already sells keeps selling on the terms from before (no plan, no commission) until the owner agrees a plan with
-- that one seller. Publishing assigns nothing, so nothing can be left half done.
--   * engine.earlier_terms holds these sellers. It is filled in the same transaction that publishes a plan while none is on sale.
--   * Rights do not grow: such a seller has exactly what a marketplace without plans gives, inside the seller's own area, and a pause counts.
--   * It ends for good with the first plan the seller gets, or with a renewal: ending that plan does not bring free selling back.
--   * When the marketplace sells no plans any more, an agreement that ran out does not hide goods: the seller sells on inside the rights
--     that were agreed. An agreement that the owner has paused stays paused.
--   * The list of sellers says for each one how many goods are published, how many buyers cannot see, and why.
-- Existing plans, agreements, rights, sellers and goods are not changed: no row is written when this is installed.
begin;

create table engine.earlier_terms (
  membership_id uuid primary key references engine.membership(membership_id) on delete restrict,
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  first_plan_id uuid not null references engine.commercial_plan(plan_id) on delete restrict,
  -- An agreement that had run out by then, as it was: once it is renewed, changed or ended, its own terms count again.
  agreement_id uuid references engine.commercial_subscription(subscription_id) on delete restrict,
  agreement_version integer,
  at timestamptz not null default now()
);
create index earlier_terms_installation_idx on engine.earlier_terms (installation_id);
alter table engine.earlier_terms enable row level security;
do $$ declare r text; begin
  revoke all on engine.earlier_terms from public;
  foreach r in array array['anon', 'authenticated'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.earlier_terms from %I', r); end if; end loop;
end $$;

-- Sellers and providers who trade here now without a plan, because none is on sale. The seat lock lets an approval that is under way finish first.
create function engine.keep_earlier_terms(p_installation uuid, p_plan uuid) returns integer language plpgsql set search_path = pg_catalog, engine as $$
declare n integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('engine.seats:' || p_installation::text, 0));
  insert into engine.earlier_terms (membership_id, installation_id, first_plan_id, agreement_id, agreement_version)
  select m.membership_id, p_installation, p_plan, s.subscription_id, s.version from engine.membership m join engine.participant_profile f using (membership_id)
    left join engine.commercial_subscription s on s.membership_id = m.membership_id and s.subject_type = 'participant' and s.status <> 'cancelled'
    where m.installation_id = p_installation and m.status = 'active' and m.role_key <> 'installation-admin'
      and (s.subscription_id is null or engine.subscription_state(s) = 'expired')
  on conflict (membership_id) do update set first_plan_id = excluded.first_plan_id, at = excluded.at, agreement_id = excluded.agreement_id, agreement_version = excluded.agreement_version;
  get diagnostics n = row_count; return n;
end $$;
create function engine.has_earlier_terms(p_membership uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select exists (select 1 from engine.earlier_terms t where t.membership_id = p_membership
    and not exists (select 1 from engine.commercial_subscription s where s.membership_id = p_membership and s.created_at >= t.at)
    and (t.agreement_id is null or exists (select 1 from engine.commercial_subscription s where s.subscription_id = t.agreement_id and s.version = t.agreement_version)))
$$;
create function engine.sells_plans(p_installation uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select exists (select 1 from engine.commercial_plan where issuer_type = 'marketplace' and issuer_id = p_installation and status = 'active')
$$;

create or replace function engine.participant_covers(p_installation uuid, p_membership uuid, p_territory text[], p_category text[]) returns boolean
language sql stable set search_path = pg_catalog, engine as $$
  select not exists (select 1 from engine.seller_pause z where z.membership_id = p_membership) and engine.marketplace_covers(p_installation, p_territory, p_category) and case
    when exists (select 1 from engine.commercial_subscription s where s.membership_id = p_membership and s.subject_type = 'participant' and s.status <> 'cancelled') then
      exists (select 1 from engine.commercial_subscription s join engine.licence_grant g on g.membership_id = s.membership_id and g.status = 'active'
        where s.membership_id = p_membership and (engine.subscription_live(s) or (engine.subscription_state(s) = 'expired' and (not engine.sells_plans(p_installation) or engine.has_earlier_terms(p_membership))))
          and engine.covers(g.territory, p_territory) and engine.covers(g.category, p_category))
    else not engine.sells_plans(p_installation) or engine.has_earlier_terms(p_membership) end
$$;

-- Why buyers do not see goods of this seller that are published. Null when they do.
create function engine.unseen_why(p_installation uuid, p_membership uuid, p_unseen bigint) returns text language sql stable set search_path = pg_catalog, engine as $$
  select case when not engine.marketplace_live(p_installation) then 'marketplace'
    when exists (select 1 from engine.seller_pause where membership_id = p_membership) then 'paused'
    when exists (select 1 from engine.commercial_subscription s where s.membership_id = p_membership and s.status <> 'cancelled' and not engine.subscription_live(s)
      and not (engine.subscription_state(s) = 'expired' and (not engine.sells_plans(p_installation) or engine.has_earlier_terms(p_membership)))) then 'licence'
    when not exists (select 1 from engine.commercial_subscription where membership_id = p_membership and status <> 'cancelled') and engine.sells_plans(p_installation) and not engine.has_earlier_terms(p_membership) then 'plan'
    when p_unseen > 0 then 'area' end
$$;

create or replace function public.voiceup_engine_market_participants(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('membershipId', m.membership_id, 'role', m.role_key, 'name', f.display_name, 'verified', f.verified_at is not null,
      'mine', m.account_id = engine.actor_account(auth.uid()), 'licence', (select engine.subscription_json(s) from engine.commercial_subscription s
        where s.membership_id = m.membership_id and s.status <> 'cancelled'), 'rights', engine.grants_json(m.installation_id, m.membership_id),
      'goods', g.published, 'unseen', g.unseen, 'why', engine.unseen_why(m.installation_id, m.membership_id, g.unseen), 'earlier', engine.sells_plans(m.installation_id) and engine.has_earlier_terms(m.membership_id)) order by f.display_name, m.membership_id)
    from engine.membership m left join engine.participant_profile f using (membership_id)
    cross join lateral (select count(*) published, count(*) filter (where not engine.participant_covers(l.installation_id, l.membership_id, l.territory, l.category)) unseen from engine.listing l where l.membership_id = m.membership_id and l.status = 'published') g
    where m.installation_id = p_installation_id and m.status = 'active' and m.role_key <> 'installation-admin'
      and exists (select 1 from engine.participant_profile x where x.membership_id = m.membership_id)
      and (v_admin or m.account_id = engine.actor_account(auth.uid()))), '[]');
end $$;

-- Two additions to the function that publishes plans; everything else in it stays as it is.
do $$
declare v text := pg_get_functiondef('public.voiceup_engine_commercial_create_plan(text,uuid,jsonb)'::regprocedure); e record;
begin
  for e in select * from (values
    ('  select coalesce(max(revision), 0) + 1 into v_revision', '  if p_issuer_type = ''marketplace'' then perform pg_advisory_xact_lock(hashtextextended(''engine.seats:'' || p_issuer_id::text, 0)); end if;' || chr(10) || '  v_first := p_issuer_type = ''marketplace'' and not engine.sells_plans(p_issuer_id);' || chr(10) || '  select coalesce(max(revision), 0) + 1 into v_revision'),
    ('v_features text[];' || chr(10) || 'begin', 'v_features text[]; v_first boolean;' || chr(10) || 'begin'),
    ('  return engine.plan_json(p);' || chr(10) || 'end', '  if v_first then perform engine.keep_earlier_terms(p_issuer_id, p.plan_id); end if;' || chr(10) || '  return engine.plan_json(p);' || chr(10) || 'end')) x(a, b)
  loop
    if (length(v) - length(replace(v, e.a, ''))) <> length(e.a) then raise exception 'voiceup_engine_commercial_create_plan is not the expected version'; end if;
    v := replace(v, e.a, e.b);
  end loop;
  execute v;
end $$;

do $$ declare f text; r text; begin
  foreach f in array array['engine.keep_earlier_terms(uuid,uuid)', 'engine.has_earlier_terms(uuid)', 'engine.sells_plans(uuid)', 'engine.unseen_why(uuid,uuid,bigint)'] loop
    execute format('revoke all on function %s from public', f);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f, r); end if; end loop;
  end loop;
end $$;
commit;
