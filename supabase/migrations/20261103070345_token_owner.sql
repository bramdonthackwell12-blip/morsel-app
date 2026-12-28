-- A Shortcut token files entries under the account that made it, rather than "the first
-- profile", so a test account can never catch real entries.
alter table public.api_tokens
  add column user_id uuid references auth.users (id) on delete set null;
