#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../dist/cloud"
tar -xzf tunnel-native-darwin-arm64.tar.gz darwin-arm64/tunnel-native
export DOKOD_TUNNEL_NATIVE_TEST_BINARY="$PWD/darwin-arm64/tunnel-native"
cd ../../daemon
node --import ./tests/isolated-home.mjs --test tests/*.test.mjs
