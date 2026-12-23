#!/bin/sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null; then
  [ -x dist/duelo-de-tanks ] && exec dist/duelo-de-tanks "$@"
  echo "O jogo precisa do Node.js 20.12 ou mais novo: https://nodejs.org"
  exit 1
fi
[ -d node_modules ] || npm install --omit=dev --no-fund --no-audit || exit 1
exec node src/main.js "$@"
