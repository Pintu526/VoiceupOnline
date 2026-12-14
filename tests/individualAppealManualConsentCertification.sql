-- Isolated native acceptance after applying the prepared migration.
-- Supply synthetic psql variables: owner, stranger, campaign, supporter,
-- authority and recipient (JSON with name, position and department).
-- The fixture must have no active appeal and must have a verified signature,
-- a permanent link to owner, and the chosen authority in the published index.
\set ON_ERROR_STOP on
begin;
select set_config('voiceup.test_owner', :'owner', true),
       set_config('voiceup.test_stranger', :'stranger', true),
       set_config('voiceup.test_campaign', :'campaign', true),
       set_config('voiceup.test_supporter', :'supporter', true),
       set_config('voiceup.test_authority', :'authority', true),
       set_config('voiceup.test_recipient', :'recipient', true);
set local role authenticated;
do $$
declare
  owner_id uuid := current_setting('voiceup.test_owner')::uuid;
  stranger_id uuid := current_setting('voiceup.test_stranger')::uuid;
  campaign_id text := current_setting('voiceup.test_campaign');
  supporter_id text := current_setting('voiceup.test_supporter');
  request_id uuid := gen_random_uuid();
  review jsonb := jsonb_build_object(
    'recipientId', current_setting('voiceup.test_authority'),
    'recipient', current_setting('voiceup.test_recipient')::jsonb,
    'campaignTitle', 'Synthetic campaign', 'appeal', 'Synthetic reviewed letter',
    'locale', 'or', 'consentVersion', 'individual-letter-v1'
  );
  recorded jsonb;
  submitted jsonb;
  withdrawn jsonb;
begin
  if has_table_privilege('authenticated','public.voiceup_individual_appeals','SELECT,INSERT,UPDATE,DELETE')
     or has_function_privilege('anon','public.voiceup_manage_individual_appeal(uuid,text,text,text,uuid,uuid,jsonb)','EXECUTE') then
    raise exception 'Consent storage has direct client grants';
  end if;
  perform set_config('request.jwt.claim.sub',stranger_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',stranger_id,'role','authenticated')::text,true);
  begin
    perform public.voiceup_manage_individual_appeal(stranger_id,campaign_id,supporter_id,'list');
    raise exception 'Another principal read participation consent';
  exception when insufficient_privilege then null;
  end;

  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  begin
    perform public.voiceup_manage_individual_appeal(owner_id,campaign_id,supporter_id,'consent',null,
      gen_random_uuid(),jsonb_set(review,'{recipientId}','"unbound-authority"'::jsonb));
    raise exception 'Unbound recipient was accepted';
  exception when insufficient_privilege then null;
  end;
  recorded := public.voiceup_manage_individual_appeal(owner_id,campaign_id,supporter_id,'consent',null,request_id,review);
  if recorded is distinct from public.voiceup_manage_individual_appeal(owner_id,campaign_id,supporter_id,'consent',null,request_id,review)
     or recorded->>'consentedAt' is null or recorded->>'selfReportedSubmittedAt' is not null then
    raise exception 'Exact consent retry did not preserve original evidence';
  end if;
  if public.voiceup_manage_individual_appeal(owner_id,campaign_id,supporter_id,'list')->0 is distinct from recorded then
    raise exception 'Consent evidence could not be read back by its owner';
  end if;
  begin
    perform public.voiceup_manage_individual_appeal(owner_id,campaign_id,supporter_id,'consent',null,request_id,
      jsonb_set(review,'{appeal}','"Changed text"'::jsonb));
    raise exception 'Modified text reused an existing authorization';
  exception when invalid_parameter_value then null;
  end;
  submitted := public.voiceup_manage_individual_appeal(owner_id,campaign_id,supporter_id,'report_submission',(recorded->>'id')::uuid);
  withdrawn := public.voiceup_manage_individual_appeal(owner_id,campaign_id,supporter_id,'withdraw',(recorded->>'id')::uuid);
  if submitted->>'selfReportedSubmittedAt' is null or withdrawn->>'withdrawnAt' is null
     or withdrawn->>'selfReportedSubmittedAt' is distinct from submitted->>'selfReportedSubmittedAt' then
    raise exception 'Withdrawal did not preserve truthful submission history';
  end if;
end
$$;
rollback;
