-- Forward fix for C1-DEF-04 (part 2):
-- Real Supabase GoTrue v2 POST /auth/v1/admin/users with email_confirm=true
-- inserts auth.users with email_confirmed_at=NULL first, creates auth.identities,
-- then updates email_confirmed_at inside the same transaction.
-- Move the email_confirmed_at IS NOT NULL invariant to a DEFERRABLE INITIALLY
-- DEFERRED constraint trigger so commit-time security is preserved identically
-- without breaking GoTrue v2 multi-statement provisioning.

CREATE OR REPLACE FUNCTION public.voiceup_guard_uncertified_internal_principal()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
declare
  v_old_internal boolean := false;
  v_new_internal boolean;
  v_reservation uuid;
  v_account uuid;
  v_secret text;
begin
  if tg_op = 'UPDATE' then
    v_old_internal := public.voiceup_is_internal_auth_email(old.email)
      or coalesce(old.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false);
  end if;
  v_new_internal := public.voiceup_is_internal_auth_email(new.email)
    or coalesce(new.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)
    or coalesce(new.raw_app_meta_data @> '{"voiceup_internal_principal":true}'::jsonb, false);
  if not v_new_internal and not v_old_internal then return new; end if;
  if tg_op = 'UPDATE' then
    if not v_old_internal or new.email is distinct from old.email or nullif(btrim(coalesce(new.phone, '')), '') is not null
       or nullif(btrim(coalesce(new.email_change, '')), '') is not null
       or nullif(btrim(coalesce(new.phone_change, '')), '') is not null
       or new.encrypted_password is distinct from old.encrypted_password
       or new.raw_app_meta_data ->> 'voiceup_account_id' is distinct from old.raw_app_meta_data ->> 'voiceup_account_id'
       or new.raw_app_meta_data ->> 'voiceup_dependent_reservation_id' is distinct from old.raw_app_meta_data ->> 'voiceup_dependent_reservation_id'
       or new.raw_app_meta_data -> 'voiceup_dependent_principal' is distinct from 'true'::jsonb
       or new.raw_app_meta_data -> 'voiceup_internal_principal' is distinct from 'true'::jsonb then
      raise exception using errcode = '42501', message = 'voiceup:dependent_identity_change_denied';
    end if;
    return new;
  end if;
  begin
    v_reservation := (new.raw_app_meta_data ->> 'voiceup_dependent_reservation_id')::uuid;
    v_account := (new.raw_app_meta_data ->> 'voiceup_account_id')::uuid;
    v_secret := new.raw_app_meta_data ->> 'voiceup_dependent_reservation_secret';
  exception when others then
    raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied';
  end;
  if new.raw_app_meta_data -> 'voiceup_dependent_principal' is distinct from 'true'::jsonb
     or new.raw_app_meta_data -> 'voiceup_internal_principal' is distinct from 'true'::jsonb
     or nullif(btrim(coalesce(new.phone, '')), '') is not null
     or not exists (select 1 from public.voiceup_dependent_provisioning_reservations r
       where r.reservation_id = v_reservation and r.account_id = v_account and r.internal_email = lower(btrim(new.email))
         and r.secret_hash = encode(extensions.digest(v_secret, 'sha256'), 'hex') and r.expires_at > clock_timestamp()
         and r.consumed_at is null and r.cancelled_at is null and r.auth_user_id is null) then
    raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied';
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.voiceup_assert_dependent_email_confirmed()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
declare
  v_confirmed_at timestamptz;
  v_is_dependent boolean;
begin
  select u.email_confirmed_at,
         public.voiceup_is_internal_auth_email(u.email)
           or coalesce(u.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)
    into v_confirmed_at, v_is_dependent
    from auth.users u
   where u.id = new.id;

  if coalesce(v_is_dependent, false) and v_confirmed_at is null then
    raise exception using errcode = '42501', message = 'voiceup:dependent_provisioning_denied';
  end if;
  return null;
end;
$function$;

REVOKE ALL ON FUNCTION public.voiceup_assert_dependent_email_confirmed() FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS voiceup_assert_dependent_email_confirmed_trigger ON auth.users;
CREATE CONSTRAINT TRIGGER voiceup_assert_dependent_email_confirmed_trigger
  AFTER INSERT ON auth.users
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION public.voiceup_assert_dependent_email_confirmed();
