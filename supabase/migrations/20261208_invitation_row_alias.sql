-- REVIEW ONLY. Records the alias correction already applied manually on live.
-- No table, column, policy, grant or RPC signature changes. Do not rerun schema.sql.
begin;
create or replace function public.get_project_collaborator_invitations(p_project_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
 if auth.uid() is null or not public.owns_project(p_project_id) then
  raise exception 'Project owner required' using errcode='42501'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(invitation_row)),'[]'::jsonb) from (
  select i.id,i.invitee_email,i.role,i.status,i.created_at,i.expires_at,
   (select p.username from auth.users u join public.profiles p on p.id=u.id
    where lower(btrim(u.email))=lower(btrim(i.invitee_email)) and u.email_confirmed_at is not null
    order by p.id limit 1) as recipient_username
  from public.project_invitations i where i.project_id=p_project_id
  order by i.created_at desc limit 100
 ) invitation_row);
end; $$;
-- CREATE OR REPLACE preserves the existing owner and EXECUTE grants.
notify pgrst, 'reload schema';
commit;
