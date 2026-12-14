#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
if [ -x "$PWD/.bench-runtime/bin/node" ]; then
  export PATH="$PWD/.bench-runtime/bin:$PATH"
  export LD_LIBRARY_PATH="$PWD/.bench-runtime/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi
if ! command -v npm >/dev/null || [ ! -d node_modules/playwright ]; then
  echo 'Follow the first-run setup in docs/benchmark.md before running the suite.' >&2
  exit 1
fi
if [ "${1:-}" = "--eval" ]; then
  shift
  exec npm run eval -- "$@"
fi
exec npm run bench -- "$@"
