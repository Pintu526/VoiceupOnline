-- P0 corrective candidate.
-- REVIEW ONLY. DO NOT EXECUTE.
-- Requires reviewed P05 registry migration.

begin;

create or replace function public.voiceup_p0_universal_identity_guard_v1()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
    v_org text;
    v_campaign jsonb;
    v_identity public.voiceup_campaign_identity_registry%rowtype;
begin
    if TG_OP = 'DELETE' or TG_OP = 'TRUNCATE' then
        raise exception using message = 'p0_workspace_removal_forbidden';
    end if;

    v_org := new.data #>> '{organization,id}';

    if jsonb_typeof(new.data) is distinct from 'object'
       or jsonb_typeof(new.data->'campaigns') is distinct from 'array'
       or jsonb_typeof(new.data->'signers') is distinct from 'array'
       or nullif(btrim(v_org), '') is null
       or v_org is distinct from btrim(v_org)
       or nullif(btrim(new.id), '') is null
       or new.id is distinct from btrim(new.id)
    then
        raise exception using message = 'p0_workspace_identity_invalid';
    end if;

    if TG_OP = 'UPDATE' then
        if new.id is distinct from old.id
           or v_org is distinct from old.data #>> '{organization,id}'
        then
            raise exception using message = 'p0_workspace_identity_change_forbidden';
        end if;

        if exists (
            select 1
            from jsonb_array_elements(old.data->'campaigns') c
            where not exists (
                select 1
                from jsonb_array_elements(new.data->'campaigns') n
                where n->>'id' = c->>'id'
                  and lower(btrim(n->>'slug')) = lower(btrim(c->>'slug'))
            )
        ) then
            raise exception using message = 'p0_campaign_removal_forbidden';
        end if;

        if exists (
            select 1
            from jsonb_array_elements(old.data->'signers') s
            where not exists (
                select 1
                from jsonb_array_elements(new.data->'signers') n
                where n->>'id' = s->>'id'
                  and n->>'campaignId' = s->>'campaignId'
            )
        ) then
            raise exception using message = 'p0_supporter_removal_or_reassignment_forbidden';
        end if;

        -- Preserve existing non-empty supporter phone identity.
        -- Formatting-only changes remain permitted.
        if exists (
            select 1
            from jsonb_array_elements(old.data->'signers') s
            join jsonb_array_elements(new.data->'signers') n
              on n->>'id' = s->>'id'
             and n->>'campaignId' = s->>'campaignId'
            where regexp_replace(
                coalesce(s->>'phone', ''), '[^0-9]', '', 'g'
            ) <> ''
            and regexp_replace(
                coalesce(s->>'phone', ''), '[^0-9]', '', 'g'
            ) is distinct from regexp_replace(
                coalesce(n->>'phone', ''), '[^0-9]', '', 'g'
            )
        ) then
            raise exception using message =
                'p0_supporter_phone_replacement_forbidden';
        end if;
    end if;

    if exists (
        select 1
        from jsonb_array_elements(new.data->'campaigns') c
        where nullif(btrim(c->>'id'), '') is null
           or nullif(btrim(c->>'slug'), '') is null
           or c->>'id' is distinct from btrim(c->>'id')
           or c->>'slug' is distinct from btrim(c->>'slug')
           or (
               nullif(c->>'workspaceId', '') is not null
               and c->>'workspaceId' is distinct from new.id
           )
           or (
               nullif(c->>'organizationId', '') is not null
               and c->>'organizationId' is distinct from v_org
           )
    ) then
        raise exception using message = 'p0_campaign_identity_invalid';
    end if;

    if exists (
        select 1
        from jsonb_array_elements(new.data->'campaigns') c
        group by c->>'id'
        having count(*) > 1
    ) or exists (
        select 1
        from jsonb_array_elements(new.data->'campaigns') c
        group by lower(btrim(c->>'slug'))
        having count(*) > 1
    ) then
        raise exception using message = 'p0_duplicate_campaign_identity';
    end if;

    if exists (
        select 1
        from jsonb_array_elements(new.data->'signers') s
        where nullif(btrim(s->>'id'), '') is null
           or nullif(btrim(s->>'campaignId'), '') is null
           or not exists (
               select 1
               from jsonb_array_elements(new.data->'campaigns') c
               where c->>'id' = s->>'campaignId'
           )
           or (
               nullif(s->>'consentWorkspaceId', '') is not null
               and s->>'consentWorkspaceId' is distinct from new.id
           )
    ) then
        raise exception using message = 'p0_supporter_identity_invalid';
    end if;

    if exists (
        select 1
        from jsonb_array_elements(new.data->'signers') s
        group by btrim(s->>'id')
        having count(*) > 1
    ) then
        raise exception using message = 'p0_duplicate_supporter_identity';
    end if;

    for v_campaign in
        select value
        from jsonb_array_elements(new.data->'campaigns')
        order by value->>'id'
    loop
        insert into public.voiceup_campaign_identity_registry(
            campaign_id,
            normalized_slug,
            workspace_id,
            organization_id
        )
        values (
            v_campaign->>'id',
            lower(btrim(v_campaign->>'slug')),
            new.id,
            v_org
        )
        on conflict do nothing;

        select *
        into v_identity
        from public.voiceup_campaign_identity_registry
        where campaign_id = v_campaign->>'id'
        for update;

        if not found
           or v_identity.workspace_id is distinct from new.id
           or v_identity.organization_id is distinct from v_org
           or v_identity.normalized_slug is distinct from lower(btrim(v_campaign->>'slug'))
        then
            raise exception using message = 'p0_foreign_campaign_identity_forbidden';
        end if;
    end loop;

    return new;
end;
$$;

revoke all on function public.voiceup_p0_universal_identity_guard_v1()
from public, anon, authenticated, service_role;

create trigger voiceup_zz_p0_universal_identity_guard
after insert or update
on public.voiceup_workspaces
for each row
execute function public.voiceup_p0_universal_identity_guard_v1();

create trigger voiceup_p0_workspace_delete_guard
before delete
on public.voiceup_workspaces
for each row
execute function public.voiceup_p0_universal_identity_guard_v1();

create trigger voiceup_p0_workspace_truncate_guard
before truncate
on public.voiceup_workspaces
for each statement
execute function public.voiceup_p0_universal_identity_guard_v1();

-- Deliberately non-committing candidate.
rollback;