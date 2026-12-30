#!/bin/sh
# runs the server tests in a throwaway container with a temporary database.
# it has no network and never sees the real .env, config.json or data folder.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IMAGE="$(sed -n 's/^ *image: *//p' "$ROOT/compose.yml" | head -1)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/app" "$TMP/data" "$TMP/dashboard/uploads"
cp -R "$ROOT/app/server.js" "$ROOT/app/lib" "$ROOT/app/apps" "$TMP/app/"
docker run --rm --network none --memory 200m \
  -v "$TMP/app:/app" -v "$TMP/data:/data" -v "$TMP/dashboard:/dashboard" \
  -v "$ROOT/tests:/tests:ro" -v "$ROOT/notes.schema.sql:/schema.sql:ro" \
  -w /tests "$IMAGE" bun /tests/server.js
