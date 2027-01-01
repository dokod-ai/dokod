import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Computer, ComputerPage, DeleteComputerOptions } from "@dokod/sdk";
import type { ComputerDirectoryPort } from "../ports/computerDirectoryPort";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleNumber(n){return String(n);} export function compareLocaleStrings(a,b){return a.localeCompare(b);}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toastErrors = []; export const toast = { error(msg) { toastErrors.push(msg); }, success() {}, message() {} };";
const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export const cache = { value: null, writes: [] }; export async function readLocalReadCache(){return cache.value;} export function writeLocalReadCache(accountId, namespace, key, value){cache.writes.push(value);}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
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

const { DokodClientError, DokodServerError } = await import("@dokod/sdk");
const { cache } = (await import(LOCAL_CACHE_STUB_URL)) as {
  cache: { value: unknown; writes: unknown[] };
};
const { toastErrors } = (await import(SONNER_STUB_URL)) as { toastErrors: string[] };
const { ComputerDirectoryService } = await import("./computerDirectoryService.ts");
const { computerEntryCurrent } = await import("../contract.ts");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function computer(id: string, overrides: Partial<Computer> = {}): Computer {
  return { computerId: id, kind: "cloud", name: `Computer ${id}`, status: "ready", ...overrides } as Computer;
}

function page(computers: Computer[]): ComputerPage {
  return { computers, hasMore: false, removed: [] };
}

const notFound = () => new DokodServerError("gone", 200, "NOT_FOUND");
const uncertain = () => new DokodClientError("timeout", 0, "REQUEST_TIMEOUT", true);

/** A port whose every method fails unless the test supplies it. */
function fakePort(overrides: Partial<ComputerDirectoryPort>): ComputerDirectoryPort {
  const unexpected = (name: string) => () => {
    throw new Error(`unexpected port.${name}`);
  };
  return {
    list: unexpected("list"),
    get: unexpected("get"),
    create: unexpected("create"),
    rename: unexpected("rename"),
    keep: unexpected("keep"),
    remove: unexpected("remove"),
    ...overrides,
  } as ComputerDirectoryPort;
}

/** Hints the test fires by hand. */
function manualHints() {
  let handlers: { apply(id: string): void; reread(): void } | null = null;
  return {
    hints: {
      onChanged(next: { apply(id: string): void; reread(): void }) {
        handlers = next;
        return () => {
          handlers = null;
        };
      },
    },
    apply: (id: string) => handlers!.apply(id),
    reread: () => handlers!.reread(),
  };
}

function ids(service: { store: { directory: { computers: readonly { computerId: string }[] } } }) {
  return service.store.directory.computers.map((item) => item.computerId);
}

describe("ComputerDirectoryService reads", () => {
  for (const source of ["hint", "reconnect"]) {
    it(`clears a timed-out start after background restore via ${source} only for the online Mac`, async t => {
      const events = new EventTarget();
      Object.defineProperty(globalThis, "window", { configurable: true, value: events });
      const here = computer("here", { kind: "local" });
      const other = computer("other", { kind: "local", name: here.name });
      cache.value = [here];
      t.after(() => { cache.value = null; });
      let checks = 0;
      let online = false;
      let phase: "failed" | "standby" = "failed";
      const service = new ComputerDirectoryService(fakePort({
        list: async () => page([online ? here : { ...here, status: "offline" }, other]),
        get: async id => id === "here" ? here : other,
      }), "owner", { localMac: {
        initialization: async () => ({ code: "OK", data: {
          phase, computerId: "here", name: here.name, progress: null,
        } }),
        diskAccess: async () => { checks++; return { code: "OK", data: { fullDiskAccess: "denied" } }; },
        status: async () => assert.fail(),
        start: async () => assert.fail(),
        openDiskSettings: async () => ({ code: "OK", data: { fullDiskAccess: "granted" } }),
      } });
      t.after(() => service.dispose());
      const { hints, apply, reread } = manualHints();
      t.after(service.follow(hints));
      const mac = service.localMac!;
      t.after(mac.watch());
      t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
      await flush();
      assert.equal(mac.store.phase, "failed");
      await service.load();
      apply("other");
      await flush();
      assert.equal(mac.store.phase, "failed");
      assert.equal(checks, 0);
      online = true;
      if (source === "hint") apply("here");
      else reread();
      await flush();
      assert.equal(service.find("here")?.status, "ready");
      assert.equal(mac.store.phase, "started");
      assert.equal(mac.store.disk, "denied");
      assert.equal(checks, 1);
      events.dispatchEvent(new Event("focus"));
      await flush();
      assert.equal(mac.store.phase, "started");
      await mac.openDiskSettings();
      assert.equal(mac.store.disk, "granted");
      phase = "standby";
      events.dispatchEvent(new Event("focus"));
      await flush();
      assert.equal(mac.store.phase, "standby");
    });
  }

  it("shows the cached directory until the first read, then the server's with metrics apart", async () => {
    cache.value = [computer("a", { name: "Cached A" })];
    cache.writes = [];
    const read = deferred<ComputerPage>();
    const service = new ComputerDirectoryService(fakePort({ list: () => read.promise }), "acct");
    await flush();
    assert.equal(service.store.directory.phase, "ready");
    assert.equal(service.store.directory.synced, false);
    assert.equal(service.find("a")?.name, "Cached A");

    const loading = service.load();
    const metrics = { available: true } as Computer["metrics"];
    read.resolve(page([computer("a", { name: "A", metrics }), computer("b")]));
    await loading;
    assert.equal(service.store.directory.synced, true);
    assert.deepEqual(ids(service), ["a", "b"]);
    assert.equal(service.find("a")?.name, "A");
    assert.equal("metrics" in service.find("a")!, false);
    assert.deepEqual(service.store.listed.metrics, { a: metrics });
    assert.equal(service.store.listed.revision, 1);
    assert.equal(cache.writes.length, 1);
    service.dispose();
    cache.value = null;
  });

  it("reads once more for a hint that lands during a read, and rereads on reconnect", async () => {
    const reads: ReturnType<typeof deferred<ComputerPage>>[] = [];
    const service = new ComputerDirectoryService(
      fakePort({
        list: () => {
          const next = deferred<ComputerPage>();
          reads.push(next);
          return next.promise;
        },
      }),
    );
    const { hints, apply, reread } = manualHints();
    service.follow(hints);
    const first = service.refresh();
    apply("a");
    apply("b");
    assert.equal(reads.length, 1);
    reads[0]!.resolve(page([computer("a")]));
    await flush();
    assert.equal(reads.length, 2);
    reads[1]!.resolve(page([computer("a"), computer("b")]));
    await first;
    assert.equal(reads.length, 2);
    assert.deepEqual(ids(service), ["a", "b"]);

    reread();
    assert.equal(reads.length, 3);
    reads[2]!.resolve(page([computer("b")]));
    await flush();
    assert.deepEqual(ids(service), ["b"]);
    service.dispose();
  });

  it("merges a per-computer read, lists for an unknown computer, and drops a missing one", async () => {
    let lists = 0;
    const records = new Map<string, Computer | Error>([["a", computer("a", { status: "paused" })]]);
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => {
          lists += 1;
          return page(lists === 1 ? [computer("a"), computer("b")] : [computer("a"), computer("b"), computer("c")]);
        },
        get: async (id) => {
          const record = records.get(id);
          if (record instanceof Error) throw record;
          if (!record) throw new Error(`unexpected get ${id}`);
          return record;
        },
      }),
    );
    const { hints, apply } = manualHints();
    service.follow(hints);
    await service.load();
    service.store.listed.metrics.b = { available: true } as never;

    apply("a");
    await flush();
    assert.equal(service.find("a")?.status, "paused");
    assert.equal(lists, 1);

    apply("c");
    await flush();
    assert.equal(lists, 2);
    assert.deepEqual(ids(service), ["a", "b", "c"]);

    records.set("b", notFound());
    apply("b");
    await flush();
    assert.deepEqual(ids(service), ["a", "c"]);
    assert.equal("b" in service.store.listed.metrics, false);
    service.dispose();
  });

  it("keeps the first page's suspension forecast across pages and clears it after renewal", async () => {
    const pendingSuspension = { computerIds: ["b"], suspendAt: "2027-01-02T12:00:00Z", earliestDeleteAt: "2027-01-16T12:00:00Z" };
    let renewed = false;
    const service = new ComputerDirectoryService(fakePort({
      list: async offset => offset
        ? page([computer("b")])
        : { ...page([computer("a")]), hasMore: true, pendingSuspension: renewed ? undefined : pendingSuspension },
    }), "acct");
    await service.load();
    assert.deepEqual(service.store.directory.pendingSuspension, pendingSuspension);
    renewed = true;
    await service.refresh();
    assert.equal(service.store.directory.pendingSuspension, undefined);
    service.dispose();
  });

  it("drops a computer its schedule deleted and reads why from the list, without caching it", async () => {
    cache.writes = [];
    const { hints, apply } = manualHints();
    const removed = [{ computerId: "a", name: "Computer a", reason: "idle" as const, deletedAt: "2026-12-22T08:00:00Z" }];
    let deleted = false;
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => (deleted ? { ...page([]), removed } : page([computer("a")])),
        get: async () => {
          throw new DokodServerError("deleted", 410, "COMPUTER_DELETED");
        },
      }),
      "acct",
    );
    service.follow(hints);
    await service.load();
    assert.deepEqual(service.store.directory.removed, []);

    deleted = true;
    apply("a");
    await flush();
    await flush();
    assert.deepEqual(ids(service), []);
    assert.deepEqual(service.store.directory.removed, removed);
    assert.deepEqual(cache.writes.at(-1), []);
    service.dispose();
  });

  it("lets a later NOT_FOUND replace the unknown state a timed-out read of the same computer left", async () => {
    const reads: Array<Computer | Error> = [uncertain(), notFound()];
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => page([computer("a"), computer("b")]),
        get: async () => {
          const next = reads.shift()!;
          if (next instanceof Error) throw next;
          return next;
        },
      }),
    );
    await service.load();
    await service.refreshComputer("b");
    assert.equal(service.store.directory.staleIds?.b, true);
    await service.refreshComputer("b");
    assert.deepEqual(ids(service), ["a"]);
    assert.equal(service.store.directory.staleIds?.b, undefined);
    service.dispose();
  });

  it("keeps a computer's own answered read current through a later failed list read, until it fails or a list read succeeds", async () => {
    const lists: Array<ComputerPage | Error> = [page([computer("a"), computer("b")]), uncertain(), uncertain(), page([computer("a")])];
    const reads: Array<Computer | Error> = [computer("a", { status: "offline" }), notFound(), uncertain()];
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => {
          const next = lists.shift()!;
          if (next instanceof Error) throw next;
          return next;
        },
        get: async () => {
          const next = reads.shift()!;
          if (next instanceof Error) throw next;
          return next;
        },
      }),
    );
    const current = (id: string) => computerEntryCurrent(service.store.directory, id);
    await service.load();
    await service.refresh();
    assert.notEqual(service.store.directory.error, "");
    assert.deepEqual([current("a"), current("b")], [false, false]);
    // Each computer's own read answers for that computer only.
    await service.refreshComputer("a");
    await service.refreshComputer("b");
    assert.deepEqual([current("a"), current("b"), current("c")], [true, true, false]);
    assert.deepEqual(ids(service), ["a"]);
    // Another failed list read leaves those answers standing.
    await service.refresh();
    assert.deepEqual([current("a"), current("b")], [true, true]);
    // A failed read of that computer makes it unknown again.
    await service.refreshComputer("a");
    assert.equal(current("a"), false);
    // A successful list read is current for every computer again.
    await service.refresh();
    assert.deepEqual(service.store.directory.answeredIds, {});
    assert.deepEqual([current("a"), current("b")], [true, true]);
    service.dispose();
  });

  it("turns computers stale without an error when only a background read failed", async () => {
    const lists: Array<ComputerPage | Error> = [page([computer("a"), computer("b")]), uncertain(), uncertain(), uncertain()];
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => {
          const next = lists.shift()!;
          if (next instanceof Error) throw next;
          return next;
        },
      }),
    );
    const current = () => ["a", "b"].map((id) => computerEntryCurrent(service.store.directory, id));
    await service.load();
    await service.refresh({ background: true });
    assert.equal(service.store.directory.error, "");
    assert.deepEqual(ids(service), ["a", "b"]);
    assert.deepEqual(current(), [false, false]);
    // A caller that reports errors and joins a background read still gets its error.
    const background = service.refresh({ background: true });
    await Promise.all([background, service.refresh()]);
    assert.notEqual(service.store.directory.error, "");
    service.dispose();
  });

  it("drops a single read that a later list read has overtaken", async () => {
    const lists = [page([computer("a")]), page([computer("a", { status: "offline" })])];
    const single = deferred<Computer>();
    const service = new ComputerDirectoryService(
      fakePort({ list: async () => lists.shift()!, get: () => single.promise }),
    );
    await service.load();
    const reading = service.refreshComputer("a");
    await service.refresh({ background: true });
    single.resolve(computer("a", { status: "ready" }));
    await reading;
    assert.equal(service.find("a")?.status, "offline");
    service.dispose();
  });

  it("keeps a computer read by itself during a failed background read current", async () => {
    const failing = deferred<ComputerPage>();
    let lists = 0;
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => (lists++ === 0 ? page([computer("a"), computer("b")]) : failing.promise),
        get: async () => computer("a", { status: "offline" }),
      }),
    );
    await service.load();
    const background = service.refresh({ background: true });
    await service.refreshComputer("a");
    failing.reject(uncertain());
    await background;
    assert.deepEqual(["a", "b"].map((id) => computerEntryCurrent(service.store.directory, id)), [true, false]);
    service.dispose();
  });
});

describe("ComputerDirectoryService rename", () => {
  it("shows the new name at once and keeps the saved one", async () => {
    const save = deferred<Computer>();
    const service = new ComputerDirectoryService(
      fakePort({ list: async () => page([computer("a", { name: "Old" })]), rename: () => save.promise }),
    );
    await service.load();
    const renaming = service.rename("a", " New ");
    assert.equal(service.find("a")?.name, "New");
    save.resolve(computer("a", { name: "New" }));
    assert.equal(await renaming, true);
    assert.equal(service.find("a")?.name, "New");
    assert.equal(service.store.activity.renameError, "");
    service.dispose();
  });

  it("rolls the name back and reports a refused rename", async () => {
    toastErrors.length = 0;
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => page([computer("a", { name: "Old" })]),
        rename: async () => {
          throw new DokodServerError("denied", 200, "PERMISSION_DENIED");
        },
      }),
    );
    await service.load();
    assert.equal(await service.rename("a", "New"), false);
    assert.equal(service.find("a")?.name, "Old");
    assert.equal(service.store.activity.renameTargetId, "a");
    assert.equal(service.store.activity.renameError, "workspaces.errors.renameOwnerOnly");
    assert.deepEqual(toastErrors, ["workspaces.errors.renameOwnerOnly"]);
    service.dispose();
  });

  it("reads the record again when the rename outcome is unknown", async () => {
    let applied = true;
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => page([computer("a", { name: "Old" })]),
        rename: async () => {
          throw uncertain();
        },
        get: async () => computer("a", { name: applied ? "New" : "Old" }),
      }),
    );
    await service.load();
    assert.equal(await service.rename("a", "New"), true);
    assert.equal(service.find("a")?.name, "New");

    applied = false;
    assert.equal(await service.rename("a", "Other"), false);
    assert.equal(service.find("a")?.name, "Old");
    service.dispose();
  });

  for (const saved of ["New", "Old"]) {
    it(`takes "${saved}" from the confirming read when a list read answers before it`, async () => {
      const confirming = deferred<Computer>();
      const asked = deferred<void>();
      const service = new ComputerDirectoryService(
        fakePort({
          list: async () => page([computer("a", { name: "Old" })]),
          rename: async () => {
            throw uncertain();
          },
          get: () => {
            asked.resolve();
            return confirming.promise;
          },
        }),
      );
      await service.load();
      const renaming = service.rename("a", "New");
      await asked.promise;
      await service.refresh({ background: true });
      confirming.resolve(computer("a", { name: saved }));
      assert.equal(await renaming, saved === "New");
      assert.equal(service.find("a")?.name, saved);
      service.dispose();
    });
  }
});

describe("ComputerDirectoryService remove", () => {
  it("passes clearRouterProfile options for a Cloud Computer and none for a local one", async () => {
    const calls: [string, DeleteComputerOptions | undefined][] = [];
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => page([computer("cloud"), computer("mac", { kind: "local" })]),
        remove: async (id, _signal, options) => {
          calls.push([id, options]);
        },
      }),
    );
    await service.load();
    assert.equal(await service.remove("cloud", { clearRouterProfile: true }), true);
    assert.equal(await service.remove("mac"), true);
    assert.deepEqual(calls, [["cloud", { clearRouterProfile: true }], ["mac", undefined]]);
    assert.deepEqual(ids(service), []);
    assert.equal(service.store.activity.deletingId, "");
    service.dispose();
  });

  it("treats an already deleted computer as deleted", async () => {
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => page([computer("a")]),
        remove: async () => {
          throw notFound();
        },
      }),
    );
    await service.load();
    assert.equal(await service.remove("a"), true);
    assert.deepEqual(ids(service), []);
    service.dispose();
  });

  it("confirms an unknown delete outcome from a fresh read", async () => {
    let listed = [computer("a"), computer("b")];
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => page(listed),
        remove: async () => {
          throw uncertain();
        },
      }),
    );
    await service.load();
    listed = [computer("b")];
    assert.equal(await service.remove("a"), true);
    assert.deepEqual(ids(service), ["b"]);

    assert.equal(await service.remove("b"), false);
    assert.deepEqual(ids(service), ["b"]);
    assert.equal(service.store.activity.deletingId, "");
    assert.notEqual(service.store.activity.deleteError, "");
    service.dispose();
  });

  it("never brings a computer deleted during a list read back", async () => {
    const reads: ReturnType<typeof deferred<ComputerPage>>[] = [];
    const service = new ComputerDirectoryService(
      fakePort({
        list: () => {
          const next = deferred<ComputerPage>();
          reads.push(next);
          return next.promise;
        },
        remove: async () => {},
      }),
    );
    const first = service.refresh();
    reads[0]!.resolve(page([computer("a"), computer("b")]));
    await first;

    const second = service.refresh();
    assert.equal(await service.remove("a"), true);
    reads[1]!.resolve(page([computer("a"), computer("b")]));
    await flush();
    assert.deepEqual(ids(service), ["b"]);
    assert.equal(reads.length, 3);
    reads[2]!.resolve(page([computer("b")]));
    await second;
    assert.deepEqual(ids(service), ["b"]);
    service.dispose();
  });
});

describe("ComputerDirectoryService keep", () => {
  const held = computer("b", { scheduledDeletion: { reason: "plan_limit", deleteAt: "2027-01-04T08:00:00Z", keepable: true } });

  it("saves the choice once and shows the list read after it", async () => {
    const calls: string[][] = [];
    const saving = deferred<void>();
    let listed = [computer("a"), held];
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => page(listed),
        keep: async (chosen) => {
          calls.push([...chosen]);
          await saving.promise;
          listed = [{ ...held, computerId: "a" }, computer("b")];
        },
      }),
    );
    await service.load();
    const first = service.keep(["b"]);
    assert.equal(service.store.activity.keeping, true);
    assert.equal(await service.keep(["a"]), false);
    saving.resolve();
    assert.equal(await first, true);
    assert.deepEqual(calls, [["b"]]);
    assert.equal(service.store.activity.keeping, false);
    assert.equal(service.find("a")?.scheduledDeletion?.reason, "plan_limit");
    assert.equal(service.find("b")?.scheduledDeletion, undefined);
    service.dispose();
  });

  it("tells why a refused choice failed and still rereads the list", async () => {
    let lists = 0;
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => {
          lists += 1;
          return page([computer("a"), held]);
        },
        keep: async () => {
          throw uncertain();
        },
      }),
    );
    await service.load();
    assert.equal(await service.keep(["b"]), false);
    assert.equal(lists, 2);
    assert.notEqual(service.store.activity.keepError, "");
    assert.equal(service.store.activity.keeping, false);
    service.prepareKeep();
    assert.equal(service.store.activity.keepError, "");
    service.dispose();
  });
});

describe("ComputerDirectoryService createCloud", () => {
  it("creates in the picked region, else the one for new computers, and nothing when that cannot be read", async () => {
    const regions: unknown[] = [];
    let readable = true;
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => page([]),
        create: async (_name, _signal, _size, workRegion) => {
          regions.push(workRegion);
          return computer("new", { status: "ready" });
        },
      }),
      "",
      { workRegion: async () => {
        if (!readable) throw new Error("offline");
        return "eu";
      } },
    );
    assert.equal((await service.createCloud("Cloud 1"))?.computerId, "new");
    await service.createCloud("Cloud 2", undefined, "india");
    readable = false;
    assert.equal(await service.createCloud("Cloud 3"), null);
    assert.deepEqual(regions, ["eu", "india"]);
    assert.notEqual(service.store.activity.createError, "");
    service.dispose();
  });

  it("reports the computer limit", async () => {
    const service = new ComputerDirectoryService(
      fakePort({
        create: async () => {
          throw new DokodServerError("limit", 200, "RESOURCE_EXHAUSTED");
        },
      }),
    );
    assert.equal(await service.createCloud("Cloud 1"), null);
    assert.equal(service.store.activity.createError, "computers.computer.errors.computerLimitReached");
    assert.equal(service.store.activity.createRefusal, "");
    assert.equal(service.store.activity.creating, false);
    service.dispose();
  });

  it("offers the plan upgrade when the plan refuses another computer", async () => {
    let listed = 0;
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => {
          listed += 1;
          return page([]);
        },
        create: async () => {
          throw new DokodServerError("plan", 200, "PLAN_LIMIT_REACHED");
        },
      }),
    );
    assert.equal(await service.createCloud("Cloud 1"), null);
    assert.equal(service.store.activity.createError, "common.requestErrors.planLimitReached");
    assert.equal(service.store.activity.createRefusal, "limit");
    assert.equal(service.store.activity.createPlanRefused, true);
    assert.equal(listed, 0);
    service.dispose();
  });

  it("says time is short, not used up, when too little is left for a new computer", async () => {
    const service = new ComputerDirectoryService(
      fakePort({
        create: async () => {
          throw new DokodServerError("quota", 200, "COMPUTER_QUOTA_EXHAUSTED");
        },
      }),
    );
    assert.equal(await service.createCloud("Cloud 1"), null);
    assert.equal(service.store.activity.createError, "common.requestErrors.computerTimeShort");
    assert.equal(service.store.activity.createRefusal, "time");
    assert.equal(service.store.activity.createPlanRefused, true);
    service.dispose();
  });

  it("keeps a top plan's limit as the plan's refusal without offering an upgrade", async () => {
    let listed = 0;
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => {
          listed += 1;
          return page([]);
        },
        create: async () => {
          throw new DokodServerError("plan", 200, "PLAN_LIMIT_REACHED", undefined, {
            kind: "retained",
            plan: "ultra",
            limit: 8,
            requiredPlan: "",
            requiredLimit: 0,
          });
        },
      }),
    );
    assert.equal(await service.createCloud("Cloud 1"), null);
    assert.equal(service.store.activity.createError, "common.requestErrors.planLimitRetainedTop");
    assert.equal(service.store.activity.createRefusal, "");
    assert.equal(service.store.activity.createPlanRefused, true);
    assert.equal(listed, 0);
    service.dispose();
  });

  it("asks for the chosen size and offers the plan that allows a size the plan refuses", async () => {
    const sizes: unknown[] = [];
    const service = new ComputerDirectoryService(
      fakePort({
        create: async (_name, _signal, size) => {
          sizes.push(size);
          throw new DokodServerError("plan", 200, "PLAN_LIMIT_REACHED", undefined, {
            kind: "spec",
            plan: "free",
            limit: 2,
            requiredPlan: "plus",
            requiredLimit: 8,
          });
        },
      }),
    );
    assert.equal(await service.createCloud("Cloud 1", { cpuCount: 4, memoryMib: 16384 }), null);
    assert.deepEqual(sizes, [{ cpuCount: 4, memoryMib: 16384 }]);
    assert.equal(service.store.activity.createError, "common.requestErrors.planLimitSpec");
    assert.equal(service.store.activity.createRefusal, "limit");
    assert.equal(service.store.activity.createPlanRefused, true);
    service.dispose();
  });

  it("shows a computer the failed create made, without returning it", async () => {
    let listed = [computer("a")];
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => page(listed),
        create: async () => {
          listed = [computer("a"), computer("new", { status: "ready" })];
          throw uncertain();
        },
      }),
    );
    await service.load();
    assert.equal(await service.createCloud("Cloud 2"), null);
    assert.deepEqual(ids(service), ["a", "new"]);
    assert.equal(service.store.activity.createError, "");
    service.dispose();
  });

  it("keeps the cloud error when only a local Mac registered during creation", async () => {
    const service = new ComputerDirectoryService(fakePort({
      list: async () => page([computer("mac", { kind: "local" })]),
      create: async () => { throw new DokodServerError("boom", 200, "INTERNAL"); },
    }));
    assert.equal(await service.createCloud("Cloud 2"), null);
    assert.deepEqual(ids(service), ["mac"]);
    assert.equal(service.store.activity.createError, "common.requestErrors.internal");
    service.dispose();
  });

  it("reports a create failure with nothing new", async () => {
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => page([computer("a")]),
        create: async () => {
          throw new DokodServerError("boom", 200, "INTERNAL");
        },
      }),
    );
    await service.load();
    assert.equal(await service.createCloud("Cloud 2"), null);
    assert.equal(service.store.activity.createError, "common.requestErrors.internal");
    service.dispose();
  });

  it("reports a start still running at the deadline", async () => {
    let status = "starting";
    const service = new ComputerDirectoryService(
      fakePort({
        create: async () => computer("new", { status: "creating" }),
        get: async () => computer("new", { status }),
      }),
      "",
      { startupDeadlineMs: 5 },
    );
    const created = await service.createCloud("Cloud 1");
    assert.equal(created?.computerId, "new");
    assert.deepEqual(ids(service), ["new"]);
    assert.equal(service.store.activity.createError, "");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(service.store.activity.createError, "computers.management.errors.computerStartTimedOut");
    service.dispose();

    status = "ready";
    const ready = new ComputerDirectoryService(
      fakePort({
        create: async () => computer("next", { status: "creating" }),
        get: async () => computer("next", { status }),
      }),
      "",
      { startupDeadlineMs: 5 },
    );
    await ready.createCloud("Cloud 2");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(ready.store.activity.createError, "");
    assert.equal(ready.find("next")?.status, "ready");
    ready.dispose();
  });
});

describe("ComputerDirectoryService started", () => {
  it("resolves with the record once a hint shows the start ended, without polling", async () => {
    let status = "starting";
    let gets = 0;
    const service = new ComputerDirectoryService(
      fakePort({
        create: async () => computer("new", { status: "creating" }),
        get: async () => {
          gets += 1;
          return computer("new", { status });
        },
      }),
    );
    const { hints, apply } = manualHints();
    service.follow(hints);
    await service.createCloud("Cloud 1");
    let result: unknown = "pending";
    void service.started("new").then((record) => { result = record; });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(result, "pending");
    assert.equal(gets, 0, "nothing is read without a hint");

    status = "ready";
    apply("new");
    await flush();
    await flush();
    assert.equal((result as Computer | null)?.status, "ready");
    service.dispose();
  });

  it("resolves null on a startup failure or deletion, and at once for a computer not starting", async () => {
    const records = new Map<string, Computer | Error>();
    const service = new ComputerDirectoryService(
      fakePort({
        list: async () => page([
          computer("fails", { status: "starting" }),
          computer("goes", { status: "starting" }),
          computer("up", { status: "ready" }),
        ]),
        get: async (id) => {
          const record = records.get(id);
          if (record instanceof Error) throw record;
          return record!;
        },
      }),
    );
    const { hints, apply } = manualHints();
    service.follow(hints);
    await service.load();

    assert.equal((await service.started("up"))?.computerId, "up");

    const failed = service.started("fails");
    records.set("fails", computer("fails", { status: "starting", startupErrorCode: "START_TIMEOUT" }));
    apply("fails");
    assert.equal(await failed, null);

    const deleted = service.started("goes");
    records.set("goes", notFound());
    apply("goes");
    assert.equal(await deleted, null);
    service.dispose();
  });

  it("resolves null at the start deadline with the timeout message", async () => {
    const service = new ComputerDirectoryService(
      fakePort({
        create: async () => computer("new", { status: "creating" }),
        get: async () => computer("new", { status: "starting" }),
      }),
      "",
      { startupDeadlineMs: 5 },
    );
    await service.createCloud("Cloud 1");
    assert.equal(await service.started("new"), null);
    assert.equal(service.store.activity.createError, "computers.management.errors.computerStartTimedOut");
    service.dispose();
  });
});
