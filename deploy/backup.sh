#!/bin/sh
# Use libpq PG* settings. A backup never carries active browser sessions.
set -eu
umask 077
: "${PGDATABASE:?Set PGDATABASE}"
dir=${1:?Specify the backup directory}
mkdir -p "$dir"
cd "$dir"
name="crona-$(date -u +%Y%m%dT%H%M%SZ)-$$.dump"
trap 'rm -f -- "$name.tmp" "$name.sha256.tmp"' EXIT
pg_dump --format=custom --no-owner --no-acl --exclude-table-data=public.web_sessions --file="$name.tmp" "$PGDATABASE"
pg_restore --list "$name.tmp" >/dev/null
mv "$name.tmp" "$name"
if command -v sha256sum >/dev/null; then
  sha256sum "$name" > "$name.sha256.tmp"
else
  shasum -a 256 "$name" > "$name.sha256.tmp"
fi
mv "$name.sha256.tmp" "$name.sha256"
printf '%s/%s\n' "$PWD" "$name"
