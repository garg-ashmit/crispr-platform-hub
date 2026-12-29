#!/usr/bin/env bash
# ONE app: its queues, retry exchange and bindings, and its broker user with exactly the rights of apps.conf (it may create nothing itself). Safe to run again. The password is made here, kept in secrets/<app>.amqp (mode 600), never printed.
#   ./init-broker.sh <app>             make queues and user, or set its rights again (open connections stay when nothing differs; else they are closed and the app comes back)
#   ./init-broker.sh --rotate <app>    a new password; the app's open connections are closed, it must get the new password now
#   ./init-broker.sh --remove <app>    delete the user (its queues stay)
#   ./init-broker.sh --list            users and rights (no secrets)
set -euo pipefail
cd "$(dirname "$0")"; . ./lib.sh
mode="make"
case "${1:-}" in
  --list) ctl list_users; ctl list_permissions -p /; ctl list_topic_permissions -p /; exit 0;;
  --rotate|--remove) mode="${1#--}"; shift;;
esac
app="${1:-}"
app_names | grep -xF -- "$app" >/dev/null || die "usage: ./init-broker.sh [--rotate|--remove] <app>      apps: $(app_names | xargs)"
f="secrets/$app.amqp"; mkdir -p secrets; chmod 700 secrets

if [ "$mode" = remove ]; then
  if has_user "$app"; then ctl delete_user "$app" >/dev/null; fi
  rm -f "$f"; echo "OK: broker user '$app' is gone"; exit 0
fi

rights "$app"
[ -s secrets/operator.amqp ] || die "run ./up.sh first"
./queues.py apply "$app"
rotated=""
if [ "$mode" = rotate ]; then
  has_user "$app" || die "there is no broker user '$app' yet: run ./init-broker.sh $app"
  new_password > "$f.new"; set_password "$app" "$f.new"; mv "$f.new" "$f"; rotated=1
else
  [ -s "$f" ] || new_password > "$f"
  set_password "$app" "$f"
fi
ctl set_user_tags "$app" >/dev/null
# Topic rights first: without them a user with the write right could send every routing key for a moment.
set_topic_rights "$app" crisper.events "$t_send" "$none"
set_rights "$app" "$none" "$write" "$read"
ctl set_user_limits "$app" '{"max-connections":20,"max-channels":100}' >/dev/null
[ -z "$rotated" ] || ctl close_all_user_connections "$app" "password changed" >/dev/null
echo "OK: broker user '$app' ${rotated:+has a new password and }has its queues and rights"
echo "Its password is in $PWD/$f (mode 600). Address for the app: amqp://$app:<password>@crisper-broker:5672/ (from another VM: the address of this VM)"
