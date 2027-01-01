import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { WorkspaceMetrics } from "@dokod/sdk";
import type { ComputerRecord } from "../../computer-directory/contract";
import {
  WORKSPACE_METRICS_FRESHNESS_MS,
  nextWorkspaceOverloadExpiryMs,
  workspaceOverload,
} from "./workspaceOverload.ts";

function makeComputer(overrides: Partial<ComputerRecord> = {}): ComputerRecord {
  return {
    computerId: "mac",
    kind: "local",
    name: "Mac",
    status: "ready",
    platform: "macos",
    osVersion: "",
    cpuArch: "arm64",
    createdAt: "",
    failureCode: "",
    cpuCount: 8,
    memoryMib: 16384,
    diskMib: 512000,
    diskResizable: false,
    workRegion: "",
    ...overrides,
  };
}

function makeMetrics(
  obs: Partial<{
    sampledAt: number;
    cpuUsedPct: number;
    memoryUsed: number;
    memoryTotal: number;
    diskUsed: number;
    diskTotal: number;
    diskAvail: number;
  }> = {},
  options: { stale?: boolean; origin?: "live" | "snapshot" } = {},
): WorkspaceMetrics {
  return {
    available: true,
    observationOrigin: options.origin ?? "live",
    stale: options.stale ?? false,
    observation: {
      sampledAt: obs.sampledAt ?? 1_000_000,
      cpuCount: 8,
      cpuUsedPct: obs.cpuUsedPct ?? 20,
      memoryUsed: obs.memoryUsed ?? 40,
      memoryTotal: obs.memoryTotal ?? 100,
      memoryCache: 0,
      diskUsed: obs.diskUsed ?? 50,
      diskTotal: obs.diskTotal ?? 100,
      ...(obs.diskAvail !== undefined ? { diskAvail: obs.diskAvail } : {}),
    },
  };
}

describe("workspaceOverload", () => {
  it("returns null when metrics are absent, unavailable, or strictly below 85% raw ratio", () => {
    const mac = makeComputer();
    const now = 1_005_000;
    assert.equal(workspaceOverload(mac, undefined, now), null);
    assert.equal(workspaceOverload(mac, { available: false, reason: "no_sample" }, now), null);
    // 84.6% rounds to 85% visually, but raw ratio < 85% must NOT alert.
    assert.equal(
      workspaceOverload(mac, makeMetrics({ cpuUsedPct: 84.6, memoryUsed: 846, memoryTotal: 1000, diskUsed: 846, diskTotal: 1000 }), now),
      null,
    );
  });

  it("flags live CPU, memory, and disk at or above 85% raw ratio and rounds display values", () => {
    const mac = makeComputer();
    const now = 1_005_000;
    assert.deepEqual(
      workspaceOverload(mac, makeMetrics({ cpuUsedPct: 91.2, memoryUsed: 850, memoryTotal: 1000, diskUsed: 920, diskTotal: 1000 }), now),
      { diskPct: 92, memoryPct: 85, cpuPct: 91 },
    );
  });

  it("hides expired live CPU/memory alerts based on sampledAt while preserving disk alerts", () => {
    const mac = makeComputer();
    const expiredNow = 1_035_000; // 35s after sampledAt (exceeds 30s freshness window)
    assert.deepEqual(
      workspaceOverload(mac, makeMetrics({ cpuUsedPct: 96, memoryUsed: 95, diskUsed: 88 }), expiredNow),
      { diskPct: 88 },
    );
    assert.equal(
      workspaceOverload(mac, makeMetrics({ cpuUsedPct: 96, memoryUsed: 95, diskUsed: 70 }), expiredNow),
      null,
    );
  });

  it("flags high disk on historical/paused snapshots while ignoring stale CPU and memory", () => {
    const pausedCloud = makeComputer({ computerId: "cloud", kind: "cloud", status: "paused" });
    const now = 1_005_000;
    assert.deepEqual(
      workspaceOverload(
        pausedCloud,
        makeMetrics({ cpuUsedPct: 96, memoryUsed: 95, diskUsed: 89 }, { origin: "snapshot", stale: true }),
        now,
      ),
      { diskPct: 89 },
    );
    assert.equal(
      workspaceOverload(
        pausedCloud,
        makeMetrics({ cpuUsedPct: 96, memoryUsed: 95, diskUsed: 60 }, { origin: "snapshot", stale: true }),
        now,
      ),
      null,
    );
  });

  it("drives disk overload solely from classifyDiskPressure and effectiveDiskAvailBytes on large disks", () => {
    const GIB = 1024 ** 3;
    const mac = makeComputer();
    const now = 1_005_000;
    // 100 GiB disk at 86% used (14 GiB free): Normal under min(15%, 3 GiB), must NOT alert.
    assert.equal(
      workspaceOverload(
        mac,
        makeMetrics({ diskTotal: 100 * GIB, diskUsed: 86 * GIB, diskAvail: 14 * GIB }),
        now,
      ),
      null,
    );
    // 100 GiB disk with 2.5 GiB free: Warning -> overloaded with effective used pct.
    assert.deepEqual(
      workspaceOverload(
        mac,
        makeMetrics({ diskTotal: 100 * GIB, diskUsed: 97.5 * GIB, diskAvail: 2.5 * GIB }),
        now,
      ),
      { diskPct: 98 },
    );
    // 20 GiB disk with explicit diskAvail = 0 (ext4 reserved blocks) -> Exhausted at 100%.
    assert.deepEqual(
      workspaceOverload(
        mac,
        makeMetrics({ diskTotal: 20 * GIB, diskUsed: 19 * GIB, diskAvail: 0 }),
        now,
      ),
      { diskPct: 100 },
    );
  });

  it("computes the earliest upcoming live CPU/memory overload expiry without scheduling for disk-only or stale samples (#11)", () => {
    const mac = makeComputer({ computerId: "mac" });
    const cloud = makeComputer({ computerId: "cloud", kind: "cloud" });
    const paused = makeComputer({ computerId: "paused", kind: "cloud", status: "paused" });
    const now = 1_020_000;

    // Disk-only overload does not expire -> no timer needed.
    assert.equal(
      nextWorkspaceOverloadExpiryMs(
        [mac],
        { mac: makeMetrics({ sampledAt: 1_015_000, cpuUsedPct: 20, memoryUsed: 40, diskUsed: 92 }) },
        now,
      ),
      null,
    );

    // Stale, snapshot, non-ready, or already-expired live CPU/memory samples -> no timer needed.
    assert.equal(
      nextWorkspaceOverloadExpiryMs(
        [mac, paused],
        {
          mac: makeMetrics({ sampledAt: now - WORKSPACE_METRICS_FRESHNESS_MS, cpuUsedPct: 95 }),
          paused: makeMetrics({ sampledAt: now - 1000, cpuUsedPct: 95 }),
        },
        now,
      ),
      null,
    );

    // Multiple live CPU/memory overloads -> returns the earliest remaining ms before expiry.
    assert.equal(
      nextWorkspaceOverloadExpiryMs(
        [mac, cloud],
        {
          mac: makeMetrics({ sampledAt: now - 10_000, cpuUsedPct: 90 }), // expires in 20_000ms
          cloud: makeMetrics({ sampledAt: now - 25_000, memoryUsed: 90, memoryTotal: 100 }), // expires in 5_000ms
        },
        now,
      ),
      5_000,
    );
  });
});
