#!/usr/bin/env bash
# Is everything as it should be? Prints one line per check, ends with 0 only when all are good.   ./check.sh [--wait]   (--wait: up to a minute)
set -uo pipefail
cd "$(dirname "$0")" || exit 2; . ./lib.sh
bad=0; is() { if eval "$2" >/dev/null 2>&1; then echo "ok    $1"; else echo "FAIL  $1"; bad=1; fi; }
health() { docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$(dc ps -q "$1")"; }
settled() { [ "$(health db)" = healthy ] && [ "$(health app)" = healthy ]; }
if [ "${1:-}" = --wait ]; then for _ in $(seq 30); do settled 2>/dev/null && break; sleep 2; done; fi
for s in db app; do is "$s is healthy" "[ \"\$(health $s)\" = healthy ]"; done
is "the app is alive (/healthz)" "curl -fsS -m 5 $(base_url)/healthz"
is "the app reaches its database (/readyz)" ready
is "metrics answer (/metrics)" "curl -fsS -m 5 $(base_url)/metrics | grep ^process_start_time_seconds"
is "Crispr One answers, and a visitor is sent there" "curl -sS -m 8 -o /dev/null -w '%{http_code} %{redirect_url}' $(base_url)/ | grep -F \"303 $(val OIDC_ISSUER)/\""
is "an unknown address is 404" "[ \"\$(curl -sS -m 5 -o /dev/null -w '%{http_code}' $(base_url)/admin)\" = 404 ]"
is "metrics are closed for what comes through the gate" "[ \"\$(curl -sS -m 5 -o /dev/null -w '%{http_code}' -H 'X-Forwarded-For: 10.0.0.1' $(base_url)/metrics)\" = 404 ]"
# Can the app reach the others? Without a token every one must answer 401; anything else means a wrong address or a closed firewall.
while read -r id code; do is "$id refuses a call without a token (401), so it is reachable" "[ '$code' = 401 ]"; done < <(dc exec -T app node -e "Promise.all([{id:'crisper-one',api:process.env.CRISPER_ONE_API_URL||process.env.IDENTITY_URL},...JSON.parse(process.env.APPS)].map(a=>fetch(a.api+'/v1/moderation/summary',{signal:AbortSignal.timeout(3000),redirect:'manual'}).then(r=>r.status,()=>'none').then(s=>console.log(a.id,s))))" </dev/null)
want="$(val BIND_ADDR)"; want="${want:-127.0.0.1}:18700"
is "one port is published, on $want" "[ \"\$(docker ps --filter label=com.docker.compose.project=$P --format '{{.Ports}}' | grep -oE '[^ ,]+->' | sort -u)\" = '$want->' ]"
safe() { # one container: prints what is wrong with it
  local c=$1 got
  docker top "$c" -eo pid,uid | awk 'NR > 1 && $2 == 0 { print "a process runs as root"; exit }'
  got="$(docker inspect -f 'readonly={{.HostConfig.ReadonlyRootfs}} privileged={{.HostConfig.Privileged}} drop={{.HostConfig.CapDrop}} add={{if .HostConfig.CapAdd}}yes{{else}}no{{end}} memory={{.HostConfig.Memory}} cpu={{.HostConfig.NanoCpus}} pids={{.HostConfig.PidsLimit}} net={{.HostConfig.NetworkMode}}' "$c" 2>&1)"
  case "$got" in "readonly=true privileged=false drop=[ALL] add=no memory="[1-9]*" cpu="[1-9]*" pids="[1-9]*" net=staff-hub_"*) ;; *) echo "$got";; esac
}
for c in $(dc ps -q); do
  n="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$c")"; wrong="$(safe "$c" 2>&1)"
  is "$n: not root, read-only, no rights, limited${wrong:+: $wrong}" "[ -z \"\$wrong\" ]"
done
is ".env can be read by its owner only" "[ \"\$(stat -c %a .env)\" = 600 ]"
which="$(cat ../DEPLOYED 2>/dev/null || cat ../../DEPLOYED 2>/dev/null || git rev-parse HEAD 2>/dev/null || val IMAGE_TAG)"
[ $bad = 0 ] && echo "ALL GOOD (${which:-commit unknown})" || echo "SOMETHING IS WRONG: docker compose -p $P logs <name>"
exit $bad
