-- Forward hardening migration for invitation role acceptance (preserves 20261224090000 SHA-256).
-- Ensures an installation-scoped commercial invitation can only grant 'installation-admin'
-- when its persisted role_key explicitly matches 'installation-admin' (fails closed otherwise).

CREATE OR REPLACE FUNCTION public.voiceup_engine_saas_accept_invitation(p_invitation_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, engine
AS $$
declare v engine.commercial_invitation; v_account uuid;
begin
  if auth.uid() is null then perform engine.fail('401', 'authentication_required'); end if;
  select * into v from engine.commercial_invitation
    where invitation_id = p_invitation_id and status = 'pending' and email = engine.my_verified_email()
    for update;
  if not found then perform engine.fail('404', 'invitation_not_found'); end if;
  v_account := engine.actor_account(auth.uid());
  if v_account is null then perform engine.fail('422', 'actor_account_required'); end if;
  if v.installation_id is not null then
    if v.role_key is distinct from 'installation-admin' then
      perform engine.fail('403', 'invitation_role_invalid');
    end if;
    insert into engine.membership (installation_id, account_id, role_key, granted_by)
      values (v.installation_id, v_account, 'installation-admin', v.invited_by)
      on conflict (installation_id, account_id, role_key, scope_path)
      do update set status = 'active', updated_at = now();
  else
    insert into engine.saas_member (business_id, account_id, role_key, granted_by)
      values (v.business_id, v_account, v.role_key, v.invited_by)
      on conflict (business_id, account_id)
      do update set role_key = excluded.role_key, status = 'active', granted_by = excluded.granted_by, updated_at = now()
      where engine.saas_member.role_key <> 'owner';
  end if;
  update engine.commercial_invitation
    set status = 'accepted', accepted_by = auth.uid(), accepted_at = now()
    where invitation_id = p_invitation_id;
  perform engine.log_commerce(v.business_id, v.installation_id, null, 'invitation.accepted', jsonb_build_object('role', v.role_key));
  return jsonb_build_object('role', v.role_key, 'installationId', v.installation_id, 'slug', (select slug from engine.installation where installation_id = v.installation_id));
end $$;

REVOKE ALL ON FUNCTION public.voiceup_engine_saas_accept_invitation(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.voiceup_engine_saas_accept_invitation(uuid) TO authenticated, service_role;
