-- New Supabase projects give the app and the server functions nothing on a table until a migration
-- says so. Row-level security still decides which rows each person gets. A new table needs its own
-- grants from now on, and supabase/tests/security.sql fails if they're missing.
grant select, insert, update, delete on all tables in schema public to service_role;
grant select on all tables in schema public to authenticated;
revoke all on public.api_tokens from authenticated;

grant insert, update on public.profile, public.inputs, public.food_entries, public.exercise_entries,
  public.biometrics, public.notes to authenticated;
grant insert on public.corrections to authenticated;
grant insert, update, delete on public.targets, public.food_aliases, public.saved_meals,
  public.saved_meal_items, public.day_status, public.push_subscriptions to authenticated;
