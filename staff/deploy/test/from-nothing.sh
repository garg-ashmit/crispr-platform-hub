#!/usr/bin/env bash
# The whole installation as in RUNBOOK.txt, on a THROWAWAY machine with Docker: build, start, sign in, page, check.sh, everything twice, rotate, restart. Never on the server: it refuses when the app is there.
set -euo pipefail
cd "$(dirname "$0")/.."
[ ! -e .env ] && [ -z "$(docker ps -aq --filter label=com.docker.compose.project=staff-hub)" ] || { echo "staff-hub or its secrets are here already: not a throwaway machine, nothing done" >&2; exit 2; }
OUT="$(mktemp)"; J="$(mktemp)"; A="${ADDRESS:-127.0.0.1}"
clean() { docker rm -f staff-stand-in >/dev/null 2>&1; docker compose -p staff-hub down -v >/dev/null 2>&1; rm -f .env ../DEPLOYED "$OUT" "$J"; }
trap clean EXIT
ok() { echo "ok  $*"; }
run() { "$@" >>"$OUT" 2>&1; }
code=0; run ./up.sh || code=$?; [ $code = 3 ]; ok "first run makes the secrets and names what is missing"
echo 0.0.0.0 | run ./set-env.sh BIND_ADDR; if run ./up.sh; then exit 1; fi; tail -1 "$OUT" | grep -F 'never all of them' >/dev/null; ok "0.0.0.0 is refused"
GW=10.90.12.1                                                # this machine as the containers see it
while read -r k v; do printf %s "$v" | run ./set-env.sh "$k"; done <<L
BIND_ADDR $A
PUBLIC_URL https://staff.example
OIDC_ISSUER https://one.example
IDENTITY_URL http://$GW:9000
APPS [{"id":"content-portal","name":"Content Portal","url":"https://library.example","api":"http://$GW:9000"},{"id":"gone","name":"Gone","url":"https://gone.example","api":"http://$GW:9"}]
L
run ./up.sh; ok "it builds and starts"
docker run -d --name staff-stand-in --label com.docker.compose.project=stand-in -p 0.0.0.0:9000:9000 -v "$PWD/test/stand-in.mjs:/t/stand-in.mjs:ro" --entrypoint node localhost/staff-hub:local /t/stand-in.mjs >/dev/null; sleep 2
U="http://$A:18700"
# curl keeps "Secure" cookies back on http, so they are carried by hand
sign_in() { # <role> -> status of /callback; the session cookie in $S
  local h loc st no fl; h="$(curl -sS -D - -o /dev/null "$U/")"; loc="$(sed -n 's/^location: //Ip' <<<"$h" | tr -d '\r')"; fl="$(sed -n 's/^set-cookie: \([^;]*\).*/\1/Ip' <<<"$h")"
  # shellcheck disable=SC2001
  st="$(sed 's/.*[?&]state=\([^&]*\).*/\1/' <<<"$loc")"
  # shellcheck disable=SC2001
  no="$(sed 's/.*[?&]nonce=\([^&]*\).*/\1/' <<<"$loc")"
  h="$(curl -sS -D - -o /dev/null -H "Cookie: $fl" "$U/callback?code=$1~$no&state=$st")"; S="$(sed -n 's/^set-cookie: \(__Host-staff=[^;]\{10,\}\).*/\1/Ip' <<<"$h")"; CODE="$(head -1 <<<"$h" | cut -d' ' -f2)"
}
sign_in student; [ "$CODE" = 404 ] && [ -z "$S" ]; ok "a student gets 404 and no session"
sign_in moderator; [ "$CODE" = 303 ] && [ -n "$S" ]; page() { curl -sS -H "Cookie: $S" "$U/"; }
page > "$J"; grep -F 'Papers waiting' "$J" >/dev/null; grep -F 'Gone is not reachable' "$J" >/dev/null; ok "a moderator sees what waits, and which app is not reachable"
./check.sh > "$J" || true; cat "$J" >> "$OUT"; [ "$(grep -c "^FAIL" "$J")" = 1 ] || { cat "$J"; exit 1; }; grep '^FAIL  gone' "$J" >/dev/null; ok "check.sh finds exactly the one app that is missing"
sed -i 's/,{"id":"gone".*}\]/]/' .env; run ./up.sh; run ./check.sh; ok "without it: ALL GOOD"
id="$(docker compose -p staff-hub ps -q)"; sum="$(sha256sum .env)"; run ./up.sh; [ "$id" = "$(docker compose -p staff-hub ps -q)" ] && [ "$sum" = "$(sha256sum .env)" ]; ok "running up.sh again changes nothing"
page | grep -F 'Papers waiting' >/dev/null; ok "the session outlives a new container"
docker compose -p staff-hub kill >/dev/null 2>&1; docker compose -p staff-hub up -d >/dev/null 2>&1; run ./check.sh --wait; page | grep -F 'Papers waiting' >/dev/null; ok "and a power cut"
old="$(grep -E 'PASSWORD|SECRET' .env)"; run ./rotate.sh; run ./check.sh --wait; [ "$(comm -12 <(sort <<<"$old") <(sort .env) | wc -l)" = 0 ]; [ "$(curl -sS -o /dev/null -w '%{http_code}' -H "Cookie: $S" "$U/")" = 303 ]; ok "rotate.sh: every secret is new, old sessions are over"
docker compose -p staff-hub logs >> "$OUT" 2>&1
while IFS='=' read -r k v; do case "$k" in *PASSWORD|*SECRET) if grep -F -- "$v" "$OUT" >/dev/null; then echo "$k was printed" >&2; exit 1; fi;; esac; done < <(cat .env; echo "$old"); ok "no secret in any output or log"
echo "ALL PASSED"; docker stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.CPUPerc}}' | grep staff-hub; docker images --format '{{.Repository}} {{.Size}}' | grep staff-hub
