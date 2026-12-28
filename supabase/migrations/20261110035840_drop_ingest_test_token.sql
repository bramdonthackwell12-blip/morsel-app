-- The test token from Phase 1 never expired and had no owner, yet could still add entries
-- while there was only one account. ingest now refuses any token without an owner, so a
-- test that needs one has to create it with an owner first, as supabase/tests/e2e.mjs says.
delete from public.api_tokens where name = 'ingest';
