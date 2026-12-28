#!/usr/bin/env bash
# Dumps Morsel's database into one folder that restore.sh loads into a fresh Supabase
# project. .github/workflows/backup.yml runs it every night.
#
#   SUPABASE_DB_URL=... PROJECT_REF=... bash scripts/backup/dump.sh <out-dir>
#
# The folder holds, in restore order:
#   pre.sql      the extensions the rest relies on
#   auth.sql     rows of auth.users and auth.identities, so ownership and login survive
#   public.sql   schema and data of the public schema
#   post.sql     what lives outside public: the signup trigger, live-update tables, Cron jobs
# and also checks.txt (the check list as production showed it), checks.sql (the query
# that made it), info.txt and SHA256SUMS.
#
# Needs pg_dump and psql 17 or newer. Never prints the connection string.
set -euo pipefail

out=${1:?usage: dump.sh <out-dir>}
: "${SUPABASE_DB_URL:?SUPABASE_DB_URL is not set}"
: "${PROJECT_REF:?PROJECT_REF is not set}"
SUPABASE_DB_URL=$(printf '%s' "$SUPABASE_DB_URL" | tr -d '\r\n')

# A wrong secret must not quietly back up some other database, or fail in a confusing way.
case "$SUPABASE_DB_URL" in
  *"$PROJECT_REF"*) ;;
  *) echo "::error::SUPABASE_DB_URL does not name project $PROJECT_REF"; exit 1 ;;
esac
# Common pasting mistakes, reported without printing any part of the string.
credentials=${SUPABASE_DB_URL#*://}
credentials=${credentials%@*}
case "$credentials" in
  *YOUR-PASSWORD*)
    echo "::error::SUPABASE_DB_URL still has the [YOUR-PASSWORD] placeholder. Put the database password there."
    exit 1 ;;
  *"["*|*"]"*)
    echo "::error::SUPABASE_DB_URL has [ or ] before the host. Remove the brackets around the password."
    exit 1 ;;
  *@*)
    echo "::error::The password in SUPABASE_DB_URL has an @. Write it as %40, or reset the password to letters and digits."
    exit 1 ;;
esac
case "$SUPABASE_DB_URL" in
  *"db.$PROJECT_REF.supabase.co"*)
    echo "::error::SUPABASE_DB_URL is the direct connection, which needs IPv6. Use the Session pooler string."
    exit 1 ;;
  *":6543/"*)
    echo "::error::SUPABASE_DB_URL is the Transaction pooler (port 6543). pg_dump needs the Session pooler (port 5432)."
    exit 1 ;;
esac

here=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$out"
export PGCONNECT_TIMEOUT=30 PGAPPNAME=morsel-backup

q() { psql "$SUPABASE_DB_URL" -X -w -q -v ON_ERROR_STOP=1 -At "$@"; }
dump() { pg_dump "$SUPABASE_DB_URL" -w --no-owner --quote-all-identifiers "$@"; }

take() {
  q -f "$here/checks.sql" > "$out/checks.before"

  q > "$out/pre.sql" <<'SQL'
select '-- Extensions, created before anything that uses them.';
select format('create extension if not exists %I with schema %I;', e.extname, n.nspname)
from pg_extension e join pg_namespace n on n.oid = e.extnamespace
where e.extname <> 'plpgsql'
order by e.extname;
SQL

  dump --data-only --table=auth.users --table=auth.identities > "$out/auth.sql"

  # Naming public makes pg_dump emit CREATE SCHEMA, but every project already has it.
  # Default privileges for supabase_admin, and the schema's comment, are the platform's
  # own: a new project already has them, and postgres may not set them.
  dump --schema=public \
    | sed -E \
        -e 's/^CREATE SCHEMA "public";$/CREATE SCHEMA IF NOT EXISTS "public";/' \
        -e 's/^ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin"/-- &/' \
        -e 's/^COMMENT ON SCHEMA "public"/-- &/' \
    > "$out/public.sql"

  q > "$out/post.sql" <<'SQL'
set search_path = pg_catalog;
select '-- Triggers on auth tables that call Morsel functions, such as the signup trigger.';
select pg_get_triggerdef(t.oid) || ';'
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_proc p on p.oid = t.tgfoid
where c.relnamespace = 'auth'::regnamespace
  and p.pronamespace = 'public'::regnamespace
  and not t.tgisinternal
order by c.relname, t.tgname;
select '-- Tables the app gets live updates from.';
select format('alter publication %I add table only %I.%I;', pubname, schemaname, tablename)
from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname = 'public'
order by tablename;
select '-- Cron jobs.';
select format('select cron.schedule(%L, %L, %L);', jobname, schedule, command)
from cron.job order by jobid;
select format('select cron.alter_job((select jobid from cron.job where jobname = %L), active := false);', jobname)
from cron.job where not active order by jobid;
SQL

  cp "$here/checks.sql" "$out/checks.sql"
  q -f "$here/checks.sql" > "$out/checks.txt"
}

# The check list is counted before and after the dump. If anything was written in
# between, the counts wouldn't describe the dump, so it's taken again.
for attempt in 1 2 3; do
  take
  if cmp -s "$out/checks.before" "$out/checks.txt"; then break; fi
  if [ "$attempt" = 3 ]; then
    echo "::error::The database kept changing during the dump. Try again later."
    exit 1
  fi
  echo "Rows changed during the dump, so it's being taken again."
  sleep 30
done
rm "$out/checks.before"

{
  echo "taken_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "project_ref=$PROJECT_REF"
  echo "server_version=$(q -c 'show server_version')"
  echo "pg_dump=$(pg_dump --version)"
  echo "morsel_commit=${GITHUB_SHA:-unknown}"
} > "$out/info.txt"

(cd "$out" && sha256sum pre.sql auth.sql public.sql post.sql checks.sql checks.txt info.txt > SHA256SUMS)
echo "Dump written: $(du -sh "$out" | cut -f1)"
