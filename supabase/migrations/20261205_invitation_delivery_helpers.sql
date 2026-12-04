-- REVIEW ONLY. Do not run automatically. Existing invitation RPCs are prerequisites.
-- No changes to the existing acceptance functions, membership policies or scene save.
begin;

-- Only the Edge Function's separate service-role client may perform exact lookup.
create function public.forma_verified_account_exists(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from auth.users u
  where lower(btrim(u.email))=lower(btrim(p_email)) and u.email_confirmed_at is not null
   and exists(select 1 from public.profiles p where p.id=u.id));
$$;
revoke all on function public.forma_verified_account_exists(text) from public,anon,authenticated;
grant execute on function public.forma_verified_account_exists(text) to service_role;

-- Attempts include failed sends, so repeated delivery errors cannot bypass limits.
-- Reuse the private schema supplied by scene_commit_hardening.
create table forma_private.invitation_send_attempts (
 id bigint generated always as identity primary key,
 actor_id uuid not null references public.profiles(id) on delete cascade,
 project_id uuid not null references public.projects(id) on delete cascade,
 invitee_email text not null,
 attempted_at timestamptz not null default clock_timestamp()
);
create index invitation_send_attempts_actor_time_idx
 on forma_private.invitation_send_attempts(actor_id,attempted_at);
create index invitation_send_attempts_target_time_idx
 on forma_private.invitation_send_attempts(project_id,invitee_email,attempted_at);
alter table forma_private.invitation_send_attempts enable row level security;
revoke all on forma_private.invitation_send_attempts from public,anon,authenticated;

create function public.reserve_project_invitation_send(p_project_id uuid,p_invitee_email text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); email text:=lower(btrim(p_invitee_email));
begin
 if actor is null or not public.owns_project(p_project_id) then
  raise exception 'Project owner required' using errcode='42501';
 end if;
 if email is null or length(email)>255 or email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then
  raise exception 'Invalid email' using errcode='22023';
 end if;
 -- Serialize all sends for this owner, including sends to different projects.
 perform 1 from public.profiles where id=actor for update;
 if (select count(*) from forma_private.invitation_send_attempts
     where actor_id=actor and attempted_at>clock_timestamp()-interval '1 hour')>=10 or
    (select count(*) from forma_private.invitation_send_attempts
     where project_id=p_project_id and invitee_email=email
       and attempted_at>clock_timestamp()-interval '1 hour')>=3 then
  return false;
 end if;
 insert into forma_private.invitation_send_attempts(actor_id,project_id,invitee_email)
 values(actor,p_project_id,email);
 return true;
end;
$$;
revoke all on function public.reserve_project_invitation_send(uuid,text) from public,anon;
grant execute on function public.reserve_project_invitation_send(uuid,text) to authenticated;
notify pgrst, 'reload schema';
commit;
