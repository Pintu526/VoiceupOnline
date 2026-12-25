-- VoiceUp Engine PROPOSED forward migration (24 Dec 2026): people take their data with them. A marketplace administrator, a
-- seller, a buyer and a SaaS owner can each export what is theirs, and a seller can bring listings in. Extends 20261224160000.
-- Isolated: not in the active migrations folder and not applied to any hosted database.
--
-- An export holds only what its person may already see. An administrator does not receive buyers' names, addresses or
-- conversations, nor quotations that were not chosen; the export says what was left out. Every export and import is recorded.
begin;

create table engine.data_export (
  export_id uuid primary key default gen_random_uuid(),
  scope text not null check (scope in ('marketplace', 'seller', 'buyer', 'business')),
  installation_id uuid references engine.marketplace(installation_id) on delete restrict,
  business_id uuid references engine.saas_business(business_id) on delete restrict,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  counts jsonb not null,
  created_at timestamptz not null default now(),
  check ((scope = 'business') = (business_id is not null)),
  check ((scope <> 'business') = (installation_id is not null))
);
create index data_export_account_idx on engine.data_export (account_id, created_at desc);
create table engine.data_import (
  import_id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references engine.marketplace(installation_id) on delete restrict,
  account_id uuid not null references public.voiceup_accounts(account_id) on delete restrict,
  listings uuid[] not null,
  report jsonb not null,
  status text not null default 'applied' check (status in ('applied', 'undone')),
  creation_key text not null check (char_length(creation_key) between 8 and 128),
  created_at timestamptz not null default now(),
  unique (installation_id, account_id, creation_key)
);
do $$ declare t text; r text; begin
  foreach t in array array['data_export', 'data_import'] loop
    execute format('alter table engine.%I enable row level security', t);
    execute format('revoke all on engine.%I from public', t);
    foreach r in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on engine.%I from %I', t, r); end if;
    end loop;
  end loop;
end $$;
create trigger data_export_append_only before update or delete on engine.data_export for each row execute function engine.append_only();

create function engine.camel(p jsonb) returns jsonb language sql immutable set search_path = pg_catalog as $$
  select coalesce(jsonb_object_agg((select string_agg(case when n = 1 then w else initcap(w) end, '' order by n) from unnest(string_to_array(key, '_')) with ordinality x(w, n)), value), '{}') from jsonb_each(p)
$$;
-- The same buyer has the same label inside one export and a different one in the next.
create function engine.export_label(p_export uuid, p_account uuid) returns text language sql immutable set search_path = pg_catalog as $$ select 'buyer-' || left(md5(p_export::text || p_account::text), 12) $$;

create function engine.export_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$
  select case p_scope
    when 'marketplace' then array['marketplace', 'licences', 'members', 'categories', 'listings', 'requests', 'quotations', 'orders', 'bookings', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'plans', 'subscriptions', 'workflows', 'tasks']
    when 'seller' then array['profile', 'listings', 'quotations', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'coupons', 'ledger', 'invoices', 'delivery', 'schedules']
    when 'buyer' then array['requests', 'orders', 'bookings', 'messages', 'payments', 'refunds', 'returns', 'cases', 'reviews', 'invoices', 'saved']
    when 'business' then array['business', 'categories', 'team', 'plans', 'marketplaces', 'licences', 'subscriptions', 'events'] end
$$;
-- Later migrations add their own sections here.
create function engine.export_extra(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$ select null::text $$;
create function engine.export_withheld(p_scope text) returns jsonb language sql immutable set search_path = pg_catalog as $$
  select case p_scope when 'marketplace' then '["buyerIdentity", "addresses", "conversations", "unchosenQuotations", "hiddenBudgets", "invoiceDocuments"]' when 'business' then '["marketplaceTrade", "teamIdentity"]' else '["otherPeopleIdentity"]' end::jsonb
$$;

-- One page of one section, by a fixed statement per section. $1 the marketplace or business, $2 the person, $3 the last key, $4 how many, $5 the export.
create function engine.export_rows(x engine.data_export, p_section text, p_after text, p_limit integer) returns table (k text, r jsonb) language plpgsql stable set search_path = pg_catalog, engine as $$
declare q text; v_mine text; v_order text; v_business boolean := x.scope = 'business';
begin
  if p_section <> all(engine.export_sections(x.scope)) then perform engine.fail('400', 'unknown_section'); end if;
  v_mine := '(select membership_id from engine.membership where installation_id = $1 and account_id = $2)';
  -- Which orders belong to this export. Everything that hangs on an order goes through here.
  v_order := 'engine.trade_order o where o.installation_id = $1 and ' || case x.scope when 'seller' then 'o.membership_id in ' || v_mine when 'buyer' then 'o.buyer_account = $2' else 'true' end;
  q := case p_section
    when 'marketplace' then 'select m.installation_id::text, engine.camel(to_jsonb(m) - ''creation_key'' - ''request_sha256'') || jsonb_build_object(''slug'', i.slug, ''release'', i.active_version) from engine.marketplace m join engine.installation i using (installation_id) where m.installation_id = $1'
    when 'business' then 'select b.business_id::text, engine.camel(to_jsonb(b) - ''creation_key'' - ''request_sha256'' - ''created_by'' - ''workspace_id'') from engine.saas_business b where b.business_id = $1'
    when 'categories' then 'select array_to_string(c.path, ''/''), jsonb_build_object(''path'', c.path, ''labels'', c.labels) from engine.saas_category c where c.business_id = ' || case when v_business then '$1' else '(select business_id from engine.marketplace where installation_id = $1)' end
    when 'team' then 'select md5($5::text || t.account_id::text), jsonb_build_object(''member'', left(md5($5::text || t.account_id::text), 12), ''role'', t.role_key, ''status'', t.status, ''updatedAt'', t.updated_at) from engine.saas_member t where t.business_id = $1'
    when 'marketplaces' then 'select m.installation_id::text, engine.camel(to_jsonb(m) - ''creation_key'' - ''request_sha256'') || jsonb_build_object(''slug'', i.slug, ''status'', i.status, ''release'', i.active_version) from engine.marketplace m join engine.installation i using (installation_id) where m.business_id = $1'
    when 'licences' then 'select g.grant_id::text, engine.camel(to_jsonb(g) - ''granted_by'') from engine.licence_grant g where ' || case when v_business then 'g.business_id = $1 and g.membership_id is null' else 'g.installation_id = $1' end
    when 'plans' then 'select p.plan_id::text, engine.camel(to_jsonb(p) - ''created_by'') from engine.commercial_plan p where p.issuer_id = $1'
    when 'subscriptions' then 'select s.subscription_id::text, engine.camel(to_jsonb(s) - ''created_by'') from engine.commercial_subscription s where ' || case when v_business then 's.business_id = $1 or (s.membership_id is null and s.installation_id in (select installation_id from engine.marketplace where business_id = $1))' else 's.installation_id = $1' end
    when 'events' then 'select lpad(e.event_id::text, 20, ''0''), engine.camel(to_jsonb(e) - ''actor'') from engine.commercial_event e where e.business_id = $1'
    when 'members' then 'select m.membership_id::text, jsonb_build_object(''membershipId'', m.membership_id, ''role'', m.role_key, ''status'', m.status, ''scope'', m.scope_path, ''displayName'', p.display_name, ''about'', p.about, ''verifiedAt'', p.verified_at) from engine.membership m left join engine.participant_profile p using (membership_id) where m.installation_id = $1'
    when 'profile' then 'select p.membership_id::text, engine.camel(to_jsonb(p) - ''verified_by'') || jsonb_build_object(''business'', (select engine.camel(to_jsonb(b)) from engine.seller_business b where b.membership_id = p.membership_id)) from engine.participant_profile p where p.membership_id in ' || v_mine
    when 'listings' then 'select l.listing_id::text, engine.camel(to_jsonb(l)) || jsonb_build_object(''seller'', p.display_name, ''terms'', (select engine.camel(to_jsonb(t) - ''listing_id'') from engine.listing_terms t where t.listing_id = l.listing_id),
        ''variants'', coalesce((select jsonb_agg(engine.camel(to_jsonb(v) - ''listing_id'') order by v.position, v.sku) from engine.listing_variant v where v.listing_id = l.listing_id), ''[]''))
        from engine.listing l join engine.participant_profile p using (membership_id) where l.installation_id = $1' || case x.scope when 'seller' then ' and l.membership_id in ' || v_mine else '' end
    when 'requests' then 'select q.requirement_id::text, engine.camel(to_jsonb(q) - ''buyer_account'' - ''creation_key'' - ''budget_minor'') || jsonb_build_object(''budgetMinor'', ' || case x.scope when 'buyer' then 'q.budget_minor' else 'case when q.share_budget then q.budget_minor end, ''buyer'', engine.export_label($5, q.buyer_account)' end || ')
        from engine.buyer_requirement q where q.installation_id = $1' || case x.scope when 'buyer' then ' and q.buyer_account = $2' else '' end
    when 'quotations' then 'select q.quotation_id::text, engine.camel(to_jsonb(q)) from engine.quotation q join engine.buyer_requirement b using (requirement_id) where b.installation_id = $1 and ' || case x.scope when 'seller' then 'q.membership_id in ' || v_mine else 'q.status = ''accepted''' end
    when 'orders' then 'select o.order_id::text, engine.camel(to_jsonb(o) - ''buyer_account'' - ''creation_key'') || jsonb_build_object(''buyer'', engine.export_label($5, o.buyer_account), ''seller'', (select display_name from engine.participant_profile where membership_id = o.membership_id),
        ''detail'', (select engine.camel(to_jsonb(d) - ''order_id''' || case x.scope when 'marketplace' then ' - ''contact''' else '' end || ') from engine.order_detail d where d.order_id = o.order_id)) from ' || v_order
    when 'bookings' then 'select t.order_id::text, engine.camel(to_jsonb(t)) from engine.booking t where t.order_id in (select o.order_id from ' || v_order || ')'
    when 'messages' then 'select lpad(t.message_id::text, 20, ''0''), engine.camel(to_jsonb(t) - ''sender'') from engine.trade_message t where t.order_id in (select o.order_id from ' || v_order || ')'
    when 'payments' then 'select t.payment_id::text, engine.camel(to_jsonb(t) - ''recorded_by'' - ''creation_key'') from engine.order_payment t where t.order_id in (select o.order_id from ' || v_order || ')'
    when 'refunds' then 'select t.refund_id::text, engine.camel(to_jsonb(t)) from engine.order_refund t where t.order_id in (select o.order_id from ' || v_order || ')'
    when 'returns' then 'select t.return_id::text, engine.camel(to_jsonb(t)) from engine.return_request t where t.order_id in (select o.order_id from ' || v_order || ')'
    when 'cases' then 'select t.dispute_id::text, engine.camel(to_jsonb(t) - ''resolved_by'') from engine.dispute t where t.order_id in (select o.order_id from ' || v_order || ')'
    when 'reviews' then 'select t.order_id::text, engine.camel(to_jsonb(t)' || case x.scope when 'marketplace' then '' else ' - ''reported'' - ''hidden_reason''' end || ') from engine.review t where t.order_id in (select o.order_id from ' || v_order || ')'
    when 'invoices' then 'select t.invoice_id::text, engine.camel(to_jsonb(t)' || case x.scope when 'marketplace' then ' - ''document''' else '' end || ') from engine.invoice t where t.order_id in (select o.order_id from ' || v_order || ')'
    when 'coupons' then 'select t.coupon_id::text, engine.camel(to_jsonb(t) - ''created_by'') from engine.coupon t where t.installation_id = $1 and ' || case x.scope when 'seller' then 't.membership_id in ' || v_mine else 'true' end
    when 'ledger' then 'select lpad(t.entry_id::text, 20, ''0''), engine.camel(to_jsonb(t) - ''recorded_by'' - ''source_key'') from engine.ledger_entry t where t.installation_id = $1 and ' || case x.scope when 'seller' then 't.membership_id in ' || v_mine else 'true' end
    when 'workflows' then 'select w.workflow_id::text, jsonb_build_object(''workflowId'', w.workflow_id, ''name'', w.name, ''liveVersion'', w.live_version, ''versions'', (select jsonb_agg(v.definition order by v.version) from engine.workflow_version v where v.workflow_id = w.workflow_id)) from engine.workflow w where w.installation_id = $1'
    when 'tasks' then 'select t.task_id::text, engine.camel(to_jsonb(t) - ''account_id'' - ''done_by'') from engine.workflow_task t where t.installation_id = $1 and t.for_role = ''marketplace-owner'''
    when 'delivery' then 'select t.rule_id::text, engine.camel(to_jsonb(t)) from engine.delivery_rule t where t.membership_id in ' || v_mine
    when 'schedules' then 'select t.listing_id::text, engine.camel(to_jsonb(t)) from engine.service_schedule t join engine.listing l using (listing_id) where l.membership_id in ' || v_mine
    when 'saved' then 'select t.listing_id::text, jsonb_build_object(''listingId'', t.listing_id, ''title'', l.title) from engine.saved_item t join engine.listing l using (listing_id) where l.installation_id = $1 and t.account_id = $2' else engine.export_extra(x.scope, p_section) end;
  return query execute 'select * from (' || q || ') y(k, r) where $3::text is null or k collate "C" > $3::text collate "C" order by k collate "C" limit $4' using coalesce(x.business_id, x.installation_id), x.account_id, p_after, p_limit, x.export_id;
end $$;

-- Who may export what, asked again for every page.
create function engine.export_allowed(p_scope text, p_installation uuid, p_business uuid) returns boolean language sql stable set search_path = pg_catalog, engine as $$
  select auth.uid() is not null and case p_scope when 'marketplace' then engine.is_installation_admin_any_state(auth.uid(), p_installation)
    when 'business' then engine.saas_can(auth.uid(), p_business, 'manage')
    when 'seller' then exists (select 1 from engine.membership m join engine.participant_profile using (membership_id) where m.installation_id = p_installation and m.account_id = engine.actor_account(auth.uid()))
    when 'buyer' then exists (select 1 from engine.trade_order where installation_id = p_installation and buyer_account = engine.actor_account(auth.uid())) or exists (select 1 from engine.buyer_requirement where installation_id = p_installation and buyer_account = engine.actor_account(auth.uid()))
    else false end
$$;
create function engine.export_begin(p_scope text, p_installation uuid, p_business uuid) returns jsonb language plpgsql set search_path = pg_catalog, engine as $$
declare x engine.data_export; s text; c jsonb := '{}'; n bigint;
begin
  if not coalesce(engine.export_allowed(p_scope, p_installation, p_business), false) then perform engine.fail('404', 'nothing_to_export'); end if;
  if (select count(*) from engine.data_export where account_id = engine.actor_account(auth.uid()) and created_at > now() - interval '1 hour') >= 20 then perform engine.fail('429', 'too_many_exports'); end if;
  x := row(gen_random_uuid(), p_scope, p_installation, p_business, engine.actor_account(auth.uid()), '{}'::jsonb, now())::engine.data_export;
  foreach s in array engine.export_sections(p_scope) loop select count(*) into n from engine.export_rows(x, s, null, null); c := c || jsonb_build_object(s, n); end loop;
  x.counts := c; insert into engine.data_export select x.*;
  return jsonb_build_object('exportId', x.export_id, 'schema', 'engine.export/v1', 'scope', p_scope, 'at', x.created_at, 'sections', to_jsonb(engine.export_sections(p_scope)), 'counts', c, 'withheld', engine.export_withheld(p_scope));
end $$;
create function public.voiceup_engine_market_export(p_installation_id uuid, p_scope text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
begin if p_scope is null or p_scope not in ('marketplace', 'seller', 'buyer') then perform engine.fail('400', 'invalid_scope'); end if; return engine.export_begin(p_scope, p_installation_id, null); end $$;
create function public.voiceup_engine_saas_export(p_business_id uuid) returns jsonb language sql security definer set search_path = pg_catalog, engine as $$ select engine.export_begin('business', null, p_business_id) $$;
create function public.voiceup_engine_export_page(p_export_id uuid, p_section text, p_after text default null) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare x engine.data_export; v_rows jsonb; v_last text; n integer;
begin
  select * into x from engine.data_export where export_id = p_export_id and account_id = engine.actor_account(auth.uid()) and created_at > now() - interval '1 hour';
  if not found or not coalesce(engine.export_allowed(x.scope, x.installation_id, x.business_id), false) then perform engine.fail('404', 'export_not_found'); end if;
  select coalesce(jsonb_agg(q.r order by q.k collate "C"), '[]'), max(q.k collate "C"), count(*) into v_rows, v_last, n from engine.export_rows(x, p_section, p_after, 500) q;
  return jsonb_build_object('rows', v_rows, 'next', case when n = 500 then v_last end);
end $$;
create function public.voiceup_engine_market_exports(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('exportId', export_id, 'scope', scope, 'at', created_at, 'mine', account_id = engine.actor_account(auth.uid()), 'records', (select sum(value::bigint) from jsonb_each_text(counts))) order by created_at desc)
    from (select * from engine.data_export where installation_id = p_installation_id and (account_id = engine.actor_account(auth.uid()) or (scope = 'marketplace' and engine.can(auth.uid(), p_installation_id, 'engine.installation.manage'))) order by created_at desc limit 20) x), '[]');
end $$;

-- ---------------------------------------------------------------- bringing listings in

-- Every row goes through the same commands as the screens, so an import can do nothing a seller could not do by hand. A trial
-- run does all of it and then takes it back. A real run is all or nothing, apart from listings the seller already has.
create function public.voiceup_engine_market_import(p_installation_id uuid, p_document jsonb, p_trial boolean, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); e jsonb; l jsonb; v_report jsonb := '[]'; v_new uuid[] := '{}'; v_bad integer := 0; v_same integer := 0; i integer := 0; v_import uuid; v_code text; v_detail text; v_state text; d engine.data_import;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if coalesce(p_idempotency_key, '') !~ '^[A-Za-z0-9_-]{8,128}$' then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if jsonb_typeof(p_document) is distinct from 'object' or p_document ->> 'schema' is distinct from 'engine.listings/v1' then perform engine.fail('400', 'unknown_format'); end if;
  perform engine.only_keys(p_document, array['schema', 'listings']);
  if jsonb_typeof(p_document -> 'listings') is distinct from 'array' or jsonb_array_length(p_document -> 'listings') not between 1 and 200 then perform engine.fail('400', 'too_many_rows'); end if;
  perform pg_advisory_xact_lock(hashtextextended('import:' || p_installation_id || v_me, 0));
  select * into d from engine.data_import where installation_id = p_installation_id and account_id = v_me and creation_key = p_idempotency_key;
  if found and not coalesce(p_trial, true) then return jsonb_build_object('applied', true, 'importId', d.import_id, 'rows', d.report); end if;
  begin
    for e in select * from jsonb_array_elements(p_document -> 'listings') loop
      i := i + 1;
      if jsonb_typeof(e) = 'object' and exists (select 1 from engine.listing x where x.installation_id = p_installation_id and engine.owns_membership(x.membership_id) and x.status in ('pending', 'published') and lower(btrim(x.title)) = lower(btrim(e ->> 'title')) and x.kind = e ->> 'kind' and to_jsonb(x.category) = e -> 'category' and to_jsonb(x.territory) = e -> 'territory') then
        v_same := v_same + 1; v_report := v_report || jsonb_build_object('row', i, 'title', e ->> 'title', 'result', 'duplicate'); continue;
      end if;
      begin
        l := public.voiceup_engine_market_save_listing(p_installation_id, null, e - array['minQuantity', 'tiers', 'taxBps', 'returnDays', 'attributes', 'variants'], null);
        if e ?| array['minQuantity', 'tiers', 'taxBps', 'returnDays', 'attributes', 'variants'] then
          perform public.voiceup_engine_market_save_offer((l ->> 'listingId')::uuid, (l ->> 'revision')::integer, (select jsonb_object_agg(key, value) from jsonb_each(e) where key in ('minQuantity', 'tiers', 'taxBps', 'returnDays', 'attributes', 'variants')));
        end if;
        v_new := v_new || (l ->> 'listingId')::uuid; v_report := v_report || jsonb_build_object('row', i, 'title', e ->> 'title', 'result', 'new');
      exception when others then
        get stacked diagnostics v_code = message_text, v_detail = pg_exception_detail, v_state = returned_sqlstate;
        v_bad := v_bad + 1; v_report := v_report || jsonb_build_object('row', i, 'title', case when jsonb_typeof(e) = 'object' then e ->> 'title' end, 'result', 'refused', 'code', case when v_state like 'EN%' then v_code else 'invalid_listing' end, 'detail', case when v_state like 'EN%' then v_detail else '' end);
      end;
    end loop;
    if coalesce(p_trial, true) or v_bad > 0 then raise exception using errcode = 'EN000', message = 'trial'; end if;
  exception when sqlstate 'EN000' then
    return jsonb_build_object('applied', false, 'new', cardinality(v_new), 'duplicates', v_same, 'refused', v_bad, 'rows', v_report);
  end;
  insert into engine.data_import (installation_id, account_id, listings, report, creation_key) values (p_installation_id, v_me, v_new, v_report, p_idempotency_key) returning import_id into v_import;
  return jsonb_build_object('applied', true, 'importId', v_import, 'new', cardinality(v_new), 'duplicates', v_same, 'refused', 0, 'rows', v_report);
end $$;
create function public.voiceup_engine_market_imports(p_installation_id uuid) returns jsonb language sql stable security definer set search_path = pg_catalog, engine as $$
  select coalesce(jsonb_agg(jsonb_build_object('importId', import_id, 'at', created_at, 'listings', cardinality(listings), 'status', status) order by created_at desc), '[]') from engine.data_import where installation_id = p_installation_id and account_id = engine.actor_account(auth.uid())
$$;
-- Withdraws what an import added. Orders already placed on those listings are not touched.
create function public.voiceup_engine_market_undo_import(p_import_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare d engine.data_import; l record; n integer := 0;
begin
  select * into d from engine.data_import where import_id = p_import_id and account_id = engine.actor_account(auth.uid()) for update;
  if not found then perform engine.fail('404', 'import_not_found'); end if;
  if d.status = 'applied' then
    for l in select listing_id, revision from engine.listing where listing_id = any(d.listings) and status in ('pending', 'published') and engine.owns_membership(membership_id) for update loop perform public.voiceup_engine_market_withdraw_listing(l.listing_id, l.revision); n := n + 1; end loop;
    update engine.data_import set status = 'undone' where import_id = p_import_id;
  end if;
  return jsonb_build_object('importId', p_import_id, 'withdrawn', n);
end $$;

do $$ declare f record; r text; begin
  for f in select p.oid::regprocedure sig, n.nspname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_export', 'voiceup_engine_saas_export', 'voiceup_engine_export_page', 'voiceup_engine_market_exports', 'voiceup_engine_market_import', 'voiceup_engine_market_imports', 'voiceup_engine_market_undo_import']))
        or (n.nspname = 'engine' and p.proname in ('camel', 'export_label', 'export_sections', 'export_withheld', 'export_extra', 'export_rows', 'export_allowed', 'export_begin')) loop
    execute format('revoke all on function %s from public', f.sig);
    foreach r in array array['anon', 'authenticated', 'service_role'] loop
      if exists (select 1 from pg_roles where rolname = r) then execute format('revoke all on function %s from %I', f.sig, r); end if;
    end loop;
    if f.nspname = 'public' and exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
commit;
