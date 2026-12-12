#!/bin/sh
# Build the same API and Vite assets for the requested native target.
set -eu
cd "$(dirname "$0")/.."
dest=${1:?Provide a new absolute destination directory}
case "$dest" in /*) ;; *) echo 'Use an absolute path' >&2; exit 1 ;; esac
test ! -e "$dest" || { echo 'Destination already exists' >&2; exit 1; }
target=${2:-linux}
arch=${3:-amd64}
(cd frontend && npm ci --no-fund --no-audit && npm run build)
mkdir -p "$dest/bin"
(cd backend && export CGO_ENABLED=0 GOOS="$target" GOARCH="$arch" &&
 go build -trimpath -tags timetzdata -o "$dest/bin/crona" ./cmd/api &&
 go build -trimpath -o "$dest/bin/migrate" ./cmd/migrate)
cp -R frontend/dist "$dest/public"
cp deploy/backup.sh deploy/restore-check.sh "$dest/bin/"
cp backend/OPERATIONS.md backend/BACKTEST.md deploy/README.md "$dest"
mkdir -p "$dest/licenses"
for dep in react react-dom scheduler zod; do
  cp "frontend/node_modules/$dep/LICENSE" "$dest/licenses/$dep.txt"
done
cp "$(go env GOROOT)/LICENSE" "$dest/licenses/go.txt"
(cd backend && go list -m -f '{{if not .Main}}{{.Dir}}{{end}}' all) | while read -r mod; do
  for f in "$mod"/LICENSE "$mod"/LICENSE.txt "$mod"/LICENSE.md "$mod"/LICENCE; do
    if [ -f "$f" ]; then
      cp "$f" "$dest/licenses/$(basename "$mod").txt"
      break
    fi
  done
done
mkdir -p "$dest/examples"
cp backend/examples/*.py "$dest/examples/"
case "$target" in
 linux) cp -R deploy/linux "$dest/";;
 darwin) cp deploy/mac/*.command "$dest/";;
esac
