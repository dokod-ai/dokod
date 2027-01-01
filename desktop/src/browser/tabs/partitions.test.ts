import assert from "node:assert/strict";
import test from "node:test";

import {
  BROWSER_DEFAULT_PARTITION,
  EphemeralSlotPool,
  WORKBENCH_PARTITION,
  isAllowedBrowserPartition,
  isEphemeralPartition,
  scrubEphemeralSession,
} from "./partitions.ts";

test("工作台分区永远不允许接入本地浏览器或 CDP 代理", () => {
  assert.equal(isAllowedBrowserPartition(WORKBENCH_PARTITION), false);
  assert.equal(isAllowedBrowserPartition("persist:other-app"), false);
  assert.equal(isAllowedBrowserPartition("dokod-browser-ephemeral-slot-"), false);
  assert.equal(isAllowedBrowserPartition("persist:dokod-browser-ephemeral-slot-0"), false);
  assert.equal(isAllowedBrowserPartition(BROWSER_DEFAULT_PARTITION), true);
  assert.equal(isAllowedBrowserPartition("dokod-browser-ephemeral-slot-0"), true);
  assert.equal(isEphemeralPartition("dokod-browser-ephemeral-slot-5"), true);
  assert.equal(isEphemeralPartition(BROWSER_DEFAULT_PARTITION), false);
});

test("无痕空间不限数量，洗白完成前绝不重分配，之后复用", async () => {
  const pool = new EphemeralSlotPool();
  const slots = new Set(Array.from({ length: 40 }, (_, i) => pool.acquire(`ctx-${i}`)));
  assert.equal(slots.size, 40);
  assert.ok([...slots].every(isAllowedBrowserPartition));
  const first = pool.acquire("ctx-0");

  let finishScrub!: () => void;
  const released = pool.release("ctx-0", () => new Promise<void>((resolve) => { finishScrub = resolve; }));
  assert.equal(slots.has(pool.acquire("ctx-during-scrub")), false);

  finishScrub();
  await released;
  assert.equal(pool.acquire("ctx-reused"), first);
});

test("没洗干净的无痕空间不再使用", async () => {
  const pool = new EphemeralSlotPool();
  const slot = pool.acquire("ctx-0");
  await assert.rejects(pool.release("ctx-0", () => Promise.reject(new Error("scrub failed"))));
  assert.notEqual(pool.acquire("ctx-1"), slot);
});

test("scrubEphemeralSession 先断连接再清空全部存储与缓存", async () => {
  const calls: string[] = [];
  await scrubEphemeralSession({
    closeAllConnections: async () => {
      calls.push("closeAllConnections");
    },
    clearStorageData: async () => {
      calls.push("clearStorageData");
    },
    clearCache: async () => {
      calls.push("clearCache");
    },
    clearAuthCache: async () => {
      calls.push("clearAuthCache");
    },
    clearHostResolverCache: async () => {
      calls.push("clearHostResolverCache");
    },
  });
  assert.equal(calls[0], "closeAllConnections");
  assert.equal(calls.length, 5);
});
