import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  classifyDiskPressure,
  diskPressureToAlertLevel,
  effectiveDiskAvailBytes,
  effectiveDiskUsedBytes,
  effectiveDiskUsedPercent,
  isDiskPressureRecovered,
} from "./diskPressure.ts";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

describe("shared diskPressure contract", () => {
  it("computes effectiveDiskAvailBytes, effectiveDiskUsedBytes, and effectiveDiskUsedPercent consistently", () => {
    // Legacy observation without diskAvail derives total - used.
    const legacy = { diskTotal: 20 * GIB, diskUsed: 15 * GIB };
    assert.equal(effectiveDiskAvailBytes(legacy), 5 * GIB);
    assert.equal(effectiveDiskUsedBytes(legacy), 15 * GIB);
    assert.equal(effectiveDiskUsedPercent(legacy), 75);

    // Explicit diskAvail = 0 (ext4 reserved root blocks) yields 0 avail and 100% effective used.
    const reservedFull = { diskTotal: 20 * GIB, diskUsed: 19 * GIB, diskAvail: 0 };
    assert.equal(effectiveDiskAvailBytes(reservedFull), 0);
    assert.equal(effectiveDiskUsedBytes(reservedFull), 20 * GIB);
    assert.equal(effectiveDiskUsedPercent(reservedFull), 100);

    // Mixed old/new rollout where stale diskAvail > total - used clamps to total - used.
    const mixedRollout = { diskTotal: 20 * GIB, diskUsed: 20 * GIB, diskAvail: 10 * GIB };
    assert.equal(effectiveDiskAvailBytes(mixedRollout), 0);
    assert.equal(effectiveDiskUsedBytes(mixedRollout), 20 * GIB);
    assert.equal(effectiveDiskUsedPercent(mixedRollout), 100);

    // Negative diskAvail clamps to 0.
    assert.equal(effectiveDiskAvailBytes({ diskTotal: 20 * GIB, diskUsed: 10 * GIB, diskAvail: -1 }), 0);

    // Unsized observation returns null percent.
    assert.equal(effectiveDiskUsedPercent({ diskTotal: 0, diskUsed: 0 }), null);
    assert.equal(effectiveDiskUsedPercent(null), null);
  });

  it("classifies disk pressure with min(15%, 3 GiB) / min(10%, 1.5 GiB) and maps alert severity", () => {
    // 100 GiB disk: caps apply (Warning = 3 GiB, Critical = 1.5 GiB).
    // 86% used (14 GiB free) is Normal, NOT Warning.
    assert.equal(
      classifyDiskPressure({ diskTotal: 100 * GIB, diskUsed: 86 * GIB, diskAvail: 14 * GIB }),
      "normal",
    );
    assert.equal(
      classifyDiskPressure({ diskTotal: 100 * GIB, diskUsed: 97 * GIB, diskAvail: 3 * GIB }),
      "warning",
    );
    assert.equal(
      classifyDiskPressure({ diskTotal: 100 * GIB, diskUsed: 98.5 * GIB, diskAvail: 1.5 * GIB }),
      "critical",
    );
    assert.equal(
      classifyDiskPressure({ diskTotal: 100 * GIB, diskUsed: 95 * GIB, diskAvail: 0 }),
      "exhausted",
    );

    // 10 GiB disk: percentage applies (Warning = 1.5 GiB, Critical = 1 GiB).
    assert.equal(
      classifyDiskPressure({ diskTotal: 10 * GIB, diskUsed: 8.4 * GIB, diskAvail: 1.6 * GIB }),
      "normal",
    );
    assert.equal(
      classifyDiskPressure({ diskTotal: 10 * GIB, diskUsed: 8.5 * GIB, diskAvail: 1.5 * GIB }),
      "warning",
    );
    assert.equal(
      classifyDiskPressure({ diskTotal: 10 * GIB, diskUsed: 9 * GIB, diskAvail: 1 * GIB }),
      "critical",
    );

    assert.equal(diskPressureToAlertLevel("normal"), undefined);
    assert.equal(diskPressureToAlertLevel("warning"), "warn");
    assert.equal(diskPressureToAlertLevel("critical"), "danger");
    assert.equal(diskPressureToAlertLevel("exhausted"), "danger");
  });

  it("checks 1.5x critical recovery hysteresis matching Go contract", () => {
    // 20 GiB disk: Critical = 1.5 GiB, recovery = 2.25 GiB (2304 MiB).
    const recoveryBytes = 2304 * MIB;
    assert.equal(
      isDiskPressureRecovered({
        diskTotal: 20 * GIB,
        diskUsed: 20 * GIB - (recoveryBytes - 1),
        diskAvail: recoveryBytes - 1,
      }),
      false,
    );
    assert.equal(
      isDiskPressureRecovered({
        diskTotal: 20 * GIB,
        diskUsed: 20 * GIB - recoveryBytes,
        diskAvail: recoveryBytes,
      }),
      true,
    );
    assert.equal(
      isDiskPressureRecovered({ diskTotal: 20 * GIB, diskUsed: 19 * GIB, diskAvail: 0 }),
      false,
    );
  });
});
