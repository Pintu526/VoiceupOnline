-- GauPoints P0: durable award work queue. Development migration; not deployed.
begin;

do $$ begin
  if to_regclass('public.voiceup_gp_campaign_configuration') is null
    or to_regclass('public.voiceup_supporter_accounts') is null
    or to_regprocedure('public.voiceup_gp_award_verified_signing(text,text,text,text)') is null
    or to_regprocedure('public.voiceup_gp_award_verified_referral(text,text,text,text)') is null then
    raise exception 'gaupoints:recovery_dependencies_missing';
  end if;
end $$;

create table public.voiceup_gp_award_queue (
  workspace_id text not null,
  campaign_id text not null,
  supporter_id text not null,
  signing_key text not null,
  signing_done boolean not null default false,
  referral_done boolean not null default false,
  attempts integer not null default 0,
  last_error text,
  updated_at timestamptz not null default now(),
  primary key (workspace_id,campaign_id,supporter_id,signing_key)
);
create index voiceup_gp_award_queue_pending_idx
  on public.voiceup_gp_award_queue(updated_at)
  where not signing_done or not referral_done;
alter table public.voiceup_gp_award_queue enable row level security;
revoke all on public.voiceup_gp_award_queue from public, anon, authenticated;
grant select, insert, update on public.voiceup_gp_award_queue to service_role;

-- Called by the service-role signing Edge Function. This only records work;
-- the existing award RPCs remain the sole accounting authorities.
create function public.voiceup_gp_enqueue_awards(
  p_workspace_id text, p_campaign_id text, p_supporter_id text, p_signing_key text
) returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception using errcode='42501', message='gaupoints:service_role_required';
  end if;
  if nullif(btrim(p_workspace_id),'') is null or nullif(btrim(p_campaign_id),'') is null
    or nullif(btrim(p_supporter_id),'') is null or nullif(btrim(p_signing_key),'') is null
    or length(p_signing_key)>256 then
    raise exception 'gaupoints:invalid_request';
  end if;
  -- Never trust the caller's claim that a signature exists.
  if not exists (
    select 1 from public.voiceup_workspaces w,
      lateral jsonb_array_elements(coalesce(w.data->'publicParticipationIdempotency','[]'::jsonb)) h
    where w.id=p_workspace_id and h->>'campaignId'=p_campaign_id
      and h->>'action'='submit_support' and h->>'key'=p_signing_key
      and h#>>'{result,signer,id}'=p_supporter_id
  ) then
    raise exception 'gaupoints:signing_evidence_missing';
  end if;
  insert into public.voiceup_gp_award_queue(workspace_id,campaign_id,supporter_id,signing_key)
  values(p_workspace_id,p_campaign_id,p_supporter_id,p_signing_key)
  on conflict do nothing;
  return jsonb_build_object('queued',true);
end $$;

-- A claim can occur long after signing, including the referrer's claim.
-- The trigger only reopens existing queue work; it never awards points.
create function public.voiceup_gp_reopen_awards_after_claim()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  update public.voiceup_gp_award_queue q
    set updated_at=now(),last_error=null
  where q.workspace_id=new.workspace_id and q.campaign_id=new.campaign_id
    and (not q.signing_done or not q.referral_done);
  return new;
end $$;
create trigger voiceup_gp_reopen_awards_after_claim
  after insert on public.voiceup_supporter_accounts
  for each row execute function public.voiceup_gp_reopen_awards_after_claim();

-- Service-role worker, designed for invocation from an authenticated server
-- job; SKIP LOCKED makes overlapping workers safe. Retry is idempotent.
create function public.voiceup_gp_process_award_queue(p_limit integer default 50)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  r record;
  v_signing boolean;
  v_referral boolean;
  v_error text;
  v_result jsonb;
  v_processed integer:=0;
  v_completed integer:=0;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception using errcode='42501', message='gaupoints:service_role_required';
  end if;
  if p_limit<1 or p_limit>100 then raise exception 'gaupoints:invalid_limit'; end if;
  for r in
    select * from public.voiceup_gp_award_queue
    where not signing_done or not referral_done
    order by updated_at asc
    limit p_limit for update skip locked
  loop
    v_processed:=v_processed+1;
    v_signing:=r.signing_done;
    v_referral:=r.referral_done;
    v_error:=null;
    if not v_signing then
      begin
        perform public.voiceup_gp_award_verified_signing(
          r.workspace_id,r.campaign_id,r.supporter_id,r.signing_key);
        v_signing:=true;
      exception when others then
        v_error:=left(sqlerrm,300);
      end;
    end if;
    if not v_referral then
      begin
        v_result := public.voiceup_gp_award_verified_referral(
          r.workspace_id,r.campaign_id,r.supporter_id,r.signing_key);
        -- A signer with no referral is a completed non-referral case.
        -- An existing ledger event is also terminal and idempotent.
        if coalesce(v_result->>'code','') in ('no_referral','already_awarded')
           or coalesce((v_result->>'applied')::boolean,false) then
          v_referral:=true;
        else
          v_error:=concat_ws('; ',v_error,'referral_result_unhandled');
        end if;
      exception when others then
        v_error:=concat_ws('; ',v_error,left(sqlerrm,300));
      end;
    end if;
    update public.voiceup_gp_award_queue
    set signing_done=v_signing,referral_done=v_referral,
        attempts=attempts+1,last_error=v_error,updated_at=now()
    where workspace_id=r.workspace_id and campaign_id=r.campaign_id
      and supporter_id=r.supporter_id and signing_key=r.signing_key;
    if v_signing and v_referral then v_completed:=v_completed+1; end if;
  end loop;
  return jsonb_build_object('processed',v_processed,'completed',v_completed);
end $$;

revoke all on function public.voiceup_gp_enqueue_awards(text,text,text,text) from public,anon,authenticated;
revoke all on function public.voiceup_gp_process_award_queue(integer) from public,anon,authenticated;
grant execute on function public.voiceup_gp_enqueue_awards(text,text,text,text) to service_role;
grant execute on function public.voiceup_gp_process_award_queue(integer) to service_role;
revoke all on function public.voiceup_gp_reopen_awards_after_claim() from public,anon,authenticated;
commit;
