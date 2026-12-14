-- Return only the scope fields needed by the existing authorized Studio editor.
begin;

create or replace function public.voiceup_cp2_configuration_context(p_workspace_id text,p_campaign_id text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare w jsonb; c jsonb;
begin
  if public.voiceup_cp2_campaign_role(p_workspace_id,p_campaign_id) is null then
    raise exception using errcode='42501',message='campaign_studio_forbidden';
  end if;
  select data into strict w from public.voiceup_workspaces where id=p_workspace_id;
  select value into strict c from jsonb_array_elements(w->'campaigns') where value->>'id'=p_campaign_id;
  return jsonb_build_object('slug',c->>'slug','organizationName',w#>>'{organization,name}',
    'authorities',coalesce((select jsonb_agg(jsonb_build_object(
      'id',a->>'id','name',a->>'name','level',a->>'level','category',a->>'category',
      'state',a->>'state','district',a->>'district','block',a->>'block','panchayat',a->>'panchayat',
      'jurisdictionLocationReference',case when jsonb_typeof(a->'jurisdictionLocationReference')='object'
        then jsonb_build_object(
          'verificationState',a#>>'{jurisdictionLocationReference,verificationState}',
          'authority',a#>>'{jurisdictionLocationReference,authority}',
          'sourceDataset',a#>>'{jurisdictionLocationReference,sourceDataset}',
          'datasetVersion',a#>>'{jurisdictionLocationReference,datasetVersion}',
          'canonicalNodeId',a#>>'{jurisdictionLocationReference,canonicalNodeId}'
        ) end
    )) from jsonb_array_elements(coalesce(w->'authorities','[]'::jsonb)) a),'[]'::jsonb));
end;
$$;
commit;
