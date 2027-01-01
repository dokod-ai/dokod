#!/usr/bin/env bash
# Publish the verified desktop release, Computer component, and Agent VM layers to the dokod.ai feed
# (https://dokod.ai/desktop, bucket prefix desktop/).
# The feed (stable/latest-mac.yml) is switched last, with a generation precondition, and only forward.
set -euo pipefail
cd "$(dirname "$0")/../release"
bucket=${DOKOD_DESKTOP_RELEASE_BUCKET:?missing release bucket}
prefix=desktop
cdn="https://dokod.ai/$prefix"
version=${DESKTOP_VERSION:?missing planned release version}
component=$(node -p 'require("./components.json").computer.version')
computer="dokod-computer-$component-mac-arm64.tar.xz"
dmg="dokod-$version-mac-arm64.dmg"
zip="dokod-$version-mac-arm64.zip"
# Only an explicit stable release with a stable version may reach the feed.
case "${RELEASE_CHANNEL:?missing release channel}" in
  preview) pattern='^[0-9]+\.[0-9]+\.[0-9]+-preview\.[0-9]+\.[0-9]+$' ;;
  stable)  pattern='^[0-9]+\.[0-9]+\.[0-9]+$' ;;
  *) exit 1 ;;
esac
if ! [[ "$version" =~ $pattern ]]; then
  echo "Version $version does not match channel $RELEASE_CHANNEL." >&2
  exit 1
fi
test "$(node -p 'require("./components.json").computer.url')" = "$cdn/components/computer/v$component/$computer"
printf '%s  %s\n' "$(node -p 'require("./components.json").computer.sha256')" "$computer" | shasum -a 256 -c -

put() {
  local key=$1 file=$2 mime
  case "$file" in
    *.dmg) mime=application/x-apple-diskimage ;;
    *.zst) mime=application/zstd ;;
    *.xz) mime=application/x-xz ;;
    *.zip) mime=application/zip ;;
    *.json) mime=application/json ;;
    *.yml) mime=text/yaml ;;
  esac
  # --no-clobber leaves an existing object alone (a retry); check() then confirms it holds exactly these bytes.
  # The publisher account can create objects but not read them, so verification goes through the public URL.
  gcloud storage cp --no-clobber --content-type="$mime" \
    --cache-control='public,max-age=31536000,immutable' "$file" "gs://$bucket/$prefix/$key"
}

check() {
  curl -fsSL --retry 5 --retry-all-errors --max-time 240 "$cdn/$1" -o "$RUNNER_TEMP/download"
  cmp "$2" "$RUNNER_TEMP/download"
}

if [[ "$RELEASE_CHANNEL" == stable || "$component" == *-preview.* ]]; then
  put "components/computer/v$component/$computer" "$computer"
fi
check "components/computer/v$component/$computer" "$computer"
image=$(node -p 'require("../workspace-release.json").agentVM.version')
layers=$(node ../scripts/agent-vm-layers.mjs agent-vm)
for layer in $layers; do
  key="components/agent-vm/$image/$layer"
  put "$key" "agent-vm/$layer"
  check "$key" "agent-vm/$layer"
done

if [[ "$RELEASE_CHANNEL" == preview ]]; then
  put "v$version/$dmg" "$dmg"
  check "v$version/$dmg" "$dmg"
  printf 'Desktop %s · Computer %s\n\nPreview [DMG](%s/v%s/%s)\n' \
    "$version" "$component" "$cdn" "$version" "$dmg" >> "$GITHUB_STEP_SUMMARY"
  exit 0
fi

feed="gs://$bucket/$prefix/stable/latest-mac.yml"
for file in "$dmg" "$zip" components.json latest-mac.yml; do
  put "v$version/$file" "$file"
done
check "v$version/components.json" components.json
check "v$version/latest-mac.yml" latest-mac.yml
for file in "$dmg" "$zip"; do
  put "stable/$file" "$file"
  check "stable/$file" "$file"
done

generation=0
current=
if gcloud storage objects describe "$feed" --format='value(generation)' > "$RUNNER_TEMP/generation" 2> /dev/null; then
  generation=$(cat "$RUNNER_TEMP/generation")
  gcloud storage cat "$feed" > "$RUNNER_TEMP/current.yml"
  current=$(awk '/^version:/ {print $2}' "$RUNNER_TEMP/current.yml")
fi
if [[ -n "$current" ]]; then
  if cmp -s latest-mac.yml "$RUNNER_TEMP/current.yml"; then
    echo "The dokod.ai feed already points at $version."
    exit 0
  fi
  if [[ "$current" == "$version" ]]; then
    echo "The dokod.ai feed has $version with different contents." >&2
    exit 1
  fi
  if [[ "$(printf '%s\n%s\n' "$current" "$version" | sort -V | tail -1)" != "$version" ]]; then
    if [[ -n "${GITHUB_OUTPUT:-}" ]]; then echo 'superseded=true' >> "$GITHUB_OUTPUT"; fi
    echo "The dokod.ai feed is at $current, newer than $version; leaving it."
    exit 0
  fi
fi
gcloud storage cp --if-generation-match="$generation" --content-type=text/yaml --cache-control=no-cache \
  latest-mac.yml "$feed"
check stable/latest-mac.yml latest-mac.yml
printf 'Desktop %s · Computer %s\n\n[DMG](%s/v%s/%s) · [ZIP](%s/v%s/%s)\n' \
  "$version" "$component" "$cdn" "$version" "$dmg" "$cdn" "$version" "$zip" >> "$GITHUB_STEP_SUMMARY"
