-- REVIEW ONLY. Do not run automatically. Apply manually once in Supabase SQL Editor.
-- Enhances the auth.users -> public.profiles trigger for Google OAuth metadata fallbacks
-- without modifying existing profile rows, RLS policies, or column grants.

begin;

create or replace function public.handle_new_forma_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  v_name := left(
    btrim(
      coalesce(
        nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''),
        nullif(btrim(new.raw_user_meta_data ->> 'name'), ''),
        nullif(
          btrim(
            concat_ws(
              ' ',
              nullif(btrim(new.raw_user_meta_data ->> 'given_name'), ''),
              nullif(btrim(new.raw_user_meta_data ->> 'family_name'), '')
            )
          ),
          ''
        ),
        ''
      )
    ),
    150
  );

  insert into public.profiles(id, full_name)
  values (new.id, v_name)
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke all on function public.handle_new_forma_user() from public, anon, authenticated;

-- Idempotent owner-only fallback if an authenticated account ever lacks a profiles row.
-- Never overwrites existing customized profile data.
create or replace function public.ensure_my_forma_profile()
returns jsonb
language plpgsql
security definer
set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_meta jsonb;
  v_name text;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select raw_user_meta_data into v_meta
  from auth.users
  where id = v_uid;

  v_name := left(
    btrim(
      coalesce(
        nullif(btrim(v_meta ->> 'full_name'), ''),
        nullif(btrim(v_meta ->> 'name'), ''),
        nullif(
          btrim(
            concat_ws(
              ' ',
              nullif(btrim(v_meta ->> 'given_name'), ''),
              nullif(btrim(v_meta ->> 'family_name'), '')
            )
          ),
          ''
        ),
        ''
      )
    ),
    150
  );

  insert into public.profiles(id, full_name)
  values (v_uid, v_name)
  on conflict (id) do nothing;

  return public.get_my_forma_profile();
end;
$$;

revoke all on function public.ensure_my_forma_profile() from public, anon;
grant execute on function public.ensure_my_forma_profile() to authenticated;

notify pgrst, 'reload schema';
commit;
