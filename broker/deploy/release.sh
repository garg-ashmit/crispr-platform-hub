#!/usr/bin/env bash
# For a deploy agent that pulls. Contract:  deploy/release.sh <new commit> <previous commit|none>
# This folder must be inside a git clone of the repository. The "image" of the broker is the official one, fixed by digest in docker-compose.yml, so a
# release is a commit of this repository. Safe to repeat. Exit 0 only when the broker is healthy and every user has its rights again.
# WAY BACK: works between commits with the same RabbitMQ line (4.4.x). RabbitMQ does not go back from a newer line to an older one: RUNBOOK.txt, UPDATE.
set -euo pipefail
NEW="${1:?usage: release.sh <new commit> <previous commit|none>}"
[[ "$NEW" =~ ^[0-9a-f]{7,40}$ ]] || { echo "release: not a commit: refused" >&2; exit 2; }
cd "$(dirname "$0")/.."
if [ "${RELEASE_REEXEC:-}" != "$NEW" ]; then
  git fetch --quiet origin
  git checkout --quiet --detach "$NEW" || { echo "release: cannot check out $NEW" >&2; exit 1; }
  RELEASE_REEXEC="$NEW" exec bash deploy/release.sh "$@"         # go on with the script of this release
fi
./up.sh
git rev-parse HEAD > ../DEPLOYED
echo "release: $NEW is live"
