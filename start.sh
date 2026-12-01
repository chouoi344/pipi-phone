#!/bin/sh
set -eu
cd "$(dirname "$0")"
if ! node -e "const p=require('./package.json');if(require('sharp/package.json').version!==p.dependencies.sharp || require('esbuild/package.json').version!==p.devDependencies.esbuild)process.exit(1);require('sharp')" >/dev/null 2>&1; then
  npm ci --no-audit --no-fund
fi
child=
stop() {
  trap - INT TERM
  if [ -n "$child" ]; then kill -TERM "$child" 2>/dev/null || :; wait "$child" || :; fi
  exit 0
}
trap stop INT TERM
while :; do
  node server.cjs &
  child=$!
  if wait "$child"; then code=0; else code=$?; fi
  child=
  case "$code" in 0|130|143) exit 0 ;; esac
  printf 'Pipi Phone exited (%s); restarting in 2 seconds.\n' "$code" >&2
  sleep 2 &
  child=$!
  wait "$child" || :
  child=
done
