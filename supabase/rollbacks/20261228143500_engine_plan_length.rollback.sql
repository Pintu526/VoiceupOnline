-- Rollback of 20261228143500_engine_plan_length.sql. Agreements keep their end date or stay without one; nothing is shortened or extended.
-- It refuses while a plan with a fixed number of days is on sale, because the version before would sell it without an end. Stop selling it first.
begin;
do $$ declare v text; begin
  select string_agg(name, ', ') into v from engine.commercial_plan where status = 'active' and valid_days is not null;
  if v is not null then raise exception 'Plans with a fixed number of days are still on sale: %. The version before would sell them without an end.', v; end if;
end $$;
do $$
declare e record; v text;
begin
  for e in select * from (values
    (1, 'public.voiceup_engine_commercial_create_plan(text,uuid,jsonb)', '''features'', ''exclusiveAllowed'', ''selfServe'']', '''features'', ''exclusiveAllowed'', ''selfServe'', ''permanent'', ''validDays'']'),
    (2, 'public.voiceup_engine_commercial_create_plan(text,uuid,jsonb)', 'exclusive_allowed, self_serve, created_by)', 'exclusive_allowed, self_serve, permanent, valid_days, created_by)'),
    (3, 'public.voiceup_engine_commercial_create_plan(text,uuid,jsonb)', 'coalesce((p_input ->> ''selfServe'')::boolean, false), v_actor)', 'coalesce((p_input ->> ''selfServe'')::boolean, false), coalesce((p_input ->> ''permanent'')::boolean, false), (p_input ->> ''validDays'')::integer, v_actor)'),
    (4, 'engine.start_subscription(engine.commercial_plan,uuid,uuid,uuid,text,bigint)', 'when p.billing_interval = ''year'' then now() + interval ''1 year'' end;', 'when p.billing_interval = ''year'' then now() + interval ''1 year'' else now() + engine.plan_step(p) end;'),
    (5, 'public.voiceup_engine_commercial_change(uuid,text,jsonb,integer)', 'v_step := case p.billing_interval when ''month'' then interval ''1 month'' when ''year'' then interval ''1 year'' end;', 'v_step := engine.plan_step(p);'),
    -- Another fixed time costs again, so a seller is asked again.
    (6, 'public.voiceup_engine_commercial_change(uuid,text,jsonb,integer)', 'and v_step is not null and v_state = ''expired'')) then', 'and v_step is not null and (v_state = ''expired'' or p.valid_days is not null))) then'),
    (7, 'public.voiceup_engine_commercial_change(uuid,text,jsonb,integer)', 's.plan_id := n.plan_id; s.agreed_price_minor := coalesce((p_input ->> ''agreedPriceMinor'')::bigint, n.price_minor);',
      's.plan_id := n.plan_id; s.agreed_price_minor := coalesce((p_input ->> ''agreedPriceMinor'')::bigint, n.price_minor);' || chr(10)
      || '    if n.permanent then s.period_end := null; if s.status = ''trial'' then s.status := ''active''; end if;' || chr(10)
      || '    elsif s.status = ''active'' and (n.valid_days is not null or (s.period_end is null and p.permanent)) and engine.plan_step(n) is not null then s.period_start := now(); s.period_end := now() + engine.plan_step(n); end if;' || chr(10)
      || '    if n.permanent and s.agreed_price_minor <> 0 then perform engine.fail(''400'', ''invalid_price''); end if;'),
    (8, 'engine.make_offer(uuid,uuid,text,engine.commercial_plan,bigint,jsonb,text,integer,jsonb,text,integer,uuid,uuid)', '  if p_days is null or p_days not between 1 and 90', '  if p.permanent and p_price <> 0 then perform engine.fail(''400'', ''invalid_price''); end if;' || chr(10) || '  if p_days is null or p_days not between 1 and 90'),
    -- A plan for a fixed time starts when it is accepted; it does not wait for the end of a monthly period.
    (9, 'public.voiceup_engine_seller_answer(uuid,boolean,text)', 'if v_state = ''expired'' or (s.period_end is null and v_step is not null', 'if v_state = ''expired'' or (o.kind = ''change'' and p.valid_days is not null and o.plan_id <> s.plan_id and s.status in (''active'', ''trial'')) or (s.period_end is null and v_step is not null'),
    (10, 'public.voiceup_engine_seller_answer(uuid,boolean,text)', 'if s.status = ''trial'' then s.status := ''active''; end if;' || chr(10) || '      elsif v_step is null', 'if s.status = ''trial'' then s.status := ''active''; end if;' || chr(10) || '      elsif o.kind = ''renew'' then s.period_end := s.period_end + v_step * o.periods;' || chr(10) || '      elsif v_step is null'),
    (11, 'engine.change_quote(engine.commercial_subscription,uuid,jsonb)', 'v_b := round(engine.lines_sum(v_new) * v_part)::bigint;', 'v_b := round(engine.lines_sum(v_new) * case when s.period_end is null and p.permanent and engine.plan_step(n) is not null then 1 else v_part end)::bigint;'),
    (12, 'engine.change_quote(engine.commercial_subscription,uuid,jsonb)', '''sameInterval'', n.billing_interval = p.billing_interval,', '''sameInterval'', (n.billing_interval = p.billing_interval and n.permanent = p.permanent and n.valid_days is not distinct from p.valid_days) or (s.period_end is null and p.permanent and engine.plan_step(n) is not null),'),
    (13, 'public.voiceup_engine_billing_change(uuid,uuid,jsonb,text,bigint,integer)', E'  if p_when = ''end'' then\n', E'  if p_when = ''end'' then\n    if s.period_end is null then perform engine.fail(''422'', ''agreement_has_no_end''); end if;\n'),
    (14, 'public.voiceup_engine_billing_change(uuid,uuid,jsonb,text,bigint,integer)', '''change'', now(), s.period_end,', '''change'', now(), coalesce(s.period_end, now() + (select engine.plan_step(x) from engine.commercial_plan x where x.plan_id = p_plan_id)),'),
    (15, 'public.voiceup_engine_billing_change(uuid,uuid,jsonb,text,bigint,integer)', 'add_ons = p_add_ons, version = version + 1 where', 'add_ons = p_add_ons, period_start = case when period_end is null and p.permanent then now() else period_start end, period_end = coalesce(period_end, now() + case when p.permanent then (select engine.plan_step(x) from engine.commercial_plan x where x.plan_id = p_plan_id) end), version = version + 1 where'),
    (16, 'engine.close_bill(engine.bill,text)', 'add_ons = b.change -> ''addOns'', version = version + 1 where', 'add_ons = b.change -> ''addOns'', period_start = case when period_end is null and exists (select 1 from engine.commercial_plan x where x.plan_id = s.plan_id and x.permanent) then now() else period_start end, period_end = case when period_end is null and exists (select 1 from engine.commercial_plan x where x.plan_id = s.plan_id and x.permanent) then now() + (select engine.plan_step(x) from engine.commercial_plan x where x.plan_id = (b.change ->> ''planId'')::uuid) else period_end end, version = version + 1 where'),
    (17, 'engine.close_bill(engine.bill,text)', '    if b.change is not null then update engine.billing', '    if b.change is not null and exists (select 1 from engine.commercial_plan x where x.plan_id = s.plan_id and engine.plan_step(x) is null) then update engine.commercial_subscription set period_end = null where subscription_id = s.subscription_id returning * into s; end if;' || chr(10) || '    if b.change is not null then update engine.billing'),
    (18, 'public.voiceup_engine_billing_tick(integer)', 's.period_end + case p.billing_interval when ''year'' then interval ''1 year'' else interval ''1 month'' end', 's.period_end + coalesce(engine.plan_step(p), interval ''1 month'')')) x(n, f, a, b) order by n desc
  loop
    v := pg_get_functiondef(e.f::regprocedure);
    if (length(v) - length(replace(v, e.b, ''))) <> length(e.b) then raise exception '% is not the expected version', e.f; end if;
    execute replace(v, e.b, e.a);
  end loop;
end $$;
do $$
declare f regprocedure; v text; n integer := 0; a text := 'select case billing_interval when ''month'' then interval ''1 month'' when ''year'' then interval ''1 year'' end into v_step from engine.commercial_plan where plan_id = s.plan_id;'; b text := 'select engine.plan_step(x) into v_step from engine.commercial_plan x where x.plan_id = s.plan_id;'; r text := ' ''permanent'', p.permanent, ''validDays'', p.valid_days,';
begin
  for f in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname in ('public', 'engine') and p.prokind = 'f' and strpos(p.prosrc, b) > 0 loop v := pg_get_functiondef(f); execute replace(v, b, a); n := n + 1; end loop;
  for f in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.prokind = 'f' and strpos(p.prosrc, 'jsonb_build_object(''key'', p.plan_key') > 0 and strpos(p.prosrc, r) > 0 loop v := pg_get_functiondef(f); execute replace(v, r, ''); n := n + 1; end loop;
  if n <> 2 then raise exception 'the functions are not the expected version (%)', n; end if;
end $$;
create or replace function engine.plan_json(p engine.commercial_plan) returns jsonb language sql stable set search_path = pg_catalog as $$
  select jsonb_build_object('planId', p.plan_id, 'key', p.plan_key, 'revision', p.revision, 'name', p.name, 'priceMinor', p.price_minor,
    'currency', p.currency, 'interval', p.billing_interval, 'trialDays', p.trial_days, 'graceDays', p.grace_days, 'commissionBps', p.commission_bps,
    'limits', p.limits, 'features', to_jsonb(p.features), 'exclusiveAllowed', p.exclusive_allowed, 'selfServe', p.self_serve, 'status', p.status)
$$;
create or replace function engine.plan_step(p engine.commercial_plan) returns interval language sql immutable set search_path = pg_catalog, engine as $$
  select case p.billing_interval when 'month' then interval '1 month' when 'year' then interval '1 year' end
$$;
alter table engine.commercial_plan drop constraint commercial_plan_permanent, drop constraint commercial_plan_valid_days, drop column permanent, drop column valid_days;
commit;
