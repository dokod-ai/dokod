import { test } from "node:test";
import assert from "node:assert/strict";
import type { WorkspaceMetrics } from "@dokod/sdk";
import type { ComputerRecord } from "../../computer-directory/contract";
import { selectDiskPressureBannerAlert } from "./diskPressureBanner.ts";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

function computer(overrides: Partial<ComputerRecord> = {}): ComputerRecord {
  return {
    computerId: "comp-1",
    kind: "cloud",
    name: "Cloud A",
    status: "ready",
    platform: "linux",
    osVersion: "Ubuntu",
    cpuArch: "amd64",
    createdAt: "2026-12-01T00:00:00Z",
    failureCode: "",
    cpuCount: 4,
    memoryMib: 8192,
    diskMib: 20480,
    diskResizable: true,
    workRegion: "us",
    ...overrides,
  };
}

function metrics(
  diskTotal: number,
  diskUsed: number,
  diskAvail?: number,
  stale = false,
): WorkspaceMetrics {
  return {
    available: true,
    observationOrigin: stale ? "snapshot" : "live",
    stale,
    observation: {
      sampledAt: 1_700_000_000_000,
      cpuCount: 4,
      cpuUsedPct: 10,
      memoryUsed: 2 * GIB,
      memoryTotal: 8 * GIB,
      memoryCache: 0,
      diskUsed,
      diskTotal,
      ...(diskAvail !== undefined ? { diskAvail } : {}),
    },
  };
}

test("returns null for healthy or warning-only disk usage", () => {
  const c = computer();
  // 10 GiB free -> normal
  assert.equal(
    selectDiskPressureBannerAlert({
      computerIds: ["comp-1"],
      computers: [c],
      metricsById: { "comp-1": metrics(20 * GIB, 10 * GIB, 10 * GIB) },
    }),
    null,
  );
  // 2.5 GiB free on 20 GiB -> warning only (low-noise banner stays hidden)
  assert.equal(
    selectDiskPressureBannerAlert({
      computerIds: ["comp-1"],
      computers: [c],
      metricsById: { "comp-1": metrics(20 * GIB, 17.5 * GIB, 2.5 * GIB) },
    }),
    null,
  );
});

test("alerts on critical and exhausted disk pressure even on historical snapshots, honoring explicit diskAvail = 0", () => {
  const c = computer({ name: "My Sandbox", diskResizable: false });
  const critical = selectDiskPressureBannerAlert({
    computerIds: ["comp-1"],
    computers: [c],
    metricsById: { "comp-1": metrics(20 * GIB, 19.9 * GIB, 97 * MIB, true) },
  });
  assert.deepEqual(critical, {
    computerId: "comp-1",
    computerName: "My Sandbox",
    level: "critical",
    availBytes: 97 * MIB,
    canExpand: false,
  });

  // Explicit diskAvail = 0 (e.g. ext4 reserved blocks left total-used > 0) -> exhausted.
  const exhausted = selectDiskPressureBannerAlert({
    computerIds: ["comp-1"],
    computers: [c],
    metricsById: { "comp-1": metrics(20 * GIB, 19 * GIB, 0, false) },
  });
  assert.deepEqual(exhausted, {
    computerId: "comp-1",
    computerName: "My Sandbox",
    level: "exhausted",
    availBytes: 0,
    canExpand: false,
  });
});

test("prioritizes exhausted external workspace over critical agent computer and clears after disk resize", () => {
  const agent = computer({ computerId: "agent-1", name: "Agent Box", diskResizable: true });
  const workspace = computer({ computerId: "ws-2", name: "Target Box", diskResizable: true });

  const picked = selectDiskPressureBannerAlert({
    computerIds: ["agent-1", "ws-2"],
    computers: [agent, workspace],
    metricsById: {
      "agent-1": metrics(20 * GIB, 19.5 * GIB, 500 * MIB),
      "ws-2": metrics(20 * GIB, 20 * GIB, 0),
    },
  });
  assert.equal(picked?.computerId, "ws-2");
  assert.equal(picked?.level, "exhausted");
  assert.equal(picked?.canExpand, true);

  // In-session resize clears the alert for ws-2, revealing agent-1.
  const afterResize = selectDiskPressureBannerAlert({
    computerIds: ["agent-1", "ws-2"],
    computers: [agent, workspace],
    metricsById: {
      "agent-1": metrics(20 * GIB, 19.5 * GIB, 500 * MIB),
      "ws-2": metrics(20 * GIB, 20 * GIB, 0),
    },
    diskResizes: {
      "ws-2": { resizedAt: 1_700_000_005_000, oldDiskMib: 20480, newDiskMib: 40960 },
    },
  });
  assert.equal(afterResize?.computerId, "agent-1");
  assert.equal(afterResize?.level, "critical");

  // Explicit diskAvail === 0 is never hidden by a larger spec diskMib without an in-session resize.
  const unexpandedFs = computer({ computerId: "ws-3", name: "Unexpanded", diskMib: 40960, diskResizable: true });
  const stillExhausted = selectDiskPressureBannerAlert({
    computerIds: ["ws-3"],
    computers: [unexpandedFs],
    metricsById: {
      "ws-3": metrics(20 * GIB, 19.5 * GIB, 0),
    },
  });
  assert.equal(stillExhausted?.computerId, "ws-3");
  assert.equal(stillExhausted?.level, "exhausted");

  // Active disk expansion suppresses the banner for the expanding computer.
  const whileExpanding = selectDiskPressureBannerAlert({
    computerIds: ["agent-1", "ws-2"],
    computers: [agent, workspace],
    metricsById: {
      "agent-1": metrics(20 * GIB, 19.5 * GIB, 500 * MIB),
      "ws-2": metrics(20 * GIB, 20 * GIB, 0),
    },
    expandingComputerId: "ws-2",
  });
  assert.equal(whileExpanding?.computerId, "agent-1");
  assert.equal(whileExpanding?.level, "critical");

  assert.equal(
    selectDiskPressureBannerAlert({
      computerIds: ["ws-2"],
      computers: [workspace],
      metricsById: {
        "ws-2": metrics(20 * GIB, 20 * GIB, 0),
      },
      expandingComputerId: "ws-2",
    }),
    null,
  );
});
