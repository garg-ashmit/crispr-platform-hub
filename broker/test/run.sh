#!/usr/bin/env bash
# All tests, against a THROWAWAY broker started with the real files. Needs Docker with compose, Node 20 or newer, Python 3. Never on the server: it refuses when a broker is there.
set -euo pipefail
cd "$(dirname "$0")"
[ -z "$(docker ps -aq --filter name=crisper-shared-rabbitmq)" ] && [ ! -e ../secrets ] && [ ! -e ../.env ] || { echo "there is already a broker or its secrets here: not a throwaway machine, nothing done" >&2; exit 2; }
clean() { (cd .. && docker compose -p crisper-shared down -v >/dev/null 2>&1; rm -rf secrets .env .check); }
trap clean EXIT
[ -d node_modules ] || npm ci --silent --ignore-scripts
node --test --test-concurrency=1 --test-reporter=spec broker.test.mjs
