create function public.cp1_b_assert(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;
select public.cp1_b_assert(not has_function_privilege('anon','public.voiceup_resolve_account_password_login(uuid)','execute'), 'anonymous cannot resolve identifiers');
select public.cp1_b_assert(not has_function_privilege('authenticated','public.voiceup_admit_account_password_login(uuid)','execute'), 'authenticated cannot bypass limiter');
select public.cp1_b_assert(not has_table_privilege('service_role','public.voiceup_account_password_attempts','select'), 'ledger has RPC-only access');
select public.cp1_b_assert(public.voiceup_is_internal_auth_email('X@SUB.CP1-AUTH.INTERNAL.INVALID'), 'reserved subdomain case normalization');
select public.cp1_b_assert(not public.voiceup_is_internal_auth_email('x@cp1-auth.internal.invalid.example.invalid'), 'domain boundary is exact');
insert into auth.users(id,email,email_confirmed_at,encrypted_password) values
 ('10000000-0000-4000-8000-000000000001','owner@example.invalid',now(),'native-hash-unchanged'),
 ('10000000-0000-4000-8000-000000000002','unconfirmed@example.invalid',null,'other-native-hash');
insert into auth.users(id,phone,phone_confirmed_at,encrypted_password) values
 ('10000000-0000-4000-8000-000000000003','919876543210',now(),'phone-native-hash');
set request.jwt.claim.role='service_role';
select public.cp1_b_assert((public.voiceup_resolve_account_password_login((select account_id from public.voiceup_accounts where auth_user_id='10000000-0000-4000-8000-000000000001'))->>'authUserId')='10000000-0000-4000-8000-000000000001','existing Account ID resolves exact principal');
select public.cp1_b_assert(public.voiceup_resolve_account_password_login((select account_id from public.voiceup_accounts where auth_user_id='10000000-0000-4000-8000-000000000002')) is null,'unconfirmed account denied');
select public.cp1_b_assert((public.voiceup_resolve_account_password_login((select account_id from public.voiceup_accounts where auth_user_id='10000000-0000-4000-8000-000000000003'))->>'value')='919876543210','native phone representation is not recanonicalized');
select public.cp1_b_assert(public.voiceup_resolve_account_password_login('00000000-0000-4000-8000-000000000000') is null,'missing account resolves no contact');
update public.voiceup_accounts set status='suspended' where auth_user_id='10000000-0000-4000-8000-000000000001';
select public.cp1_b_assert(public.voiceup_resolve_account_password_login((select account_id from public.voiceup_accounts where auth_user_id='10000000-0000-4000-8000-000000000001')) is null,'suspended account denied');
update public.voiceup_accounts set status='active' where auth_user_id='10000000-0000-4000-8000-000000000001';
do $$ begin
  begin update public.voiceup_accounts set account_id=gen_random_uuid() where auth_user_id='10000000-0000-4000-8000-000000000001'; raise exception 'FAIL: account id reassigned';
  exception when check_violation then raise notice 'PASS: permanent Account ID cannot change'; end;
  begin update public.voiceup_accounts set auth_user_id='10000000-0000-4000-8000-000000000004' where auth_user_id='10000000-0000-4000-8000-000000000001'; raise exception 'FAIL: principal reassigned';
  exception when check_violation then raise notice 'PASS: permanent principal cannot transfer'; end;
  begin insert into auth.users(id,email,email_confirmed_at) values(gen_random_uuid(),'x@cp1-auth.internal.invalid',now()); raise exception 'FAIL: uncertified provisioning accepted';
  exception when insufficient_privilege then raise notice 'PASS: native internal signup disabled'; end;
  begin update auth.users set email_change='x@cp1-auth.internal.invalid' where id='10000000-0000-4000-8000-000000000001'; raise exception 'FAIL: internal email change accepted';
  exception when insufficient_privilege then raise notice 'PASS: native internal email-change bypass denied'; end;
  begin update auth.users set raw_app_meta_data='{"voiceup_dependent_principal":true}' where id='10000000-0000-4000-8000-000000000001'; raise exception 'FAIL: conversion accepted';
  exception when insufficient_privilege then raise notice 'PASS: existing account cannot convert to internal dependent'; end;
end $$;
-- The native Auth role must be able to perform ordinary writes without helper
-- grants. The trigger's fixed-path security definer owns its helper access.
create role cp1_native_auth;
grant usage on schema auth to cp1_native_auth;
grant select,insert,update on auth.users to cp1_native_auth;
set role cp1_native_auth;
update auth.users set email_change='next@example.invalid' where id='10000000-0000-4000-8000-000000000001';
reset role;
select public.cp1_b_assert((select encrypted_password='native-hash-unchanged' from auth.users where id='10000000-0000-4000-8000-000000000001'),'native password preserved');
do $$ declare n integer; begin
  for n in 1..30 loop perform public.cp1_b_assert(public.voiceup_admit_account_password_login('00000000-0000-4000-8000-000000000001'), 'admitted within limit'); end loop;
  perform public.cp1_b_assert(not public.voiceup_admit_account_password_login('00000000-0000-4000-8000-000000000001'), 'attempt 31 denied');
end $$;
begin;
select public.voiceup_admit_account_password_login('00000000-0000-4000-8000-000000000002');
rollback;
select public.cp1_b_assert(not exists(select 1 from public.voiceup_account_password_attempts where account_id='00000000-0000-4000-8000-000000000002'), 'limiter transaction rollback');
update public.voiceup_account_password_attempts set window_start=clock_timestamp()-interval '61 seconds';
select public.cp1_b_assert(public.voiceup_admit_account_password_login('00000000-0000-4000-8000-000000000001'), 'expired limit window recovers');
