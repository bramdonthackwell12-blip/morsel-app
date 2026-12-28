-- The app listens to these so results appear without a refresh. Row-level security still applies.
alter publication supabase_realtime add table public.inputs, public.food_entries, public.agent_runs;
