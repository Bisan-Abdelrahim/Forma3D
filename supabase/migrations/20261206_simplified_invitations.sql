-- REVIEW ONLY: apply after 20261205_invitation_delivery_helpers.sql and the
-- verified invitation foundation. No previous migration is changed.
begin;

-- Keep rate evidence after a project is deleted. A project UUID is audit data,
-- not a live FK here; deleting projects must neither reset quota nor be blocked.
alter table forma_private.invitation_send_attempts
 drop constraint invitation_send_attempts_project_id_fkey;
alter table forma_private.invitation_send_attempts
 add column kind text not null default 'send'
 check (kind in ('send','search','create'));

create or replace function public.reserve_project_invitation_send(p_project_id uuid,p_invitee_email text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); email text:=lower(btrim(p_invitee_email));
begin
 if actor is null or not public.owns_project(p_project_id) then
  raise exception 'Project owner required' using errcode='42501';
 end if;
 if email is null or length(email)>255 or email !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$' then
  raise exception 'Invalid email' using errcode='22023';
 end if;
 perform 1 from public.profiles where id=actor for update;
 if (select count(*) from forma_private.invitation_send_attempts where actor_id=actor
     and kind='send' and attempted_at>clock_timestamp()-interval '1 hour')>=10 or
    (select count(*) from forma_private.invitation_send_attempts where actor_id=actor
     and invitee_email=email and kind='send'
     and attempted_at>clock_timestamp()-interval '1 hour')>=3 then return false; end if;
 insert into forma_private.invitation_send_attempts(actor_id,project_id,invitee_email,kind)
 values(actor,p_project_id,email,'send');
 return true;
end; $$;

create function public.reserve_collaboration_search(p_project_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid();
begin
 if actor is null or not public.owns_project(p_project_id) then
  raise exception 'Project owner required' using errcode='42501'; end if;
 perform 1 from public.profiles where id=actor for update;
 if (select count(*) from forma_private.invitation_send_attempts where actor_id=actor
     and kind='search' and attempted_at>clock_timestamp()-interval '1 hour')>=60 then return false; end if;
 insert into forma_private.invitation_send_attempts(actor_id,project_id,invitee_email,kind)
 values(actor,p_project_id,'','search');
 return true;
end; $$;
revoke all on function public.reserve_collaboration_search(uuid) from public,anon;
grant execute on function public.reserve_collaboration_search(uuid) to authenticated;

-- Close the direct-RPC creation bypass as well as protecting email sending.
-- Same attempt table, separate budget; no delivery/notification infrastructure.
create function forma_private.limit_invitation_creation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid();
begin
 if actor is null or new.invited_by<>actor or not public.owns_project(new.project_id) then
  raise exception 'Project owner required' using errcode='42501'; end if;
 perform 1 from public.profiles where id=actor for update;
 if (select count(*) from forma_private.invitation_send_attempts where actor_id=actor
     and kind='create' and attempted_at>clock_timestamp()-interval '1 hour')>=10 then
  raise exception 'Invitation creation limit reached' using errcode='P0001'; end if;
 insert into forma_private.invitation_send_attempts(actor_id,project_id,invitee_email,kind)
 values(actor,new.project_id,lower(btrim(new.invitee_email)),'create');
 return new;
end; $$;
revoke all on function forma_private.limit_invitation_creation() from public,anon,authenticated;
create trigger limit_invitation_creation before insert on public.project_invitations
 for each row execute function forma_private.limit_invitation_creation();

-- Exact email or exact username (case-insensitive), never an account directory.
-- Email exists only in this server-only response; Edge strips it from search UI.
create function public.forma_invitation_account_lookup(p_query text default null,p_user_id uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(to_jsonb(found)), '[]'::jsonb) from (
  select p.id,p.username,p.full_name,u.email
  from public.profiles p join auth.users u on u.id=p.id
  where u.email_confirmed_at is not null and
   ((p_user_id is not null and p.id=p_user_id) or
    (p_user_id is null and length(btrim(p_query)) between 3 and 255 and
      (lower(btrim(u.email))=lower(btrim(p_query)) or lower(p.username)=lower(btrim(p_query)))))
  order by p.username nulls last,p.id limit 5
 ) found;
$$;
revoke all on function public.forma_invitation_account_lookup(text,uuid) from public,anon,authenticated;
grant execute on function public.forma_invitation_account_lookup(text,uuid) to service_role;

-- Existing decline RPC accepts an invitation UUID. Resolve it from a link only
-- for its verified recipient, without returning the stored hash or other emails.
create function public.get_project_invitation_for_token(p_token_hash text)
returns jsonb language sql stable security definer set search_path = '' as $$
 select coalesce((select jsonb_build_object('invitation_id',i.id,'project_id',i.project_id,
   'project_name',p.name,'role',i.role,'created_at',i.created_at,'expires_at',i.expires_at,
   'inviter_full_name',inviter.full_name,'inviter_username',inviter.username,'status','pending')
  from public.project_invitations i join public.projects p on p.id=i.project_id
  join auth.users u on u.id=auth.uid()
  left join public.profiles inviter on inviter.id=i.invited_by
  where p_token_hash ~ '^[0-9a-f]{64}$' and i.token_hash=p_token_hash
   and u.email_confirmed_at is not null
   and lower(btrim(u.email))=lower(btrim(i.invitee_email))
   and i.status='pending' and i.expires_at>now()),'null'::jsonb);
$$;
revoke all on function public.get_project_invitation_for_token(text) from public,anon;
grant execute on function public.get_project_invitation_for_token(text) to authenticated;

-- Owner-only status list; no hashes. Username enrichment needs trusted Auth
-- email matching and must not be reconstructed by browser auth.users queries.
create function public.get_project_collaborator_invitations(p_project_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null or not public.owns_project(p_project_id) then
  raise exception 'Project owner required' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(found)),'[]'::jsonb) from (
  select i.id,i.invitee_email,i.role,i.status,i.created_at,i.expires_at,
   (select p.username from auth.users u join public.profiles p on p.id=u.id
    where lower(btrim(u.email))=lower(btrim(i.invitee_email)) and u.email_confirmed_at is not null
    order by p.id limit 1) as recipient_username
  from public.project_invitations i where i.project_id=p_project_id
  order by i.created_at desc limit 100
 ) found);
end; $$;
revoke all on function public.get_project_collaborator_invitations(uuid) from public,anon;
grant execute on function public.get_project_collaborator_invitations(uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
