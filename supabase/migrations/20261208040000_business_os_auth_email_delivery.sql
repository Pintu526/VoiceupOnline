begin;

-- Deliberately NO auth.users FK or locks: GoTrue invokes HTTP hooks while its
-- user transaction can be open. A nested dependency on that row can deadlock.
-- No code, token hash, recipient address, message body or credential is stored.
create table public.voiceup_auth_email_deliveries (
  delivery_key text primary key check (delivery_key ~ '^[a-f0-9]{64}$'),
  payload_digest text not null check (payload_digest ~ '^[a-f0-9]{64}$'),
  sent boolean not null default false,
  lease_id uuid,
  leased_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check ((lease_id is null) = (leased_at is null))
);
alter table public.voiceup_auth_email_deliveries enable row level security;
revoke all on public.voiceup_auth_email_deliveries from public, anon, authenticated, service_role;

create function public.voiceup_reserve_auth_delivery(p_key text, p_digest text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare v_row public.voiceup_auth_email_deliveries%rowtype; v_lease uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' or p_key !~ '^[a-f0-9]{64}$' or p_digest !~ '^[a-f0-9]{64}$'
     or p_key is null or p_digest is null then raise exception using errcode='42501', message='voiceup:auth_delivery_denied'; end if;
  insert into public.voiceup_auth_email_deliveries(delivery_key,payload_digest) values(p_key,p_digest) on conflict do nothing;
  select * into strict v_row from public.voiceup_auth_email_deliveries where delivery_key=p_key for update;
  if v_row.payload_digest <> p_digest then raise exception using errcode='42501', message='voiceup:auth_delivery_denied'; end if;
  if v_row.sent then return '{"status":"sent"}'::jsonb; end if;
  if v_row.leased_at > clock_timestamp()-interval '20 seconds' then return '{"status":"busy"}'::jsonb; end if;
  v_lease := gen_random_uuid();
  update public.voiceup_auth_email_deliveries set lease_id=v_lease, leased_at=clock_timestamp() where delivery_key=p_key;
  return jsonb_build_object('status','reserved','lease',v_lease);
end;
$$;
create function public.voiceup_finish_auth_delivery(p_key text, p_lease uuid, p_sent boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' or p_sent is null then raise exception using errcode='42501', message='voiceup:auth_delivery_denied'; end if;
  update public.voiceup_auth_email_deliveries set sent=p_sent,lease_id=null,leased_at=null
  where delivery_key=p_key and lease_id=p_lease and not sent;
  return found;
end;
$$;
revoke all on function public.voiceup_reserve_auth_delivery(text,text), public.voiceup_finish_auth_delivery(text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.voiceup_reserve_auth_delivery(text,text), public.voiceup_finish_auth_delivery(text,uuid,boolean) to service_role;
notify pgrst, 'reload schema';
commit;
