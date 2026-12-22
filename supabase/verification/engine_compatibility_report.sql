-- READ-ONLY. DEVELOPMENT ONLY. SQL Editor compatible (single statement). Counts what ENG-IR-011 and ENG-IR-012 could affect.
-- Works with the foundation (20261219010000) alone. The error "relation engine.installation does not exist" means the Engine
-- was never deployed to this database, so nothing is affected.
with members as (
  select m.role_key, v.roles -> m.role_key as permissions
  from engine.installation i
  join engine.application_version v on v.application_id = i.application_id and v.version = i.active_version
  join engine.membership m on m.installation_id = i.installation_id and m.status = 'active' and m.role_key <> 'installation-admin'
)
select 'installations' as item, count(*) as total from engine.installation
union all select 'members with a non-administrator role', count(*) from members
union all select 'ENG-IR-012: members needing portal confirmation', count(*) from members
  where permissions ? 'engine.installation.read'
    and not exists (select 1 from jsonb_array_elements_text(permissions) a where a like 'engine.portal.%')
union all select 'ENG-IR-011: installations without a provisioning run', count(*) from engine.installation i
  where not exists (select 1 from engine.provisioning_run r where r.installation_id = i.installation_id and r.purpose = 'provision');
