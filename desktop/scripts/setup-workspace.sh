#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

daemon_only=false
for arg in "$@"; do
  case "$arg" in
    --daemon) daemon_only=true ;;
    *)
      echo "Usage: scripts/setup-workspace.sh [--daemon]" >&2
      exit 2
      ;;
  esac
done

registry="ghcr.io/dokod-ai"
mkdir -p dist/cloud/bin

# Local integration can stage the exact same bytes before the CI upload.
fetch_layer() {
  local package="$1" file="dist/cloud/$2" digest
  digest=$(node -p "require('./workspace-release.json').$3.sha256")
  if [[ ! -f "$file" ]] || ! printf '%s  %s\n' "$digest" "$file" | shasum -a 256 -c - >/dev/null; then
    oras blob fetch --output "$file" "$registry/$package@sha256:$digest"
  fi
  printf '%s  %s\n' "$digest" "$file" | shasum -a 256 -c -
}

# dokod.app carries the pinned Agent VM image. Its manifest pins every layer.
fetch_image() {
  local version digest temp
  version=$(node -p 'require("./workspace-release.json").agentVM.version')
  digest=$(node -p 'require("./workspace-release.json").agentVM.sha256')
  if ! printf '%s  %s\n' "$digest" dist/agent-vm/manifest.json | shasum -a 256 -c - >/dev/null 2>&1; then
    temp=$(mktemp -d dist/.agent-vm-XXXXXX)
    oras pull "$registry/dokod-agent-vm:$version" -o "$temp"
    printf '%s  %s\n' "$digest" "$temp/manifest.json" | shasum -a 256 -c -
    # Replace the whole directory, so no layer of an older image stays behind.
    rm -rf dist/agent-vm
    mv "$temp" dist/agent-vm
  fi
}

if [[ "$daemon_only" == false ]]; then
  fetch_image
  fetch_layer tsh-runtime native-gateway.tar.gz nativeGateway
fi
fetch_layer tunnel-native tunnel-native-darwin-arm64.tar.gz tunnelNative
fetch_layer dokod-workspace-service-darwin-arm64 bin/dokod-workspace-service workspaceService
service=dist/cloud/bin/dokod-workspace-service
chmod 755 "$service"
test "$("$service" version)" = "$(node -p 'require("./workspace-release.json").workspaceService.version')"
