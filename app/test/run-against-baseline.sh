#!/usr/bin/env bash
# Esegue i test di sicurezza contro la baseline insicura (tag v1-insecure).
# Serve a dimostrare che i test riproducono davvero le vulnerabilità:
# devono FALLIRE sulla baseline e PASSARE sul codice corretto.
#
# Uso (dalla cartella app/):  bash test/run-against-baseline.sh [file di test...]
set -u
APP="$(cd "$(dirname "$0")/.." && pwd)"
REF="${BASELINE_REF:-v1-insecure}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

git -C "$APP/.." archive "$REF" app | tar -x -C "$TMP"
echo "Baseline $REF estratta in $TMP/app"

# La baseline usa le dipendenze già installate (NODE_PATH come fallback di require).
export APP_DIR="$TMP/app"
export NODE_PATH="$APP/node_modules"
# La baseline ha le password demo hardcoded: i test usano quelle.
export LEGACY_CREDENTIALS=1

cd "$APP"
if [ "$#" -gt 0 ]; then
  node --test --test-concurrency=1 "$@"
else
  node --test --test-concurrency=1 "test/*.test.js"
fi
