# shellcheck shell=bash
# Shared by the scripts of this folder. Only ever touches the compose project "staff-hub". Nothing here prints a secret.
P=staff-hub
val() { sed -n "s/^$1=//p" .env 2>/dev/null | tail -1 | sed "s/^'\(.*\)'\$/\1/"; }      # one named, non-secret setting
dc() { docker compose -p "$P" "$@"; }
base_url() { local a; a="$(val BIND_ADDR)"; echo "http://${a:-127.0.0.1}:18700"; }
ready() { curl -fsS -m 5 "${READY_URL:-$(base_url)/readyz}" >/dev/null 2>&1; }
psql_() { dc exec -T db psql -U postgres -v ON_ERROR_STOP=1 "$@"; }
wait_ready() { local _; for _ in $(seq 1 45); do ready && return 0; sleep 2; done; return 1; }
