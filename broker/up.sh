#!/usr/bin/env bash
# Starts (or updates) the message system on this machine. Safe to run again: a second run changes nothing. Prints no secret.
#   BIND_ADDR=10.0.0.10 ./up.sh          first time on the server (the address is remembered in .env; so is SUBNET=..., the network of the apps)
#   ./up.sh                              every later time, and on a laptop (then 127.0.0.1)
set -euo pipefail
cd "$(dirname "$0")"; . ./lib.sh
touch .env; chmod 600 .env
saved="$(sed -n 's/^BIND_ADDR=//p' .env)"; addr="${BIND_ADDR:-${saved:-127.0.0.1}}"; unset BIND_ADDR
net="$(sed -n 's/^SUBNET=//p' .env)"; net="${SUBNET:-${net:-10.90.2.0/24}}"; unset SUBNET
[[ "$addr" =~ ^(127|10|172\.(1[6-9]|2[0-9]|3[01])|192\.168)(\.[0-9]{1,3}){2,3}$ ]] || die "BIND_ADDR must be 127.0.0.1 or one private address of this machine, never 0.0.0.0. Nothing changed."
[[ "$net" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}/[0-9]{1,2}$ ]] || die "SUBNET must look like 10.90.2.0/24. Nothing changed."
# The sum of the settings files is a label of the container: compose does not notice a changed file by itself, with the label it makes a new container (messages stay).
sum="$(cat rabbitmq.conf enabled_plugins definitions.json | sha256sum | cut -c1-16)"
printf 'BIND_ADDR=%s\nSUBNET=%s\nCONFIG_SUM=%s\n' "$addr" "$net" "$sum" > .env.new; mv .env.new .env
docker network inspect crisper-shared >/dev/null 2>&1 || docker network create --subnet "$net" crisper-shared >/dev/null
[ "$(docker network inspect crisper-shared --format '{{range .IPAM.Config}}{{.Subnet}}{{end}}')" = "$net" ] || die "the network crisper-shared has another subnet than $net (setting SUBNET). Nothing started."
chmod 644 rabbitmq.conf enabled_plugins definitions.json                      # the broker runs as its own user and must read them; no secrets inside
docker compose -p "$PROJECT" up -d --wait --wait-timeout 240 --quiet-pull 2>/dev/null || { docker compose -p "$PROJECT" ps -a; docker compose -p "$PROJECT" logs --tail 30 rabbitmq; die "the broker did not become healthy"; }

# The operator's user: for dlq.py only. No app may have it. RabbitMQ gives it no web page (there is none) and no tag.
mkdir -p secrets; chmod 700 secrets
[ -s secrets/operator.amqp ] || new_password > secrets/operator.amqp
set_password operator secrets/operator.amqp
set_rights operator '.*' '.*' '.*'
if has_user guest; then ctl delete_user guest >/dev/null; fi
shared_exchanges() { local have x; have="$(ctl list_exchanges --no-table-headers name type durable)"; for x in crisper.events crisper.dlx; do grep -xF "$(printf '%s\ttopic\ttrue' "$x")" <<<"$have" >/dev/null || return 1; done; }
shared_exchanges || ctl import_definitions /etc/rabbitmq/definitions.json >/dev/null
shared_exchanges || die "crisper.events or crisper.dlx has the wrong type: RUNBOOK.txt, WHEN SOMETHING IS WRONG"
# The rights of every app that is here. Needed after an exchange was deleted: RabbitMQ then forgets all topic rights on it, and everybody could send everything.
for app in $(app_names); do if has_user "$app"; then ./init-broker.sh "$app" >/dev/null; fi; done     # queues and bindings too
echo "OK: the broker runs on $addr:5672 and as crisper-broker:5672 on the network crisper-shared"
echo "Next: ./init-broker.sh <app>  for each app, then ./check.sh"
