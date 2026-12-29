-- Rollback of 20261228131500_engine_seller_terms.sql. Restores the definitions of 20261224090000, 20261224093000 and 20261224179000.
-- It refuses while a seller trades on earlier terms: without them the goods of these sellers would leave the shop at once.
-- Agree a plan with each of them first, or stop selling the plans of that marketplace.
begin;
do $$ declare v text; begin
  select string_agg(distinct m.name, ', ') into v from engine.earlier_terms t join engine.marketplace m using (installation_id) join engine.membership x using (membership_id)
    where x.status = 'active' and engine.sells_plans(t.installation_id) and engine.has_earlier_terms(t.membership_id);
  if v is not null then raise exception 'Sellers still trade on earlier terms in: %. Rolling back would empty these shops.', v; end if;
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

create or replace function public.voiceup_engine_market_participants(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('membershipId', m.membership_id, 'role', m.role_key, 'name', f.display_name, 'verified', f.verified_at is not null,
      'mine', m.account_id = engine.actor_account(auth.uid()), 'licence', (select engine.subscription_json(s) from engine.commercial_subscription s
        where s.membership_id = m.membership_id and s.status <> 'cancelled'), 'rights', engine.grants_json(m.installation_id, m.membership_id)) order by f.display_name, m.membership_id)
    from engine.membership m left join engine.participant_profile f using (membership_id)
    where m.installation_id = p_installation_id and m.status = 'active' and m.role_key <> 'installation-admin'
      and exists (select 1 from engine.participant_profile x where x.membership_id = m.membership_id)
      and (v_admin or m.account_id = engine.actor_account(auth.uid()))), '[]');
end $$;

do $$ declare v text := pg_get_functiondef('public.voiceup_engine_commercial_create_plan(text,uuid,jsonb)'::regprocedure); begin
  v := replace(v, '  if p_issuer_type = ''marketplace'' then perform pg_advisory_xact_lock(hashtextextended(''engine.seats:'' || p_issuer_id::text, 0)); end if;' || chr(10), '');
  v := replace(v, '  v_first := p_issuer_type = ''marketplace'' and not engine.sells_plans(p_issuer_id);' || chr(10), '');
  v := replace(v, ' v_first boolean;', '');
  v := replace(v, '  if v_first then perform engine.keep_earlier_terms(p_issuer_id, p.plan_id); end if;' || chr(10), '');
  execute v;
end $$;
drop function engine.unseen_why(uuid, uuid, bigint);
drop function engine.keep_earlier_terms(uuid, uuid);
drop function engine.has_earlier_terms(uuid);
drop function engine.sells_plans(uuid);
drop table engine.earlier_terms;
commit;
