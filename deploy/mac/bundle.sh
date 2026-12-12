#!/bin/bash
# Bundle a locally built PostgreSQL distribution on Apple Silicon.
set -euo pipefail
cd "$(dirname "$0")/../.."
dest=${1:?Use a new absolute destination path}
pg=${2:?PostgreSQL installation prefix}
license=${3:?PostgreSQL COPYRIGHT path}
deploy/build.sh "$dest" darwin arm64
chmod 700 "$dest"
mkdir "$dest/postgres"
cp -R "$pg/bin" "$pg/lib" "$pg/share" "$dest/postgres/"
cp "$license" "$dest/postgres/COPYRIGHT"
for file in "$dest/postgres/bin/"*; do
  dependency="$(otool -L "$file" | awk '/^\t.*libpq.5.dylib /{sub(/^[[:space:]]+/,"");sub(/ \(compatibility.*/,"");print;exit}')"
  if [[ -n "$dependency" && "$dependency" != @* ]]; then
    install_name_tool -change "$dependency" '@loader_path/../lib/libpq.5.dylib' "$file"
    codesign -s - --force "$file"
  fi
done
