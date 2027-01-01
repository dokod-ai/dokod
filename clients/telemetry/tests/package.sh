#!/usr/bin/env bash
# Run outside the workspace so local files cannot hide an incomplete tarball,
# and verify pure ES2022 declarations without DOM or Node global types.
set -euo pipefail
root=$PWD
project=$(mktemp -d)
trap 'rm -rf "$project"' EXIT
cd "$project"
echo '{"private":true,"type":"module"}' > package.json
npm install --offline --ignore-scripts --no-fund --no-audit "$root/output/telemetry/dokod-telemetry.tgz"
cat > check.mts <<'TS'
import {
  DATAFINDER_RESERVED_KEYS,
  createTelemetryReporter,
  createWebId,
  isAllowedTelemetryPropertyKey,
  normalizeDurationMs,
  normalizeOpaqueId,
  normalizeTelemetryCode,
  parseDataFinderConfig,
  type TelemetryFetchInit,
  type TelemetryReporter,
} from "@dokod/telemetry";

const config = parseDataFinderConfig({
  appId: 1234,
  channelDomain: "https://analytics.example",
  environment: "test",
});
if (!config) throw new Error("Expected valid DataFinderConfig");
if (!DATAFINDER_RESERVED_KEYS.has("user_id")) throw new Error("Missing reserved key");
if (!isAllowedTelemetryPropertyKey("ready_ms")) throw new Error("Expected allowed key");
if (normalizeDurationMs(42.6) !== 43) throw new Error("Expected rounded ms");
if (normalizeTelemetryCode("  NET_ERR ") !== "net_err") throw new Error("Expected code");
if (normalizeOpaqueId("boot-123") !== "boot-123") throw new Error("Expected opaque id");

const calls: Array<{ url: string; init: TelemetryFetchInit | undefined }> = [];
const reporter: TelemetryReporter = createTelemetryReporter({
  fetcher: async (url, init) => {
    calls.push({ url, init });
    return { status: 200, json: async () => ({ e: 0 }) };
  },
  now: () => 1_730_000_000_000,
  randomUUID: () => "evt-pack-1",
});
if (reporter.dispose.length !== 0) {
  throw new Error("Expected zero-arg sync dispose()");
}
reporter.track("pack.pending", { step: 1 });
if (!reporter.activate({ webId: createWebId(), accountId: "acct-pack", config })) {
  throw new Error("Expected reporter activation");
}
await reporter.flush();
await reporter.close();

if (calls.length !== 1 || calls[0]?.url !== "https://analytics.example/list") {
  throw new Error("Expected exactly one DataFinder POST call");
}
TS
"$root/clients/telemetry/node_modules/.bin/tsc" \
  --strict \
  --noEmit \
  --target es2022 \
  --lib es2022 \
  --types "" \
  --module nodenext \
  --moduleResolution nodenext \
  check.mts
node check.mts
