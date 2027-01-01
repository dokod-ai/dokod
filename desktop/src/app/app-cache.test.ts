import assert from "node:assert/strict";
import { test } from "node:test";
import type { WebContents } from "electron";

import { attachAppCache } from "./app-cache.ts";

function workbench(clearCache: () => Promise<void> = async () => {}) {
  const cleared: unknown[] = [];
  let clear: ((event: unknown) => Promise<boolean>) | undefined;
  const contents = {
    ipc: { handle: (_channel: string, handler: typeof clear) => { clear = handler; } },
    session: {
      clearCache: async () => { cleared.push("http"); await clearCache(); },
      clearCodeCaches: async () => { cleared.push("code"); },
      clearStorageData: async (options?: { storages?: string[] }) => { cleared.push(...options?.storages ?? ["everything"]); },
    },
  } as unknown as WebContents;
  return { contents, cleared, clear: () => clear!({ senderFrame: null }) };
}

test("clearing the cache leaves the login, settings and local data alone", async () => {
  const { contents, cleared, clear } = workbench();
  attachAppCache(contents, () => true);
  assert.equal(await clear(), true);
  assert.deepEqual(cleared.sort(), ["cachestorage", "code", "http", "serviceworkers", "shadercache"]);
});

test("only the workbench may clear the cache", async () => {
  const { contents, cleared, clear } = workbench();
  attachAppCache(contents, () => false);
  assert.equal(await clear(), false);
  assert.deepEqual(cleared, []);
});

test("a cache that could not be cleared is reported", async t => {
  t.mock.method(console, "warn", () => {});
  const { contents, clear } = workbench(async () => { throw new Error("busy"); });
  attachAppCache(contents, () => true);
  assert.equal(await clear(), false);
});
