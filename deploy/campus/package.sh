#!/bin/sh
# Use --built only immediately after a clean build:cloud, e.g. in CI.
set -eu
dest=${1:?Specify the absolute path for the .tar.gz archive}
case "$dest" in /*.tar.gz) ;; *) echo "Use an absolute .tar.gz path" >&2; exit 1 ;; esac
if [ -e "$dest" ] || [ -e "$dest.sha256" ]; then
  echo "Output already exists. Choose a new release filename." >&2
  exit 1
fi
cd "$(dirname "$0")/../.."
case "${2:-}" in
  '') (cd frontend && npm ci && npm run build:cloud) ;;
  --built) ;;
  *) exit 1 ;;
esac
test -s frontend/dist/demo.json
test -s frontend/dist/live/crona.bin
grep -q 'account=1' frontend/dist/assets/index-*.js
grep -q 'Зарегистрироваться' frontend/dist/assets/CloudAccess-*.js
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
base=$stage/Crona
mkdir -p "$base/frontend" "$base/cloud/app" "$base/cloud/runtime" "$base/cloud/drizzle"
cp -R frontend/dist "$base/frontend/"
cp cloud/runtime/*.mjs "$base/cloud/runtime/"
cp cloud/drizzle/*.sql "$base/cloud/drizzle/"
cp cloud/app/auth.mjs cloud/app/accounts.mjs cloud/app/team.mjs "$base/cloud/app/"
cp deploy/campus/Dockerfile deploy/campus/README.md compose.yaml "$base/"
printf '%s\n' '*' '!frontend' '!cloud' > "$base/.dockerignore"
COPYFILE_DISABLE=1 tar -czf "$dest" --exclude=.DS_Store --exclude='._*' -C "$stage" Crona
cd "$(dirname "$dest")"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$(basename "$dest")" > "$dest.sha256"
else
  shasum -a 256 "$(basename "$dest")" > "$dest.sha256"
fi
cat "$dest.sha256"
