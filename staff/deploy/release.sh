#!/usr/bin/env bash
# For a deploy agent that pulls. Contract:  deploy/release.sh <new_tag> <previous_tag|none>
#   - safe to run twice; exits 0 ONLY when /readyz answers on the published address (BIND_ADDR) with the new image running
#   - rollback = the agent calls it again with the previous tag, so migrations must be backward compatible (add first, remove later)
# Needs deploy/.env (made by up.sh) with IMAGE_REPO=ghcr.io/<account>/crispr-platform-hub/staff-hub. Touches only the compose project "staff-hub".
set -euo pipefail
NEW="${1:?usage: release.sh <new_tag> <previous_tag|none>}"
PREV="${2:-none}"
[[ "$NEW" =~ ^[A-Za-z0-9._-]{1,64}$ ]] || { echo "release: invalid tag" >&2; exit 2; }
cd "$(dirname "$0")"
. ./lib.sh
[ -f .env ] || { echo "release: deploy/.env is missing (run up.sh once)" >&2; exit 2; }
IMAGE_REPO="$(val IMAGE_REPO)"
[ -n "$IMAGE_REPO" ] || { echo "release: IMAGE_REPO is not set in deploy/.env" >&2; exit 2; }
dc() { docker compose -p "$P" "$@" </dev/null; }

if [ "$(dc ps --format '{{.Image}}' app 2>/dev/null | head -1)" = "$IMAGE_REPO:$NEW" ] && ready; then echo "release[$NEW]: already live"; exit 0; fi
# The compose file of this release, when this folder is a git clone.
if [ -d ../../.git ] && [ "${RELEASE_REEXEC:-}" != "$NEW" ]; then
  git -C ../.. fetch --quiet origin && git -C ../.. checkout --quiet --detach "$NEW"
  RELEASE_REEXEC="$NEW" exec bash ./release.sh "$NEW" "$PREV"
fi
echo "release[$NEW]: pulling (previous: $PREV)"
docker pull "$IMAGE_REPO:$NEW" </dev/null
if grep -q '^IMAGE_TAG=' .env; then sed -i "s|^IMAGE_TAG=.*|IMAGE_TAG=$NEW|" .env; else echo "IMAGE_TAG=$NEW" >> .env; fi
dc up -d --wait db
dc --profile job run --rm -T migrate
dc up -d app
echo "$NEW" > ../DEPLOYED
wait_ready && { echo "release[$NEW]: ready"; exit 0; }
echo "release[$NEW]: not ready after 90 s" >&2
exit 1
