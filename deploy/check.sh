#!/usr/bin/env bash
# Run only against an isolated, local PostgreSQL test cluster.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${PGHOST:?Specify an absolute local PostgreSQL socket directory}"
: "${PGUSER:?Set the local test role}"
[[ "$PGHOST" = /* && "$PGHOST" != *"?"* && "$PGHOST" != *"&"* ]]
export PGPORT="${PGPORT:-5432}" PGDATABASE="crona_ci_$$_$(date +%s)"
export DB_HOST='' DB_USER="$PGUSER" DB_NAME="$PGDATABASE" DB_PASSWORD="" DB_PORT="$PGPORT"
export TEST_DATABASE_URL="postgres://$PGUSER@/$PGDATABASE?host=$PGHOST&port=$PGPORT"
export APP_HOST=127.0.0.1 APP_PORT="${CRONA_TEST_PORT:-51982}" CRONA_ENV=development
export CRONA_STATIC="$PWD/frontend/dist" CRONA_TEST_URL="http://127.0.0.1:$APP_PORT"
export CRONA_TEST_ADMIN="$(openssl rand -hex 32)" CRONA_TEST_COMPANY="$(openssl rand -hex 32)"
export CRONA_API_KEYS="{\"$CRONA_TEST_ADMIN\":\"*\",\"$CRONA_TEST_COMPANY\":\"11111111-1111-4111-8111-111111111111\"}"
export CRONA_API_KEYS_FILE=""
tmp="$(mktemp -d)"
createdb -T template0 "$PGDATABASE"
finish() {
  if [[ -n ${server:-} ]]; then kill -TERM "$server" 2>/dev/null || true; wait "$server" || true; fi
  dropdb "$PGDATABASE"
  rm -rf "$tmp"
}
trap finish EXIT
(cd frontend && npm ci --no-fund --no-audit && npm run test:assistant && npm run build)
(cd backend && go run ./cmd/migrate && go vet ./... && go test -race -v -count=1 ./... && go build -o "$tmp/api" ./cmd/api)
python3 -B -m unittest discover -s backend/examples
psql -X -v ON_ERROR_STOP=1 -c "INSERT INTO businesses(id,name) VALUES ('11111111-1111-4111-8111-111111111111', 'Проверка роли')"
"$tmp/api" >"$tmp/server.log" 2>&1 &
server=$!
curl --retry 5 --retry-connrefused --retry-delay 1 -fsS "$CRONA_TEST_URL/api/ready"
kill -0 "$server"
CRONA_DEMO_KEY="$CRONA_TEST_ADMIN" python3 -B backend/examples/cafe.py
(cd frontend && npm run test:e2e)
dump="$(deploy/backup.sh "$tmp/saved")"
restored="$(deploy/restore-check.sh "$dump" | tail -1)"
[[ "$restored" =~ ^crona_restore_[0-9]+_[0-9]+$ ]]
digest="SELECT md5(string_agg(to_jsonb(r)::text, ',' ORDER BY r.business_id,r.external_id)) FROM receipts r"
before=$(psql -XAtc "$digest")
after=$(psql -XAt -d "$restored" -c "$digest")
[[ -n "$before" && "$before" == "$after" ]]
dropdb "$restored"
echo "Verified receipt digest after restore"
