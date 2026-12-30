#!/usr/bin/env bash
# Build and start the project "staff-hub" on THIS machine from the files in this folder. Safe to run again.
#   ./up.sh        makes deploy/.env (mode 600) with new secrets; ends with 3 and the list of missing settings until set-env.sh gave them all
# Setup stage only: later releases come through release.sh.
# It checks the settings before it changes anything, and stops the app again if it never becomes healthy.
set -euo pipefail
cd "$(dirname "$0")"; . ./lib.sh
umask 077; touch .env; chmod 600 .env; chmod 755 db-init.sh
add() { grep -q "^$1=" .env || echo "$1=$2" >> .env; }
add ENV_NAME prod
for k in POSTGRES_PASSWORD STAFF_MIGRATE_PASSWORD STAFF_APP_PASSWORD SESSION_SECRET; do add $k "$(openssl rand -hex 32)"; done
case "$(val BIND_ADDR)" in 0.0.0.0|::|\*) echo "$P: BIND_ADDR must be one internal address, never all of them" >&2; exit 3;; esac
[ -n "$(val OIDC_ISSUER)" ] || { echo "$P: .env is made. Still missing: PUBLIC_URL OIDC_ISSUER IDENTITY_URL APPS BIND_ADDR (./set-env.sh NAME), then run this again" >&2; exit 3; }

if [ -z "$(val IMAGE_REPO)" ]; then
  BUILD=(nice -n 19); command -v ionice >/dev/null && BUILD+=(ionice -c3)
  "${BUILD[@]}" docker compose -p "$P" --profile job build migrate
  if git rev-parse --verify -q HEAD >/dev/null 2>&1; then git rev-parse HEAD > ../DEPLOYED; fi          # for check.sh: which commit this is
fi
dc run --rm --no-deps -T app node dist/check-config.js </dev/null || { echo "$P: nothing was changed. Correct it with ./set-env.sh NAME and run this again" >&2; exit 3; }
dc up -d --wait db
dc --profile job run --rm -T migrate </dev/null | tail -1
dc up -d --no-build app
if wait_ready; then sleep 5; else echo "$P: the app never became ready; stopped. Logs: docker compose -p $P logs app" >&2; dc stop app; exit 1; fi
[ "$(docker inspect -f '{{.RestartCount}}' "$(dc ps -q app)")" -le 1 ] || { echo "$P: the app keeps restarting; stopped. Logs: docker compose -p $P logs app" >&2; dc stop app; exit 1; }
echo "$P is ready on $(base_url)"
