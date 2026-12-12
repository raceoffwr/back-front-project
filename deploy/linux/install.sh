#!/bin/bash
# First installation on a dedicated Linux host, not an in-place upgrade.
set -euo pipefail
domain="${1:?Supply the public DNS name}"
[[ $domain =~ ^([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$ && $EUID -eq 0 ]]
cd "$(dirname "$0")/.."
for tool in systemctl runuser psql pg_dump pg_restore curl python3; do command -v "$tool" >/dev/null; done
test -x /usr/bin/caddy
test ! -e /opt/crona && test ! -e /etc/crona || { echo "Existing deployment, see upgrade instructions" >&2; exit 1; }
if systemctl is-active --quiet caddy; then echo "Ports 80/443 must be available. The existing Caddy service was left untouched." >&2; exit 1; fi
if ! id caddy >/dev/null 2>&1; then useradd --system --user-group --no-create-home --shell /usr/sbin/nologin caddy; fi
for role in crona_owner crona; do
  useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$role"
  runuser -u postgres -- createuser --no-createdb --no-createrole --no-superuser "$role"
done
runuser -u postgres -- createdb -O crona_owner crona
install -d -m 0755 /opt/crona
cp -R bin public linux /opt/crona/
chown -R root:root /opt/crona
chmod -R a+rX,go-w /opt/crona
cd /opt/crona
install -d -m 0750 -g crona /etc/crona
install -d -m 0700 /etc/crona-edge
install -d -m 0700 -o crona_owner /var/backups/crona
printf 'CRONA_DOMAIN=%s\n' "$domain" >/etc/crona-edge/domain
python3 linux/access.py admin
runuser -u crona_owner -- env PGHOST=/var/run/postgresql DB_PORT=5432 DB_USER=crona_owner DB_NAME=crona bin/migrate
runuser -u crona_owner -- psql -X -v ON_ERROR_STOP=1 -d crona -f linux/grants.sql
CRONA_DOMAIN="$domain" /usr/bin/caddy validate --config linux/Caddyfile --adapter caddyfile
install -m 0644 linux/*.service linux/*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now crona.service
curl --retry 8 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:51820/api/ready
systemctl start crona-backup.service
systemctl enable --now crona-backup.timer crona-edge.service
curl --retry 10 --retry-connrefused --retry-delay 3 -fsS "https://$domain/api/ready"
