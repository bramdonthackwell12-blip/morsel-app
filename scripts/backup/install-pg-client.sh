#!/usr/bin/env bash
# Installs the Postgres 17 client (pg_dump, psql) on an Ubuntu GitHub runner from the
# PostgreSQL project's own apt repo, and puts it first on PATH. pg_dump must be at least
# the server's version, and Supabase runs 17.
set -euo pipefail
version=${PG_CLIENT_VERSION:-17}

sudo apt-get update -qq
sudo apt-get install -y -qq postgresql-common > /dev/null
sudo /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y > /dev/null
sudo apt-get install -y -qq "postgresql-client-$version" > /dev/null

bin=/usr/lib/postgresql/$version/bin
echo "$bin" >> "$GITHUB_PATH"
"$bin/pg_dump" --version
