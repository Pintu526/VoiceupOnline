-- Reverses 20261224163000_engine_forms (Development only). Refuses while forms or answers exist.
begin;
do $$ begin if exists (select 1 from engine.field_form) or exists (select 1 from engine.field_answer) then raise exception 'Forms or answers exist; rollback refused.'; end if; end $$;
drop trigger listing_answers_complete on engine.listing;
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'public' and p.proname = any(array['voiceup_engine_market_save_form', 'voiceup_engine_market_forms', 'voiceup_engine_market_fields', 'voiceup_engine_market_answer_listing', 'voiceup_engine_market_post_request', 'voiceup_engine_market_answers']))
        or (n.nspname = 'engine' and p.proname in ('form_label_ok', 'form_problem', 'form_check', 'is_date', 'form_fields', 'keep_answers', 'listing_answers_complete')) loop execute 'drop function ' || f.sig; end loop;
end $$;
drop table engine.field_answer, engine.field_form_version, engine.field_form;
commit;
