-- Your profile row appears as soon as your login is created.
create function public.create_profile_for_user() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profile (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;

revoke execute on function public.create_profile_for_user() from public, anon, authenticated;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.create_profile_for_user();
