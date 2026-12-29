#!/usr/bin/env bash
# Throwaway PostgreSQL for the tests: in memory, removed when stopped, with the migrations.     dev/test-pg.sh [stop]
set -euo pipefail
cd "$(dirname "$0")/.."; N=staff-test-pg
E="${CONTAINER_ENGINE:-}"; if [ -z "$E" ]; then if docker info >/dev/null 2>&1; then E=docker; else E=podman; fi; fi
if [ "${1:-start}" = stop ]; then "$E" stop -t 1 "$N" >/dev/null; exit; fi
"$E" container inspect "$N" >/dev/null 2>&1 || "$E" run -d --rm --name "$N" --tmpfs /var/lib/postgresql/data --memory 512m -e POSTGRES_PASSWORD=test -e POSTGRES_DB=staff -p 127.0.0.1:55462:5432 docker.io/library/postgres:17.12-alpine -c fsync=off >/dev/null
until "$E" exec "$N" psql -q -h 127.0.0.1 -U postgres -d staff -c 'SELECT 1' >/dev/null 2>&1; do sleep 0.3; done
"$E" exec "$N" psql -q -U postgres -d staff -c "DO \$\$ BEGIN CREATE ROLE staff_app LOGIN PASSWORD 'test'; EXCEPTION WHEN duplicate_object THEN NULL; END \$\$"
DATABASE_MIGRATE_URL=postgres://postgres:test@127.0.0.1:55462/staff npm run -s migrate up >/dev/null
