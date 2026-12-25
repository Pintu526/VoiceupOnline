-- Forward fix for IR-01 (part 2):
-- Direct browser RPC calls to PostgREST /rest/v1/rpc/voiceup_campaign_studio_editor_{save,publish,preview}
-- experienced >35s hangs (status: 0 / HTTP 504) when PostgreSQL raised SQLSTATE 40001
-- (serialization_failure), even though the RPC itself failed in ~126ms.
-- PostgREST treats PT409 as an immediate, non-retryable HTTP 409 Conflict while
-- preserving the exact error message ('campaign_studio_stale' / 'campaign_studio_projection_conflict').

DO $ir01_pt409$
DECLARE
  v_fn text;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public.voiceup_campaign_studio_editor_save(text,text,uuid,text,jsonb,uuid)',
    'public.voiceup_campaign_studio_editor_publish(text,text,uuid,text)',
    'public.voiceup_campaign_studio_editor_preview(text,text,uuid,text)'
  ] LOOP
    v_def := pg_get_functiondef(v_fn::regprocedure);
    v_def := replace(v_def, 'errcode = ''40001''', 'errcode = ''PT409''');
    v_def := replace(v_def, 'errcode=''40001''', 'errcode=''PT409''');
    EXECUTE v_def;
  END LOOP;
END;
$ir01_pt409$;
