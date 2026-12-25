-- Campaign folders are workspace-scoped. The appeals namespace belongs to supporters.
create function public.voiceup_owns_active_appeal_object(object_name text, registered boolean)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null
    and object_name ~ '^appeals/[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9]{13}-[0-9a-f]{8}[.](pdf|txt)$'
    and split_part(object_name,'/',2) = auth.uid()::text
    and exists (
      select 1 from public.voiceup_individual_appeals p
      join public.voiceup_account_supporter_links l on l.link_id = p.ownership_link_id
      join public.voiceup_accounts a on a.account_id = l.account_id
      join auth.users u on u.id = a.auth_user_id
      where p.id::text = split_part(object_name,'/',3) and p.withdrawn_at is null
        and u.id = auth.uid() and u.deleted_at is null
        and a.status = 'active' and a.referrer_approval_status in ('approved','not_required')
        and (not registered or exists (
          select 1 from public.voiceup_individual_appeal_documents d
          where d.appeal_id = p.id and d.owner_user_id = u.id
            and d.storage_bucket = 'campaign-private' and d.storage_path = object_name
        ))
    )
$$;
revoke all on function public.voiceup_owns_active_appeal_object(text,boolean) from public, anon;
grant execute on function public.voiceup_owns_active_appeal_object(text,boolean) to authenticated;

create policy "Private appeal owner upload" on storage.objects for insert to authenticated
with check (bucket_id = 'campaign-private' and public.voiceup_owns_active_appeal_object(name,false));

create policy "Private appeal owner registered download" on storage.objects for select to authenticated
using (bucket_id = 'campaign-private' and public.voiceup_owns_active_appeal_object(name,true));
