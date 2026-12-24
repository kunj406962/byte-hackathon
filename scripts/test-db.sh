#!/usr/bin/env bash
# Runs the store tests against a throwaway Postgres in a temporary folder.
set -euo pipefail
dir=$(mktemp -d)
port=${TEST_DB_PORT:-54329}
trap 'pg_ctl -D "$dir/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
initdb -D "$dir/data" -U admin --auth=trust --no-sync >/dev/null
pg_ctl -D "$dir/data" -w -l "$dir/log" \
  -o "-p $port -c listen_addresses=127.0.0.1 -c unix_socket_directories= -c fsync=off" start >/dev/null
psql -q "postgres://admin@127.0.0.1:$port/postgres" -c "create role swarm_app login"
TEST_ADMIN_URL="postgres://admin@127.0.0.1:$port/postgres" \
TEST_DATABASE_URL="postgres://swarm_app@127.0.0.1:$port/postgres" \
  pnpm exec vitest run tests/server/store.test.ts "$@"
