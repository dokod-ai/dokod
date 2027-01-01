import assert from "node:assert/strict";
import { test } from "node:test";
import { syncDesktopAssetCache } from "./desktopAssetCache.ts";

function fakeHost({ shell, enabled }: { shell: object | undefined; enabled: boolean }) {
  const calls: string[] = [];
  const registration = (scriptURL: string, scope = "https://dokod.example/workbench/") => ({
    scope,
    active: { scriptURL },
    waiting: null,
    installing: null,
    unregister: async () => (calls.push(`unregister ${new URL(scriptURL).pathname} (${new URL(scope).pathname})`), true),
  });
  return {
    calls,
    host: {
      window: shell === undefined ? {} : { dokodDesktop: shell },
      enabled,
      serviceWorker: {
        register: async (url: string | URL, options?: RegistrationOptions) => {
          calls.push(`register ${String(url)} ${JSON.stringify(options)}`);
          return {} as ServiceWorkerRegistration;
        },
        getRegistrations: async () =>
          [
            registration("https://dokod.example/workbench/asset-cache.js"),
            registration("https://dokod.example/workbench/voice-input/other-worker.js"),
          ] as unknown as ServiceWorkerRegistration[],
      },
      caches: { delete: async (name: string) => (calls.push(`delete ${name}`), true) },
    },
  };
}

test("a desktop shell offering the cache installs it at root scope and drops legacy /workbench/ registrations", async () => {
  const { host, calls } = fakeHost({ shell: { assetCache: true }, enabled: true });
  await syncDesktopAssetCache(host);
  assert.deepEqual(calls, [
    'register /workbench/asset-cache.js {"scope":"/","updateViaCache":"none"}',
    "unregister /workbench/asset-cache.js (/workbench/)",
  ]);
});

test("with the deployment's switch off the desktop drops the cache worker and its copies only", async () => {
  const { host, calls } = fakeHost({ shell: { assetCache: true }, enabled: false });
  await syncDesktopAssetCache(host);
  assert.deepEqual(calls, ["unregister /workbench/asset-cache.js (/workbench/)", "delete dokod-workbench-assets"]);
});

test("browsers and desktop shells that do not offer the cache never touch service workers", async () => {
  for (const shell of [undefined, {}, { assetCache: "yes" }]) {
    for (const enabled of [true, false]) {
      const { host, calls } = fakeHost({ shell, enabled });
      await syncDesktopAssetCache(host);
      assert.deepEqual(calls, [], JSON.stringify({ shell, enabled }));
    }
  }
});
