#!/bin/sh
# Only create a new database. Never overwrite or drop the live one.
set -eu
: "${1:?Provide a trusted dump produced by backup.sh}"
name=$(basename "$1")
cd "$(dirname "$1")"
case "$name" in crona-*.dump) ;; *) echo 'Unexpected dump name' >&2; exit 1 ;; esac
expected=$(awk 'NR==1 {print $1}' "$name.sha256")
if command -v sha256sum >/dev/null; then
  actual=$(sha256sum "$name" | awk '{print $1}')
else
  actual=$(shasum -a 256 "$name" | awk '{print $1}')
fi
test -n "$expected" && test "$expected" = "$actual" || { echo 'Checksum mismatch' >&2; exit 1; }
target="crona_restore_$(date -u +%Y%m%d%H%M%S)_$$"
createdb -T template0 "$target"
echo "Checking $target"
pg_restore --single-transaction --exit-on-error --no-owner --no-acl --dbname="$target" "$name"
psql -X --dbname="$target" -v ON_ERROR_STOP=1 <<'SQL'
SELECT (SELECT count(*) FROM businesses) AS businesses,
       (SELECT count(*) FROM receipts) AS receipts,
       (SELECT count(*) FROM import_history) AS imports,
       (SELECT count(*) FROM web_sessions) AS sessions;
DO $$ BEGIN
 IF EXISTS(SELECT FROM web_sessions) THEN RAISE EXCEPTION 'Session data in backup'; END IF;
END $$;
SQL
echo "$target"
