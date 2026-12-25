-- Reverses 20261224176000_engine_places_and_people (Development only). Refuses while records it introduced exist.
begin;
do $$ begin if exists (select 1 from engine.place_price) or exists (select 1 from engine.place_rule) or exists (select 1 from engine.buyer_group) or exists (select 1 from engine.staff) then raise exception 'Records of engine_places_and_people exist; rollback refused.'; end if; end $$;
alter table engine.trade_event drop constraint trade_event_subject_type_check;
alter table engine.trade_event add constraint trade_event_subject_type_check check (subject_type in ('application', 'profile', 'listing', 'requirement', 'quotation', 'order')) not valid;
do $u$ begin if not exists (select 1 from engine.trade_event where subject_type = 'marketplace') then alter table engine.trade_event validate constraint trade_event_subject_type_check; end if; end $u$;
create or replace function engine.my_goods(p_listing uuid, out l engine.listing, out side text) language plpgsql stable set search_path = pg_catalog, engine as $$
begin
  select * into l from engine.listing where listing_id = p_listing;
  side := case when l.listing_id is null then null when engine.owns_membership(l.membership_id) then 'seller' when engine.is_operator(l.installation_id) then 'operator' end;
end $$;
create or replace function public.voiceup_engine_market_media_waiting(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  perform engine.require_operator(p_installation_id);
  return coalesce((select jsonb_agg(x.r order by x.at) from (
    select jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'seller', p.display_name, 'mediaId', m.media_id, 'kind', m.kind, 'mime', m.mime, 'paper', m.title, 'number', m.number, 'issuer', m.issuer, 'validUntil', m.valid_until) r, m.added_at at from engine.listing_media m join engine.listing l using (listing_id) join engine.participant_profile p using (membership_id) where l.installation_id = p_installation_id and m.status = 'waiting' and (l.status = 'published' or m.kind = 'paper')
    union all select jsonb_build_object('listingId', l.listing_id, 'title', l.title, 'seller', p.display_name, 'kind', 'words', 'words', w.waiting), w.updated_at from engine.listing_words w join engine.listing l using (listing_id) join engine.participant_profile p using (membership_id) where l.installation_id = p_installation_id and w.waiting is not null and l.status = 'published'
    order by at limit 60) x), '[]');
end $$;
create or replace function public.voiceup_engine_market_listings(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('listingId', l.listing_id, 'membershipId', l.membership_id, 'seller', p.display_name, 'verified', p.verified_at is not null,
      'kind', l.kind, 'title', l.title, 'description', l.description, 'category', to_jsonb(l.category), 'territory', to_jsonb(l.territory), 'priceMinor', l.price_minor,
      'currency', l.currency, 'stock', l.stock, 'status', l.status, 'reviewNote', l.review_note, 'revision', l.revision) order by l.status = 'pending' desc, l.updated_at desc)
    from engine.listing l join engine.participant_profile p using (membership_id)
    where l.installation_id = p_installation_id and (v_admin or engine.owns_membership(l.membership_id))), '[]');
end $$;
create or replace function public.voiceup_engine_market_review_listing(p_listing_id uuid, p_expected_revision integer, p_publish boolean, p_note text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare l engine.listing; v_status text := case when p_publish then 'published' else 'rejected' end;
begin
  select * into l from engine.listing where listing_id = p_listing_id for update;
  if not found or not engine.can(auth.uid(), l.installation_id, 'engine.installation.manage') then perform engine.fail('404', 'listing_not_found'); end if;
  if l.revision is distinct from p_expected_revision then perform engine.fail('409', 'listing_revision_conflict', l.revision::text); end if;
  if l.status not in ('pending', 'published') or p_publish is null then perform engine.fail('422', 'listing_not_reviewable', l.status); end if;
  if not p_publish and char_length(btrim(coalesce(p_note, ''))) not between 1 and 500 then perform engine.fail('400', 'reason_required'); end if;
  if p_publish then
    perform engine.require_trading(l.installation_id, 'listings');
    perform engine.require_right(l.installation_id, l.membership_id, l.territory, l.category);
  end if;
  update engine.listing set status = v_status, review_note = nullif(btrim(coalesce(p_note, '')), ''), revision = revision + 1, updated_at = now() where listing_id = p_listing_id;
  perform engine.log_trade(l.installation_id, 'listing', p_listing_id, v_status, jsonb_build_object('note', p_note));
  return jsonb_build_object('listingId', p_listing_id, 'status', v_status, 'revision', l.revision + 1);
end $$;
create or replace function public.voiceup_engine_market_reviews(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.can(auth.uid(), p_installation_id, 'engine.installation.manage');
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('orderId', v.order_id, 'title', o.title, 'seller', p.display_name, 'rating', v.rating, 'body', v.body, 'reply', v.reply, 'reported', v.reported, 'status', v.status, 'at', v.created_at, 'mine', engine.owns_membership(v.membership_id))
      order by v.reported is not null and v.status = 'published' desc, v.created_at desc)
    from (select * from engine.review where installation_id = p_installation_id and (v_admin or engine.owns_membership(membership_id)) order by created_at desc limit 200) v join engine.trade_order o using (order_id) join engine.participant_profile p on p.membership_id = v.membership_id), '[]');
end $$;
create or replace function public.voiceup_engine_market_moderate_review(p_order_id uuid, p_action text, p_text text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v engine.review; v_seller boolean; v_admin boolean;
begin
  select * into v from engine.review where order_id = p_order_id for update;
  v_seller := coalesce(engine.owns_membership(v.membership_id), false); v_admin := coalesce(engine.can(auth.uid(), v.installation_id, 'engine.installation.manage'), false);
  if v.order_id is null or not (v_seller or v_admin) then perform engine.fail('404', 'review_not_found'); end if;
  if char_length(btrim(coalesce(p_text, ''))) not between 1 and 1000 then perform engine.fail('400', 'reason_required'); end if;
  if v_seller and p_action = 'reply' and v.reply is null then update engine.review set reply = btrim(p_text) where order_id = p_order_id;
  elsif v_seller and p_action = 'report' and v.reported is null then update engine.review set reported = left(btrim(p_text), 500) where order_id = p_order_id; perform engine.tell_operators(v.installation_id, 'review_reported', p_order_id, left(v.body, 80));
  elsif v_admin and p_action = 'hide' and v.status = 'published' then update engine.review set status = 'hidden', hidden_reason = btrim(p_text) where order_id = p_order_id;
  elsif v_admin and p_action = 'show' and v.status = 'hidden' then update engine.review set status = 'published', hidden_reason = null where order_id = p_order_id;
  else perform engine.fail('422', 'review_step_not_allowed'); end if;
  perform engine.log_trade(v.installation_id, 'order', p_order_id, 'review_' || p_action, jsonb_build_object('text', btrim(p_text)));
  return jsonb_build_object('orderId', p_order_id, 'action', p_action);
end $$;
create or replace function public.voiceup_engine_market_open_disputes(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
begin
  if not engine.is_installation_admin_any_state(auth.uid(), p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('disputeId', d.dispute_id, 'orderId', o.order_id, 'title', o.title, 'openedBy', d.opened_by, 'reason', d.reason, 'dueAt', d.due_at, 'late', d.due_at < now()) order by d.due_at)
    from engine.dispute d join engine.trade_order o using (order_id) where o.installation_id = p_installation_id and d.status = 'open'), '[]');
end $$;
create or replace function engine.order_side(o engine.trade_order) returns text language sql stable set search_path = pg_catalog, engine as $$
  select case when o.buyer_account = engine.actor_account(auth.uid()) then 'buyer' when engine.owns_membership(o.membership_id) then 'seller'
    when engine.can(auth.uid(), o.installation_id, 'engine.installation.manage') and exists (select 1 from engine.dispute d where d.order_id = o.order_id) then 'operator' end
$$;
create or replace function public.voiceup_engine_market_help(p_installation_id uuid, p_desk boolean, p_status text) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); s engine.help_setting;
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if; if p_desk then perform engine.require_operator(p_installation_id); end if;
  select * into s from engine.help_setting where installation_id = p_installation_id;
  return jsonb_build_object('topics', coalesce(s.topics, '[]'), 'answerHours', coalesce(s.answer_hours, 48),
    'requests', coalesce((select jsonb_agg(engine.help_json(h, coalesce(p_desk, false)) order by h.status = 'solved', h.status <> 'open', h.urgent desc, h.waits_since, h.created_at desc) from (select * from engine.help_request q where q.installation_id = p_installation_id and (p_desk or q.account_id = v_me) and (p_status is null or q.status = p_status) order by q.status = 'solved', q.created_at desc limit 200) h), '[]'))
    || case when p_desk then jsonb_build_object('figures', (select jsonb_build_object('open', count(*) filter (where status = 'open'), 'late', count(*) filter (where status = 'open' and waits_since < now() - make_interval(hours => coalesce(s.answer_hours, 48))), 'medianHours', round((percentile_cont(0.5) within group (order by extract(epoch from first_answer_at - created_at)) / 3600)::numeric, 1), 'rating', round(avg(rating), 1)) from engine.help_request where installation_id = p_installation_id and created_at > now() - interval '90 days')) else '{}' end;
end $$;
create or replace function engine.my_help(p_request uuid) returns engine.help_request language plpgsql set search_path = pg_catalog, engine as $$
declare h engine.help_request;
begin
  select * into h from engine.help_request where request_id = p_request for update;
  if not found or auth.uid() is null or not (h.account_id = engine.actor_account(auth.uid()) or engine.is_operator(h.installation_id)) then perform engine.fail('404', 'request_not_found'); end if; return h;
end $$;
create or replace function public.voiceup_engine_market_help_step(p_request_id uuid, p_step text, p_input jsonb, p_expected_revision integer) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare h engine.help_request := engine.my_help(p_request_id); v_me uuid := engine.actor_account(auth.uid()); v_own boolean := h.account_id = v_me; v_desk boolean := engine.is_operator(h.installation_id) and not v_own; v_body text := btrim(coalesce(p_input ->> 'body', ''));
begin
  if h.revision is distinct from p_expected_revision then perform engine.fail('409', 'request_revision_conflict', h.revision::text); end if; perform engine.only_keys(coalesce(p_input, '{}'), array['body', 'internal', 'urgent', 'rating']);
  if p_step in ('write', 'solve') and v_body <> '' then
    begin insert into engine.help_message (request_id, account_id, by_desk, internal, body) values (p_request_id, v_me, v_desk, v_desk and coalesce((p_input ->> 'internal')::boolean, false), v_body); exception when check_violation then perform engine.fail('400', 'invalid_request'); end;
  elsif p_step = 'write' then perform engine.fail('400', 'invalid_request'); end if;
  if p_step = 'write' then
    if v_desk and coalesce((p_input ->> 'internal')::boolean, false) then null;
    elsif v_desk then update engine.help_request set status = 'answered', waits_since = null, first_answer_at = coalesce(first_answer_at, now()), helper = coalesce(helper, v_me), solved_at = null where request_id = p_request_id; perform engine.tell(h.account_id, h.installation_id, 'help_answer', p_request_id, h.title);
    -- An answer after "solved" opens it again: nobody has to start over.
    else update engine.help_request set status = 'open', waits_since = coalesce(waits_since, now()), solved_at = null where request_id = p_request_id; if h.helper is not null then perform engine.tell(h.helper, h.installation_id, 'help_new', p_request_id, h.title); else perform engine.tell_operators(h.installation_id, 'help_new', p_request_id, h.title); end if; end if;
  elsif p_step = 'solve' and h.status <> 'solved' then
    update engine.help_request set status = 'solved', solved_at = now(), waits_since = null, first_answer_at = case when v_desk and v_body <> '' then coalesce(first_answer_at, now()) else first_answer_at end where request_id = p_request_id; if v_desk then perform engine.tell(h.account_id, h.installation_id, 'help_solved', p_request_id, h.title); end if;
  elsif p_step = 'take' and v_desk then update engine.help_request set helper = case when helper = v_me then null else v_me end where request_id = p_request_id;
  elsif p_step = 'urgent' and v_desk then update engine.help_request set urgent = not urgent where request_id = p_request_id;
  elsif p_step = 'rate' and v_own and h.status = 'solved' and p_input ->> 'rating' ~ '^[1-5]$' then update engine.help_request set rating = (p_input ->> 'rating')::integer where request_id = p_request_id;
  else perform engine.fail('422', 'step_not_allowed'); end if;
  update engine.help_request set revision = revision + 1 where request_id = p_request_id returning * into h; return engine.help_json(h, v_desk);
end $$;
create or replace function public.voiceup_engine_market_help_messages(p_request_id uuid) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare h engine.help_request := engine.my_help(p_request_id); v_desk boolean := engine.is_operator(h.installation_id);
begin
  -- Notes among helpers never reach the person who asked, not even as a gap.
  return engine.help_json(h, v_desk) || jsonb_build_object('messages', (select jsonb_agg(jsonb_build_object('desk', m.by_desk, 'internal', m.internal, 'body', m.body, 'at', m.at) order by m.message_id) from engine.help_message m where m.request_id = p_request_id and (v_desk or not m.internal)));
end $$;
create or replace function public.voiceup_engine_market_report(p_installation_id uuid, p_from timestamptz, p_to timestamptz, p_own boolean default false) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_member uuid;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then perform engine.fail('400', 'invalid_period'); end if;
  if p_own then v_member := engine.coupon_member(p_installation_id); if v_member is null then perform engine.fail('403', 'selling_role_required'); end if;
  elsif not engine.is_installation_admin_any_state(auth.uid(), p_installation_id) then perform engine.fail('404', 'marketplace_not_found'); end if;
  return engine.trade_report(p_installation_id, v_member, p_from, p_to);
end $$;
create or replace function public.voiceup_engine_market_accounts(p_installation_id uuid) returns jsonb language plpgsql stable security definer set search_path = pg_catalog, engine as $$
declare v_admin boolean := engine.is_installation_admin_any_state(auth.uid(), p_installation_id); v_me uuid := engine.coupon_member(p_installation_id);
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  return jsonb_build_object(
    'sellers', coalesce((select jsonb_agg(jsonb_build_object('membershipId', x.membership_id, 'seller', p.display_name, 'currency', x.currency, 'commissionMinor', x.commission, 'couponsMinor', x.coupons, 'settledMinor', x.settled, 'owedMinor', x.owed, 'mine', x.membership_id = v_me) order by p.display_name, x.currency)
      from (select membership_id, currency, sum(amount_minor) owed, coalesce(sum(amount_minor) filter (where kind like 'commission%'), 0) commission, -coalesce(sum(amount_minor) filter (where kind like 'coupon%'), 0) coupons, -coalesce(sum(amount_minor) filter (where kind = 'settlement'), 0) settled
        from engine.ledger_entry where installation_id = p_installation_id and account = 'seller' and (v_admin or membership_id = v_me) group by 1, 2) x join engine.participant_profile p using (membership_id)), '[]'),
    'saas', case when v_admin then coalesce((select jsonb_agg(jsonb_build_object('currency', x.currency, 'owedMinor', x.owed, 'settledMinor', x.settled)) from (select currency, sum(amount_minor) owed, -coalesce(sum(amount_minor) filter (where kind = 'settlement'), 0) settled
        from engine.ledger_entry where installation_id = p_installation_id and account = 'saas' group by 1) x), '[]') end,
    'entries', coalesce((select jsonb_agg(jsonb_build_object('at', e.created_at, 'account', e.account, 'seller', p.display_name, 'kind', e.kind, 'title', o.title, 'amountMinor', e.amount_minor, 'currency', e.currency, 'reference', e.reference) order by e.entry_id desc)
      from (select * from engine.ledger_entry where installation_id = p_installation_id and (v_admin or (account = 'seller' and membership_id = v_me)) order by entry_id desc limit 200) e left join engine.participant_profile p using (membership_id) left join engine.trade_order o on o.order_id = e.order_id), '[]'),
    'business', (select jsonb_build_object('legalName', b.legal_name, 'address', b.address, 'taxId', b.tax_id, 'prefix', b.prefix, 'yearStarts', b.year_starts) from engine.seller_business b where b.membership_id = v_me));
end $$;
create or replace function public.voiceup_engine_market_record_settlement(p_installation_id uuid, p_membership_id uuid, p_amount_minor bigint, p_currency text, p_reference text, p_idempotency_key text) returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_account text := case when p_membership_id is null then 'saas' else 'seller' end; v_business uuid; x engine.ledger_entry;
begin
  select business_id into v_business from engine.marketplace where installation_id = p_installation_id;
  if v_business is null or not coalesce(case v_account when 'seller' then engine.is_installation_admin_any_state(auth.uid(), p_installation_id) else engine.saas_can(auth.uid(), v_business, 'commerce') end, false)
     or (v_account = 'seller' and not exists (select 1 from engine.participant_profile where membership_id = p_membership_id and installation_id = p_installation_id)) then perform engine.fail('404', 'account_not_found'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if p_amount_minor is null or p_amount_minor = 0 or abs(p_amount_minor) > 1000000000000 or p_currency !~ '^[A-Z]{3}$' or char_length(btrim(coalesce(p_reference, ''))) not between 1 and 120 then perform engine.fail('400', 'invalid_settlement'); end if;
  insert into engine.ledger_entry (installation_id, account, membership_id, kind, source_key, amount_minor, currency, reference, recorded_by)
  values (p_installation_id, v_account, p_membership_id, 'settlement', coalesce(p_membership_id::text, 'saas') || ':' || p_idempotency_key, -p_amount_minor, p_currency, btrim(p_reference), auth.uid()) on conflict (installation_id, account, kind, source_key) do nothing returning * into x;
  return jsonb_build_object('recorded', x.entry_id is not null);
end $$;
create or replace function engine.price_cart(p_installation uuid, p_account uuid, p_territory text[], p_code text, p_methods jsonb) returns jsonb language plpgsql stable
set search_path = pg_catalog, engine as $$
declare v_lines jsonb; c engine.coupon; v_eligible bigint := 0; v_off bigint := 0; v_coupon_problem text; v_shares jsonb; v_goods bigint; v_delivery bigint; v_currency text; v_uses integer; v_mine integer;
begin
  select coalesce(jsonb_agg(jsonb_build_object('listingId', x.listing_id, 'variantId', x.variant_id, 'title', x.title, 'option', x.label, 'kind', x.kind, 'membershipId', x.membership_id, 'seller', x.display_name,
      'category', to_jsonb(x.category), 'quantity', x.quantity, 'minQuantity', x.min_quantity, 'stock', x.left_in_stock, 'unitMinor', x.unit, 'grossMinor', x.unit * x.quantity, 'currency', x.currency, 'taxBps', x.tax_bps,
      'returnDays', x.return_days, 'problem', x.problem) order by x.display_name, x.membership_id, x.added_at, x.listing_id, x.variant_id), '[]') into v_lines
  from (
    select i.listing_id, i.variant_id, i.quantity, i.added_at, l.title, l.kind, l.membership_id, l.category, l.currency, p.display_name, v.label, coalesce(t.min_quantity, 1) min_quantity,
      coalesce(t.tax_bps, 0) tax_bps, coalesce(t.return_days, 0) return_days, case when i.variant_id is null then l.stock else v.stock end left_in_stock,
      engine.member_price(engine.unit_price(coalesce(v.price_minor, l.price_minor), coalesce(t.tiers, '[]'), i.quantity), p_installation, l.membership_id, p_account) unit,
      case when l.status <> 'published' or m.status <> 'active' or (i.variant_id is not null and not v.active) or (i.variant_id is null and exists (select 1 from engine.listing_variant o where o.listing_id = l.listing_id and o.active))
          or exists (select 1 from engine.service_schedule s where s.listing_id = l.listing_id) or exists (select 1 from engine.rental_terms h where h.listing_id = l.listing_id) or not engine.marketplace_feature(p_installation, 'listings') then 'unavailable'
        when p_territory is not null and not (engine.covers(l.territory, p_territory) and engine.participant_covers(p_installation, l.membership_id, p_territory, l.category)
          and engine.membership_scope_covers(l.membership_id, p_territory)) then 'not_delivered_here'
        when i.quantity < coalesce(t.min_quantity, 1) then 'min_quantity'
        when case when i.variant_id is null then l.stock else v.stock end < i.quantity then 'insufficient_stock' end problem
    from engine.cart_item i join engine.listing l using (listing_id) join engine.participant_profile p on p.membership_id = l.membership_id join engine.membership m on m.membership_id = l.membership_id
      left join engine.listing_variant v on v.variant_id = i.variant_id left join engine.listing_terms t on t.listing_id = l.listing_id
    where i.installation_id = p_installation and i.account_id = p_account) x;
  v_currency := v_lines -> 0 ->> 'currency';
  if nullif(btrim(coalesce(p_code, '')), '') is not null then
    select * into c from engine.coupon where installation_id = p_installation and code = upper(btrim(p_code)) and status = 'active' and starts_at <= now() and (ends_at is null or ends_at > now());
    if not found then v_coupon_problem := 'coupon_not_found';
    else
      select coalesce(sum((l ->> 'grossMinor')::bigint), 0) into v_eligible from jsonb_array_elements(v_lines) l where l ->> 'problem' is null
        and (c.membership_id is null or (l ->> 'membershipId')::uuid = c.membership_id) and engine.covers(c.category, array(select jsonb_array_elements_text(l -> 'category')));
      -- A use counts while anything bought with it still stands.
      select count(*), count(*) filter (where k.buyer_account = p_account) into v_uses, v_mine from engine.checkout k where k.coupon_id = c.coupon_id
        and exists (select 1 from engine.order_detail d join engine.trade_order o using (order_id) where d.checkout_id = k.checkout_id and o.status <> 'cancelled');
      v_coupon_problem := case when v_eligible = 0 or (c.currency is not null and c.currency <> v_currency) then 'coupon_not_applicable' when v_eligible < c.min_minor then 'coupon_minimum'
        when v_uses >= c.max_uses or v_mine >= c.max_per_buyer then 'coupon_used_up'
        when c.first_order_only and exists (select 1 from engine.trade_order o where o.installation_id = p_installation and o.buyer_account = p_account and o.status <> 'cancelled') then 'coupon_first_order' end;
      if v_coupon_problem is null then
        v_off := least(v_eligible, coalesce(c.max_off_minor, v_eligible), case c.kind when 'percent' then round(v_eligible * c.value / 10000.0)::bigint else c.value end);
      end if;
    end if;
  end if;
  -- The discount is shared over the eligible lines by value; running totals keep the parts adding up exactly.
  select coalesce(jsonb_agg(l || jsonb_build_object('discountMinor', off, 'netMinor', (l ->> 'grossMinor')::bigint - off) order by n), '[]') into v_lines from (
    select l, n, case when ok and v_off > 0 then round(v_off::numeric * running / v_eligible)::bigint - round(v_off::numeric * (running - gross) / v_eligible)::bigint else 0 end off from (
      select l, n, ok, gross, sum(case when ok then gross else 0 end) over (order by n) running from (
        select l, n, (l ->> 'grossMinor')::bigint gross, l ->> 'problem' is null and c.coupon_id is not null and (c.membership_id is null or (l ->> 'membershipId')::uuid = c.membership_id)
          and engine.covers(c.category, array(select jsonb_array_elements_text(l -> 'category'))) ok
        from jsonb_array_elements(v_lines) with ordinality e(l, n)) a) b) z;
  select coalesce(jsonb_agg(jsonb_build_object('membershipId', s.member, 'seller', s.seller, 'goodsMinor', s.goods, 'choices', coalesce(ch.choices, '[]'), 'method', coalesce(pick.method, 'arrange'),
      'feeMinor', coalesce(case when pick.free_from_minor <= s.goods then 0 else pick.fee_minor + case pick.method when 'delivery' then engine.weight_fee(s.member, s.grams) else 0 end end, 0), 'etaDays', pick.eta_days, 'note', coalesce(pick.note, ''),
      'problem', case when p_territory is not null and s.ships and s.has_rules and pick.method is null then 'no_delivery' end) order by s.seller, s.member), '[]') into v_shares
  from (select (l ->> 'membershipId')::uuid member, min(l ->> 'seller') seller, sum((l ->> 'netMinor')::bigint)::bigint goods, bool_or(l ->> 'kind' = 'product') ships, sum((l ->> 'quantity')::bigint * coalesce((select w.grams from engine.listing_weight w where w.listing_id = (l ->> 'listingId')::uuid), 0))::bigint grams,
      bool_or(exists (select 1 from engine.delivery_rule r where r.membership_id = (l ->> 'membershipId')::uuid)) has_rules
    from jsonb_array_elements(v_lines) l where l ->> 'problem' is null group by 1) s
  left join lateral (select jsonb_agg(jsonb_build_object('method', q.method, 'feeMinor', case when q.free_from_minor <= s.goods then 0 else q.fee_minor + case q.method when 'delivery' then engine.weight_fee(s.member, s.grams) else 0 end end, 'etaDays', q.eta_days, 'note', q.note) order by q.method) choices
    from (select distinct on (r.method) r.* from engine.delivery_rule r where s.ships and r.membership_id = s.member and p_territory is not null and engine.covers(r.territory, p_territory)
      order by r.method, cardinality(r.territory) desc, r.fee_minor) q) ch on true
  left join lateral (select r.* from engine.delivery_rule r where s.ships and r.membership_id = s.member and p_territory is not null and engine.covers(r.territory, p_territory)
    order by r.method = coalesce(p_methods ->> s.member::text, 'delivery') desc, cardinality(r.territory) desc, r.fee_minor limit 1) pick on true;
  select coalesce(sum((l ->> 'grossMinor')::bigint), 0) into v_goods from jsonb_array_elements(v_lines) l where l ->> 'problem' is null;
  select coalesce(sum((s ->> 'feeMinor')::bigint), 0) into v_delivery from jsonb_array_elements(v_shares) s;
  return jsonb_build_object('lines', v_lines, 'shares', v_shares, 'currency', v_currency, 'goodsMinor', v_goods, 'discountMinor', v_off, 'deliveryMinor', v_delivery, 'totalMinor', v_goods - v_off + v_delivery,
    'couponId', case when v_off > 0 then c.coupon_id end, 'couponFundedByMarketplace', c.coupon_id is not null and c.membership_id is null, 'couponProblem', v_coupon_problem,
    'ready', p_territory is not null and jsonb_array_length(v_lines) > 0 and v_coupon_problem is null and not exists (select 1 from jsonb_array_elements(v_lines) l where l ->> 'problem' is not null)
      and not exists (select 1 from jsonb_array_elements(v_shares) s where s ->> 'problem' is not null));
end $$;
create or replace function public.voiceup_engine_market_checkout(p_installation_id uuid, p_input jsonb, p_seen_total_minor bigint, p_idempotency_key text) returns jsonb language plpgsql security definer
set search_path = pg_catalog, engine as $$
declare v_me uuid := engine.actor_account(auth.uid()); k engine.checkout; v_place text[]; v_contact jsonb; v_cart jsonb; e jsonb; s jsonb; o engine.trade_order; n integer := 0; v_orders jsonb := '[]'; v_first boolean; v_member text := '';
begin
  if v_me is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  perform engine.require_trading(p_installation_id, 'listings');
  perform pg_advisory_xact_lock(hashtextextended('engine.cart:' || v_me::text || p_installation_id::text, 0));
  select * into k from engine.checkout where installation_id = p_installation_id and buyer_account = v_me and creation_key = p_idempotency_key;
  if found then
    return jsonb_build_object('checkoutId', k.checkout_id, 'totalMinor', k.total_minor, 'currency', k.currency, 'replayed', true, 'orders', (select jsonb_agg(order_id order by order_id) from engine.order_detail where checkout_id = k.checkout_id));
  end if;
  perform engine.only_keys(p_input, array['territory', 'coupon', 'methods', 'contact']);
  v_place := engine.text_path(p_input -> 'territory');
  if not engine.territory_valid(v_place) or cardinality(v_place) = 0 then perform engine.fail('422', 'territory_not_recognised'); end if;
  -- One order of locks everywhere: coupon, then listings by id. Concurrent buyers wait; the last piece is sold once.
  perform 1 from engine.coupon where installation_id = p_installation_id and code = upper(btrim(coalesce(p_input ->> 'coupon', ''))) and status = 'active' for update;
  perform 1 from engine.listing where listing_id in (select listing_id from engine.cart_item where account_id = v_me and installation_id = p_installation_id) order by listing_id for update;
  v_cart := engine.price_cart(p_installation_id, v_me, v_place, p_input ->> 'coupon', coalesce(p_input -> 'methods', '{}'));
  if jsonb_array_length(v_cart -> 'lines') = 0 then perform engine.fail('422', 'cart_empty'); end if;
  if v_cart ->> 'couponProblem' is not null then perform engine.fail('422', v_cart ->> 'couponProblem'); end if;
  if not (v_cart ->> 'ready')::boolean then perform engine.fail('409', 'cart_needs_attention'); end if;
  if (v_cart ->> 'totalMinor')::bigint is distinct from p_seen_total_minor then perform engine.fail('409', 'price_changed', v_cart ->> 'totalMinor'); end if;
  v_contact := engine.check_contact(p_input -> 'contact', exists (select 1 from jsonb_array_elements(v_cart -> 'shares') x where x ->> 'method' in ('delivery', 'arrange')));
  insert into engine.checkout (installation_id, buyer_account, territory, contact, currency, coupon_id, goods_minor, discount_minor, delivery_minor, total_minor, creation_key)
  values (p_installation_id, v_me, v_place, v_contact, v_cart ->> 'currency', (v_cart ->> 'couponId')::uuid, (v_cart ->> 'goodsMinor')::bigint, (v_cart ->> 'discountMinor')::bigint, (v_cart ->> 'deliveryMinor')::bigint,
    (v_cart ->> 'totalMinor')::bigint, p_idempotency_key) returning * into k;
  for e in select x from jsonb_array_elements(v_cart -> 'lines') x loop
    n := n + 1;
    v_first := v_member is distinct from e ->> 'membershipId'; v_member := e ->> 'membershipId';
    select x into s from jsonb_array_elements(v_cart -> 'shares') x where x ->> 'membershipId' = v_member;
    if e ->> 'variantId' is not null then update engine.listing_variant set stock = stock - (e ->> 'quantity')::integer where variant_id = (e ->> 'variantId')::uuid; end if;
    update engine.listing set stock = stock - (e ->> 'quantity')::integer where listing_id = (e ->> 'listingId')::uuid and stock is not null;
    o := engine.create_order(p_installation_id, v_me, v_member::uuid, (e ->> 'listingId')::uuid, null, e ->> 'title', (e ->> 'quantity')::integer, (e ->> 'netMinor')::bigint, k.currency, v_place, null, p_idempotency_key || ':' || n);
    insert into engine.order_detail (order_id, checkout_id, variant_id, variant_label, unit_minor, discount_minor, funded_by_marketplace, tax_bps, return_days, method, delivery_minor, eta_days, delivery_note, contact)
    values (o.order_id, k.checkout_id, (e ->> 'variantId')::uuid, e ->> 'option', (e ->> 'unitMinor')::bigint, (e ->> 'discountMinor')::bigint, (v_cart ->> 'couponFundedByMarketplace')::boolean, (e ->> 'taxBps')::integer,
      (e ->> 'returnDays')::integer, s ->> 'method', case when v_first then (s ->> 'feeMinor')::bigint else 0 end, (s ->> 'etaDays')::integer, coalesce(s ->> 'note', ''), v_contact);
    v_orders := v_orders || to_jsonb(o.order_id);
  end loop;
  delete from engine.cart_item where account_id = v_me and installation_id = p_installation_id;
  return jsonb_build_object('checkoutId', k.checkout_id, 'totalMinor', k.total_minor, 'currency', k.currency, 'replayed', false, 'orders', v_orders);
end $$;
create or replace function public.voiceup_engine_market_place_order(p_listing_id uuid, p_quantity integer, p_seen_price_minor bigint, p_territory jsonb, p_scheduled_for timestamptz, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, engine as $$
declare v_buyer uuid := engine.actor_account(auth.uid()); l engine.listing; o engine.trade_order; v_territory text[]; t engine.listing_terms; v_unit bigint;
begin
  if v_buyer is null then perform engine.fail('401', 'authentication_required'); end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then perform engine.fail('400', 'invalid_idempotency_key'); end if;
  if p_quantity is null or p_quantity not between 1 and 100000 then perform engine.fail('400', 'invalid_quantity'); end if;
  select * into l from engine.listing where listing_id = p_listing_id for update;
  if not found then perform engine.fail('404', 'listing_not_found'); end if;
  select * into o from engine.trade_order where installation_id = l.installation_id and buyer_account = v_buyer and creation_key = p_idempotency_key;
  if found then
    if o.listing_id is distinct from p_listing_id or o.quantity <> p_quantity then perform engine.fail('409', 'idempotency_key_reused'); end if;
    return jsonb_build_object('orderId', o.order_id, 'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'replayed', true);
  end if;
  if l.status <> 'published' then perform engine.fail('404', 'listing_not_found'); end if;
  perform engine.require_trading(l.installation_id, 'listings');
  if engine.owns_membership(l.membership_id) then perform engine.fail('422', 'own_listing'); end if;
  if exists (select 1 from engine.listing_variant where listing_id = p_listing_id and active) then perform engine.fail('422', 'option_required'); end if;
  if exists (select 1 from engine.service_schedule where listing_id = p_listing_id) then perform engine.fail('422', 'booking_required'); end if;
  select * into t from engine.listing_terms where listing_id = p_listing_id;
  if p_quantity < coalesce(t.min_quantity, 1) then perform engine.fail('422', 'min_quantity', t.min_quantity::text); end if;
  v_territory := engine.text_path(p_territory);
  if not engine.covers(l.territory, v_territory) then perform engine.fail('422', 'not_delivered_here'); end if;
  perform engine.require_right(l.installation_id, l.membership_id, v_territory, l.category);
  v_unit := engine.member_price(engine.unit_price(l.price_minor, coalesce(t.tiers, '[]'), p_quantity), l.installation_id, l.membership_id, v_buyer);
  if exists (select 1 from engine.rental_terms where listing_id = p_listing_id) then perform engine.fail('422', 'rental_required'); end if;
  if l.price_minor is distinct from p_seen_price_minor then perform engine.fail('409', 'price_changed', l.price_minor::text); end if;
  if p_scheduled_for is not null and (l.kind <> 'service' or p_scheduled_for < now()) then perform engine.fail('400', 'invalid_schedule'); end if;
  if l.stock is not null then
    if l.stock < p_quantity then perform engine.fail('409', 'insufficient_stock', l.stock::text); end if;
    update engine.listing set stock = stock - p_quantity where listing_id = p_listing_id;
  end if;
  o := engine.create_order(l.installation_id, v_buyer, l.membership_id, l.listing_id, null, l.title, p_quantity, v_unit * p_quantity, l.currency, v_territory, p_scheduled_for, p_idempotency_key);
  insert into engine.order_detail (order_id, unit_minor, tax_bps, return_days) values (o.order_id, v_unit, coalesce(t.tax_bps, 0), coalesce(t.return_days, 0));
  return jsonb_build_object('orderId', o.order_id, 'amountMinor', o.amount_minor, 'currency', o.currency, 'status', o.status, 'replayed', false);
end $$;
create or replace function engine.repeat_once(r engine.repeat_order) returns text language plpgsql set search_path = pg_catalog, engine as $$
declare l engine.listing; v engine.listing_variant; t engine.listing_terms; d engine.delivery_rule; o engine.trade_order; v_unit bigint; v_goods bigint; v_fee bigint := 0; v_note text := '';
begin
  select * into l from engine.listing where listing_id = r.listing_id for update;
  select * into v from engine.listing_variant where variant_id = r.variant_id; select * into t from engine.listing_terms where listing_id = r.listing_id;
  if l.status <> 'published' or (r.variant_id is not null and not v.active) or not engine.marketplace_live(r.installation_id) or not engine.participant_covers(r.installation_id, l.membership_id, r.territory, l.category) or not exists (select 1 from engine.membership where membership_id = l.membership_id and status = 'active') then return 'not_offered'; end if;
  if (case when r.variant_id is null then l.stock else v.stock end) < r.quantity or r.quantity < coalesce(t.min_quantity, 1) then return 'out_of_stock'; end if;
  v_unit := engine.member_price(engine.unit_price(coalesce(v.price_minor, l.price_minor), coalesce(t.tiers, '[]'), r.quantity), r.installation_id, l.membership_id, r.account_id); v_goods := v_unit * r.quantity;
  if exists (select 1 from engine.delivery_rule where membership_id = l.membership_id) then
    select * into d from engine.delivery_rule where membership_id = l.membership_id and engine.covers(territory, r.territory) order by method = 'delivery' desc, cardinality(territory) desc, fee_minor limit 1;
    if not found then return 'no_delivery'; end if; v_fee := case when d.free_from_minor <= v_goods then 0 else d.fee_minor + case d.method when 'delivery' then engine.weight_fee(l.membership_id, r.quantity * coalesce((select grams from engine.listing_weight where listing_id = l.listing_id), 0)::bigint) else 0 end end;
  end if;
  if v_goods + v_fee > r.most_minor then return 'dearer'; end if;
  begin perform engine.require_policies(r.account_id, r.installation_id, 'order'); exception when others then return 'policy'; end;
  if r.variant_id is not null then update engine.listing_variant set stock = stock - r.quantity where variant_id = r.variant_id; end if;
  update engine.listing set stock = stock - r.quantity where listing_id = r.listing_id;
  o := engine.create_order(r.installation_id, r.account_id, l.membership_id, l.listing_id, null, l.title, r.quantity, v_goods, l.currency, r.territory, null, 'repeat:' || r.repeat_id || ':' || r.placed + 1);
  insert into engine.order_detail (order_id, variant_id, variant_label, unit_minor, tax_bps, return_days, method, delivery_minor, eta_days, delivery_note, contact) values (o.order_id, r.variant_id, v.label, v_unit, coalesce(t.tax_bps, 0), coalesce(t.return_days, 0), coalesce(d.method, 'arrange'), v_fee, d.eta_days, coalesce(d.note, ''), r.contact);
  update engine.repeat_order set last_order = o.order_id, placed = placed + 1 where repeat_id = r.repeat_id;
  return null;
end $$;
create or replace function engine.export_more(p_scope text, p_section text) returns text language sql immutable set search_path = pg_catalog as $$
  with s as (select case p_scope when 'seller' then ' and l.membership_id in (select membership_id from engine.membership where installation_id = $1 and account_id = $2)' else '' end mine)
  select case p_section
    when 'listingFiles' then 'select m.media_id::text, engine.camel(to_jsonb(m) - ''content'' - ''small'' - ''decided_by'') || jsonb_build_object(''content'', encode(m.content, ''base64'')) from engine.listing_media m join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine
    when 'listingWords' then 'select w.listing_id::text, jsonb_build_object(''listingId'', w.listing_id, ''live'', w.live, ''waiting'', w.waiting) from engine.listing_words w join engine.listing l using (listing_id) where l.installation_id = $1' || s.mine end from s
$$;
create or replace function engine.tell_operators(p_installation uuid, p_kind text, p_subject uuid, p_title text) returns void language sql set search_path = pg_catalog, engine as $$
  select engine.tell(m.account_id, p_installation, p_kind, p_subject, p_title) from engine.membership m where m.installation_id = p_installation and m.role_key = 'installation-admin' and m.status = 'active'
$$;
create or replace function engine.export_more_sections(p_scope text) returns text[] language sql immutable set search_path = pg_catalog as $$ select case when p_scope in ('marketplace', 'seller') then array['listingFiles', 'listingWords'] else '{}'::text[] end $$;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_prices', 'voiceup_engine_market_pricing', 'voiceup_engine_market_save_place_prices', 'voiceup_engine_market_save_sale', 'voiceup_engine_market_place_rules', 'voiceup_engine_market_save_place_rule', 'voiceup_engine_market_groups', 'voiceup_engine_market_save_group', 'voiceup_engine_market_join_group', 'voiceup_engine_market_group_step', 'voiceup_engine_market_hold', 'voiceup_engine_market_rates', 'voiceup_engine_market_save_rates', 'voiceup_engine_market_staff', 'voiceup_engine_market_save_role', 'voiceup_engine_market_add_staff', 'voiceup_engine_market_end_staff', 'voiceup_engine_market_my_duties', 'voiceup_engine_market_answer_staff']::text[])) or (n.nspname = 'engine' and p.proname = any(array['may', 'has_duty', 'require_duty', 'require_whole_duty', 'live_price', 'held', 'duty_of']::text[])) loop execute 'drop function ' || f.sig || ' cascade'; end loop;
end $$;
drop table engine.staff, engine.staff_role, engine.shown_rate, engine.stock_hold, engine.buyer_group_member, engine.buyer_group, engine.place_rule, engine.sale, engine.place_price;
commit;
