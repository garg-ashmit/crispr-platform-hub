#!/bin/sh
# Runs once on an empty data directory (DATABASES.txt rule 5):
#   staff_migrate  owns the schema, runs migrations (job)     staff_app  the app: reads and writes rows, changes no tables     staff_ro  for a later replica, no login
# With the arguments "database NAME" it only makes another empty database (restore.sh); roles and passwords stay.
set -eu
DB="${2:-staff}"
q() { psql -v ON_ERROR_STOP=1 --username postgres "$@"; }
if [ "${1:-}" != database ]; then
q <<SQL
CREATE ROLE staff_migrate LOGIN PASSWORD '${STAFF_MIGRATE_PASSWORD}';
CREATE ROLE staff_app     LOGIN PASSWORD '${STAFF_APP_PASSWORD}';
CREATE ROLE staff_ro      NOLOGIN;
SQL
fi
q <<SQL
CREATE DATABASE $DB OWNER staff_migrate ENCODING 'UTF8' LC_COLLATE 'C.UTF-8' LC_CTYPE 'C.UTF-8' TEMPLATE template0;
REVOKE ALL ON DATABASE $DB FROM PUBLIC;
GRANT CONNECT ON DATABASE $DB TO staff_app, staff_ro;
SQL
q -d "$DB" <<SQL
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO staff_migrate;
SQL
echo "database $DB ready"
