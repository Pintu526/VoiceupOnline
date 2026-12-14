-- Close the country bypass for new Organise admissions, including pre-existing
-- snapshots and invitations used after this migration. Historical rows remain intact.
begin;

create function public.voiceup_organise_country_matches(p_country text, p_path text[])
returns boolean language sql immutable set search_path=pg_catalog as $$
  select coalesce(
    nullif(btrim(p_country), '') is not null
    and array_ndims(p_path) = 1
    and array_lower(p_path, 1) = 1
    and nullif(btrim(p_path[1]), '') is not null
    and (
      btrim(p_path[1]) = btrim(p_country)
      or (upper(btrim(p_country)) in ('INDIA', 'IN') and upper(btrim(p_path[1])) in ('INDIA', 'IN'))
    ), false
  )
$$;

create function public.voiceup_enforce_organise_campaign_country()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_country text; v_workspace jsonb;
begin
  select w.data into v_workspace from public.voiceup_workspaces w
    where w.id=new.workspace_id for share;
  v_country := (select c.value->>'country' from jsonb_array_elements(v_workspace->'campaigns') c
    where c.value->>'id'=new.campaign_id);
  if not public.voiceup_organise_country_matches(v_country,new.jurisdiction_path) then
    raise exception using errcode='22023', message='organise_jurisdiction_scope_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function public.voiceup_organise_country_matches(text,text[]),
  public.voiceup_enforce_organise_campaign_country() from public,anon,authenticated;

create trigger voiceup_enforce_organise_snapshot_country
  before insert on public.voiceup_role_eligibility_snapshots
  for each row execute function public.voiceup_enforce_organise_campaign_country();
create trigger voiceup_enforce_organise_application_country
  before insert on public.voiceup_role_applications
  for each row execute function public.voiceup_enforce_organise_campaign_country();
create trigger voiceup_enforce_organise_invitation_country
  before insert or update of status on public.voiceup_role_invitations
  for each row when (new.status in ('pending','accepted'))
  execute function public.voiceup_enforce_organise_campaign_country();
create trigger voiceup_enforce_organise_assignment_country
  before insert or update of status on public.voiceup_role_assignments
  for each row when (new.status='active' and new.role_id in ('volunteer','coordinator'))
  execute function public.voiceup_enforce_organise_campaign_country();

commit;
