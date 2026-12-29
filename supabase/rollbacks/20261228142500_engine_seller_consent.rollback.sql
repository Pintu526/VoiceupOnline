-- Rollback of 20261228142500_engine_seller_consent.sql: giving or changing a plan counts at once again.
-- Agreements that sellers accepted stay as they are. Offers without an answer are withdrawn, because nothing could answer them any more.
-- The record of offers and acceptances stays when there is one, still protected against changes; an empty table is removed.
begin;
drop trigger commercial_subscription_seller_terms on engine.commercial_subscription;
update engine.seller_offer set status = 'withdrawn', answered_at = now(), reason = 'rollback' where status = 'open';
do $$
declare e record; v text;
begin
  for e in select * from (values
    ('public.voiceup_engine_commercial_change(uuid,text,jsonb,integer)',
      E'  v_step := case p.billing_interval when ''month'' then interval ''1 month'' when ''year'' then interval ''1 year'' end;\n',
      E'  v_step := case p.billing_interval when ''month'' then interval ''1 month'' when ''year'' then interval ''1 year'' end;\n'
      || E'  if s.subject_type = ''participant'' and (p_action in (''change_plan'', ''add_ons'') or (p_action = ''renew'' and s.status = ''active'' and v_step is not null and v_state = ''expired'')) then\n    return engine.subscription_json(s) || jsonb_build_object(''offer'', engine.offer_change(s, p, p_action, p_input));\n  end if;\n'),
    -- Free days that were agreed are not cut short when the paid time is confirmed early.
    ('public.voiceup_engine_commercial_change(uuid,text,jsonb,integer)', 's.status := ''active''; s.period_start := now(); s.period_end := now() + v_step;',
      's.period_end := case when s.subject_type = ''participant'' and v_state = ''trial'' and s.period_end > now() then s.period_end else now() end + v_step; s.status := ''active''; s.period_start := now();'),
    ('public.voiceup_engine_billing_change(uuid,uuid,jsonb,text,bigint,integer)', E'  if p_when = ''end'' then\n',
      E'  if s.subject_type = ''participant'' and not engine.answers_for(s.membership_id) then perform engine.fail(''403'', ''seller_acceptance_required''); end if;\n  if p_when = ''end'' then\n'),
    ('public.voiceup_engine_billing_change(uuid,uuid,jsonb,text,bigint,integer)', 'update engine.billing set next_plan_id = p_plan_id, next_add_ons = p_add_ons, ends = false where subscription_id = s.subscription_id;',
      'perform engine.seller_chose(s, p_plan_id, (q ->> ''priceMinor'')::bigint, p_add_ons, ''end''); update engine.billing set next_plan_id = p_plan_id, next_add_ons = p_add_ons, ends = false where subscription_id = s.subscription_id;'),
    ('public.voiceup_engine_billing_change(uuid,uuid,jsonb,text,bigint,integer)', E'  if v_now > 0 then\n', E'  perform engine.seller_chose(s, p_plan_id, (q ->> ''priceMinor'')::bigint, p_add_ons, ''now'');\n  if v_now > 0 then\n'),
    -- A change that the owner planned alone before this was installed becomes an offer; the next bill has the terms that apply.
    ('public.voiceup_engine_billing_tick(integer)', E'      select * into p from engine.commercial_plan where plan_id = coalesce(g.next_plan_id, s.plan_id);',
      E'      if s.subject_type = ''participant'' and g.next_plan_id is not null and not exists (select 1 from engine.seller_offer x where x.subscription_id = s.subscription_id and x.status = ''accepted'' and x.plan_id = g.next_plan_id and x.add_ons = coalesce(g.next_add_ons, s.add_ons)) then\n'
      || E'        perform engine.offer_planned(s, g); update engine.billing set next_plan_id = null, next_add_ons = null where subscription_id = s.subscription_id returning * into g;\n      end if;\n      select * into p from engine.commercial_plan where plan_id = coalesce(g.next_plan_id, s.plan_id);'),
    ('public.voiceup_engine_market_participants(uuid)', '''earlier'', engine.sells_plans(m.installation_id) and engine.has_earlier_terms(m.membership_id))',
      '''earlier'', engine.sells_plans(m.installation_id) and engine.has_earlier_terms(m.membership_id), ''offer'', (select engine.offer_json(o) from engine.seller_offer o where o.membership_id = m.membership_id and not o.by_seller order by o.offered_at desc, o.status = ''open'' desc limit 1))')) x(f, a, b)
  loop
    v := pg_get_functiondef(e.f::regprocedure);
    if (length(v) - length(replace(v, e.b, ''))) <> length(e.b) then raise exception '% is not the expected version', e.f; end if;
    execute replace(v, e.b, e.a);
  end loop;
end $$;
create or replace function public.voiceup_engine_commercial_subscribe_participant(p_installation_id uuid, p_membership_id uuid, p_plan_id uuid, p_rights jsonb, p_start text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare p engine.commercial_plan; v_business uuid; v_sub uuid;
begin
  if not engine.can_issue(auth.uid(), 'marketplace', p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  if not engine.marketplace_feature(p_installation_id, 'participant-plans') then perform engine.fail('403', 'feature_not_licensed', 'participant-plans'); end if;
  if not exists (select 1 from engine.membership where installation_id = p_installation_id and membership_id = p_membership_id and status = 'active' and role_key <> 'installation-admin') then
    perform engine.fail('404', 'membership_not_found');
  end if;
  select * into p from engine.commercial_plan where plan_id = p_plan_id and issuer_type = 'marketplace' and issuer_id = p_installation_id and status = 'active';
  if not found then perform engine.fail('404', 'plan_not_found'); end if;
  select business_id into v_business from engine.marketplace where installation_id = p_installation_id;
  begin v_sub := engine.start_subscription(p, null, p_installation_id, p_membership_id, coalesce(p_start, 'active'), null);
  exception when unique_violation then perform engine.fail('409', 'participant_already_subscribed'); end;
  perform engine.apply_grants(v_business, p_installation_id, p_membership_id, p_rights, false);
  perform engine.log_commerce(null, p_installation_id, v_sub, 'participant.subscribed', jsonb_build_object('planId', p_plan_id, 'membershipId', p_membership_id));
  return jsonb_build_object('subscriptionId', v_sub, 'rights', engine.grants_json(p_installation_id, p_membership_id));
end $$;
drop function public.voiceup_engine_seller_offer(uuid, uuid, jsonb);
drop function public.voiceup_engine_seller_answer(uuid, boolean, text);
drop function public.voiceup_engine_seller_withdraw_offer(uuid);
drop function public.voiceup_engine_seller_offers(uuid);
drop function engine.offer_change(engine.commercial_subscription, engine.commercial_plan, text, jsonb);
drop function engine.offer_planned(engine.commercial_subscription, engine.billing);
drop function engine.seller_chose(engine.commercial_subscription, uuid, bigint, jsonb, text);
drop function engine.make_offer(uuid, uuid, text, engine.commercial_plan, bigint, jsonb, text, integer, jsonb, text, integer, uuid, uuid);
drop function engine.guard_seller_terms();
drop function engine.offer_json(engine.seller_offer);
drop function engine.terms_now(uuid, uuid);
drop function engine.answers_for(uuid);
drop function engine.seller_name(uuid);
drop function engine.plan_step(engine.commercial_plan);
do $$ begin
  if not exists (select 1 from engine.seller_offer) then drop table engine.seller_offer; drop function engine.guard_offer(); end if;
end $$;
commit;
