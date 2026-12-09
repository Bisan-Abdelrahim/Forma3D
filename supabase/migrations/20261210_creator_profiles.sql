-- REVIEW ONLY. Requires 20261209_public_projects.sql and existing avatar privacy
-- hardening. No existing avatar is published or copied. Apply manually once.
begin;
create table public.user_follows (
 follower_id uuid not null references public.profiles(id) on delete cascade,
 following_id uuid not null references public.profiles(id) on delete cascade,
 created_at timestamptz not null default now(),
 primary key(follower_id,following_id),
 constraint user_follows_no_self check(follower_id<>following_id)
);
create index user_follows_following_idx on public.user_follows(following_id,created_at desc,follower_id);
create index user_follows_follower_date_idx on public.user_follows(follower_id,created_at desc,following_id);
alter table public.user_follows enable row level security;
revoke all on public.user_follows from public,anon,authenticated;
grant select,insert,delete on public.user_follows to authenticated;
create policy follows_read on public.user_follows for select to authenticated using(auth.uid() is not null);
create policy follows_create on public.user_follows for insert to authenticated with check(follower_id=auth.uid());
create policy follows_remove on public.user_follows for delete to authenticated using(follower_id=auth.uid());

-- A separate private bucket isolates explicitly published profile pictures from
-- forma-assets, including legacy private avatars and arbitrary asset references.
alter table public.profiles add column public_avatar_path text;
create unique index profiles_public_avatar_path_idx on public.profiles(public_avatar_path) where public_avatar_path is not null;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 values('forma-avatars','forma-avatars',false,2097152,array['image/jpeg','image/png','image/webp']);
create function public.is_published_forma_avatar(p_path text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.profiles p where p.public_avatar_path=p_path);
$$;
revoke all on function public.is_published_forma_avatar(text) from public,anon;
grant execute on function public.is_published_forma_avatar(text) to authenticated;
create policy creator_avatar_read on storage.objects for select to authenticated
 using(bucket_id='forma-avatars' and (public.forma_path_uuid(name)=auth.uid() or public.is_published_forma_avatar(name)));
create policy creator_avatar_upload on storage.objects for insert to authenticated
 with check(bucket_id='forma-avatars' and public.forma_path_uuid(name)=auth.uid()
 and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(jpg|png|webp)$');
-- No UPDATE policy: UUID filenames are immutable, replacement creates a new file.
create policy creator_avatar_remove on storage.objects for delete to authenticated
 using(bucket_id='forma-avatars' and public.forma_path_uuid(name)=auth.uid() and not public.is_published_forma_avatar(name));
create function public.set_profile_avatar(p_path text,p_expected_user uuid default auth.uid())
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or p_expected_user is distinct from auth.uid() then raise exception 'Authentication required or account changed' using errcode='42501'; end if;
 if p_path is not null then
  if p_path !~ ('^'||auth.uid()::text||'/[0-9a-f-]{36}\.(jpg|png|webp)$') then
   raise exception 'Invalid avatar path' using errcode='22023'; end if;
  perform 1 from storage.objects o join storage.buckets b on b.id=o.bucket_id
   where o.bucket_id='forma-avatars' and o.name=p_path and b.public=false
    and o.metadata->>'mimetype' in ('image/jpeg','image/png','image/webp')
    and (o.metadata->>'size') ~ '^[0-9]{1,7}$'
    and (o.metadata->>'size')::bigint between 1 and 2097152 for share of o;
  if not found then raise exception 'Avatar upload is unavailable' using errcode='22023'; end if;
 end if;
 update public.profiles set public_avatar_path=p_path,
  avatar_path=case when p_path is null then null else avatar_path end where id=auth.uid();
 if not found then raise exception 'Profile unavailable'; end if;
end; $$;
revoke all on function public.set_profile_avatar(text,uuid) from public,anon;
grant execute on function public.set_profile_avatar(text,uuid) to authenticated;

create or replace function public.get_my_forma_profile()
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',id,'username',username,'full_name',full_name,'bio',bio,
 'avatar_path',avatar_path,'public_avatar_path',public_avatar_path,'created_at',created_at)
 from public.profiles where auth.uid() is not null and id=auth.uid();
$$;
create function public.get_creator_profile(p_id uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',p.id,'username',p.username,'full_name',p.full_name,'bio',p.bio,
 'public_avatar_path',p.public_avatar_path,
 'public_project_count',(select count(*) from public.projects pr where pr.owner_id=p.id and pr.visibility='public'),
 'followers_count',(select count(*) from public.user_follows f where f.following_id=p.id),
 'following_count',(select count(*) from public.user_follows f where f.follower_id=p.id),
 'is_following',exists(select 1 from public.user_follows f where f.follower_id=auth.uid() and f.following_id=p.id))
 from public.profiles p where auth.uid() is not null and p.id=coalesce(p_id,auth.uid());
$$;
create or replace function public.get_public_profile(p_username text)
returns jsonb language sql stable security definer set search_path='' as $$
 select public.get_creator_profile(p.id) from public.profiles p
 where auth.uid() is not null and p.username=p_username;
$$;
create or replace function public.search_public_people(p_search text default '',p_limit integer default 24,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) from (
 select p.id,p.username,p.full_name,p.bio,p.public_avatar_path from public.profiles p
 where auth.uid() is not null and p.username is not null and length(btrim(coalesce(p_search,'')))>0
 and (position(lower(left(btrim(p_search),150)) in lower(p.username))>0
 or position(lower(left(btrim(p_search),150)) in lower(coalesce(p.full_name,'')))>0)
 order by p.username,p.id limit least(greatest(coalesce(p_limit,25),1),25)
 offset least(greatest(coalesce(p_offset,0),0),10000)) r;
$$;
create function public.get_creator_connections(p_id uuid,p_kind text,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) from (
 select p.id,p.username,p.full_name,p.public_avatar_path from public.user_follows f
 join public.profiles p on p.id=case when p_kind='followers' then f.follower_id else f.following_id end
 where auth.uid() is not null and p_kind in ('followers','following')
 and case when p_kind='followers' then f.following_id=p_id else f.follower_id=p_id end
 order by f.created_at desc,p.id limit 25 offset least(greatest(coalesce(p_offset,0),0),10000)) r;
$$;
create function public.get_creator_feed(p_following boolean default false,p_offset integer default 0,p_search text default '')
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) from (
 select p.id,p.name,p.description,p.owner_id,p.visibility,p.thumbnail_path,p.updated_at,
 p.scene_metadata->>'category' as category,o.username as owner_username,o.full_name as owner_name
 from public.projects p join public.profiles o on o.id=p.owner_id
 where auth.uid() is not null and p.visibility='public'
 and position(lower(left(btrim(coalesce(p_search,'')),150)) in lower(p.name))>0
 and (not coalesce(p_following,false) or exists(select 1 from public.user_follows f where f.follower_id=auth.uid() and f.following_id=p.owner_id))
 order by p.updated_at desc,p.id limit 25 offset least(greatest(coalesce(p_offset,0),0),10000)) r;
$$;
create function public.get_suggested_creators()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) from (
 select o.id,o.username,o.full_name,o.public_avatar_path,count(*) as public_project_count
 from public.projects p join public.profiles o on o.id=p.owner_id
 where auth.uid() is not null and p.visibility='public' and o.id<>auth.uid() and o.username is not null
 and not exists(select 1 from public.user_follows f where f.follower_id=auth.uid() and f.following_id=o.id)
 group by o.id order by max(p.updated_at) desc,o.id limit 5) r;
$$;
create function public.get_my_private_projects(p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(r)),'[]'::jsonb) from (
 select p.id,p.name,p.description,p.owner_id,p.visibility,p.thumbnail_path,p.updated_at,
 p.scene_metadata->>'category' as category from public.projects p
 where auth.uid() is not null and p.owner_id=auth.uid() and p.visibility='private'
 order by p.updated_at desc,p.id limit 25 offset least(greatest(coalesce(p_offset,0),0),10000)) r;
$$;
revoke all on function public.get_creator_profile(uuid),public.get_creator_connections(uuid,text,integer),
 public.get_creator_feed(boolean,integer,text),public.get_suggested_creators(),public.get_my_private_projects(integer) from public,anon;
grant execute on function public.get_creator_profile(uuid),public.get_creator_connections(uuid,text,integer),
 public.get_creator_feed(boolean,integer,text),public.get_suggested_creators(),public.get_my_private_projects(integer) to authenticated;
notify pgrst,'reload schema';
commit;
