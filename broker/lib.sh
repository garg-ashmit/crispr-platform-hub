# shellcheck shell=bash
# Shared by up.sh, init-broker.sh, check.sh. Nothing here prints a password; passwords go to rabbitmqctl on stdin, never on a command line.
# shellcheck disable=SC2034
PROJECT=crisper-shared
C="${BROKER_CONTAINER:-crisper-shared-rabbitmq-1}"
umask 077
# No "grep -q" behind a pipe in these scripts: it stops reading early, the program before it then fails, and pipefail reports a fault that is none.
die() { echo "$*" >&2; exit 1; }
ctl() { docker exec "$C" rabbitmqctl -q "$@" </dev/null; }
ctl_in() { docker exec -i "$C" rabbitmqctl -q "$@"; }                       # reads the password from stdin
has_user() { ctl list_users --no-table-headers | cut -f1 | grep -xF -- "$1" >/dev/null; }
new_password() { openssl rand -hex 24; }
# set_password <user> <file>: makes the user, or gives an existing one the password in the file, if it is not its password already
set_password() {
  if ! has_user "$1"; then ctl_in add_user "$1" < "$2" >/dev/null
  elif ! ctl_in authenticate_user "$1" < "$2" >/dev/null 2>&1; then ctl_in change_password "$1" < "$2" >/dev/null; fi
}
# Rights: written only when they differ, because RabbitMQ 4.4 closes the app's open connections at every write, also when nothing changes.
set_rights() {       # <user> <configure> <write> <read>
  [ "$(ctl list_user_permissions "$1" --no-table-headers)" = "$(printf '/\t%s\t%s\t%s' "$2" "$3" "$4")" ] || ctl set_permissions -p / "$@" >/dev/null
}
set_topic_rights() { # <user> <exchange> <write> <read>
  local have; have="$(ctl list_user_topic_permissions "$1" --no-table-headers)"
  grep -xF -- "$(printf '/\t%s\t%s\t%s' "$2" "$3" "$4")" <<<"$have" >/dev/null || ctl set_topic_permissions -p / "$@" >/dev/null
}
app_names() { awk '$1=="send" {print $2}' apps.conf; }
or() { sed -e 's/\./\\./g' -e 's/ /|/g' <<<"$1"; }                            # "a.b c.d" -> a\.b|c\.d   (ONE backslash)
# rights <app>: what apps.conf means as patterns: write, read, t_send (routing keys it may send to crisper.events). "configure" is for nobody: with it an app can build a detour
# around the routing keys, or delete the shared exchanges (tests 2e, 2f).
none='^(?!)'                                                                  # matches nothing, not even an empty name
# shellcheck disable=SC2034
rights() {
  local app="$1" send into from
  send="$(awk -v a="$app" '$1=="send" && $2==a && $3!="-" { $1=$2=""; sub(/^ +/,""); print }' apps.conf)"
  into="$(awk -v a="$app" '$1=="hear" && $2==a && $4!="-" { split($3,p,"."); print p[1] ".retry" }' apps.conf | xargs)"
  from="$(awk -v a="$app" '$1=="hear" && $2==a { print $3, $3 ".dlq"; if ($4!="-") print $3 ".retry" }' apps.conf | xargs)"
  [ -z "$send" ] || into="$(xargs <<<"crisper.events $into")"
  t_send="$none"; [ -z "$send" ] || t_send="^($(or "$send"))\$"
  write="$none"; [ -z "$into" ] || write="^($(or "$into"))\$"
  read="$none"; [ -z "$from" ] || read="^($(or "$from"))\$"                      # .retry and .dlq only so that the app can check that they exist
}
