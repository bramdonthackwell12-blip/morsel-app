#!/usr/bin/env bash
# Loads one Morsel dump into a fresh Supabase database in a single transaction, gives it
# new Vault secrets, and checks it against the check list taken at backup time.
#
#   bash restore.sh <dump-dir> <target-db-url> <target-project-url>
#
# <target-project-url> is the new project's https://<ref>.supabase.co address, which Cron
# uses to call dispatch. The script refuses the production database, and any database
# that already has Morsel's tables. docs/restore.md has the whole procedure.
#
# Needs psql 17 or newer. Never prints the connection string.
set -euo pipefail

dir=${1:?usage: restore.sh <dump-dir> <target-db-url> <target-project-url>}
target=${2:?missing the target database URL}
project_url=${3:?missing the target project URL}

# The live project, when the caller knows it. The check for existing tables below guards it too.
if [ -n "${PROJECT_REF:-}" ]; then
  case "$target" in
    *"$PROJECT_REF"*) echo "Refusing: that is the production database." >&2; exit 1 ;;
  esac
fi
here=$(cd "$(dirname "$0")" && pwd)
export PGCONNECT_TIMEOUT=30 PGAPPNAME=morsel-restore

echo "Checking the dump's files against SHA256SUMS"
(cd "$dir" && sha256sum --check --quiet SHA256SUMS)

q() { psql "$target" -X -w -q -v ON_ERROR_STOP=1 -At "$@"; }

if [ "$(q -c "select to_regclass('public.food_entries') is not null")" = t ]; then
  echo "Refusing: the target already has Morsel's tables. Restore into a fresh project." >&2
  exit 1
fi

echo "Loading the dump in one transaction. Any error undoes all of it."
psql "$target" -X -w -q -v ON_ERROR_STOP=1 --single-transaction \
  -v project_url="$project_url" \
  -f "$dir/pre.sql" -f "$dir/auth.sql" -f "$dir/public.sql" -f "$dir/post.sql" \
  -f "$here/after-restore.sql" > /dev/null

echo "Comparing the check list"
restored=$(mktemp)
q -f "$dir/checks.sql" > "$restored"
if diff -u --label "production when backed up" --label "restored copy" "$dir/checks.txt" "$restored"; then
  echo "Restore matches: all $(wc -l < "$restored") checks agree."
  sed 's/^/  /' "$restored"
else
  echo "The restored copy does not match the backup's check list." >&2
  exit 1
fi
