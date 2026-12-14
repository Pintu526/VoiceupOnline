begin;
-- Receipt scope comes from the private canonical queue, never caller metadata.
create function public.voiceup_cp2_admit_receipt(p_receipt_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare receipt public.voiceup_participation_email_receipts%rowtype;
begin
 if coalesce(auth.role(),'')<>'service_role' then raise exception using errcode='42501',message='cp2_service_required'; end if;
 select * into receipt from public.voiceup_participation_email_receipts where id=p_receipt_id and status='processing';
 if not found then raise exception using errcode='42501',message='cp2_receipt_scope_invalid'; end if;
 return public.voiceup_cp2_admit_feature_internal(receipt.workspace_id,receipt.campaign_id,'communication_hub','resend','receipt:'||p_receipt_id::text,1);
end; $$;
do $$ declare definition text; marker text; begin
 definition:=pg_get_functiondef('public.voiceup_cp2_guard_online_lifecycle()'::regprocedure);
 marker:='message=''campaign_participation_unavailable''; end if;';
 if strpos(definition,marker)=0 then raise exception 'CP2 participation lifecycle contract changed'; end if;
 definition:=replace(definition,marker,marker||chr(10)||
  ' perform public.voiceup_cp2_admit_feature_internal(new.id,signer->>''campaignId'',''public_signing'',''canonical'',''signing:''||(signer->>''id''),1);');
 execute definition;
end; $$;
revoke all on function public.voiceup_cp2_admit_receipt(uuid) from public,anon,authenticated;
grant execute on function public.voiceup_cp2_admit_receipt(uuid) to service_role;
commit;
