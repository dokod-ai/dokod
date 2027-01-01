#!/usr/bin/env bash
# Desktop CI: the daemon tests mostly wait, so the source checks and packaging run next to them.
set -euo pipefail
cd "$(dirname "$0")/.."
logs=$(mktemp -d)

# test:daemon also type checks the daemon.
pnpm run test:daemon > "$logs/daemon" 2>&1 &
daemon=$!

failed=()
check() {
  echo "::group::$*"
  "$@" || failed+=("$*")
  echo "::endgroup::"
}
check go -C agent-host test ./...
check go -C native/dokod-browser test ./...
check pnpm run typecheck
check pnpm test
check pnpm run package:dir

wait "$daemon" || failed+=("pnpm run test:daemon")
echo "::group::pnpm run test:daemon"
cat "$logs/daemon"
echo "::endgroup::"

if (( ${#failed[@]} > 0 )); then
  printf '::error::Failed: %s\n' "${failed[@]}"
  exit 1
fi
