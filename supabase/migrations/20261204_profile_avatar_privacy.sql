-- REVIEW ONLY. Apply manually after the existing schema/migrations. No schema reset.
-- forma-assets has a permissive public-asset SELECT policy. An assets row can
-- refer to an arbitrary file_path; that policy must NEVER make avatars public.
-- This restrictive policy wins even if a forged assets row marks an avatar public.
begin;
-- The original unqualified `name` in this subquery binds to assets.name, not
-- storage.objects.name. Qualify it and require the asset owner to own the path.
-- This restores the intended exact-file public-asset policy, never avatar files.
alter policy forma_assets_storage_public_read on storage.objects
 using (bucket_id='forma-assets' and split_part(storage.objects.name,'/',2)<>'avatars'
  and exists (select 1 from public.assets a
   where a.file_path=storage.objects.name
    and a.owner_id=public.forma_path_uuid(storage.objects.name)
    and a.visibility='public'));

create policy forma_avatars_private_read on storage.objects
 as restrictive for select to anon, authenticated
 using (bucket_id <> 'forma-assets' or split_part(name,'/',2) <> 'avatars'
  or public.forma_path_uuid(name)=(select auth.uid()));

-- Existing INSERT/UPDATE/DELETE policies still enforce the owner's UUID prefix.
-- New avatar uploads use immutable UUID filenames; replacing them is unnecessary.
create policy forma_avatars_append_only_update on storage.objects
 as restrictive for update to anon, authenticated
 using (bucket_id <> 'forma-assets' or split_part(name,'/',2) <> 'avatars')
 with check (bucket_id <> 'forma-assets' or split_part(name,'/',2) <> 'avatars');
commit;
