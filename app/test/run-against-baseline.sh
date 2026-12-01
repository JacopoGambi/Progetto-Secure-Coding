#!/usr/bin/env bash
# Esegue i test di sicurezza contro la baseline insicura (tag v1-insecure).
# Serve a dimostrare che i test riproducono davvero le vulnerabilità:
# devono FALLIRE sulla baseline e PASSARE sul codice corretto.
#
# La baseline usa le PROPRIE dipendenze (dal suo package-lock.json),
# installate una volta in una cache locale: le dipendenze del codice
# corretto sono diverse e non vanno mescolate.
#
# Uso (dalla cartella app/):  bash test/run-against-baseline.sh [file di test...]
set -u
APP="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$APP/.." && pwd)"
REF="${BASELINE_REF:-v1-insecure}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

git -C "$ROOT" archive "$REF" app | tar -x -C "$TMP"
echo "Baseline $REF estratta in $TMP/app"

CACHE="$ROOT/.baseline-deps/$REF"
if [ ! -d "$CACHE/node_modules" ] || ! cmp -s "$TMP/app/package-lock.json" "$CACHE/package-lock.json"; then
  echo "Installazione delle dipendenze della baseline in $CACHE ..."
  rm -rf "$CACHE" && mkdir -p "$CACHE"
  cp "$TMP/app/package.json" "$TMP/app/package-lock.json" "$CACHE/"
  (cd "$CACHE" && npm ci --no-audit --no-fund --loglevel=error) || { echo "npm ci fallito"; exit 1; }
fi

export APP_DIR="$TMP/app"
export NODE_PATH="$CACHE/node_modules"
# La baseline ha le password demo hardcoded: i test usano quelle.
export LEGACY_CREDENTIALS=1

cd "$APP"
if [ "$#" -gt 0 ]; then
  node --test --test-concurrency=1 "$@"
else
  node --test --test-concurrency=1 "test/*.test.js"
fi
