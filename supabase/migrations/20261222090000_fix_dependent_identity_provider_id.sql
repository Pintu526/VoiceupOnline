-- Forward fix for C1-DEF-04:
-- Real Supabase GoTrue sets auth.identities.provider_id = auth.users.id::text for provider='email'
-- (with identity_data->>'email' = internal alias), rather than provider_id = email.
-- Preserve strict single-identity, email-only, alias-match, no-update, no-delete invariants.

CREATE OR REPLACE FUNCTION public.voiceup_guard_dependent_identity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
declare
  v_user uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  v_email text;
  v_dependent boolean;
  v_provider_id text;
  v_identity_email text;
begin
  select lower(btrim(u.email)),
         public.voiceup_is_internal_auth_email(u.email)
           and coalesce(u.raw_app_meta_data @> '{"voiceup_dependent_principal":true}'::jsonb, false)
    into v_email, v_dependent
    from auth.users u
   where u.id = v_user;

  if not coalesce(v_dependent, false) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_op = 'INSERT'
     and new.provider = 'email'
     and not exists (select 1 from auth.identities i where i.user_id = v_user) then
    v_provider_id := lower(btrim(coalesce(new.provider_id, '')));
    v_identity_email := lower(btrim(coalesce(new.identity_data->>'email', '')));
    if (v_provider_id = v_user::text and (v_identity_email = v_email))
       or (v_provider_id = v_email and (v_identity_email = '' or v_identity_email = v_email)) then
      return new;
    end if;
  end if;

  raise exception using errcode = '42501', message = 'voiceup:dependent_identity_link_denied';
end;
$function$;
