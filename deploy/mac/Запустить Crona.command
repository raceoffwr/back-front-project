#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
base=$PWD
export PATH="$base/postgres/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export PGDATA="$base/data" PGHOST="$base/socket" PGPORT=51974 PGDATABASE=crona_local PGUSER=crona_local
export DB_USER="$PGUSER" DB_PASSWORD="" DB_NAME="$PGDATABASE" DB_HOST="" DB_PORT="$PGPORT"
export APP_HOST=127.0.0.1 APP_PORT=51973 CRONA_STATIC="$base/public" CRONA_ENV=development
unset CRONA_API_KEYS
export CRONA_API_KEYS_FILE="$base/keys.json"
url="http://127.0.0.1:$APP_PORT/?date=2026-12-07"
keyfile="$base/Ключ для входа.txt"
show_ui() {
  printf 'Для входа откройте «Ключ для входа.txt» в папке Crona. Никому не передавайте этот файл.\n%s\n' "$url"
  if [[ ${CRONA_NO_OPEN:-0} != 1 ]]; then open "$url"; fi
}
if [[ -f api.pid ]] && kill -0 "$(cat api.pid)" 2>/dev/null && curl -fsS "http://127.0.0.1:$APP_PORT/api/ready" >/dev/null; then
  show_ui
  exit 0
fi
mkdir -p socket logs backups
chmod 700 socket logs backups
if [[ ! -s "$PGDATA/PG_VERSION" ]]; then
  initdb -U "$PGUSER" -D "$PGDATA" --auth-local=trust --auth-host=reject --encoding=UTF8 --locale=C > logs/init.log
fi
if [[ ! -e keys.json ]]; then
  openssl rand -hex 32 > "$keyfile"
  printf '{"%s":"*"}\n' "$(cat "$keyfile")" > keys.json
fi
pg_ctl -D "$PGDATA" -l "$base/logs/database.log" -o "-h '' -k '$PGHOST' -p $PGPORT" -w start
shutdown_crona() {
  if [[ -n ${api:-} ]]; then
    kill -TERM "$api" 2>/dev/null || true
    wait "$api" 2>/dev/null || true
    rm -f api.pid
  fi
  pg_ctl -D "$PGDATA" -m fast -w stop || true
}
trap shutdown_crona EXIT
trap 'exit 0' INT TERM HUP
if [[ $(psql -X -d postgres -Atc "SELECT 1 FROM pg_database WHERE datname='crona_local'") != 1 ]]; then
  createdb "$PGDATABASE"
fi
bin/migrate
bin/crona >> logs/api.log 2>&1 &
api=$!
echo "$api" > api.pid
for ((tries=0; tries<60; tries++)); do
  if curl -fs "http://127.0.0.1:$APP_PORT/api/ready" >/dev/null; then break; fi
  sleep .2
done
kill -0 "$api"
curl -fsS "http://127.0.0.1:$APP_PORT/api/ready" >/dev/null
if [[ ! -e demo-ready && $(psql -X -Atc 'SELECT count(*) FROM businesses') == 0 ]]; then
  CRONA_DEMO_KEY="$(cat "$keyfile")" python3 -B examples/cafe.py
  touch demo-ready
fi
bin/backup.sh "$base/backups"
show_ui
echo 'Оставьте это окно открытым. Для остановки нажмите Control+C.'
wait "$api"
