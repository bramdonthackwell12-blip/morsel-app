-- Runs inside the restore's transaction, after the dump has loaded.
-- Vault secrets can't move between projects, so the new project gets new ones:
--   project_url      where Cron calls dispatch. restore.sh passes it in.
--   dispatch_secret  a fresh random secret. Its hash replaces the old one in api_tokens,
--                    so dispatch accepts calls from the new project's Cron.
select vault.create_secret(:'project_url', 'project_url');

do $$
declare
  secret text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  perform vault.create_secret(secret, 'dispatch_secret');
  update public.api_tokens
    set token_sha256 = encode(extensions.digest(secret, 'sha256'), 'hex')
    where name = 'dispatch';
end $$;
