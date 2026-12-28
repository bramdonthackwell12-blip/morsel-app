-- Scheduler and outbound HTTP from Postgres
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

-- Hashed tokens for Edge Functions that do their own auth.
-- RLS on with no policies means only the service role can read this.
create table public.api_tokens (
  name text primary key,
  token_sha256 text not null,
  created_at timestamptz not null default now()
);
alter table public.api_tokens enable row level security;
revoke all on public.api_tokens from anon, authenticated;

-- Cron's secret for calling dispatch. Generated here, so it is never in git.
do $$
declare
  secret text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  perform vault.create_secret(secret, 'dispatch_secret');
  -- Where Cron sends its calls. `node scripts/setup.mjs sql` prints the line that fills it in.
  perform vault.create_secret('https://YOUR-PROJECT-REF.supabase.co', 'project_url');
  insert into public.api_tokens (name, token_sha256)
  values ('dispatch', encode(extensions.digest(secret, 'sha256'), 'hex'));
end $$;
