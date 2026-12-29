#!/usr/bin/env bash
# Is the message system well? Prints "OK" (exit 0) or one line "PROBLEM: ..." per fault (exit 1). Changes nothing at the broker. Shows no secret and no message.
#   ./check.sh               run it every few minutes; it remembers the last three counts in .check/ to see a queue that only grows
#   ./check.sh --metrics     the numbers in Prometheus format (they are not published)
set -euo pipefail
cd "$(dirname "$0")"; . ./lib.sh
if [ "${1:-}" = --metrics ]; then
  docker exec "$C" wget -qO- http://127.0.0.1:15692/metrics
  docker exec "$C" wget -qO- 'http://127.0.0.1:15692/metrics/detailed?family=queue_coarse_metrics&family=queue_consumer_count' | grep '^rabbitmq_detailed_queue'
  exit 0
fi
MAX_WAITING="${MAX_WAITING:-1000}"      # more messages than this in one queue is a problem at once
GAP="${CHECK_GAP:-60}"                  # seconds between two remembered counts
bad=0; problem() { echo "PROBLEM: $*"; bad=1; }

state="$(docker inspect -f '{{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{end}}' "$C" 2>/dev/null || echo "not there")"
if [ "$state" != "running healthy" ]; then echo "PROBLEM: the broker container is $state"; exit 1; fi
ctl list_users --no-table-headers >/dev/null 2>&1 || { echo "PROBLEM: the broker does not answer"; exit 1; }

# check_alarms, not check_local_alarms: that one does nothing any more in 4.4 and always says "no alarms"
alarms="$(docker exec "$C" rabbitmq-diagnostics -q check_alarms 2>&1)" || problem "memory or disk alarm, senders are stopped: $(tr '\n' ' ' <<<"$alarms" | cut -c1-200)"
if docker port "$C" | grep -E '0\.0\.0\.0|\[::\]' >/dev/null; then problem "port 5672 is open on every address of this machine"; fi
for x in crisper.events crisper.dlx; do
  ctl list_exchanges --no-table-headers name type durable | grep -xF "$(printf '%s\ttopic\ttrue' "$x")" >/dev/null || problem "exchange $x is missing or has the wrong type: every event is lost now"
done

users="$(ctl list_users --no-table-headers | cut -f1)"
for u in $users; do [ "$u" = operator ] || app_names | grep -xF -- "$u" >/dev/null || problem "unknown broker user '$u'"; done
grep -qxF operator <<<"$users" || problem "the operator's user is missing: run ./up.sh"

# Are the rights still those of apps.conf? RabbitMQ forgets all topic rights on an exchange when somebody deletes it; without them an app can send every event.
perms="$(ctl list_permissions -p / --no-table-headers)"; topics="$(ctl list_topic_permissions -p / --no-table-headers)"
for app in $(app_names); do
  grep -qxF -- "$app" <<<"$users" || continue
  rights "$app"
  for want in "P$(printf '%s\t%s\t%s\t%s' "$app" "$none" "$write" "$read")" "T$(printf '%s\tcrisper.events\t%s\t%s' "$app" "$t_send" "$none")"; do
    have="$perms"; [ "${want:0:1}" = P ] || have="$topics"
    grep -qxF -- "${want:1}" <<<"$have" || { problem "the rights of $app are not those of apps.conf: run ./up.sh NOW, then find out who changed them"; break; }
  done
done

queues="$(ctl list_queues --no-table-headers name messages_ready messages consumers)"
binds="$(ctl list_bindings --no-table-headers source_name destination_name routing_key)"; exchanges="$(ctl list_exchanges --no-table-headers name type)"
wanted=""
for app in $(app_names); do
  names="$(./queues.py names "$app")"; wanted+="$names"$'\n'
  grep -qxF -- "$app" <<<"$users" || continue                     # this app is not set up here
  while IFS=$'\t' read -r kind a b c; do
    case "$kind" in
      exchange) grep -qxF "$(printf '%s\tdirect' "$a")" <<<"$exchanges" || problem "exchange $a is missing: run ./init-broker.sh $app";;
      queue) cut -f1 <<<"$queues" | grep -xF -- "$a" >/dev/null || problem "queue $a is missing, its messages are lost: run ./init-broker.sh $app";;
      binding) grep -qxF "$(printf '%s\t%s\t%s' "$a" "$b" "$c")" <<<"$binds" || problem "$b does not get $c from $a: run ./init-broker.sh $app";;
    esac
  done <<<"$names"
  # shellcheck disable=SC2013
  for q in $(awk -v a="$app" '$1=="hear" && $2==a && $5=="listens" {print $3}' apps.conf); do
    [ "$(awk -F'\t' -v q="$q" '$1==q {print $4}' <<<"$queues")" != 0 ] || problem "nobody listens to $q: is $app running?"
  done
done
# Apps can create nothing, so everything that is not in apps.conf was made by the operator or is left over.
while IFS= read -r line; do                                        # source, queue, key; whole lines, because the shell swallows an empty first field
  case "$line" in ""|$'\t'*) continue;; esac                       # RabbitMQ's own binding of every queue has no source
  grep -qxF -- "$(printf 'binding\t%s' "$line")" <<<"$wanted" || problem "$(awk -F'\t' '{print $2 " gets " $3 " from " $1}' <<<"$line"), which is not in apps.conf: run ./init-broker.sh for its app"
done <<<"$binds"
# shellcheck disable=SC2013
for q in $(cut -f1 <<<"$queues"); do
  grep -qxF "$(printf 'queue\t%s' "$q")" <<<"$wanted" || case "$q" in
    *.hold) problem "a change of ${q%.hold} is not finished: run ./queues.py change ${q%.hold}";;
    *) problem "queue $q is not in apps.conf";;
  esac
done

mkdir -p .check
now="$(date +%s)"; last="$(cat .check/time 2>/dev/null || echo 0)"; note=0; [ $((now - last)) -lt "$GAP" ] || note=1
while IFS=$'\t' read -r name ready all _; do
  [ -n "$name" ] || continue
  case "$name" in
    *.dlq) [ "$all" = 0 ] || problem "$all message(s) in the dead-letter queue $name: ./dlq.py show $name"; continue;;
    *.retry) ;;                                                    # waits here on purpose; counted for growth like the others
  esac
  [ "$ready" -le "$MAX_WAITING" ] || problem "$ready messages wait in $name"
  f=".check/$name"; read -r a b < <(cat "$f" 2>/dev/null || echo) || true
  if [ -n "${b:-}" ] && [ "$a" -gt 0 ] && [ "$b" -ge "$a" ] && [ "$ready" -ge "$b" ] && [ "$ready" -gt "$a" ]; then problem "$name grows: $a, $b, $ready messages in the last checks"; fi
  if [ -n "${b:-}" ] && [ "$a" -gt 0 ] && [ "$a" = "$b" ] && [ "$b" = "$ready" ]; then problem "$name does not move: $ready message(s) wait"; fi
  if [ "$note" = 1 ]; then echo "${b:-0} $ready" > "$f"; fi
done <<<"$queues"
if [ "$note" = 1 ]; then echo "$now" > .check/time; fi

[ "$bad" = 0 ] || exit 1
echo "OK: broker healthy, $(grep -c . <<<"$users") users, $(grep -c . <<<"$queues" || true) queues, dead-letter queues empty"
