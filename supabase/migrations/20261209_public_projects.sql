-- REVIEW ONLY. Never run schema.sql again. Requires the existing hardened scene
-- commit RPC (including CADSolid support) and existing collaboration foundation.
begin;
alter table public.projects add column visibility text not null default 'private'
 check (visibility in ('private','public'));
alter table public.profiles add column bio text not null default '' check (length(bio)<=1000);
grant update(bio) on public.profiles to authenticated;
-- Keep directory reads to safe fields. Self-only account/avatar metadata is
-- returned by an authenticated RPC, not a public SELECT * or directory search.
revoke select on public.profiles from public,anon,authenticated;
revoke select(avatar_path,created_at,updated_at) on public.profiles from public,anon,authenticated;
grant select(id,username,full_name,bio) on public.profiles to anon,authenticated;
create function public.get_my_forma_profile()
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',id,'username',username,'full_name',full_name,'bio',bio,
  'avatar_path',avatar_path,'created_at',created_at)
 from public.profiles where auth.uid() is not null and id=auth.uid();
$$;
revoke all on function public.get_my_forma_profile() from public,anon;
grant execute on function public.get_my_forma_profile() to authenticated;
create index projects_public_updated_idx on public.projects(updated_at desc,id) where visibility='public';
create index projects_public_owner_idx on public.projects(owner_id) where visibility='public';

create function public.is_public_project(p_id uuid,p_path text default null,p_revision bigint default null)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.projects p where p.id=p_id
  and p.visibility='public' and (p_path is null or p.scene_path=p_path)
  and (p_revision is null or p.scene_revision=p_revision));
$$;
revoke all on function public.is_public_project(uuid,text,bigint) from public,anon;
grant execute on function public.is_public_project(uuid,text,bigint) to authenticated;
create policy projects_public_read on public.projects for select to authenticated
 using(public.is_public_project(id));
create policy projects_private_start on public.projects as restrictive for insert to authenticated
 with check(visibility='private');
-- No visibility UPDATE grant. The owner-only RPC is the sole browser boundary.
create function public.set_project_visibility(p_project_id uuid,p_visibility text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare p public.projects;
begin
 select * into p from public.projects where id=p_project_id for update;
 if auth.uid() is null or not found or p.owner_id<>auth.uid() then
  raise exception 'Project owner required' using errcode='42501'; end if;
 if p_visibility is null or p_visibility not in ('private','public') then
  raise exception 'Invalid visibility' using errcode='22023'; end if;
 if p_visibility='public' and ((p.scene_path is not null and
   (position(p.id::text||'/' in p.scene_path)<>1 or position('..' in p.scene_path)>0)) or
   (p.thumbnail_path is not null and (position(p.id::text||'/' in p.thumbnail_path)<>1 or position('..' in p.thumbnail_path)>0))) then
  raise exception 'Invalid legacy project storage path. Save a fresh scene before publishing.' using errcode='22023'; end if;
 update public.projects set visibility=p_visibility where id=p.id returning * into p;
 return to_jsonb(p);
end; $$;
revoke all on function public.set_project_visibility(uuid,text) from public,anon;
grant execute on function public.set_project_visibility(uuid,text) to authenticated;

-- Keep collaboration helpers unchanged: public access must NOT reveal members,
-- invitations, conversations, comments, measurements, reports or old versions.
create policy objects_public_current_read on public.scene_objects for select to authenticated
 using(geometry_path is not null and properties->'present_in_scene'='true'::jsonb and
  public.is_public_project(project_id,geometry_path,case when coalesce(properties->>'scene_revision','') ~ '^[0-9]{1,16}$' then (properties->>'scene_revision')::bigint else -1 end));
create policy commits_public_current_read on public.scene_commits for select to authenticated
 using(public.is_public_project(project_id,scene_path,scene_revision));
create function public.is_public_project_file(p_name text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and exists(select 1 from public.projects p
  where p.visibility='public' and position(p.id::text||'/' in p_name)=1
   and position('..' in p_name)=0 and (p.scene_path=p_name or p.thumbnail_path=p_name));
$$;
revoke all on function public.is_public_project_file(text) from public,anon;
grant execute on function public.is_public_project_file(text) to authenticated;
create policy forma_projects_public_current_read on storage.objects for select to authenticated
 using(bucket_id='forma-projects' and public.is_public_project_file(name));

-- Membership-only workspace listing, despite public project SELECT access.
-- Explicit JSON avoids relying on PostgREST relationship inference through views.
create view public.my_projects with(security_invoker=true) as
 select p.*, (select coalesce(jsonb_agg(jsonb_build_object('user_id',m.user_id,'role',m.role)),'[]'::jsonb)
 from public.project_members m where m.project_id=p.id) as project_members
 from public.projects p where public.can_read_project(p.id);
revoke all on public.my_projects from public,anon,authenticated;
grant select on public.my_projects to authenticated;

create function public.search_public_projects(p_search text default '',p_limit integer default 24,p_offset integer default 0,p_owner uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(result)),'[]'::jsonb) from (
  select p.id,p.name,p.description,p.owner_id,p.visibility,p.scene_revision,p.scene_path,
   p.thumbnail_path,p.scene_metadata->>'category' as category,p.updated_at,
   owner.username as owner_username,owner.full_name as owner_name
  from public.projects p join public.profiles owner on owner.id=p.owner_id
  where auth.uid() is not null and p.visibility='public' and (p_owner is null or p.owner_id=p_owner)
   and position(lower(left(coalesce(p_search,''),150)) in lower(p.name))>0
  order by p.updated_at desc,p.id limit least(greatest(coalesce(p_limit,24),1),25)
  offset least(greatest(coalesce(p_offset,0),0),10000)
 ) result;
$$;
create function public.search_public_people(p_search text default '',p_limit integer default 24,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(result)),'[]'::jsonb) from (
  select p.id,p.username,p.full_name,p.bio from public.profiles p
  where auth.uid() is not null and p.username is not null and
   (position(lower(left(coalesce(p_search,''),150)) in lower(p.username))>0
    or position(lower(left(coalesce(p_search,''),150)) in lower(coalesce(p.full_name,'')))>0)
  order by p.username,p.id limit least(greatest(coalesce(p_limit,24),1),25)
  offset least(greatest(coalesce(p_offset,0),0),10000)
 ) result;
$$;
create function public.get_public_profile(p_username text)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',p.id,'username',p.username,'full_name',p.full_name,'bio',p.bio,
  'public_project_count',(select count(*) from public.projects pr where pr.owner_id=p.id and pr.visibility='public'))
 from public.profiles p where auth.uid() is not null and p.username=p_username;
$$;
create function public.get_public_project(p_project_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',p.id,'name',p.name,'description',p.description,'owner_id',p.owner_id,
  'owner_username',o.username,'owner_name',o.full_name,'scene_path',p.scene_path,
  'thumbnail_path',p.thumbnail_path,'scene_revision',p.scene_revision,'visibility',p.visibility,
  'category',p.scene_metadata->>'category','updated_at',p.updated_at)
 from public.projects p join public.profiles o on o.id=p.owner_id
 where auth.uid() is not null and p.id=p_project_id and p.visibility='public';
$$;
revoke all on function public.search_public_projects(text,integer,integer,uuid),public.search_public_people(text,integer,integer),
 public.get_public_profile(text),public.get_public_project(uuid) from public,anon;
grant execute on function public.search_public_projects(text,integer,integer,uuid),public.search_public_people(text,integer,integer),
 public.get_public_profile(text),public.get_public_project(uuid) to authenticated;

-- Edge uploads fresh independent files first using its private administrative
-- Storage client. This transaction creates only a new private project and commit.
create function public.commit_public_project_copy(p_source_id uuid,p_source_revision bigint,
 p_source_path text,p_destination_id uuid,p_scene_path text,p_objects jsonb,p_thumbnail_path text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source public.projects; new_name text; result jsonb;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 select * into source from public.projects where id=p_source_id for share;
 if not found or source.visibility<>'public' or source.scene_path is null or
    source.scene_path is distinct from p_source_path or source.scene_revision is distinct from p_source_revision then
  raise exception 'Source is no longer public or changed. Reload before duplicating.' using errcode='42501'; end if;
 if p_destination_id is null or p_destination_id=p_source_id then raise exception 'Invalid destination'; end if;
 new_name:=left(source.name,143)||' (copy)';
 insert into public.projects(id,owner_id,name,description,visibility,scene_metadata)
 values(p_destination_id,auth.uid(),new_name,source.description,'private',
  case when source.scene_metadata ? 'category' then jsonb_build_object('category',source.scene_metadata->'category') else '{}'::jsonb end);
 result:=public.commit_forma_scene(p_destination_id,0,p_scene_path,
  jsonb_build_object('format','forma3d-scene','format_version',1,'object_count',jsonb_array_length(p_objects)),p_objects,p_thumbnail_path);
 return result;
end; $$;
revoke all on function public.commit_public_project_copy(uuid,bigint,text,uuid,text,jsonb,text) from public,anon;
grant execute on function public.commit_public_project_copy(uuid,bigint,text,uuid,text,jsonb,text) to authenticated;
notify pgrst,'reload schema';
commit;
