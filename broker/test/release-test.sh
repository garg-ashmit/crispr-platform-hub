#!/usr/bin/env bash
# deploy/release.sh as the deploy agent calls it: a git clone, forward, again, back, and wrong names. Throwaway machine only.
set -euo pipefail
cd "$(dirname "$0")/../.."; HERE="$PWD"
[ -z "$(docker ps -aq --filter name=crisper-shared-rabbitmq)" ] || { echo "a broker is already here: not a throwaway machine" >&2; exit 2; }
T="$(mktemp -d)"; trap 'cd "$T/clone/broker" 2>/dev/null && docker compose -p crisper-shared down -v >/dev/null 2>&1; rm -rf "$T"' EXIT
G=(git -c user.name=test -c user.email=test@example.invalid -c commit.gpgsign=false)
mkdir "$T/origin"; tar -C "$HERE" --exclude=node_modules --exclude=.git -cf - broker .gitignore | tar -C "$T/origin" -xf -
cd "$T/origin"; git init -q -b main; git add -A; "${G[@]}" commit -qm one; A="$(git rev-parse HEAD)"; echo "# two" >> broker/rabbitmq.conf; "${G[@]}" commit -qam two; B="$(git rev-parse HEAD)"
git clone -q "$T/origin" "$T/clone"; cd "$T/clone/broker"
live() { [ "$(cat ../DEPLOYED)" = "$1" ] && [ "$(docker inspect -f '{{.State.Health.Status}}' crisper-shared-rabbitmq-1)" = healthy ] && docker exec crisper-shared-rabbitmq-1 rabbitmqctl -q list_users | grep crisper-one >/dev/null; }
deploy/release.sh "$A" none >/dev/null; ./init-broker.sh crisper-one >/dev/null; pw="$(sha256sum secrets/crisper-one.amqp)"
live "$A"; echo "ok  first release"
deploy/release.sh "$B" "$A" >/dev/null; live "$B"; docker exec crisper-shared-rabbitmq-1 grep -c '^# two' /etc/rabbitmq/rabbitmq.conf >/dev/null; echo "ok  next release, with its changed settings"
id="$(docker inspect -f '{{.Id}}' crisper-shared-rabbitmq-1)"; deploy/release.sh "$B" "$A" >/dev/null; [ "$id" = "$(docker inspect -f '{{.Id}}' crisper-shared-rabbitmq-1)" ]; echo "ok  the same release again: nothing restarted"
deploy/release.sh "$A" "$B" >/dev/null; live "$A"; echo "ok  way back"
[ "$pw" = "$(sha256sum secrets/crisper-one.amqp)" ]; echo "ok  passwords unchanged"
if deploy/release.sh 'latest; rm -rf x' none 2>/dev/null || deploy/release.sh 0000000000000000000000000000000000000000 "$A" 2>/dev/null; then echo "FAILED: a wrong name was accepted" >&2; exit 1; fi
live "$A"; echo "ok  a wrong name is refused and the broker runs on"
