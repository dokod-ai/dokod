import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import type { WorkspaceSnapshot } from "../contract";
import type { WorkspaceDisk, Computer } from "../domain/workspace";
import type { ComputerDirectoryState, ComputerRecord, IComputerDirectory } from "../../computer-directory/contract";
import type { WorkspacePort } from "../ports/workspacePort";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleNumber(n){return String(n);} export function compareLocaleStrings(a,b){return a.localeCompare(b);}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toastErrors = []; export const toast = { error(msg) { toastErrors.push(msg); }, success() {}, message() {} };";
const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export async function readLocalReadCache(){return null;} export function writeLocalReadCache(){}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/localReadCache")) {
      return { url: LOCAL_CACHE_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (parsed.pathname.endsWith(".ts") && !parsed.pathname.includes("/node_modules/")) {
        const filePath = fileURLToPath(parsed);
        const transformed = esbuild.transformSync(readFileSync(filePath, "utf8"), {
          loader: "ts",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const { emptyDiskResize, WorkspaceDiskResize } = await import("./diskResize.ts");
const { WorkspaceService } = await import("./workspaceService.ts");
const { accountPlanStore, planUpgradeStore } = await import("../../../shared/planUpgrade.ts");
const { DokodServerError } = await import("@dokod/sdk");
const {
  assessResources,
  createDiskResizeMetricsGuard,
  DISK_RESIZE_METRICS_GUARD_MS,
  expireMetrics,
  isStalePostResizeMetrics,
  projectOptimisticDiskResizeMetrics,
  selectFreshestAvailableMetrics,
} = await import("../domain/metrics.ts");
const { resolveAlignedSparklineSeries } = await import("../domain/telemetrySparkline.ts");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeStore(): WorkspaceSnapshot {
  return proxy({ activity: { diskResize: emptyDiskResize() } }) as unknown as WorkspaceSnapshot;
}

type ListedComputer = Computer & { metrics?: unknown };

/**
 * A computer directory over the port's list/get: `refresh()` is one full list
 * read, `refreshComputer()` one record read. Records keep metrics apart as the
 * real directory does.
 */
class FakeDirectory {
  readonly _serviceBrand = undefined;
  readonly store = proxy<ComputerDirectoryState>({
    directory: { phase: "loading", synced: false, refreshing: false, error: "", computers: [] },
    listed: { revision: 0, metrics: {} },
    activity: { creating: false, createError: "", deletingId: "", deleteError: "", renameTargetId: "", renameError: "" },
  });
  readonly accepted: Computer[] = [];
  readonly refreshedIds: string[] = [];

  private readonly port: {
    list?: () => Promise<{ computers: ListedComputer[] }>;
    get?: (id: string) => Promise<Computer>;
  };

  constructor(port: FakeDirectory["port"]) {
    this.port = port;
  }

  async refresh(): Promise<void> {
    const page = await this.port.list!();
    const metrics: Record<string, unknown> = {};
    const computers: ComputerRecord[] = [];
    for (const { metrics: sample, ...record } of page.computers) {
      computers.push(record as ComputerRecord);
      if (sample) metrics[record.computerId] = sample;
    }
    this.store.directory.computers = computers;
    this.store.directory.phase = "ready";
    this.store.directory.synced = true;
    this.store.listed.metrics = metrics as ComputerDirectoryState["listed"]["metrics"];
    this.store.listed.revision += 1;
  }

  find(id: string): ComputerRecord | undefined {
    return this.store.directory.computers.find((item) => item.computerId === id);
  }

  accept(record: Computer): void {
    this.accepted.push(record);
    const { metrics: _metrics, ...next } = record as ListedComputer;
    const index = this.store.directory.computers.findIndex((item) => item.computerId === record.computerId);
    if (index >= 0) this.store.directory.computers[index] = next as ComputerRecord;
    else this.store.directory.computers.push(next as ComputerRecord);
  }

  async refreshComputer(id: string): Promise<ComputerRecord | null> {
    this.refreshedIds.push(id);
    if (!this.port.get) return this.find(id) ?? null;
    const record = await this.port.get(id);
    this.accept(record);
    return this.find(id) ?? null;
  }
}

const directories = new WeakMap<object, FakeDirectory>();

function createService(
  port: WorkspacePort,
  transport: ConstructorParameters<typeof WorkspaceService>[2],
  options?: ConstructorParameters<typeof WorkspaceService>[3],
) {
  const directory = new FakeDirectory(port as unknown as ConstructorParameters<typeof FakeDirectory>[0]);
  const service = new WorkspaceService(directory as unknown as IComputerDirectory, port, transport, options);
  directories.set(service, directory);
  return service;
}

function directoryOf(service: object): FakeDirectory {
  return directories.get(service)!;
}

function makeWorkspace(id: string, diskMib = 10240): Computer {
  return {
    computerId: id,
    name: `Workspace ${id}`,
    kind: "cloud",
    platform: "linux",
    status: "ready",
    cpuCount: 2,
    memoryMib: 4096,
    diskMib,
    diskResizable: true,
    osVersion: "Ubuntu",
    cpuArch: "amd64",
    createdAt: "2026-12-13T00:00:00Z",
    defaultDirectory: "/workspace",
  };
}

function makeDiskTerms(diskMib: number, overrides: Partial<WorkspaceDisk> = {}): WorkspaceDisk {
  return {
    diskMib,
    stepMib: 10240,
    nextDiskMib: diskMib + 10240,
    maxDiskMib: 102400,
    resizable: true,
    planLimit: null,
    accountUsedMib: 0,
    accountTotalMib: 0,
    ...overrides,
  };
}

describe("WorkspaceDiskResize terms cache & invalidation", () => {
  it("reuses cached terms on reopen, invalidates and refreshes on resize success, and clears on logout", async () => {
    const lifetime = new AbortController();
    const store = makeStore();

    const firstTerms = deferred<WorkspaceDisk>();
    const secondTerms = deferred<WorkspaceDisk>();
    const postResizeTerms = deferred<WorkspaceDisk>();
    let diskCalls = 0;

    const port = {
      disk: () => {
        diskCalls += 1;
        if (diskCalls === 1) return firstTerms.promise;
        if (diskCalls === 2) return secondTerms.promise;
        return postResizeTerms.promise;
      },
      resizeDisk: async (id: string, diskMib: number) => makeWorkspace(id, diskMib),
    } as unknown as WorkspacePort;

    const computers = new FakeDirectory({});
    computers.accept(makeWorkspace("ws-1", 10240));
    computers.accepted.length = 0;
    const directory = new WorkspaceDiskResize(store, port, computers, lifetime.signal, () => undefined);

    // First open enters loading.
    const open1 = directory.open("ws-1");
    assert.equal(store.activity.diskResize.loading, true);
    assert.equal(store.activity.diskResize.terms, null);
    assert.equal(diskCalls, 1);

    firstTerms.resolve(makeDiskTerms(10240));
    await open1;
    assert.equal(store.activity.diskResize.loading, false);
    assert.equal(store.activity.diskResize.terms?.diskMib, 10240);

    // Close and reopen: immediate cache hit (loading === false, terms populated) + silent background refresh.
    directory.close();
    const open2 = directory.open("ws-1");
    assert.equal(store.activity.diskResize.loading, false);
    assert.equal(store.activity.diskResize.terms?.diskMib, 10240);
    assert.equal(diskCalls, 2);

    secondTerms.resolve(makeDiskTerms(10240, { maxDiskMib: 204800 }));
    await open2;
    assert.equal(store.activity.diskResize.terms?.maxDiskMib, 204800);

    // Resize succeeds: invalidates old cache, closes panel, and starts fresh post-resize terms refresh.
    const ok = await directory.resize(20480);
    assert.equal(ok, true);
    assert.equal(store.activity.diskResize.computerId, "");
    // The directory takes the record the resize returned.
    assert.deepEqual(computers.accepted.map((item) => [item.computerId, item.diskMib]), [["ws-1", 20480]]);
    assert.equal(diskCalls, 3);

    // Reopening while post-resize refresh is in flight joins the same request (no stale 10240 cache hit, no 4th request).
    const open3 = directory.open("ws-1");
    assert.equal(store.activity.diskResize.loading, true);
    assert.equal(store.activity.diskResize.terms, null);
    assert.equal(diskCalls, 3);

    postResizeTerms.resolve(makeDiskTerms(20480));
    await open3;
    assert.equal(store.activity.diskResize.loading, false);
    assert.equal(store.activity.diskResize.terms?.diskMib, 20480);

    // Logout / clearCache wipes cached terms.
    directory.close();
    directory.clear();
    lifetime.abort();
    await directory.open("ws-1");
    assert.equal(diskCalls, 3);
  });

  it("rereads the record once when the resize outcome is unknown and succeeds when it already reached the size", async () => {
    const { DokodClientError, requestTimeoutReason } = await import("@dokod/sdk");
    const lifetime = new AbortController();
    const store = makeStore();
    const resized: number[] = [];
    const port = {
      disk: async () => makeDiskTerms(10240),
      resizeDisk: async () => {
        throw new DokodClientError("timed out", 0, requestTimeoutReason);
      },
    } as unknown as WorkspacePort;
    const computers = new FakeDirectory({ get: async (id: string) => makeWorkspace(id, 20480) });
    computers.accept(makeWorkspace("ws-1", 10240));
    computers.accepted.length = 0;
    const disk = new WorkspaceDiskResize(store, port, computers, lifetime.signal, (event) => resized.push(event.newDiskMib));

    await disk.open("ws-1");
    assert.equal(await disk.resize(20480), true);
    assert.deepEqual(computers.refreshedIds, ["ws-1"]);
    assert.deepEqual(resized, [20480]);
    assert.equal(store.activity.diskResize.computerId, "");
    lifetime.abort();
  });

  it("says the disk cannot grow to that size now when the provider refuses it, and leaves the record alone", async () => {
    const { toastErrors } = (await import(SONNER_STUB_URL)) as { toastErrors: string[] };
    toastErrors.length = 0;
    const lifetime = new AbortController();
    const resized: number[] = [];
    const port = {
      disk: async () => makeDiskTerms(10240),
      resizeDisk: async () => {
        throw new DokodServerError("raw server text", 200, "FAILED_PRECONDITION");
      },
    } as unknown as WorkspacePort;
    const computers = new FakeDirectory({});
    computers.accept(makeWorkspace("ws-1", 10240));
    const disk = new WorkspaceDiskResize(makeStore(), port, computers, lifetime.signal, (event) => resized.push(event.newDiskMib));

    await disk.open("ws-1");
    assert.equal(await disk.resize(20480), false);
    assert.deepEqual(toastErrors, ["workspaces.errors.resizeDiskRefused"]);
    assert.equal(computers.find("ws-1")?.diskMib, 10240);
    assert.deepEqual(resized, []);
    lifetime.abort();
  });
});

describe("Disk resize optimistic metrics & post-resize snapshot reconciliation", () => {
  const GIB = 1024 ** 3;

  function makeMetrics(
    diskUsed: number,
    diskTotal: number,
    sampledAt: number,
    overrides: Partial<{
      observationOrigin: "live" | "snapshot";
      stale: boolean;
      cpuUsedPct: number;
    }> = {},
  ) {
    return {
      available: true as const,
      observationOrigin: overrides.observationOrigin ?? ("live" as const),
      stale: overrides.stale ?? false,
      observation: {
        sampledAt,
        cpuCount: 4,
        cpuUsedPct: overrides.cpuUsedPct ?? 8,
        memoryUsed: 1 * GIB,
        memoryTotal: 8 * GIB,
        memoryCache: 0,
        diskUsed,
        diskTotal,
      },
    };
  }

  it("assesses disk pressure solely by the unified diskPressure contract rather than 85%/90% cutoffs", () => {
    const assess = (usedGiB: number, availGiB?: number) => {
      const m = makeMetrics(usedGiB * GIB, 100 * GIB, Date.now());
      if (availGiB !== undefined) {
        m.observation.diskAvail = availGiB * GIB;
      }
      return assessResources(m).tone;
    };
    // On a 100 GiB disk, 86% used (14 GiB free) and 90% used (10 GiB free) are healthy.
    assert.equal(assess(86, 14), "success");
    assert.equal(assess(90, 10), "success");
    // Warning <= 3 GiB free, Critical <= 1.5 GiB free, Exhausted <= 0.
    assert.equal(assess(97, 3), "warning");
    assert.equal(assess(98.5, 1.5), "danger");
    assert.equal(assess(95, 0), "danger");
  });

  it("projects optimistic disk usage proportionally with [0, 100] clamping, preserves sampledAt, and guards stale snapshots across edge cases", () => {
    const now = 1_700_000_000_000;
    const originalSampledAt = now - 29_000;
    const before = makeMetrics(19.98 * GIB, 20 * GIB, originalSampledAt);

    const projected = projectOptimisticDiskResizeMetrics(before, {
      oldDiskMib: 20_480,
      newDiskMib: 40_960,
    });
    assert.ok(projected && projected.available);
    assert.equal(projected.observation.diskTotal, 40 * GIB);
    assert.equal(projected.observation.diskUsed, 19.98 * GIB);
    // B4: original sampledAt and freshness origin are preserved, not forged to `now`.
    assert.equal(projected.observation.sampledAt, originalSampledAt);
    assert.equal(projected.observationOrigin, "live");
    assert.equal(projected.stale, false);
    const pct = (projected.observation.diskUsed / projected.observation.diskTotal) * 100;
    assert.ok(pct > 49.9 && pct < 50.0, `expected ~49.95%, got ${pct}`);

    // Guard rejects pre-resize 20 GiB snapshot while active, accepts real ~38.8 GiB ext4 snapshot, and expires after TTL.
    const guard = createDiskResizeMetricsGuard(before, {
      oldDiskMib: 20_480,
      newDiskMib: 40_960,
      now,
    });
    assert.ok(guard);
    const laggingOld = makeMetrics(19.98 * GIB, 20 * GIB, now + 500);
    const realNewWithExt4Overhead = makeMetrics(19.5 * GIB, 38.8 * GIB, now + 1_000);
    assert.equal(isStalePostResizeMetrics(guard, laggingOld, now + 500), true);
    assert.equal(isStalePostResizeMetrics(guard, realNewWithExt4Overhead, now + 1_000), false);
    assert.equal(
      isStalePostResizeMetrics(guard, laggingOld, now + DISK_RESIZE_METRICS_GUARD_MS + 1),
      false,
    );

    // S1: High-capacity small step (90 -> 100 GiB) with ext4 ~8% overhead, both with and without prior observation.
    const before90Ext4 = makeMetrics(80 * GIB, 82.8 * GIB, now - 1_000);
    const guard90WithObs = createDiskResizeMetricsGuard(before90Ext4, {
      oldDiskMib: 90 * 1024,
      newDiskMib: 100 * 1024,
      now,
    });
    assert.ok(guard90WithObs);
    assert.equal(isStalePostResizeMetrics(guard90WithObs, makeMetrics(80 * GIB, 82.8 * GIB, now + 100), now + 100), true);
    assert.equal(isStalePostResizeMetrics(guard90WithObs, makeMetrics(80 * GIB, 92 * GIB, now + 100), now + 100), false);

    const guard90NoObs = createDiskResizeMetricsGuard(null, {
      oldDiskMib: 90 * 1024,
      newDiskMib: 100 * 1024,
      now,
    });
    assert.ok(guard90NoObs);
    assert.equal(isStalePostResizeMetrics(guard90NoObs, makeMetrics(80 * GIB, 90 * GIB, now + 100), now + 100), true);
    assert.equal(isStalePostResizeMetrics(guard90NoObs, makeMetrics(80 * GIB, 92 * GIB, now + 100), now + 100), false);

    // S1: Consecutive resize (20 -> 40 -> 60 GiB) while observedOldTotal still lags at 20 GiB.
    const lagging20Obs = makeMetrics(18 * GIB, 19.6 * GIB, now - 1_000);
    const guardConsecutive = createDiskResizeMetricsGuard(lagging20Obs, {
      oldDiskMib: 40 * 1024,
      newDiskMib: 60 * 1024,
      now,
    });
    assert.ok(guardConsecutive);
    assert.equal(isStalePostResizeMetrics(guardConsecutive, lagging20Obs, now + 100), true);
    assert.equal(isStalePostResizeMetrics(guardConsecutive, makeMetrics(18 * GIB, 39.2 * GIB, now + 100), now + 100), true);
    assert.equal(isStalePostResizeMetrics(guardConsecutive, makeMetrics(18 * GIB, 55.2 * GIB, now + 100), now + 100), false);

    // B6: High-capacity consecutive resize (80 -> 90 -> 100 GiB) with lagging 78.4 GiB observation
    // must keep minExpectedDiskTotalBytes strictly above 90 GiB so an 88.2 GiB 90-GiB-tier snapshot is rejected.
    const lagging80Obs = makeMetrics(70 * GIB, 78.4 * GIB, now - 1_000);
    const guard80To90To100 = createDiskResizeMetricsGuard(lagging80Obs, {
      oldDiskMib: 90 * 1024,
      newDiskMib: 100 * 1024,
      now,
    });
    assert.ok(guard80To90To100);
    assert.ok(guard80To90To100.minExpectedDiskTotalBytes > 90 * GIB);
    assert.equal(isStalePostResizeMetrics(guard80To90To100, lagging80Obs, now + 100), true);
    assert.equal(isStalePostResizeMetrics(guard80To90To100, makeMetrics(70 * GIB, 88.2 * GIB, now + 100), now + 100), true);
    assert.equal(isStalePostResizeMetrics(guard80To90To100, makeMetrics(70 * GIB, 90 * GIB, now + 100), now + 100), true);
    assert.equal(isStalePostResizeMetrics(guard80To90To100, makeMetrics(70 * GIB, 92 * GIB, now + 100), now + 100), false);
    assert.equal(isStalePostResizeMetrics(guard80To90To100, makeMetrics(70 * GIB, 98 * GIB, now + 100), now + 100), false);

    // B3: selectFreshestAvailableMetrics ignores available:false and picks freshest available:true.
    const unavailable = { available: false as const, reason: "no_sample" as const };
    assert.equal(selectFreshestAvailableMetrics(unavailable, before), before);

    // S2: Unavailable metrics or invalid diskUsed return null (no unfounded 100%-full fallback); excessive diskUsed clamps.
    assert.equal(
      projectOptimisticDiskResizeMetrics(unavailable, {
        oldDiskMib: 20_480,
        newDiskMib: 40_960,
      }),
      null,
    );
    assert.equal(
      projectOptimisticDiskResizeMetrics(makeMetrics(Number.NaN, 20 * GIB, now - 1_000), {
        oldDiskMib: 20_480,
        newDiskMib: 40_960,
      }),
      null,
    );
    const overfull = makeMetrics(25 * GIB, 20 * GIB, now - 1_000);
    const clamped = projectOptimisticDiskResizeMetrics(overfull, {
      oldDiskMib: 20_480,
      newDiskMib: 40_960,
    });
    assert.ok(clamped && clamped.available);
    assert.equal(clamped.observation.diskUsed, 20 * GIB);
    assert.equal(clamped.observation.diskTotal, 40 * GIB);
  });

  it("tolerates up to two seconds of server clock skew without extending the freshness window", () => {
    const now = 1_700_000_000_000;
    const sample = makeMetrics(4 * GIB, 20 * GIB, now);
    assert.deepEqual(expireMetrics(sample, now - 2_000), sample);
    const expired = { ...sample, stale: true, observationOrigin: "snapshot" };
    assert.deepEqual(expireMetrics(sample, now - 2_001), expired);
    assert.deepEqual(expireMetrics(sample, now + 30_000), expired);
  });

  it("refreshes only the requested card after a newer sample arrives", async () => {
    const now = Date.now();
    const before = makeMetrics(4 * GIB, 20 * GIB, now - 10_000);
    const after = makeMetrics(5 * GIB, 20 * GIB, now - 100, { cpuUsedPct: 21 });
    const response = deferred<ReturnType<typeof makeMetrics>>();
    const calls: string[] = [];
    const port = {
      list: async () => ({
        computers: ["mac-1", "mac-2"].map((id) => ({
          ...makeWorkspace(id), kind: "local", platform: "darwin", metrics: before,
        })),
      }),
      metrics: (id: string) => {
        calls.push(id);
        return response.promise;
      },
    } as unknown as WorkspacePort;
    const service = createService(port, { connect: () => { throw new Error("unexpected terminal connect"); } });

    try {
      await directoryOf(service).refresh();
      const refresh = service.refreshCardMetrics("mac-1");
      assert.equal(service.store.cardMetricsRefreshing["mac-1"], true);
      assert.deepEqual(service.store.cardMetrics["mac-1"], before);
      assert.equal(await service.refreshCardMetrics("mac-1"), undefined);
      assert.deepEqual(calls, ["mac-1"]);

      response.resolve(after);
      assert.equal(await refresh, "updated");
      assert.equal(service.store.cardMetricsRefreshing["mac-1"], undefined);
      assert.deepEqual(service.store.cardMetrics["mac-1"], after);
      assert.deepEqual(service.store.cardMetrics["mac-2"], before);
      assert.deepEqual(directoryOf(service).refreshedIds, []);
    } finally {
      service.dispose();
    }
  });

  it("reports success on consecutive refreshes that return the same fresh sample", async () => {
    const sample = makeMetrics(5 * GIB, 20 * GIB, Date.now() - 1_000);
    const port = {
      list: async () => ({ computers: [makeWorkspace("ws-1")] }),
      metrics: async () => sample,
    } as unknown as WorkspacePort;
    const service = createService(port, { connect: () => { throw new Error("unexpected terminal connect"); } });
    try {
      await directoryOf(service).refresh();
      assert.equal(await service.refreshCardMetrics("ws-1"), "updated");
      assert.equal(await service.refreshCardMetrics("ws-1"), "updated");
      assert.deepEqual(service.store.cardMetrics["ws-1"], sample);
    } finally {
      service.dispose();
    }
  });

  it("keeps a newer list reading across an empty list sample and a late card refresh", async () => {
    const now = Date.now();
    const latest = makeMetrics(6 * GIB, 20 * GIB, now - 100);
    const response = deferred<ReturnType<typeof makeMetrics>>();
    const samples = [makeMetrics(4 * GIB, 20 * GIB, now - 300), latest, { available: false, reason: "no_observation" }];
    const port = {
      list: async () => ({ computers: [{ ...makeWorkspace("ws-1"), metrics: samples.shift() }] }),
      metrics: () => response.promise,
    } as unknown as WorkspacePort;
    const service = createService(port, { connect: () => { throw new Error("unexpected terminal connect"); } });
    try {
      const directory = directoryOf(service);
      await directory.refresh();
      const refresh = service.refreshCardMetrics("ws-1");
      await directory.refresh();
      await directory.refresh();
      response.resolve(makeMetrics(5 * GIB, 20 * GIB, now - 200));
      assert.equal(await refresh, "unchanged");
      assert.deepEqual(service.store.cardMetrics["ws-1"], latest);
    } finally {
      service.dispose();
    }
  });

  it("ignores a refresh that completes after the computer leaves the directory", async () => {
    const response = deferred<ReturnType<typeof makeMetrics>>();
    const computers = [makeWorkspace("ws-1")];
    const port = {
      list: async () => ({ computers }),
      metrics: () => response.promise,
    } as unknown as WorkspacePort;
    const service = createService(port, { connect: () => { throw new Error("unexpected terminal connect"); } });
    try {
      const directory = directoryOf(service);
      await directory.refresh();
      const refresh = service.refreshCardMetrics("ws-1");
      computers.pop();
      await directory.refresh();
      response.resolve(makeMetrics(5 * GIB, 20 * GIB, Date.now()));
      assert.equal(await refresh, undefined);
      assert.equal(service.store.cardMetrics["ws-1"], undefined);
      assert.equal(service.store.cardMetricsRefreshing["ws-1"], undefined);
    } finally {
      service.dispose();
    }
  });

  it("keeps the card's last reading on an unchanged sample, no sample, or a failed refresh", async () => {
    const sampledAt = Date.now() - 10_000;
    const before = makeMetrics(4 * GIB, 20 * GIB, sampledAt);
    const responses = [
      async () => makeMetrics(5 * GIB, 20 * GIB, sampledAt, { stale: true, observationOrigin: "snapshot" }),
      async () => makeMetrics(5 * GIB, 20 * GIB, sampledAt - 1),
      async () => ({ available: false, reason: "no_observation" }),
      async () => { throw new Error("network error"); },
      async () => makeMetrics(6 * GIB, 20 * GIB, sampledAt + 1),
    ];
    const port = {
      list: async () => ({ computers: [{ ...makeWorkspace("ws-1"), metrics: before }] }),
      metrics: () => responses.shift()!(),
    } as unknown as WorkspacePort;
    const service = createService(port, { connect: () => { throw new Error("unexpected terminal connect"); } });

    try {
      await directoryOf(service).refresh();
      for (const outcome of ["unchanged", "unchanged", "unchanged", "failed"]) {
        assert.equal(await service.refreshCardMetrics("ws-1"), outcome);
        assert.deepEqual(service.store.cardMetrics["ws-1"], before);
        assert.equal(service.store.cardMetricsRefreshing["ws-1"], undefined);
      }
      assert.equal(await service.refreshCardMetrics("ws-1"), "updated");
    } finally {
      service.dispose();
    }
  });

  it("updates card, status drawer, and sparkline immediately on resize, ignores lagging old snapshots (including real list refresh), and settles on the real new snapshot", async () => {
    const now = Date.now();
    const origSampledAt = now - 3_000;
    const ws1Before = makeMetrics(19.98 * GIB, 20 * GIB, origSampledAt);
    const ws2Before = makeMetrics(4 * GIB, 20 * GIB, origSampledAt);
    const laggingSnapshot = makeMetrics(19.98 * GIB, 20 * GIB, now + 100);
    const realNewSnapshot = makeMetrics(19.2 * GIB, 39.2 * GIB, now - 500);

    const immediateMetricsGate = deferred<ReturnType<typeof makeMetrics>>();
    const retryMetricsGate = deferred<ReturnType<typeof makeMetrics>>();
    const retryStarted = deferred<void>();
    const metricsCalls: string[] = [];
    let listCalls = 0;
    let currentWs1DiskMib = 20_480;
    let listSnapshot = ws1Before;

    const port = {
      list: async () => {
        listCalls += 1;
        return {
          computers: [
            { ...makeWorkspace("ws-1", currentWs1DiskMib), metrics: listSnapshot },
            { ...makeWorkspace("ws-2", 20_480), metrics: ws2Before },
          ],
          hasMore: false,
        };
      },
      get: async (id: string) => makeWorkspace(id, currentWs1DiskMib),
      disk: async () => makeDiskTerms(currentWs1DiskMib),
      resizeDisk: async (id: string, diskMib: number) => {
        currentWs1DiskMib = diskMib;
        return makeWorkspace(id, diskMib);
      },
      metrics: (id: string) => {
        metricsCalls.push(id);
        if (metricsCalls.length === 1) return Promise.resolve(ws1Before);
        if (metricsCalls.length === 2) return immediateMetricsGate.promise;
        if (metricsCalls.length === 3) return Promise.resolve(laggingSnapshot);
        retryStarted.resolve();
        return retryMetricsGate.promise;
      },
      tasks: async () => [],
      usage: async () => ({ entries: [], nextCursor: "", observedAt: now }),
    } as unknown as WorkspacePort;

    const terminalTransport = { connect: () => { throw new Error("unexpected terminal connect"); } };
    const service = createService(
      port,
      terminalTransport,
      { diskResizeReconcileRetryDelaysMs: [0] },
    );

    try {
      await directoryOf(service).refresh();
      assert.equal(listCalls, 1);

      // Open ws-1 status drawer so both WorkspaceCard and WorkspaceStatus hold the 99.9% reading.
      service.select("ws-1");
      service.showTab("status");
      service.inspect("ws-1");
      await new Promise((r) => setImmediate(r));

      assert.equal(service.store.cardMetrics["ws-1"]?.available, true);
      assert.equal(service.store.detail.metrics.assessment.tone, "danger");
      assert.equal(metricsCalls.length, 1);

      // Expand disk from 20GB (20480 MiB) to 40GB (40960 MiB).
      service.openDiskResize("ws-1");
      await new Promise((r) => setImmediate(r));
      const ok = await service.resizeDisk(40_960);
      assert.equal(ok, true);

      // 1. Immediately after resize (before metrics call resolves): card, status drawer, and sparkline drop from 99.9% to ~49.95% while preserving original sampledAt.
      const optimisticCard = service.store.cardMetrics["ws-1"];
      assert.ok(optimisticCard?.available);
      assert.equal(optimisticCard.observation.diskTotal, 40 * GIB);
      assert.equal(optimisticCard.observation.sampledAt, origSampledAt);
      const optimisticPct =
        (optimisticCard.observation.diskUsed / optimisticCard.observation.diskTotal) * 100;
      assert.ok(optimisticPct < 50.1 && optimisticPct > 49.8);

      const optimisticDetail = service.store.detail.metrics.items;
      assert.ok(optimisticDetail?.available);
      assert.equal(optimisticDetail.observation.diskTotal, 40 * GIB);
      assert.equal(optimisticDetail.observation.sampledAt, origSampledAt);
      assert.equal(service.store.detail.metrics.assessment.tone, "success");

      // B5: Real telemetry history buffer stays untouched during optimistic phase ([99.9]),
      // while resolveAlignedSparklineSeries() aligns the displayed tail to ~49.95%.
      const historyAfterOptimistic = service.store.cardMetricsHistory["ws-1"]?.disk ?? [];
      assert.equal(historyAfterOptimistic.length, 1);
      assert.ok(Math.abs(historyAfterOptimistic[0]! - 99.9) < 0.01);
      const displayedSparklineDuringOptimistic = resolveAlignedSparklineSeries(
        service.store.cardMetricsHistory["ws-1"],
        "disk",
        optimisticPct,
        optimisticCard.observation.sampledAt,
      );
      assert.equal(displayedSparklineDuringOptimistic.length, 1);
      assert.ok(
        displayedSparklineDuringOptimistic[0]! < 50.1 &&
          displayedSparklineDuringOptimistic[0]! > 49.8,
      );

      // ws-2 telemetry stayed untouched (card telemetry isolation preserved).
      assert.equal(service.store.cardMetrics["ws-2"]?.available, true);
      if (service.store.cardMetrics["ws-2"]?.available) {
        assert.equal(service.store.cardMetrics["ws-2"].observation.diskUsed, 4 * GIB);
      }

      // Immediate real metrics snapshot fetch was triggered only for ws-1.
      assert.deepEqual(metricsCalls, ["ws-1", "ws-1"]);

      // 2. Manual drawer refresh returning lagging 20GB snapshot -> ignored without sticking in loading.
      service.inspect("ws-1");
      await new Promise((r) => setImmediate(r));
      assert.equal(metricsCalls.length, 3);
      assert.equal(service.store.detail.metrics.phase, "ready");
      assert.equal(service.store.detail.metrics.refreshing, false);
      if (service.store.detail.metrics.items?.available) {
        assert.equal(service.store.detail.metrics.items.observation.diskTotal, 40 * GIB);
      }

      // 3. Real list refresh (listCalls increments to 2) returning post-resize spec + lagging 20GB snapshot -> ignored.
      listSnapshot = laggingSnapshot;
      void directoryOf(service).refresh();
      await new Promise((r) => setImmediate(r));
      assert.equal(listCalls, 2);
      if (service.store.cardMetrics["ws-1"]?.available) {
        assert.equal(service.store.cardMetrics["ws-1"].observation.diskTotal, 40 * GIB);
      }

      // 4. Immediate reconcile fetch returns lagging 20GB snapshot -> schedules follow-up fetch without rolling back.
      immediateMetricsGate.resolve(laggingSnapshot);
      await retryStarted.promise;
      assert.equal(metricsCalls.length, 4);
      if (service.store.cardMetrics["ws-1"]?.available) {
        assert.equal(service.store.cardMetrics["ws-1"].observation.diskTotal, 40 * GIB);
      }

      // 5. Follow-up fetch arrives with real 39.2 GiB snapshot -> accepted everywhere.
      retryMetricsGate.resolve(realNewSnapshot);
      await new Promise((r) => setImmediate(r));

      const settledCard = service.store.cardMetrics["ws-1"];
      assert.ok(settledCard?.available);
      assert.equal(settledCard.observation.diskTotal, 39.2 * GIB);
      assert.equal(settledCard.observation.diskUsed, 19.2 * GIB);

      const settledDetail = service.store.detail.metrics.items;
      assert.ok(settledDetail?.available);
      assert.equal(settledDetail.observation.diskTotal, 39.2 * GIB);
      assert.equal(service.store.detail.metrics.assessment.tone, "success");

      // B5: Once the real post-resize snapshot arrives, full real history [99.9, ~48.98] is preserved.
      const settledHistory = service.store.cardMetricsHistory["ws-1"]?.disk ?? [];
      const expectedRealPct = (19.2 / 39.2) * 100;
      assert.equal(settledHistory.length, 2);
      assert.ok(Math.abs(settledHistory[0]! - 99.9) < 0.01);
      assert.ok(Math.abs(settledHistory[1]! - expectedRealPct) < 0.01);
    } finally {
      service.dispose();
    }
  });

  it("B1: prevents a late-arriving old metrics response from rolling back after new capacity is already confirmed", async () => {
    const now = Date.now();
    const ws1Before = makeMetrics(19.98 * GIB, 20 * GIB, now - 2_000);
    const laggingOld = makeMetrics(19.98 * GIB, 20 * GIB, now + 50);
    const realNew = makeMetrics(19.2 * GIB, 39.2 * GIB, now + 100);

    const preResizeDrawerGate = deferred<ReturnType<typeof makeMetrics>>();
    const reconcileGate = deferred<ReturnType<typeof makeMetrics>>();
    const postResizeDrawerGate = deferred<ReturnType<typeof makeMetrics>>();
    let metricsCalls = 0;
    let currentDiskMib = 20_480;

    const port = {
      list: async () => ({
        computers: [{ ...makeWorkspace("ws-1", currentDiskMib), metrics: ws1Before }],
        hasMore: false,
      }),
      get: async (id: string) => makeWorkspace(id, currentDiskMib),
      disk: async () => makeDiskTerms(currentDiskMib),
      resizeDisk: async (id: string, diskMib: number) => {
        currentDiskMib = diskMib;
        return makeWorkspace(id, diskMib);
      },
      metrics: () => {
        metricsCalls += 1;
        if (metricsCalls === 1) return preResizeDrawerGate.promise;
        if (metricsCalls === 2) return reconcileGate.promise;
        return postResizeDrawerGate.promise;
      },
      tasks: async () => [],
    } as unknown as WorkspacePort;

    const service = createService(
      port,
      { connect: () => { throw new Error("unexpected"); } },
      { diskResizeReconcileRetryDelaysMs: [0] },
    );

    try {
      await directoryOf(service).refresh();
      // Start an in-flight drawer request A before disk resize.
      service.select("ws-1");
      service.showTab("status");
      service.inspect("ws-1");
      assert.equal(metricsCalls, 1);

      // Resize succeeds -> supersedes A, starts reconcile B.
      service.openDiskResize("ws-1");
      await new Promise((r) => setImmediate(r));
      assert.equal(await service.resizeDisk(40_960), true);
      assert.equal(metricsCalls, 2);

      // Start a post-resize manual drawer refresh C while B is still in flight.
      service.inspect("ws-1");
      assert.equal(metricsCalls, 3);

      // B resolves FIRST with real 39.2 GiB snapshot -> confirms new capacity and stops retries.
      reconcileGate.resolve(realNew);
      await new Promise((r) => setImmediate(r));
      assert.equal(service.store.cardMetrics["ws-1"]?.available, true);
      if (service.store.cardMetrics["ws-1"]?.available) {
        assert.equal(service.store.cardMetrics["ws-1"].observation.diskTotal, 39.2 * GIB);
      }

      // Now both pre-resize request A and post-resize request C resolve LATE with old 20 GiB snapshots.
      preResizeDrawerGate.resolve(laggingOld);
      postResizeDrawerGate.resolve(laggingOld);
      await new Promise((r) => setImmediate(r));

      // Neither A nor C may roll card or drawer back to 20 GiB / 99.9%.
      const card = service.store.cardMetrics["ws-1"];
      assert.ok(card?.available);
      assert.equal(card.observation.diskTotal, 39.2 * GIB);
      const detail = service.store.detail.metrics.items;
      assert.ok(detail?.available);
      assert.equal(detail.observation.diskTotal, 39.2 * GIB);
      assert.equal(service.store.detail.metrics.refreshing, false);
      assert.equal(service.store.detail.metrics.phase, "ready");
    } finally {
      service.dispose();
    }
  });

  it("B2: exits loading cleanly when a stale snapshot is rejected with no prior drawer sample", async () => {
    const now = Date.now();
    const laggingOld = makeMetrics(19.98 * GIB, 20 * GIB, now + 50);
    const reconcileGate = deferred<ReturnType<typeof makeMetrics>>();
    let metricsCalls = 0;

    const port = {
      list: async () => ({
        computers: [makeWorkspace("ws-1", 20_480)], // No initial metrics at all.
        hasMore: false,
      }),
      get: async (id: string) => makeWorkspace(id, 40_960),
      disk: async () => makeDiskTerms(20_480),
      resizeDisk: async (id: string, diskMib: number) => makeWorkspace(id, diskMib),
      metrics: () => {
        metricsCalls += 1;
        if (metricsCalls === 1) return reconcileGate.promise;
        return Promise.resolve(laggingOld);
      },
      tasks: async () => [],
    } as unknown as WorkspacePort;

    const service = createService(
      port,
      { connect: () => { throw new Error("unexpected"); } },
      { diskResizeReconcileRetryDelaysMs: [] },
    );

    try {
      await directoryOf(service).refresh();
      service.openDiskResize("ws-1");
      await new Promise((r) => setImmediate(r));
      assert.equal(await service.resizeDisk(40_960), true);

      // Open drawer with no prior sample; manual fetch returns lagging 20 GiB snapshot.
      service.select("ws-1");
      service.showTab("status");
      service.inspect("ws-1");
      await new Promise((r) => setImmediate(r));

      // Drawer must NOT stay stuck in phase === "loading" with Refresh disabled.
      assert.equal(service.store.detail.metrics.phase, "ready");
      assert.equal(service.store.detail.metrics.refreshing, false);
      assert.equal(service.store.detail.metrics.items, null);
    } finally {
      service.dispose();
    }
  });

  it("B3: does not let an available:false detail cache entry block optimistic recalculation from card metrics", async () => {
    const now = Date.now();
    const cardBefore = makeMetrics(19.98 * GIB, 20 * GIB, now - 2_000);
    const reconcileGate = deferred<ReturnType<typeof makeMetrics>>();
    let metricsCalls = 0;
    let currentDiskMib = 20_480;

    const port = {
      list: async () => ({
        computers: [{ ...makeWorkspace("ws-1", currentDiskMib), metrics: cardBefore }],
        hasMore: false,
      }),
      get: async (id: string) => makeWorkspace(id, currentDiskMib),
      disk: async () => makeDiskTerms(currentDiskMib),
      resizeDisk: async (id: string, diskMib: number) => {
        currentDiskMib = diskMib;
        return makeWorkspace(id, diskMib);
      },
      metrics: () => {
        metricsCalls += 1;
        if (metricsCalls === 1) {
          return Promise.resolve({ available: false as const, reason: "no_sample" as const });
        }
        return reconcileGate.promise;
      },
      tasks: async () => [],
    } as unknown as WorkspacePort;

    const service = createService(
      port,
      { connect: () => { throw new Error("unexpected"); } },
      { diskResizeReconcileRetryDelaysMs: [] },
    );

    try {
      await directoryOf(service).refresh();
      // Open drawer and receive available:false, populating the detail LRU cache, then switch away and re-seed cardMetrics.
      service.select("ws-1");
      service.showTab("status");
      service.inspect("ws-1");
      await new Promise((r) => setImmediate(r));
      service.select("");
      service.store.cardMetrics["ws-1"] = cardBefore;

      service.openDiskResize("ws-1");
      await new Promise((r) => setImmediate(r));
      assert.equal(await service.resizeDisk(40_960), true);

      const optimisticCard = service.store.cardMetrics["ws-1"];
      assert.ok(optimisticCard?.available);
      assert.equal(optimisticCard.observation.diskTotal, 40 * GIB);
      const pct = (optimisticCard.observation.diskUsed / optimisticCard.observation.diskTotal) * 100;
      assert.ok(pct < 50.1 && pct > 49.8);
    } finally {
      service.dispose();
    }
  });

  it("S3: skips scheduled retry if workspace becomes paused before firing, and retries once after transient network error", async () => {
    const now = Date.now();
    const before = makeMetrics(19.98 * GIB, 20 * GIB, now - 2_000);
    const realNew = makeMetrics(19.2 * GIB, 39.2 * GIB, now + 200);
    const retryDone = deferred<void>();
    let metricsCalls = 0;

    // Part 1: transient error on immediate reconcile uses remaining retry budget and settles.
    const retryPort = {
      list: async () => ({
        computers: [{ ...makeWorkspace("ws-1", 20_480), metrics: before }],
        hasMore: false,
      }),
      disk: async () => makeDiskTerms(20_480),
      resizeDisk: async (id: string, diskMib: number) => makeWorkspace(id, diskMib),
      metrics: async () => {
        metricsCalls += 1;
        if (metricsCalls === 1) throw new Error("transient network error");
        retryDone.resolve();
        return realNew;
      },
    } as unknown as WorkspacePort;

    const service1 = createService(
      retryPort,
      { connect: () => { throw new Error("unexpected"); } },
      { diskResizeReconcileRetryDelaysMs: [0] },
    );

    try {
      await directoryOf(service1).refresh();
      service1.openDiskResize("ws-1");
      await new Promise((r) => setImmediate(r));
      assert.equal(await service1.resizeDisk(40_960), true);
      await retryDone.promise;
      await new Promise((r) => setImmediate(r));
      assert.equal(metricsCalls, 2);
      const card = service1.store.cardMetrics["ws-1"];
      assert.ok(card?.available);
      assert.equal(card.observation.diskTotal, 39.2 * GIB);
    } finally {
      service1.dispose();
    }

    // Part 2: workspace pauses while retry timer is pending -> timer callback re-checks status and skips fetch.
    let pausedMetricsCalls = 0;
    const pausedPort = {
      list: async () => ({
        computers: [{ ...makeWorkspace("ws-2", 20_480), metrics: before }],
        hasMore: false,
      }),
      disk: async () => makeDiskTerms(20_480),
      resizeDisk: async (id: string, diskMib: number) => makeWorkspace(id, diskMib),
      metrics: async () => {
        pausedMetricsCalls += 1;
        return before;
      },
    } as unknown as WorkspacePort;

    const service2 = createService(
      pausedPort,
      { connect: () => { throw new Error("unexpected"); } },
      { diskResizeReconcileRetryDelaysMs: [5] },
    );

    try {
      await directoryOf(service2).refresh();
      service2.openDiskResize("ws-2");
      await new Promise((r) => setImmediate(r));
      assert.equal(await service2.resizeDisk(40_960), true);
      await new Promise((r) => setImmediate(r));
      assert.equal(pausedMetricsCalls, 1);

      // Transition workspace to paused before retry timer fires.
      directoryOf(service2).store.directory.computers[0]!.status = "paused";
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(pausedMetricsCalls, 1);
    } finally {
      service2.dispose();
    }
  });

  it("B6: uses the larger of directory spec and latest resize terms as oldSpec so stale 80 GiB directory state still blocks 88.2 GiB snapshots on 90->100 GiB resize", async () => {
    const now = Date.now();
    const lagging80Obs = makeMetrics(70 * GIB, 78.4 * GIB, now - 3_000);
    const lagging90Snapshot = makeMetrics(70 * GIB, 88.2 * GIB, now + 100);
    const real100Snapshot = makeMetrics(70 * GIB, 98 * GIB, now + 500);

    const immediateGate = deferred<ReturnType<typeof makeMetrics>>();
    const retryGate = deferred<ReturnType<typeof makeMetrics>>();
    const retryStarted = deferred<void>();
    let metricsCalls = 0;

    const port = {
      list: async () => ({
        // Directory record is still stale at 80 GiB with lagging 78.4 GiB metrics.
        computers: [{ ...makeWorkspace("ws-b6", 80 * 1024), metrics: lagging80Obs }],
        hasMore: false,
      }),
      // Latest disk resize terms already reflect 90 GiB before resizing to 100 GiB.
      disk: async () => makeDiskTerms(90 * 1024),
      resizeDisk: async (id: string, diskMib: number) => makeWorkspace(id, diskMib),
      metrics: () => {
        metricsCalls += 1;
        if (metricsCalls === 1) return immediateGate.promise;
        retryStarted.resolve();
        return retryGate.promise;
      },
    } as unknown as WorkspacePort;

    const service = createService(
      port,
      { connect: () => { throw new Error("unexpected"); } },
      { diskResizeReconcileRetryDelaysMs: [0] },
    );

    try {
      await directoryOf(service).refresh();
      service.openDiskResize("ws-b6");
      await new Promise((r) => setImmediate(r));
      assert.equal(await service.resizeDisk(100 * 1024), true);

      // Immediate fetch returns 88.2 GiB (90 GiB tier) -> must be rejected and schedule retry.
      immediateGate.resolve(lagging90Snapshot);
      await retryStarted.promise;
      assert.equal(metricsCalls, 2);
      const duringGuard = service.store.cardMetrics["ws-b6"];
      assert.ok(duringGuard?.available);
      assert.equal(duringGuard.observation.diskTotal, 100 * GIB);

      // Follow-up fetch returns real 98 GiB (100 GiB tier) -> accepted.
      retryGate.resolve(real100Snapshot);
      await new Promise((r) => setImmediate(r));
      const settled = service.store.cardMetrics["ws-b6"];
      assert.ok(settled?.available);
      assert.equal(settled.observation.diskTotal, 98 * GIB);
    } finally {
      service.dispose();
    }
  });

  it("does not schedule retry loops after disk resize on a paused workspace", async () => {
    const now = Date.now();
    const pausedMetrics = makeMetrics(19.98 * GIB, 20 * GIB, now - 60_000, {
      observationOrigin: "snapshot",
      stale: true,
    });
    let metricsCalls = 0;

    const port = {
      list: async () => ({
        computers: [{ ...makeWorkspace("ws-paused", 20_480), status: "paused", metrics: pausedMetrics }],
        hasMore: false,
      }),
      disk: async () => makeDiskTerms(20_480),
      resizeDisk: async (id: string, diskMib: number) => ({
        ...makeWorkspace(id, diskMib),
        status: "paused",
      }),
      metrics: async () => {
        metricsCalls += 1;
        return pausedMetrics;
      },
    } as unknown as WorkspacePort;

    const service = createService(
      port,
      { connect: () => { throw new Error("unexpected"); } },
      { diskResizeReconcileRetryDelaysMs: [10, 20] },
    );

    try {
      await directoryOf(service).refresh();
      service.openDiskResize("ws-paused");
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(await service.resizeDisk(40_960), true);

      // Optimistic update applied immediately even for paused historical snapshot.
      const card = service.store.cardMetrics["ws-paused"];
      assert.ok(card?.available);
      assert.equal(card.observation.diskTotal, 40 * GIB);

      // Only one read-only metrics check happened; no delayed retries for a paused machine.
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(metricsCalls, 1);
    } finally {
      service.dispose();
    }
  });
});

describe("WorkspaceService disk expansion records", () => {
  it("records diskResizes on resizeDisk() and on directory reads observing diskMib growth, and cleans up on removal", async () => {
    let listed: Computer[] = [makeWorkspace("ws-1", 20_480)];
    const port = {
      list: async () => ({ computers: listed, hasMore: false, removed: [] }),
      disk: async () => makeDiskTerms(20_480),
      resizeDisk: async (id: string, diskMib: number) => makeWorkspace(id, diskMib),
      metrics: async () => ({ available: false, reason: "no_sample" as const }),
    } as unknown as WorkspacePort;

    const service = createService(
      port,
      { connect: () => { throw new Error("unexpected"); } },
      { diskResizeReconcileRetryDelaysMs: [] },
    );
    try {
      await directoryOf(service).refresh();
      assert.equal(service.store.diskResizes["ws-1"], undefined);

      service.openDiskResize("ws-1");
      await new Promise((r) => setImmediate(r));
      assert.equal(await service.resizeDisk(40_960), true);
      const afterResize = service.store.diskResizes["ws-1"];
      assert.ok(afterResize);
      assert.equal(afterResize.oldDiskMib, 20_480);
      assert.equal(afterResize.newDiskMib, 40_960);
      assert.ok(afterResize.resizedAt > 0);

      // An expansion made elsewhere and seen on a later directory read is recorded too.
      listed = [makeWorkspace("ws-1", 102_400)];
      await directoryOf(service).refresh();
      const afterRefresh = service.store.diskResizes["ws-1"];
      assert.ok(afterRefresh);
      assert.equal(afterRefresh.oldDiskMib, 40_960);
      assert.equal(afterRefresh.newDiskMib, 102_400);

      // Leaving the directory drops the record.
      listed = [];
      await directoryOf(service).refresh();
      assert.equal(service.store.diskResizes["ws-1"], undefined);
    } finally {
      service.dispose();
    }
  });
});

describe("WorkspaceService chat view", () => {
  it("shows a computer apart from the page's selection, follows its disk expansion and drops it on removal", async () => {
    const GIB = 1024 ** 3;
    let listed: Computer[] = [makeWorkspace("ws-1", 20_480), makeWorkspace("ws-2", 20_480)];
    let diskTotal = 20 * GIB;
    const port = {
      list: async () => ({ computers: listed, hasMore: false, removed: [] }),
      disk: async () => makeDiskTerms(20_480),
      resizeDisk: async (id: string, diskMib: number) => {
        diskTotal = 40 * GIB;
        return makeWorkspace(id, diskMib);
      },
      metrics: async () => ({
        available: true, observationOrigin: "live", stale: false,
        observation: { sampledAt: Date.now(), cpuCount: 4, cpuUsedPct: 8, memoryUsed: GIB, memoryTotal: 8 * GIB, memoryCache: 0, diskUsed: 19 * GIB, diskTotal },
      }),
      tasks: async () => ({ items: [], nextCursor: "" }),
    } as unknown as WorkspacePort;
    const service = createService(
      port,
      { connect: () => { throw new Error("unexpected"); } },
      { diskResizeReconcileRetryDelaysMs: [] },
    );
    const settle = () => new Promise((resolve) => setImmediate(resolve));
    try {
      await directoryOf(service).refresh();
      service.select("ws-2");
      service.inspect("ws-2");
      const chat = service.chatView;
      chat.select("ws-1");
      chat.showTab("status");
      chat.inspect("ws-1");
      await settle();
      assert.deepEqual({ ...service.store.view }, { computerId: "ws-2", tab: "tasks" });
      assert.equal(service.store.detail.computerId, "ws-2");
      assert.deepEqual({ ...chat.store.view }, { computerId: "ws-1", tab: "status" });
      assert.ok(service.store.cardMetrics["ws-1"]?.available, "the reading is shared with the card");

      service.openDiskResize("ws-1");
      await settle();
      assert.equal(await service.resizeDisk(40_960), true);
      await settle();
      const shown = chat.store.detail.metrics.items;
      assert.ok(shown?.available);
      assert.equal(shown.observation.diskTotal, 40 * GIB);

      listed = [makeWorkspace("ws-2", 20_480)];
      await directoryOf(service).refresh();
      assert.equal(chat.store.view.computerId, "");
      assert.equal(chat.store.detail.computerId, "");
      assert.equal(service.store.view.computerId, "ws-2");
    } finally {
      service.dispose();
    }
  });
});

describe("disk expansion choices", () => {
  it("offers only larger sizes and selects the smallest at or below 60% usage", async () => {
    const { diskChoices, defaultDiskSize, canExpandDisk } = await import("../domain/disk.ts");
    const choices = diskChoices(makeDiskTerms(51200));
    assert.deepEqual(choices, [61440, 71680, 81920, 92160, 102400]);
    assert.equal(defaultDiskSize(choices, 44 * 1024 ** 3), 81920);
    assert.equal(defaultDiskSize(choices, 42 * 1024 ** 3), 71680);
    assert.equal(defaultDiskSize(choices, 65 * 1024 ** 3), 102400);
    assert.equal(defaultDiskSize(choices, undefined), 61440);
    assert.deepEqual(diskChoices(makeDiskTerms(102400, { nextDiskMib: 0 })), []);
    assert.equal(canExpandDisk(makeWorkspace("x", 102400)), false);
    assert.equal(canExpandDisk({ ...makeWorkspace("x"), diskResizable: false }), false);
    // 2 vCPU / 4 GiB stops at 60 GiB; larger sizes go on to 100 GiB.
    assert.equal(canExpandDisk(makeWorkspace("x", 51200)), true);
    assert.equal(canExpandDisk(makeWorkspace("x", 61440)), false);
    const larger = { cpuCount: 4, memoryMib: 8192 };
    assert.equal(canExpandDisk({ ...makeWorkspace("x", 92160), ...larger }), true);
    assert.equal(canExpandDisk({ ...makeWorkspace("x", 102400), ...larger }), false);
  });

  it("keeps the choice and opens the plan view when the plan refuses it, then reads the sizes of the new plan", async () => {
    const store = makeStore();
    let reads = 0;
    const lifetime = new AbortController();
    const port = {
      disk: async () => { reads++; return makeDiskTerms(51200); },
      resizeDisk: async () => { throw new DokodServerError("plan", 200, "PLAN_LIMIT_REACHED"); },
    } as unknown as WorkspacePort;
    const disk = new WorkspaceDiskResize(store, port, new FakeDirectory({}), lifetime.signal, () => {});
    await disk.open("x");
    const { nonce } = planUpgradeStore;
    assert.equal(await disk.resize(81920), false);
    const state = store.activity.diskResize;
    assert.deepEqual([state.computerId, state.askedMib, state.pendingMib], ["x", 81920, 0]);
    assert.equal(state.error, "common.requestErrors.planLimitReached");
    assert.deepEqual([planUpgradeStore.nonce, planUpgradeStore.entry], [nonce + 1, "plan"]);
    accountPlanStore.plan = "plus";
    try {
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(reads, 2);
      assert.equal(store.activity.diskResize.computerId, "x");
      assert.equal(store.activity.diskResize.error, "");
    } finally {
      lifetime.abort();
      accountPlanStore.plan = "";
    }
  });

  it("keeps the target visible, rejects duplicate confirmation and releases the entry after failure", async () => {
    const store = makeStore();
    const request = deferred<Computer>();
    let writes = 0;
    const port = {
      disk: async () => makeDiskTerms(51200),
      resizeDisk: () => { writes++; return request.promise; },
    } as unknown as WorkspacePort;
    const disk = new WorkspaceDiskResize(store, port, new FakeDirectory({}), new AbortController().signal, () => {});
    await disk.open("x");
    const result = disk.resize(81920);
    assert.equal(store.activity.diskResize.pendingMib, 81920);
    assert.equal(await disk.resize(92160), false);
    assert.equal(writes, 1);
    request.reject(new Error("failed"));
    assert.equal(await result, false);
    assert.equal(store.activity.diskResize.computerId, "");
    await disk.open("x");
    assert.equal(store.activity.diskResize.pendingMib, 0);
  });
});
