import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');}";
const IMAGE_PRELOAD_STUB_URL =
  "data:text/javascript,export async function preloadChatImageUrl(){}";
const FILE_VIEWER_STUB_URL =
  "data:text/javascript,export function warmFileViewerForResource(){}";
const FILE_VIEWER_CORE_STUB_URL =
  "data:text/javascript,export function isWorkspaceHtmlFile(){return false;}";
const TOAST_STUB_URL =
  "data:text/javascript,export const toast={success(){},error(){},info(){},warning(){}};";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: TOAST_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/imagePreloadCache")) {
      return { url: IMAGE_PRELOAD_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/fileViewerCatalog")) {
      return { url: FILE_VIEWER_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/file-viewer/core") {
      return { url: FILE_VIEWER_CORE_STUB_URL, shortCircuit: true };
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
});

const { DokodClientError, DokodServerError } = await import("@dokod/sdk");
const { DriveService } = await import("./drive-service.ts");
const {
  DriveViewError,
  detectNativeJxlSupport,
  failure,
  isMediaResource,
  isPreviewImageResource,
  resetNativeJxlSupportForTest,
} = await import("../domain/models.ts");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeFile(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    kind: "file",
    name,
    path: `/${name}`,
    parentId: "root",
    state: "active",
    contentSourceType: "resource",
    contentType: "text/plain",
    size: 128,
    version: "1",
    createdAt: "2026-12-12T10:00:00Z",
    modifiedAt: "2026-12-12T10:00:00Z",
    ...overrides,
  };
}

function makeFolder(id: string, name: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    kind: "folder",
    name,
    path: `/${name}`,
    parentId: "root",
    state: "active",
    contentSourceType: "",
    contentType: "",
    size: 0,
    version: "1",
    createdAt: "2026-12-12T10:00:00Z",
    modifiedAt: "2026-12-12T10:00:00Z",
    ...overrides,
  };
}

function createService(overrides?: {
  saves?: Pick<import("../contract").IDriveSaves, "forgetRemoved">;
  preview?: () => Promise<unknown>;
  children?: (folder: string) => Promise<{ items: unknown[]; nextCursor: string }>;
  item?: (id: string) => Promise<unknown>;
  mutate?: (id: string, action: string, body: Record<string, unknown>) => Promise<unknown>;
  navigation?: Partial<{
    reserveLinkTab(): { navigate(url: string): void; close(): void } | null;
    opensExternally(): boolean;
    openExternal(url: string): void;
  }>;
}) {
  const api = {
    children: async (folder: string) =>
      overrides?.children
        ? overrides.children(folder)
        : { items: [], nextCursor: "" },
    trash: async () => ({ items: [], nextCursor: "" }),
    search: async () => ({ items: [], nextCursor: "" }),
    item: async (id: string) =>
      overrides?.item ? overrides.item(id) : makeFile(id, "old.txt"),
    mutate: async (id: string, action: string, body: Record<string, unknown>) =>
      overrides?.mutate
        ? overrides.mutate(id, action, body)
        : makeFile(id, String(body.name ?? "renamed.txt")),
    create: async () => makeFile("new", "new"),
    content: async () => ({ url: "https://example.com" }),
    commitLink: async () => makeFile("l-1", "link"),
  };
  const uploads = {
    onCommitted: () => () => undefined,
    enqueueDrop: () => undefined,
  };
  const navigation = {
    open: () => undefined,
    download: async () => undefined,
    reserveLinkTab: () => null,
    opensExternally: () => false,
    openExternal: () => undefined,
    ...overrides?.navigation,
  };
  const previews = {
    supports: async () => true,
    open: overrides?.preview ?? (async () => {
      throw new Error("unused");
    }),
  };
  return new DriveService(
    api as never, uploads as never, navigation as never, previews as never,
    undefined, undefined, undefined, overrides?.saves,
  );
}

it("keeps directory order, replaces overlapping entries and resets the index on refresh", async () => {
  const pages = [
    [makeFile("a", "a"), makeFile("b", "b")],
    [makeFile("a", "a2"), makeFile("c", "c"), makeFile("c", "c2")],
    [makeFile("b", "b2"), makeFile("d", "d")],
    [makeFile("d", "new")],
    [makeFile("a", "a3"), makeFile("c", "c3")],
  ];
  const service = createService({
    children: async () => ({ items: pages.shift()!, nextCursor: String(pages.length) }),
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));
  try {
    service.activate("root", false);
    await settle();
    service.loadMore();
    await settle();
    service.loadMore();
    await settle();
    assert.deepEqual(service.store.directory.items.map(item => item.name), ["a2", "b2", "c2", "d"]);
    service.refresh();
    await settle();
    service.loadMore();
    await settle();
    assert.deepEqual(service.store.directory.items.map(item => item.name), ["new", "a3", "c3"]);
  } finally {
    service.dispose();
  }
});

describe("DriveService rename dialog & folder prefetch", () => {
  it("keeps rename dialog open with inline error on failure and closes only after confirmed success", async () => {
    const original = makeFile("f-1", "report.txt");
    const firstAttempt = deferred<typeof original>();
    const secondAttempt = deferred<typeof original>();
    let mutateCalls = 0;
    const service = createService({
      children: async () => ({ items: [original], nextCursor: "" }),
      mutate: () => {
        mutateCalls++;
        return mutateCalls === 1 ? firstAttempt.promise : secondAttempt.promise;
      },
    });

    try {
      service.activate("root", false);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(service.store.directory.items[0]?.name, "report.txt");

      service.beginAction("rename", original as never);
      service.setName("final-report.txt");
      const firstSubmit = service.submit();

      // Dialog stays open in busy state before server responds, without optimistic list mutation.
      assert.equal(service.store.dialog?.action, "rename");
      assert.equal(service.store.dialog?.busy, true);
      assert.equal(service.store.dialog?.error, "");
      assert.equal(service.store.directory.items[0]?.name, "report.txt");

      // Duplicate submit and manual close are ignored while busy.
      await service.submit();
      service.closeDialog();
      assert.equal(mutateCalls, 1);
      assert.equal(service.store.dialog?.busy, true);

      // Server rejection keeps dialog open with user input and inline error (no global error toast).
      firstAttempt.reject(new DokodServerError("conflict", 200, "DRIVE_NAME_CONFLICT"));
      await firstSubmit;

      assert.equal(service.store.dialog?.action, "rename");
      assert.equal(service.store.dialog?.busy, false);
      assert.equal(service.store.dialog?.name, "final-report.txt");
      assert.equal(service.store.dialog?.error, "drive.errors.codes.DRIVE_NAME_CONFLICT");
      assert.equal(service.store.notice, null);
      assert.equal(service.store.directory.items[0]?.name, "report.txt");

      // Editing clears inline error; resubmitting closes dialog once confirmed.
      service.setName("final-report-v2.txt");
      assert.equal(service.store.dialog?.error, "");
      const secondSubmit = service.submit();
      assert.equal(service.store.dialog?.busy, true);

      secondAttempt.resolve(makeFile("f-1", "final-report-v2.txt", { path: "" }));
      await secondSubmit;

      assert.equal(service.store.dialog, null);
      assert.equal(service.store.directory.items[0]?.name, "final-report-v2.txt");
      assert.equal(service.store.directory.items[0]?.path, "/final-report-v2.txt");
      assert.equal(service.store.notice?.kind, "success");
    } finally {
      service.dispose();
    }
  });

  it("closes rename dialog when uncertain error check confirms the rename succeeded", async () => {
    const original = makeFile("f-1", "report.txt");
    const renamed = makeFile("f-1", "final-report.txt", { path: "/final-report.txt" });
    const service = createService({
      children: async () => ({ items: [original], nextCursor: "" }),
      mutate: async () => {
        throw new DokodClientError("timeout", 0, "REQUEST_TIMEOUT", true);
      },
      item: async () => renamed,
    });

    try {
      service.activate("root", false);
      await new Promise((r) => setTimeout(r, 10));

      service.beginAction("rename", original as never);
      service.setName("final-report.txt");
      await service.submit();

      assert.equal(service.store.dialog, null);
      assert.equal(service.store.directory.items[0]?.name, "final-report.txt");
      assert.equal(service.store.directory.items[0]?.path, "/final-report.txt");
      assert.equal(service.store.notice?.kind, "success");
    } finally {
      service.dispose();
    }
  });

  it("keeps rename dialog open with inline error when uncertain error check shows rename was not applied", async () => {
    const original = makeFile("f-1", "report.txt");
    const service = createService({
      children: async () => ({ items: [original], nextCursor: "" }),
      mutate: async () => {
        throw new DokodClientError("timeout", 0, "REQUEST_TIMEOUT", true);
      },
      item: async () => original,
    });

    try {
      service.activate("root", false);
      await new Promise((r) => setTimeout(r, 10));

      service.beginAction("rename", original as never);
      service.setName("final-report.txt");
      await service.submit();

      assert.equal(service.store.dialog?.action, "rename");
      assert.equal(service.store.dialog?.busy, false);
      assert.equal(service.store.dialog?.name, "final-report.txt");
      assert.equal(service.store.dialog?.error, "common.requestErrors.requestTimeout");
      assert.equal(service.store.notice, null);
      assert.equal(service.store.directory.items[0]?.name, "report.txt");
    } finally {
      service.dispose();
    }
  });

  it("keeps rename dialog open with trashed error when uncertain error check sees item trashed", async () => {
    const original = makeFile("f-1", "report.txt");
    const service = createService({
      children: async () => ({ items: [original], nextCursor: "" }),
      mutate: async () => {
        throw new DokodClientError("network", 0, "NETWORK_UNCONFIRMED", true);
      },
      item: async () => makeFile("f-1", "report.txt", { state: "trashed" }),
    });

    try {
      service.activate("root", false);
      await new Promise((r) => setTimeout(r, 10));

      service.beginAction("rename", original as never);
      service.setName("final-report.txt");
      await service.submit();

      assert.equal(service.store.dialog?.action, "rename");
      assert.equal(service.store.dialog?.busy, false);
      assert.equal(service.store.dialog?.name, "final-report.txt");
      assert.equal(service.store.dialog?.error, "drive.errors.codes.DRIVE_ITEM_TRASHED");
      assert.equal(service.store.notice, null);
    } finally {
      service.dispose();
    }
  });

  it("renders a warmed document and empty trash synchronously", async () => {
    const item = makeFile("doc", "spec.txt");
    let reads = 0;
    const service = createService({ preview: async () => {
      reads++;
      return { ...item, itemId: item.id, revisionId: "r", accessMode: "read", url: "https://example.test/doc" };
    } });
    service.prefetchRoot(true);
    service.prefetchFilePreview(item as never);
    await new Promise(resolve => setImmediate(resolve));
    service.openFile(item as never);
    assert.equal(service.store.preview?.loading, false);
    assert.equal(service.store.preview?.phase, "rendering");
    assert.equal(reads, 1);
    service.activate("root", true);
    assert.equal(service.store.directory.loaded, true);
    assert.equal(service.store.directory.loading, false);
    service.dispose();
  });

  it("prefetches folder children silently without persisting errors on background failure", async () => {
    const subFolder = makeFolder("dir-1", "Docs");
    const nestedFile = makeFile("f-2", "spec.md", { parentId: "dir-1", path: "/Docs/spec.md" });
    let failDir2 = true;
    const service = createService({
      children: async (folder: string) => {
        if (folder === "dir-1") return { items: [nestedFile], nextCursor: "" };
        if (folder === "dir-2" && failDir2) throw new Error("transient network error");
        return { items: [subFolder], nextCursor: "" };
      },
    });

    service.activate("root", false);
    await new Promise((r) => setTimeout(r, 10));

    service.prefetchFolder(subFolder as never);
    await new Promise((r) => setTimeout(r, 10));

    // Navigating into dir-1 hits the warm cache immediately on frame 0.
    service.activate("dir-1", false);
    assert.equal(service.store.directory.loaded, true);
    assert.equal(service.store.directory.loading, false);
    assert.equal(service.store.directory.items[0]?.id, "f-2");

    // Background prefetch error on dir-2 must NOT poison its error state.
    service.prefetchFolder(makeFolder("dir-2", "Broken") as never);
    await new Promise((r) => setTimeout(r, 10));
    failDir2 = false;
    service.activate("dir-2", false);
    assert.equal(service.store.directory.error, "");
  });
});

const { DriveItemSummaryCatalogService } = await import("./drive-item-summary-catalog.ts");
const { DriveSaveService } = await import("./drive-save-service.ts");
const { DriveItemViewerService } = await import("./drive-item-viewer.ts");
const { confirmBootPrefetchAccount, clearBootApiPrefetchPool } = await import("../../../shared/dokodClient.ts");
const { prefetchSubpageDriveRoot, invalidateSubpagePrewarm, watchDrivePrewarm } = await import("../../../shared/bootPrefetch.ts");

it("ignores temporary attachments, retries failures and shares one save across views", async () => {
  const file = makeFile("saved", "report.txt");
  const calls: string[] = [];
  const service = new DriveSaveService({
    async saveAttachment(id: string) {
      calls.push(id);
      if (calls.length === 1) throw new Error("offline");
      return { item: file, renamed: false };
    },
  } as never, {} as never, { notifyItemSaved() {} });
  try {
    for (const id of ["", "local:1", "local-run-file:1", "inbox:1", "inbox-quote-att:1"]) {
      assert.equal(await service.save({ kind: "attachment", id }), null);
    }
    const input = { kind: "attachment", id: "published" } as const;
    assert.equal(await service.save(input), null);
    const retry = service.save(input);
    assert.equal(await service.save(input), null);
    assert.equal((await retry)?.id, file.id);
    assert.equal((await service.save(input))?.id, file.id);
    assert.deepEqual(calls, ["published", "published"]);
  } finally {
    service.dispose();
  }
});

for (const action of ["trash", "delete"] as const) {
  it(`invalidates the saved file only after a successful ${action} and permits another save`, async () => {
    let attempts = 0;
    let rejected = true;
    const saves = new DriveSaveService({
      async saveAttachment() {
        return { item: makeFile("file-" + ++attempts, "report.txt"), renamed: false };
      },
    } as never, {} as never, { notifyItemSaved() {} });
    const page = createService({
      saves,
      mutate: async (id, operation) => {
        assert.equal(operation, action);
        if (rejected) throw new Error("denied");
        return action === "delete" ? null : makeFile(id, "report.txt", { state: "trashed" });
      },
    });
    const input = { kind: "attachment", id: "published" } as const;
    const remove = async () => {
      if (action === "trash") {
        page.trash(makeFile("file-1", "report.txt") as never);
      } else {
        page.beginAction("delete", makeFile("file-1", "report.txt", { state: "trashed", trashedRootId: "file-1" }) as never);
        await page.submit();
      }
      await new Promise(resolve => setImmediate(resolve));
    };
    try {
      assert.equal((await saves.save(input))?.id, "file-1");
      await remove();
      assert.equal((await saves.save(input))?.id, "file-1");
      rejected = false;
      await remove();
      assert.equal((await saves.save(input))?.id, "file-2");
    } finally {
      page.dispose();
      saves.dispose();
    }
  });
}

for (const action of ["trash", "delete"] as const) {
  it(`saves again only what went with the folder after a ${action}, wherever it was first saved`, async () => {
    const saved: string[] = [];
    // A write reply carries no path, and a file may have been moved into the folder since.
    const gone = new Set(["moved-in", "in-task"]);
    const saves = new DriveSaveService({
      async saveAttachment(id: string) {
        saved.push(id);
        return { item: makeFile(id, `${id}.txt`, { path: "", parentId: id === "moved-in" ? "root" : `${id}-folder` }), renamed: false };
      },
      async item(id: string) {
        if (id === "unknown") throw new Error("offline");
        if (!gone.has(id)) return makeFile(id, `${id}.txt`);
        if (action === "trash") return makeFile(id, `${id}.txt`, { state: "trashed", trashedRootId: "folder" });
        throw new DriveViewError("DRIVE_ITEM_NOT_FOUND");
      },
    } as never, {} as never, { notifyItemSaved() {} });
    const page = createService({ saves, mutate: async (id) => (action === "trash" ? makeFolder(id, "Folder", { state: "trashed" }) : null) });
    const saveAll = async () => {
      for (const id of ["moved-in", "in-task", "elsewhere", "unknown"]) await saves.save({ kind: "attachment", id });
    };
    try {
      await saveAll();
      if (action === "trash") {
        page.trash(makeFolder("folder", "Folder") as never);
      } else {
        page.beginAction("delete", makeFolder("folder", "Folder", { state: "trashed", trashedRootId: "folder" }) as never);
        await page.submit();
      }
      await new Promise(resolve => setImmediate(resolve));
      saved.length = 0;
      await saveAll();
      assert.deepEqual(saved, ["moved-in", "in-task"]);
    } finally {
      page.dispose();
      saves.dispose();
    }
  });
}

for (const event of ["saved", "uploaded"] as const) {
  it(`shows a newly ${event} file on the first Drive visit within the prewarm TTL`, async () => {
    confirmBootPrefetchAccount("account");
    const lifetime = new AbortController();
    const file = makeFile("new-file", "report.txt");
    const files: typeof file[] = [];
    const committed = new Set<(parentId: string) => void>();
    const uploads = {
      onCommitted(listener: (parentId: string) => void) {
        committed.add(listener);
        return () => committed.delete(listener);
      },
    };
    let reads = 0;
    const drive = {
      children: async () => {
        reads++;
        return { items: [...files], nextCursor: "" };
      },
      saveAttachment: async () => {
        files.push(file);
        return { item: file, renamed: false };
      },
    };
    const dokod = { drive } as unknown as import("@dokod/sdk").DokodClient;
    const catalog = new DriveItemSummaryCatalogService(dokod.drive);
    const saves = new DriveSaveService(dokod.drive, {} as never, catalog);
    watchDrivePrewarm(dokod, catalog, uploads, lifetime.signal);
    const warm = prefetchSubpageDriveRoot(dokod, "account");
    await warm.promise;
    assert.equal(reads, 1);
    if (event === "saved") {
      await saves.save({ kind: "attachment", id: "attachment" });
      assert.equal(catalog.store.entries[file.id]?.item?.name, "report.txt");
    } else {
      files.push(file);
      for (const listener of committed) listener("root");
    }
    const page = new DriveService(dokod.drive, uploads as never, {} as never, {} as never, catalog);
    try {
      page.activate("root");
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(page.store.directory.items.map(item => item.name), ["report.txt"]);
      assert.equal(reads, 2);
    } finally {
      page.dispose();
      lifetime.abort();
      assert.equal(committed.size, 0);
      saves.dispose();
      catalog.dispose();
      clearBootApiPrefetchPool();
    }
  });
}

for (const action of ["restore", "move"] as const) {
  it(`discards the unclaimed root snapshot after ${action} from a non-root view`, async () => {
    confirmBootPrefetchAccount("account");
    const file = makeFile("file", "result.txt");
    const original = { ...file, ...(action === "restore" ? { state: "trashed" } : { parentId: "folder" }) };
    let saved = false;
    const drive = {
      children: async (id: string) => ({
        items: id === "root" ? (saved ? [file] : []) : (saved ? [] : [original]), nextCursor: "",
      }),
      item: async () => makeFolder("folder", "Docs"),
      trash: async () => ({ items: saved ? [] : [original], nextCursor: "" }),
      mutate: async (id: string, operation: string, body: { parentId?: string }) => {
        saved = id === file.id && operation === action && (action === "restore" || body.parentId === "root");
        return file;
      },
    };
    const dokod = { drive } as unknown as import("@dokod/sdk").DokodClient;
    const page = new DriveService(dokod.drive, { onCommitted: () => () => {} } as never, {} as never,
      {} as never, undefined, undefined, () => invalidateSubpagePrewarm(dokod, "assets"));
    try {
      page.activate(action === "restore" ? "root" : "folder", action === "restore");
      await new Promise(resolve => setImmediate(resolve));
      const item = page.store.directory.items[0]!;
      if (action === "move") {
        page.beginAction("move", item);
        await new Promise(resolve => setImmediate(resolve));
      }
      // Browsing destinations can consume an earlier snapshot. Warm before the write.
      await prefetchSubpageDriveRoot(dokod, "account").promise;
      if (action === "restore") page.restore(item);
      else await page.submit();
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(saved, true);
      page.activate("root");
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(page.store.directory.items.map(i => i.name), ["result.txt"]);
    } finally {
      page.dispose();
      clearBootApiPrefetchPool();
    }
  });
}

it("downloads a fresh attachment without using the cached video playback URL", async () => {
  const downloads: string[][] = [];
  const viewer = new DriveItemViewerService({} as never, {} as never, {
    async download(url, name) { downloads.push([url, name]); return "started"; },
  });
  const preview = { url: "https://cdn.example/play", fileName: "clip.mp4", mimeType: "video/mp4" };
  const signed = { url: "https://cdn.example/save", fileName: "原片.mp4" };
  const input = {
    attachmentId: "clip",
    name: "Video",
    resolver: {
      peekContent: () => preview,
      resolveContent: async () => preview,
      async resolveDownload(id: string) {
        assert.equal(id, "clip");
        return signed;
      },
    },
  };
  try {
    assert.equal(await viewer.downloadAttachmentInput(input), "started");
    assert.deepEqual(downloads, [[signed.url, signed.fileName]]);
  } finally {
    viewer.dispose();
  }
});

it("keeps the current page and allows retry if signing an attachment fails", async () => {
  const downloads: string[] = [];
  const viewer = new DriveItemViewerService({} as never, {} as never, {
    async download(url) { downloads.push(url); return "started"; },
  });
  let attempts = 0;
  const input = {
    attachmentId: "image",
    name: "photo.png",
    resolver: {
      peekContent: () => null,
      resolveContent: async () => { throw new Error("Unexpected preview"); },
      async resolveDownload() {
        if (++attempts === 1) throw new Error("Signing failed");
        return { url: "https://cdn.example/download", fileName: "photo.png" };
      },
    },
  };
  try {
    await assert.rejects(viewer.downloadAttachmentInput(input), /Signing failed/);
    assert.deepEqual(downloads, []);
    assert.equal(await viewer.downloadAttachmentInput(input), "started");
    assert.deepEqual(downloads, ["https://cdn.example/download"]);
  } finally {
    viewer.dispose();
  }
});

it("opens a drive link in the system browser when the desktop shell handles windows", async () => {
  const events: string[] = [];
  const link = makeFile("l-1", "docs", {
    contentSourceType: "link",
    contentType: "text/uri-list",
  });
  const service = createService({
    navigation: {
      reserveLinkTab: () => {
        events.push("reserve");
        return { navigate: () => {}, close: () => {} };
      },
      opensExternally: () => true,
      openExternal: (url) => { events.push("open:" + url); },
    },
  });
  const api = (service as unknown as { api: { content: () => Promise<{ url: string }> } }).api;
  api.content = async () => ({ url: "https://example.com/drive-link" });
  try {
    service.openFile(link as never);
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(events.includes("reserve"), false);
    assert.ok(events.includes("open:https://example.com/drive-link"));
  } finally {
    service.dispose();
  }
});

describe("QA-006 image error mapping, preview routing, JXL probe, and permanent render failure", () => {
  it("maps UPLOAD_IMAGE_SIGNATURE_MISMATCH and DRIVE_PREVIEW_RENDER_FAILED to dedicated error codes", () => {
    assert.equal(
      failure(new DokodServerError("File content is not the declared image type", 200, "UPLOAD_IMAGE_SIGNATURE_MISMATCH")),
      "drive.errors.codes.UPLOAD_IMAGE_SIGNATURE_MISMATCH",
    );
    assert.equal(
      failure(new DriveViewError("UPLOAD_IMAGE_SIGNATURE_MISMATCH")),
      "drive.errors.codes.UPLOAD_IMAGE_SIGNATURE_MISMATCH",
    );
    assert.equal(
      failure(new DriveViewError("DRIVE_PREVIEW_RENDER_FAILED")),
      "drive.errors.codes.DRIVE_PREVIEW_RENDER_FAILED",
    );
    assert.equal(
      failure(new DokodServerError("Upload failed", 200, "DRIVE_UPLOAD_FAILED")),
      "drive.errors.codes.DRIVE_UPLOAD_FAILED",
    );
  });

  it("routes AVIF/ICO directly to native img, leaves TIFF/HEIC/HEIF to FileViewer, and gates JXL on browser capability", async () => {
    resetNativeJxlSupportForTest(null);
    try {
      // AVIF & ICO -> direct native <img>
      assert.equal(isPreviewImageResource("photo.avif", "image/avif"), true);
      assert.equal(isPreviewImageResource("photo.avif", "application/octet-stream"), true);
      assert.equal(isPreviewImageResource("favicon.ico", "image/x-icon"), true);
      assert.equal(isPreviewImageResource("favicon.ico", "image/vnd.microsoft.icon"), true);
      assert.equal(isPreviewImageResource("favicon.ico", ""), true);

      // TIFF -> dokod.tiff; HEIC/HEIF -> unsupported media (not direct <img>)
      assert.equal(isPreviewImageResource("scan.tif", "image/tiff"), false);
      assert.equal(isPreviewImageResource("scan.tif", "image/tif"), false);
      assert.equal(isPreviewImageResource("scan.tiff", "application/octet-stream"), false);
      assert.equal(isPreviewImageResource("IMG_001.heic", "image/heic"), false);
      assert.equal(isPreviewImageResource("IMG_001.heif", "image/heif"), false);
      assert.equal(isPreviewImageResource("IMG_001.heic", ""), false);

      // Media classification distinguishes unsupported media (HEIF/HEIC/JXL) from documents (ODP/PDF/BIN)
      assert.equal(isMediaResource("qa.heif", "image/heif"), true);
      assert.equal(isMediaResource("qa.heic", "image/heic"), true);
      assert.equal(isMediaResource("qa.heif", "application/octet-stream"), true);
      assert.equal(isMediaResource("photo", "image/heif-sequence"), true);
      assert.equal(isMediaResource("photo", "image/heic-sequence"), true);
      assert.equal(isMediaResource("qa.jxl", "image/jxl"), true);
      assert.equal(isMediaResource("qa.odp", "application/vnd.oasis.opendocument.presentation"), false);
      assert.equal(isMediaResource("qa.odp", "application/octet-stream"), false);
      assert.equal(isMediaResource("qa.odp", ""), false);
      assert.equal(isMediaResource("report.pdf", "application/pdf"), false);
      assert.equal(isMediaResource("archive.bin", "application/octet-stream"), false);

      // JXL before probe -> conservative false
      assert.equal(isPreviewImageResource("photo.jxl", "image/jxl"), false);
      assert.equal(isPreviewImageResource("photo.jxl", "application/octet-stream"), false);

      const originalImage = globalThis.Image;
      try {
        // Simulate browser WITHOUT native JXL decode
        class UnsupportedJxlImage {
          naturalWidth = 0;
          naturalHeight = 0;
          onload: (() => void) | null = null;
          onerror: (() => void) | null = null;
          set src(_value: string) {
            queueMicrotask(() => this.onerror?.());
          }
        }
        (globalThis as unknown as { Image: unknown }).Image = UnsupportedJxlImage;
        resetNativeJxlSupportForTest(null);
        assert.equal(await detectNativeJxlSupport(), false);
        assert.equal(isPreviewImageResource("photo.jxl", "image/jxl"), false);

        // Simulate browser WITH native JXL decode
        class SupportedJxlImage {
          naturalWidth = 1;
          naturalHeight = 1;
          onload: (() => void) | null = null;
          onerror: (() => void) | null = null;
          set src(_value: string) {
            queueMicrotask(() => this.onload?.());
          }
        }
        (globalThis as unknown as { Image: unknown }).Image = SupportedJxlImage;
        resetNativeJxlSupportForTest(null);
        assert.equal(await detectNativeJxlSupport(), true);
        assert.equal(isPreviewImageResource("photo.jxl", "image/jxl"), true);
        assert.equal(isPreviewImageResource("photo.jxl", "application/octet-stream"), true);
      } finally {
        (globalThis as unknown as { Image: unknown }).Image = originalImage;
      }
    } finally {
      resetNativeJxlSupportForTest(null);
    }
  });

  it("degrades JXL to unsupported when browser lacks native support and renders when supported", async () => {
    const jxlFile = makeFile("jxl-1", "sample.jxl", { contentType: "image/jxl" });
    const makePreviewSource = () => ({
      itemId: "jxl-1",
      parentId: "root",
      revisionId: "rev-1",
      version: "1",
      contextVersion: "ctx-1",
      name: "sample.jxl",
      path: "/sample.jxl",
      contentType: "image/jxl",
      size: "256",
      url: "https://cdn.example/sample.jxl",
      accessMode: "read" as const,
    });

    for (const nativeSupported of [false, true]) {
      resetNativeJxlSupportForTest(nativeSupported);
      const api = {
        children: async () => ({ items: [jxlFile], nextCursor: "" }),
        trash: async () => ({ items: [], nextCursor: "" }),
        search: async () => ({ items: [], nextCursor: "" }),
        item: async () => jxlFile,
        mutate: async () => jxlFile,
        create: async () => jxlFile,
        content: async () => ({ url: "https://cdn.example/sample.jxl" }),
      };
      const previews = {
        supports: async () => false,
        open: async () => makePreviewSource(),
        resource: async () => makePreviewSource(),
        htmlEndpoint: async () => "",
        readText: async () => "",
      };
      const service = new DriveService(
        api as never,
        { onCommitted: () => () => undefined } as never,
        {
          open: () => undefined,
          download: async () => undefined,
          reserveLinkTab: () => null,
          opensExternally: () => false,
          openExternal: () => undefined,
        },
        previews as never,
      );
      try {
        service.openFile(jxlFile as never);
        await new Promise((r) => setTimeout(r, 15));
        if (nativeSupported) {
          assert.equal(service.store.preview?.phase, "rendering");
          assert.equal(service.store.preview?.url, "https://cdn.example/sample.jxl");
          assert.equal(service.store.preview?.error, "");
        } else {
          assert.equal(service.store.preview?.phase, "unsupported");
          assert.equal(service.store.preview?.url, "");
          assert.equal(service.store.preview?.error, "");
        }
      } finally {
        service.dispose();
      }
    }
    resetNativeJxlSupportForTest(null);
  });

  it("degrades HEIF/HEIC and ODP directly to unsupported download state without blank preview", async () => {
    for (const tc of [
      { id: "heif-1", name: "qa.heif", contentType: "image/heif" },
      { id: "heic-1", name: "photo.heic", contentType: "image/heic" },
      { id: "odp-1", name: "qa.odp", contentType: "application/vnd.oasis.opendocument.presentation" },
    ]) {
      const file = makeFile(tc.id, tc.name, { contentType: tc.contentType });
      const previewSource = {
        itemId: tc.id,
        parentId: "root",
        revisionId: "rev-1",
        version: "1",
        contextVersion: "ctx-1",
        name: tc.name,
        path: `/${tc.name}`,
        contentType: tc.contentType,
        size: "256",
        url: `https://cdn.example/${tc.name}`,
        accessMode: "read" as const,
      };
      const api = {
        children: async () => ({ items: [file], nextCursor: "" }),
        trash: async () => ({ items: [], nextCursor: "" }),
        search: async () => ({ items: [], nextCursor: "" }),
        item: async () => file,
        mutate: async () => file,
        create: async () => file,
        content: async () => ({ url: previewSource.url }),
      };
      const previews = {
        supports: async () => false,
        open: async () => previewSource,
        resource: async () => previewSource,
        htmlEndpoint: async () => "",
        readText: async () => "",
      };
      const service = new DriveService(
        api as never,
        { onCommitted: () => () => undefined } as never,
        {
          open: () => undefined,
          download: async () => undefined,
          reserveLinkTab: () => null,
          opensExternally: () => false,
          openExternal: () => undefined,
        },
        previews as never,
      );
      try {
        service.openFile(file as never);
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(service.store.preview?.phase, "unsupported", tc.name);
        assert.equal(service.store.preview?.loading, false, tc.name);
        assert.equal(service.store.preview?.url, "", tc.name);
        assert.equal(service.store.preview?.error, "", tc.name);
      } finally {
        service.dispose();
      }
    }
  });

  it("treats DRIVE_PREVIEW_RENDER_FAILED as permanent without forcing an unnecessary preview reload", async () => {
    const avifFile = makeFile("img-1", "broken.avif", { contentType: "image/avif" });
    let openCalls = 0;
    const previewSource = {
      itemId: "img-1",
      parentId: "root",
      revisionId: "rev-1",
      version: "1",
      contextVersion: "ctx-1",
      name: "broken.avif",
      path: "/broken.avif",
      contentType: "image/avif",
      size: "256",
      url: "https://cdn.example/broken.avif",
      accessMode: "read" as const,
    };
    const previews = {
      supports: async () => false,
      open: async () => {
        openCalls += 1;
        return previewSource;
      },
      resource: async () => previewSource,
      htmlEndpoint: async () => "",
      readText: async () => "",
    };

    // 1) DriveService.reportPreview
    const service = new DriveService(
      {
        children: async () => ({ items: [], nextCursor: "" }),
        trash: async () => ({ items: [], nextCursor: "" }),
        search: async () => ({ items: [], nextCursor: "" }),
        item: async () => avifFile,
        mutate: async () => avifFile,
        create: async () => avifFile,
        content: async () => ({ url: "https://cdn.example/broken.avif" }),
      } as never,
      { onCommitted: () => () => undefined } as never,
      {
        open: () => undefined,
        download: async () => undefined,
        reserveLinkTab: () => null,
        opensExternally: () => false,
        openExternal: () => undefined,
      },
      previews as never,
    );
    try {
      service.openFile(avifFile as never);
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(openCalls, 1);
      const key = service.store.preview!.key;
      service.reportPreview(key, {
        ready: false,
        error: new DriveViewError("DRIVE_PREVIEW_RENDER_FAILED"),
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(openCalls, 1, "DRIVE_PREVIEW_RENDER_FAILED must not trigger a force-refresh retry");
      assert.equal(service.store.preview?.phase, "error");
      assert.equal(service.store.preview?.error, "drive.errors.codes.DRIVE_PREVIEW_RENDER_FAILED");
    } finally {
      service.dispose();
    }

    // 2) DriveItemViewerService.reportPreview & reportAttachmentPreview
    let viewerOpenCalls = 0;
    let attachmentResolveCalls = 0;
    const viewer = new DriveItemViewerService(
      { item: async () => avifFile } as never,
      {
        ...previews,
        open: async () => {
          viewerOpenCalls += 1;
          return previewSource;
        },
      } as never,
      { download: async () => undefined },
    );
    try {
      viewer.openById("img-1");
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(viewerOpenCalls, 1);
      viewer.reportPreview(viewer.store.preview!.key, {
        ready: false,
        error: new DriveViewError("DRIVE_PREVIEW_RENDER_FAILED"),
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(viewerOpenCalls, 1);
      assert.equal(viewer.store.preview?.phase, "error");
      assert.equal(viewer.store.preview?.error, "drive.errors.codes.DRIVE_PREVIEW_RENDER_FAILED");

      viewer.openAttachment({
        attachmentId: "att-1",
        name: "broken.avif",
        mimeType: "image/avif",
        resolver: {
          peekContent: () => null,
          resolveContent: async () => {
            attachmentResolveCalls += 1;
            return { url: "https://cdn.example/broken.avif", fileName: "broken.avif", mimeType: "image/avif" };
          },
          resolveDownload: async () => ({ url: "https://cdn.example/broken.avif", fileName: "broken.avif" }),
        },
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(attachmentResolveCalls, 1);
      viewer.reportAttachmentPreview(viewer.store.attachment!.key, {
        ready: false,
        error: new DriveViewError("DRIVE_PREVIEW_RENDER_FAILED"),
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(attachmentResolveCalls, 1);
      assert.equal(viewer.store.attachment?.error, "drive.errors.codes.DRIVE_PREVIEW_RENDER_FAILED");
    } finally {
      viewer.dispose();
    }
  });
});

describe("undoing a move to the trash", () => {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  function setup(restore?: (id: string) => unknown) {
    const active = new Map(["a", "b", "c"].map((id) => [id, makeFile(id, `${id}.txt`)]));
    const order = ["a", "b", "c"];
    const restores: string[] = [];
    const service = createService({
      children: async () => ({ items: order.flatMap((id) => active.get(id) ?? []), nextCursor: "" }),
      item: async (id) => makeFile(id, `${id}.txt`, { state: active.has(id) ? "active" : "trashed" }),
      mutate: async (id, action) => {
        if (action === "restore") {
          restores.push(id);
          const result = restore?.(id);
          if (result) return result;
          active.set(id, makeFile(id, `${id}.txt`));
        } else active.delete(id);
        return makeFile(id, `${id}.txt`, { state: action === "restore" ? "active" : "trashed" });
      },
    });
    const names = () => service.store.directory.items.map(({ id }) => id);
    const trash = async (...ids: string[]) => {
      for (const id of ids) {
        service.trash(service.store.directory.items.find((item) => item.id === id)!);
        await settle();
      }
    };
    return { service, names, trash, restores };
  }

  it("puts consecutive deletions back together, latest first, and marks them", async () => {
    const { service, names, trash, restores } = setup();
    try {
      service.activate("root");
      await settle();
      await trash("a", "b");
      assert.deepEqual(names(), ["c"]);
      assert.equal(service.store.trashUndo?.count, 2);
      assert.equal(service.store.notice, null);
      await service.undoTrash();
      assert.deepEqual(restores, ["b", "a"]);
      assert.deepEqual(names(), ["a", "b", "c"]);
      assert.deepEqual([...service.store.restoredIds].sort(), ["a", "b"]);
      assert.equal(service.takeNotice()?.message, "drive.undo.doneMany");
      assert.equal(service.store.trashUndo, null);
      await settle();
      assert.deepEqual(names(), ["a", "b", "c"]);
    } finally {
      service.dispose();
    }
  });

  it("reports a refused restore and still puts the others back", async () => {
    const { service, names, trash } = setup((id) => {
      if (id === "a") throw new DokodServerError("denied", 200, "PERMISSION_DENIED");
    });
    try {
      service.activate("root");
      await settle();
      await trash("a", "b");
      await service.undoTrash();
      assert.deepEqual(names(), ["b", "c"]);
      assert.deepEqual(service.takeNotice(), { kind: "error", message: "drive.undo.failedPartly" });
    } finally {
      service.dispose();
    }
  });

  it("says so when the server restored the item somewhere else", async () => {
    const { service, trash } = setup((id) => makeFile(id, `${id}.txt`, { parentId: "other" }));
    try {
      service.activate("root");
      await settle();
      await trash("a");
      await service.undoTrash();
      assert.equal(service.takeNotice()?.message, "drive.undo.doneElsewhere");
    } finally {
      service.dispose();
    }
  });

  it("stops offering an item that was permanently deleted", async () => {
    const { service, trash, restores } = setup();
    try {
      service.activate("root");
      await settle();
      await trash("a", "b");
      service.beginAction("delete", makeFile("a", "a.txt", { state: "trashed", trashedRootId: "a" }) as never);
      void service.submit();
      assert.deepEqual({ name: service.store.trashUndo?.name, count: service.store.trashUndo?.count }, { name: "b.txt", count: 1 });
      await settle();
      await service.undoTrash();
      assert.deepEqual(restores, ["b"]);
    } finally {
      service.dispose();
    }
  });

  it("restores by the order of the deletions, not of their responses", async () => {
    const restores: string[] = [];
    const slow = Promise.withResolvers<void>();
    const service = createService({
      children: async () => ({ items: [], nextCursor: "" }),
      mutate: async (id, action) => {
        if (action === "restore") restores.push(id);
        else if (id === "child") await slow.promise;
        return makeFile(id, id);
      },
    });
    try {
      service.activate("root");
      await settle();
      service.trash(makeFile("child", "child", { parentId: "folder" }) as never);
      service.trash(makeFolder("folder", "folder") as never);
      await settle();
      slow.resolve();
      await settle();
      assert.equal(service.store.trashUndo?.count, 2);
      await service.undoTrash();
      assert.deepEqual(restores, ["folder", "child"]);
    } finally {
      service.dispose();
    }
  });

  it("drops what was inside a permanently deleted folder", async () => {
    const service = createService({ children: async () => ({ items: [], nextCursor: "" }) });
    try {
      service.activate("root");
      await settle();
      service.trash(makeFile("child", "child", { parentId: "folder", path: "/folder/child" }) as never);
      await settle();
      const folder = makeFolder("folder", "folder");
      service.trash(folder as never);
      await settle();
      assert.equal(service.store.trashUndo?.count, 2);
      const namesake = makeFolder("old", "folder", { state: "trashed", trashedRootId: "old" });
      service.beginAction("delete", namesake as never);
      void service.submit();
      assert.equal(service.store.trashUndo?.count, 2);
      await settle();
      service.beginAction("delete", { ...folder, state: "trashed", trashedRootId: "folder" } as never);
      void service.submit();
      assert.equal(service.store.trashUndo, null);
      await settle();
    } finally {
      service.dispose();
    }
  });

  it("lets a list that is still loading finish when the undo fails", async () => {
    let gate: Promise<void> | null = null;
    const service = createService({
      children: async () => {
        await gate;
        return { items: [makeFile("a", "a.txt"), makeFile("b", "b.txt")], nextCursor: "" };
      },
      mutate: async (id, action) => {
        if (action === "restore") throw new DokodServerError("busy", 200, "DRIVE_BUSY");
        return makeFile(id, `${id}.txt`, { state: "trashed" });
      },
    });
    try {
      service.activate("root");
      await settle();
      // Leaves a cached copy of the other order that still lists the item.
      service.setSort("name", "desc");
      await settle();
      service.setSort("name", "asc");
      await settle();
      service.trash(makeFile("a", "a.txt") as never);
      await settle();
      const slow = Promise.withResolvers<void>();
      gate = slow.promise;
      service.setSort("name", "desc");
      await service.undoTrash();
      assert.equal(service.takeNotice()?.message, "drive.undo.failed");
      slow.resolve();
      await settle();
      assert.equal(service.store.directory.loading, false);
      assert.equal(service.store.directory.loaded, true);
    } finally {
      service.dispose();
    }
  });

  it("drops an item below a deleted folder whose subfolder was never opened", async () => {
    const service = createService({ children: async () => ({ items: [], nextCursor: "" }) });
    try {
      service.activate("root");
      await settle();
      service.trash(makeFile("deep", "deep", { parentId: "unseen", path: "/folder/sub/deep" }) as never);
      await settle();
      service.beginAction("delete", makeFolder("folder", "folder", { state: "trashed", trashedRootId: "folder" }) as never);
      void service.submit();
      assert.equal(service.store.trashUndo, null);
      await settle();
    } finally {
      service.dispose();
    }
  });

  it("keeps the item in a list that reloads before the undo fails", async () => {
    const gate = Promise.withResolvers<void>();
    const service = createService({
      children: async () => ({ items: [makeFile("a", "a.txt", { state: "trashed" })], nextCursor: "" }),
      mutate: async (id, action) => {
        if (action === "restore") {
          await gate.promise;
          throw new DokodServerError("busy", 200, "DRIVE_BUSY");
        }
        return makeFile(id, `${id}.txt`, { state: "trashed" });
      },
    });
    try {
      service.activate("root");
      await settle();
      service.trash(makeFile("a", "a.txt") as never);
      await settle();
      const undone = service.undoTrash();
      service.refresh();
      await settle();
      gate.resolve();
      await undone;
      assert.deepEqual(service.store.directory.items.map(({ id }) => id), ["a"]);
    } finally {
      service.dispose();
    }
  });
});
