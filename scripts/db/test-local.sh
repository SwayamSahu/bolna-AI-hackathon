#!/usr/bin/env bash
# Runs the migrations and the RLS suite against a throwaway Postgres container.
set -euo pipefail
cd "$(dirname "$0")/../.."
NAME=clinic-intake-rls-test
PORT=${PORT:-54329}
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --rm --name "$NAME" -e POSTGRES_PASSWORD=postgres -p "$PORT:5432" postgres:17-alpine >/dev/null
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
URL="postgresql://postgres:postgres@localhost:$PORT/postgres"
for _ in $(seq 1 30); do pg_isready -q -d "$URL" && break; sleep 1; done
psql "$URL" -q -v ON_ERROR_STOP=1 -f scripts/db/stub-supabase.sql
for f in supabase/migrations/*.sql; do psql "$URL" -q -v ON_ERROR_STOP=1 -f "$f"; done
psql "$URL" -q -v ON_ERROR_STOP=1 -f supabase/seed.sql
psql "$URL" -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql 2>&1 | grep -E "NOTICE|ERROR" | sed -E 's/^psql:[^ ]+ //'
echo "RLS suite passed."
