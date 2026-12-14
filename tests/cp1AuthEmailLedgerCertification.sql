-- Synthetic fixture only. Requires the prepared delivery migration and auth.role().
create function pg_temp.assert_true(value boolean, label text) returns void language plpgsql as $$
begin if value is distinct from true then raise exception 'FAIL: %',label; end if; raise notice 'PASS: %',label; end;
$$;
set request.jwt.claim.role='service_role';
select pg_temp.assert_true(not has_table_privilege('anon','public.voiceup_auth_email_deliveries','select'),'anonymous ledger read denied');
select pg_temp.assert_true(not has_table_privilege('authenticated','public.voiceup_auth_email_deliveries','insert'),'authenticated ledger write denied');
select pg_temp.assert_true(not has_table_privilege('service_role','public.voiceup_auth_email_deliveries','update'),'service ledger mutation only through RPC');
select pg_temp.assert_true(not has_function_privilege('anon','public.voiceup_reserve_auth_delivery(text,text)','execute'),'anonymous reservation denied');
select pg_temp.assert_true(not has_function_privilege('authenticated','public.voiceup_finish_auth_delivery(text,uuid,boolean)','execute'),'authenticated completion denied');
select pg_temp.assert_true(public.voiceup_reserve_auth_delivery(repeat('a',64),repeat('b',64))->>'status'='reserved','initial reservation');
select pg_temp.assert_true(public.voiceup_reserve_auth_delivery(repeat('a',64),repeat('b',64))->>'status'='busy','concurrent live lease rejected');
select pg_temp.assert_true(not public.voiceup_finish_auth_delivery(repeat('a',64),gen_random_uuid(),true),'wrong lease cannot mark sent');
do $$ begin
  perform public.voiceup_reserve_auth_delivery(repeat('a',64),repeat('c',64));
  raise exception 'FAIL: changed payload accepted';
exception when insufficient_privilege then raise notice 'PASS: same message ID changed payload rejected'; end $$;
select pg_temp.assert_true(public.voiceup_finish_auth_delivery(repeat('a',64),(select lease_id from public.voiceup_auth_email_deliveries where delivery_key=repeat('a',64)),false),'failed provider releases lease');
select pg_temp.assert_true(public.voiceup_reserve_auth_delivery(repeat('a',64),repeat('b',64))->>'status'='reserved','failed provider can retry');
update public.voiceup_auth_email_deliveries set leased_at=clock_timestamp()-interval '21 seconds' where delivery_key=repeat('a',64);
create temporary table previous_lease as select lease_id from public.voiceup_auth_email_deliveries where delivery_key=repeat('a',64);
select pg_temp.assert_true(public.voiceup_reserve_auth_delivery(repeat('a',64),repeat('b',64))->>'status'='reserved','abandoned lease recovers');
select pg_temp.assert_true(not public.voiceup_finish_auth_delivery(repeat('a',64),(select lease_id from previous_lease),true),'stale sender cannot finish replacement lease');
select pg_temp.assert_true(public.voiceup_finish_auth_delivery(repeat('a',64),(select lease_id from public.voiceup_auth_email_deliveries where delivery_key=repeat('a',64)),true),'current sender can complete');
select pg_temp.assert_true(public.voiceup_reserve_auth_delivery(repeat('a',64),repeat('b',64))->>'status'='sent','delivered replay cannot resend');
begin;
select public.voiceup_reserve_auth_delivery(repeat('d',64),repeat('e',64));
rollback;
select pg_temp.assert_true(not exists(select 1 from public.voiceup_auth_email_deliveries where delivery_key=repeat('d',64)),'reservation transaction rollback');
