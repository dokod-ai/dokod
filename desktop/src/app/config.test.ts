import assert from "node:assert/strict";
import test from "node:test";

import {
  defaultEndpoints,
  OFFICIAL_APP_ORIGIN,
  OFFICIAL_SESSION_COOKIE_DOMAIN,
  OFFICIAL_UPDATE_FEED_URL,
  resolveEndpoints,
} from "../../daemon/src/config.ts";
import { resolveTeamId, signedBy } from "../../daemon/src/computer/app.ts";

test("默认端点保持官方线上配置不变", () => {
  assert.deepEqual(resolveEndpoints(), {
    appOrigin: OFFICIAL_APP_ORIGIN,
    sessionCookieDomain: OFFICIAL_SESSION_COOKIE_DOMAIN,
    updateFeedUrl: OFFICIAL_UPDATE_FEED_URL,
    diagnosticsProbeUrl: `${OFFICIAL_UPDATE_FEED_URL}/latest-mac.yml`,
  });
  assert.equal(defaultEndpoints.appOrigin, "https://app.dokod.ai");
});

test("自定义默认 Origin 时自动禁用官方 Cookie 域与更新源，且支持显式覆写", () => {
  assert.deepEqual(resolveEndpoints({ appOrigin: "https://app.corp.example/workbench/" }), {
    appOrigin: "https://app.corp.example",
    sessionCookieDomain: undefined,
    updateFeedUrl: undefined,
    diagnosticsProbeUrl: undefined,
  });

  assert.deepEqual(
    resolveEndpoints({
      appOrigin: "https://app.corp.example",
      sessionCookieDomain: "corp.example",
      updateFeedUrl: "https://updates.corp.example/desktop/stable/",
    }),
    {
      appOrigin: "https://app.corp.example",
      sessionCookieDomain: ".corp.example",
      updateFeedUrl: "https://updates.corp.example/desktop/stable",
      diagnosticsProbeUrl: "https://updates.corp.example/desktop/stable/latest-mac.yml",
    },
  );
});

test("非法端点配置在构建/启动时立即报错", () => {
  assert.throws(() => resolveEndpoints({ appOrigin: "http://app.corp.example" }), /DOKOD_DEFAULT_APP_ORIGIN/);
  assert.throws(() => resolveEndpoints({ appOrigin: "not-a-url" }), /DOKOD_DEFAULT_APP_ORIGIN/);
  assert.throws(() => resolveEndpoints({ sessionCookieDomain: "localhost" }), /DOKOD_SESSION_COOKIE_DOMAIN/);
  assert.throws(() => resolveEndpoints({ updateFeedUrl: "http://updates.corp.example" }), /DOKOD_DEFAULT_UPDATE_FEED/);
});

test("Team ID 解析与 codesign requirement 按是否注入区分正式签名与 ad-hoc", () => {
  assert.equal(resolveTeamId(undefined), undefined);
  assert.equal(resolveTeamId("   "), undefined);
  assert.equal(resolveTeamId("ABCD123456"), "ABCD123456");
  assert.throws(() => resolveTeamId("short"), /DOKOD_APPLE_TEAM_ID/);
  assert.throws(() => resolveTeamId("abcd123456"), /DOKOD_APPLE_TEAM_ID/);

  assert.equal(
    signedBy("ai.dokod.mac.computer", "ABCD123456"),
    'anchor apple generic and certificate leaf[subject.OU] = "ABCD123456" and identifier "ai.dokod.mac.computer"',
  );
  assert.equal(
    signedBy("ai.dokod.mac.computer", null),
    'identifier "ai.dokod.mac.computer"',
  );
});
