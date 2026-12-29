#!/usr/bin/env bash
# Tests deploy/release.sh with fake docker, curl and sleep (no real containers): bash deploy/test-release.sh
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
pass=0; fail=0
check() { if eval "$2"; then pass=$((pass+1)); echo "  ok   $1"; else fail=$((fail+1)); echo "  FAIL $1"; fi; }
mkdir -p "$T/bin" "$T/app/deploy"; cp "$HERE/release.sh" "$HERE/lib.sh" "$T/app/deploy/"
cat > "$T/bin/docker" <<'SH'
#!/usr/bin/env bash
echo "docker $*" >> "$FAKE_LOG"
case "$*" in
  "pull "*) [ "${FAKE_PULL_FAIL:-0}" = 1 ] && exit 1 ;;
  *"ps --format"*) echo "${FAKE_RUNNING:-}" ;;
  *"run --rm -T migrate"*) [ "${FAKE_MIGRATE_FAIL:-0}" = 1 ] && exit 1 ;;
  *"up -d app"*) [ "${FAKE_UP_FAIL:-0}" = 1 ] && exit 1 ;;
esac
exit 0
SH
cat > "$T/bin/curl" <<'SH'
#!/usr/bin/env bash
echo "curl $*" >> "$FAKE_LOG"; [ "${FAKE_READY:-1}" = 1 ]
SH
printf '#!/usr/bin/env bash\nexit 0\n' > "$T/bin/sleep"
chmod +x "$T/bin/"*
export PATH="$T/bin:$PATH" FAKE_LOG="$T/log"
R="$T/app/deploy/release.sh"; ENV="$T/app/deploy/.env"
fresh() { printf 'DB_PASSWORD=x\nIMAGE_REPO=ghcr.io/acme/staff-hub\nIMAGE_TAG=oldtag\n' > "$ENV"; : > "$T/log"; unset FAKE_PULL_FAIL FAKE_MIGRATE_FAIL FAKE_UP_FAIL FAKE_RUNNING; FAKE_READY=1; export FAKE_READY; }

echo "release.sh"
fresh; bash "$R" abc123 oldtag >/dev/null 2>&1; rc=$?
check "a good release exits 0" "[ $rc -eq 0 ]"
check "IMAGE_TAG is set to the new tag and other settings are kept" "grep -qx 'IMAGE_TAG=abc123' '$ENV' && grep -qx 'DB_PASSWORD=x' '$ENV'"
order="$(grep -oE 'docker pull|run --rm -T migrate|up -d app' "$T/log" | tr '\n' '>')"
check "pull, then migrate, then start, in that order" "[ '$order' = 'docker pull>run --rm -T migrate>up -d app>' ]"
check "it pulls the image from the configured repository" "grep -q 'docker pull ghcr.io/acme/staff-hub:abc123' '$T/log'"
check "it only talks to the staff-hub project" "! grep -E 'docker (compose )?(-p|--project-name) ' '$T/log' | grep -v -- '-p staff-hub' | grep -q ."

fresh; FAKE_RUNNING="ghcr.io/acme/staff-hub:abc123" bash "$R" abc123 oldtag >/dev/null 2>&1; rc=$?
check "idempotent: the tag already live and ready does nothing and exits 0" "[ $rc -eq 0 ] && ! grep -q 'docker pull' '$T/log'"

fresh; FAKE_READY=0 bash "$R" abc123 oldtag >/dev/null 2>&1; rc=$?
check "exits non-zero when the app never becomes ready" "[ $rc -eq 1 ]"

fresh; FAKE_PULL_FAIL=1 bash "$R" abc123 oldtag >/dev/null 2>&1; rc=$?
check "a failed pull exits non-zero and leaves IMAGE_TAG alone" "[ $rc -ne 0 ] && grep -qx 'IMAGE_TAG=oldtag' '$ENV' && ! grep -q 'migrate' '$T/log'"

fresh; FAKE_MIGRATE_FAIL=1 bash "$R" abc123 oldtag >/dev/null 2>&1; rc=$?
check "a failed migration exits non-zero and never starts the app" "[ $rc -ne 0 ] && ! grep -q 'up -d app' '$T/log'"

fresh; bash "$R" oldtag abc123 >/dev/null 2>&1; rc=$?
check "rollback (the agent calls it with the previous tag) works the same way" "[ $rc -eq 0 ] && grep -qx 'IMAGE_TAG=oldtag' '$ENV'"

fresh; bash "$R" 'bad tag;rm -rf /' none >/dev/null 2>&1; rc=$?
check "refuses a malformed tag before doing anything" "[ $rc -eq 2 ] && [ ! -s '$T/log' ]"

fresh; sed -i '/IMAGE_REPO/d' "$ENV"; bash "$R" abc123 none >/dev/null 2>&1; rc=$?
check "refuses to run without IMAGE_REPO" "[ $rc -eq 2 ] && ! grep -q 'docker pull' '$T/log'"

check "never reads pass.txt and never restarts the Docker daemon (code, not comments)" "! grep -v '^[[:space:]]*#' '$HERE/release.sh' | grep -E 'pass\.txt|systemctl|service docker|dockerd'"
echo "$pass passed, $fail failed"; [ $fail -eq 0 ]
