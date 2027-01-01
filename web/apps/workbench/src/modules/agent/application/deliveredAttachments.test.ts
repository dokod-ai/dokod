import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { Attachment, Thread } from "@dokod/sdk";
import type { DesktopRunFileRequest, DesktopRunFilesBridge } from "../../../shared/desktopRunFiles";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export const t = String; export const formatLocaleDateTime = String;", shortCircuit: true };
    }
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const url = new URL(`${specifier}.ts`, context.parentURL).href;
      if (existsSync(fileURLToPath(url))) return { url, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { HistoricalAttachmentService, SharedAttachmentCache } = await import("./historicalAttachmentService.ts");
const { LocalRunFilesService } = await import("./localRunFilesService.ts");
const { AttachmentDeliveries } = await import("./attachmentDeliveries.ts");
const { RunOutputsService, SharedDeliveredRunOutputs } = await import("./runOutputsService.ts");
type Known = ConstructorParameters<typeof AttachmentDeliveries>[1];
type Conversation = Awaited<ReturnType<ConstructorParameters<typeof AttachmentDeliveries>[0]["snapshot"]>>;

class FakeImage {
  src = "";
  naturalWidth = 1040;
  naturalHeight = 488;
  async decode() {}
}
globalThis.Image = FakeImage as unknown as typeof Image;

const MAC = "mac-1";
const PATH = "/Users/alice/chart.png";
const BYTES = new TextEncoder().encode("the picture the task delivered");
const signal = new AbortController().signal;

function delivered(extra?: Partial<Attachment>): Attachment {
  return {
    id: "att-1",
    threadId: "task-1",
    resourceId: "res-1",
    name: "chart.png",
    mimeType: "image/png",
    sizeBytes: String(BYTES.byteLength),
    sha256: createHash("sha256").update(BYTES).digest("hex"),
    downloadUrl: "https://objects.example/att-1",
    width: 1040,
    height: 488,
    createdAt: "2026-12-28T10:00:05Z",
    ...extra,
  };
}

const reply = (messageId: string, paths: readonly string[], at: string, extra: object = {}) => ({
  id: messageId, threadId: "task-1", runId: `run-of-${messageId}`, role: "assistant", kind: "text", status: "completed",
  updatedAtUnixMs: String(Date.parse(at)), agentItem: { item: { assistantText: { workspaceFiles: paths } } }, ...extra,
});
/** A Task whose replies all worked on `computerId`. */
const task = (replies: readonly ReturnType<typeof reply>[], computerId = MAC) => ({
  messages: replies,
  runs: replies.map(({ runId }) => ({ run: { id: runId, workspaceComputerId: computerId } })),
}) as unknown as Conversation;
const TASK = task([reply("msg-1", [PATH], "2026-12-28T10:00:00Z")]);

/** The desktop client on this Mac, holding `bytes` at the delivered path. */
function desktop(bytes: Uint8Array<ArrayBuffer> | null, computerId: () => Promise<string | undefined> = async () => MAC) {
  const asked: DesktopRunFileRequest[] = [];
  const bridge: DesktopRunFilesBridge = {
    computerId,
    stat: async (request) => {
      asked.push(request);
      return bytes ? { code: "OK", data: { size: bytes.byteLength } } : { code: "NOT_FOUND" };
    },
    read: async () => (bytes ? { code: "OK", data: { bytes, modifiedAtMs: 1 } } : { code: "NOT_FOUND" }),
  };
  return { bridge, asked };
}

async function conversation(
  t: TestContext,
  bridge: DesktopRunFilesBridge | null,
  {
    attachment = delivered(),
    attachments = [attachment],
    followsDeliveries = true,
    sharedCache = new SharedAttachmentCache(),
    known = {},
    snapshot = async () => TASK,
  }: {
    attachment?: Attachment;
    attachments?: readonly Attachment[];
    followsDeliveries?: boolean;
    sharedCache?: InstanceType<typeof SharedAttachmentCache>;
    known?: Partial<Known>;
    snapshot?: (threadId: string, signal: AbortSignal) => Promise<Conversation>;
  } = {},
) {
  const localFiles = new LocalRunFilesService(() => bridge);
  let requests = 0;
  const queried: string[] = [];
  const deliveries = new AttachmentDeliveries(
    { snapshot: (threadId, _cursor, stop) => (queried.push(threadId), snapshot(threadId, stop!)) },
    {
      thisComputerId: () => localFiles.computerId,
      thread: () => undefined,
      conversations: () => [],
      output: () => undefined,
      screenshot: (id) => sharedCache.isScreenshot(id),
      ...known,
    },
    new AbortController().signal,
  );
  const service = new HistoricalAttachmentService(
    {
      attachment: async () => ({ ...attachment, downloadUrl: "https://downloads.example/att-1" }),
      batchResolveAttachments: async (ids) => {
        requests += 1;
        return ids.map((id) => ({ id, attachment: attachments.find((item) => item.id === id) }));
      },
    },
    sharedCache,
    localFiles,
    followsDeliveries ? deliveries : undefined,
  );
  t.after(() => {
    service.dispose();
    localFiles.dispose();
  });
  await Promise.resolve();
  return { service, queried, requests: () => requests };
}

test("the main conversation shows, previews and saves this Mac's copy of a file a Task delivered", async (t) => {
  const { bridge, asked } = desktop(BYTES);
  const { service, queried } = await conversation(t, bridge);

  const content = await service.resolveContent("att-1", signal);
  assert.match(content.url, /^blob:/);
  assert.deepEqual(
    [content.fileName, content.mimeType, content.resourceId, content.threadId],
    ["chart.png", "image/png", "res-1", "task-1"],
  );
  assert.deepEqual(asked, [{ threadId: "task-1", messageId: "msg-1", path: PATH }]);
  assert.equal(service.peekContent("att-1")?.url, content.url);
  assert.equal(service.store.items["att-1"]?.url, content.url);
  assert.deepEqual(await service.resolveDownload("att-1", signal), { url: content.url, fileName: "chart.png" });

  // Drawing it again reads nothing again.
  assert.deepEqual(queried, ["task-1"]);
  await service.prepare("att-1");
  await service.resolveMany(["att-1"], signal);
  assert.equal(asked.length, 1);
});

test("a link another view already resolved waits for the comparison instead of showing the upload first", async (t) => {
  const sharedCache = new SharedAttachmentCache();
  const other = await conversation(t, desktop(BYTES).bridge, { followsDeliveries: false, sharedCache });
  assert.equal((await other.service.resolveContent("att-1", signal)).url, "https://objects.example/att-1");

  const { service } = await conversation(t, desktop(BYTES).bridge, { sharedCache });
  assert.equal(service.peekContent("att-1"), null);
  await service.prepare("att-1");
  assert.match(service.peekContent("att-1")?.url ?? "", /^blob:/);
  assert.match(service.store.items["att-1"]?.url ?? "", /^blob:/);
});

test("a file that is gone falls back to the link another view already has, without asking again", async (t) => {
  const sharedCache = new SharedAttachmentCache();
  const other = await conversation(t, null, { followsDeliveries: false, sharedCache });
  await other.service.resolveContent("att-1", signal);

  const { bridge, asked } = desktop(null);
  const { service, requests } = await conversation(t, bridge, { sharedCache });
  assert.equal((await service.resolveContent("att-1", signal)).url, "https://objects.example/att-1");
  assert.equal(asked.length, 1);
  assert.equal(requests(), 0);
});

test("the upload is shown whenever this Mac does not hold the same file", async (t) => {
  const changed = new Uint8Array(BYTES);
  changed[0]! ^= 1;
  const cases: Record<string, Parameters<typeof conversation>[1]> = {
    "an ordinary browser": null,
    "moved or deleted": desktop(null).bridge,
    "changed, same size": desktop(changed).bridge,
    "changed, other size": desktop(BYTES.slice(1)).bridge,
  };
  for (const [name, bridge] of Object.entries(cases)) {
    const { service } = await conversation(t, bridge);
    assert.equal((await service.resolveContent("att-1", signal)).url, "https://objects.example/att-1", name);
    assert.equal(service.peekContent("att-1")?.url, "https://objects.example/att-1", name);
    assert.equal(service.store.items["att-1"]?.url, "https://objects.example/att-1", name);
    assert.equal((await service.resolveDownload("att-1", signal)).url, "https://downloads.example/att-1", name);
  }
});

test("the disk is not asked about files of other computers, unknown deliveries or a Mac that is not registered", async (t) => {
  for (const [name, snapshot, computerId] of [
    ["another computer", async () => task([reply("msg-1", [PATH], "2026-12-28T10:00:00Z")], "mac-2"), MAC],
    ["no reply names it", async () => task([reply("msg-1", ["/Users/alice/other.png"], "2026-12-28T10:00:00Z")]), MAC],
    ["a Server that leaves the files out", async () => task([reply("msg-1", [], "2026-12-28T10:00:00Z", { agentItem: undefined })]), MAC],
    ["an unfinished reply", async () => task([reply("msg-1", [PATH], "2026-12-28T10:00:00Z", { status: "running" })]), MAC],
    ["a failed query", async () => { throw new Error("offline"); }, MAC],
    ["a Task that moved to another computer", async () => ({ ...TASK, thread: { origin: "task", workspaceComputerId: "mac-2" } }) as unknown as Conversation, MAC],
    ["not registered", async () => TASK, undefined],
  ] as const) {
    const { bridge, asked } = desktop(BYTES, async () => computerId);
    const { service } = await conversation(t, bridge, { snapshot });
    assert.equal((await service.resolveContent("att-1", signal)).url, "https://objects.example/att-1", name);
    assert.equal(asked.length, 0, name);
  }
});

test("what the page already holds is used without a query", async (t) => {
  const outputs = { output: () => ({ runId: "run-of-msg-1", path: PATH }) };
  const cases: Record<string, Partial<Known>> = {
    "a live conversation": { conversations: () => [{ ...TASK, readAt: Date.now() }] },
    "a conversation read earlier, with the published file": { conversations: () => [{ ...TASK, readAt: 0 }], ...outputs },
  };
  for (const [name, known] of Object.entries(cases)) {
    const { bridge, asked } = desktop(BYTES);
    const { service, queried } = await conversation(t, bridge, { known });
    assert.match((await service.resolveContent("att-1", signal)).url, /^blob:/, name);
    assert.deepEqual(asked, [{ threadId: "task-1", messageId: "msg-1", path: PATH }], name);
    assert.deepEqual(queried, [], name);
  }
});

test("a conversation read before the file was delivered does not stand in for the reply that did", async (t) => {
  const { bridge, asked } = desktop(BYTES);
  const { service, queried } = await conversation(t, bridge, {
    known: { conversations: () => [{ ...task([reply("msg-0", [PATH], "2026-12-28T09:00:00Z")]), readAt: 0 }] },
  });
  assert.match((await service.resolveContent("att-1", signal)).url, /^blob:/);
  assert.equal(asked[0]?.messageId, "msg-1");
  assert.deepEqual(queried, ["task-1"]);
});

test("nothing is asked about files no Task on this Mac delivered", async (t) => {
  const threads: Record<string, Partial<Thread>> = {
    "a Task on another computer": { origin: "task", workspaceComputerId: "mac-2" },
    "the main conversation": { origin: "router", workspaceComputerId: MAC },
    "a guest conversation": { origin: "guest", workspaceComputerId: MAC },
  };
  for (const [name, thread] of Object.entries(threads)) {
    const { service, queried } = await conversation(t, desktop(BYTES).bridge, { known: { thread: () => thread as Thread } });
    assert.equal((await service.resolveContent("att-1", signal)).url, "https://objects.example/att-1", name);
    assert.deepEqual(queried, [], name);
  }
  const { service, queried } = await conversation(t, null);
  await service.resolveContent("att-1", signal);
  assert.deepEqual(queried, [], "an ordinary browser");
});

test("a Task the page only read ahead tells that it moved to another computer", async (t) => {
  const { bridge, asked } = desktop(BYTES);
  const { service, queried } = await conversation(t, bridge, {
    known: { conversations: () => [{ ...TASK, thread: { origin: "task", workspaceComputerId: "mac-2" } as Thread, readAt: Date.now() }] },
  });
  assert.equal((await service.resolveContent("att-1", signal)).url, "https://objects.example/att-1");
  assert.deepEqual([queried, asked], [[], []]);
});

test("a Task can deliver new files here after a snapshot placed it on another computer", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-28T10:01:00Z") });
  const away = { ...TASK, thread: { origin: "task", workspaceComputerId: "mac-2" } as Thread };
  const { bridge, asked } = desktop(BYTES);
  const { service, queried } = await conversation(t, bridge, {
    attachments: [delivered(), delivered({ id: "new", createdAt: "2026-12-28T10:02:00Z" })],
    known: { output: (id) => id === "new" ? { runId: "run-of-new", path: PATH } : undefined },
    snapshot: async () => Date.now() < Date.parse("2026-12-28T10:02:00Z")
      ? away
      : task([reply("new", [PATH], "2026-12-28T10:01:55Z")]),
  });
  assert.equal((await service.resolveContent("att-1", signal)).url, "https://objects.example/att-1");
  assert.deepEqual(asked, []);
  t.mock.timers.tick(65_000);
  assert.match((await service.resolveContent("new", signal)).url, /^blob:/);
  assert.deepEqual(queried, ["task-1", "task-1"]);
  assert.equal(asked[0]?.messageId, "new");
});

test("the files of one Task share a query, and few Tasks are asked at a time", async (t) => {
  const attachments = Array.from({ length: 12 }, (_, index) => delivered({ id: `att-${index}`, threadId: `task-${index % 6}` }));
  let running = 0;
  let most = 0;
  const { service, queried } = await conversation(t, desktop(BYTES).bridge, {
    attachments,
    snapshot: async () => {
      most = Math.max(most, running += 1);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return TASK;
    },
  });
  for (const { url } of await Promise.all(attachments.map(({ id }) => service.resolveContent(id, signal)))) assert.match(url, /^blob:/);
  assert.equal(queried.length, 6);
  assert.ok(most <= 3);
});

test("warming up a page and drawing file cards look for nothing", async (t) => {
  const { bridge, asked } = desktop(BYTES);
  const { service, queried } = await conversation(t, bridge);
  await service.resolveMany(["att-1"], signal);
  await service.prepareDetails("att-1");
  assert.equal(service.peekContent("att-1"), null);
  assert.deepEqual([service.store.items["att-1"]?.name, service.store.items["att-1"]?.sizeBytes], ["chart.png", String(BYTES.byteLength)]);
  assert.deepEqual([queried, asked], [[], []]);
  assert.match((await service.resolveContent("att-1", signal)).url, /^blob:/);
});

test("finding and reading together take no longer than reading may, and the upload then stays", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-28T10:01:00Z") });
  const settle = async () => { for (let turn = 0; turn < 50; turn += 1) await Promise.resolve(); };
  let answer!: (page: Conversation) => void;
  const { bridge, asked } = desktop(BYTES);
  const read = bridge.stat;
  bridge.stat = (request) => { void read(request); return new Promise(() => {}); };
  const { service } = await conversation(t, bridge, {
    attachments: [delivered(), delivered({ id: "att-2", threadId: "task-2" })],
    snapshot: (threadId) => threadId === "task-2" ? new Promise(() => {}) : new Promise((resolve) => { answer = resolve; }),
  });
  const shown: string[] = [];
  for (const id of ["att-1", "att-2"]) void service.resolveContent(id, signal).then(({ url }) => shown.push(`${id} ${url}`));
  await settle();
  t.mock.timers.tick(1_000);
  answer(TASK);
  await settle();
  assert.equal(asked.length, 1);
  t.mock.timers.tick(499);
  await settle();
  assert.deepEqual(shown, []);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(shown.sort(), ["att-1 https://objects.example/att-1", "att-2 https://objects.example/att-1"]);
  assert.equal(service.peekContent("att-1")?.url, "https://objects.example/att-1");
});

test("Tasks that answer too late are given up, so the next ones get their turn", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-28T10:01:00Z") });
  const settle = async () => { for (let turn = 0; turn < 50; turn += 1) await Promise.resolve(); };
  const attachments = [1, 2, 3, 4].map((index) => delivered({ id: `att-${index}`, threadId: `task-${index}` }));
  const { service, queried } = await conversation(t, desktop(BYTES).bridge, {
    attachments,
    snapshot: (threadId, stop) => threadId === "task-4"
      ? Promise.resolve(TASK)
      : new Promise((_, reject) => stop.addEventListener("abort", () => reject(stop.reason))),
  });
  const late = attachments.slice(0, 3).map(({ id }) => service.resolveContent(id, signal));
  await settle();
  t.mock.timers.tick(1_500);
  await settle();
  for (const { url } of await Promise.all(late)) assert.equal(url, "https://objects.example/att-1");
  t.mock.timers.reset();
  assert.match((await service.resolveContent("att-4", signal)).url, /^blob:/);
  assert.equal(queried.at(-1), "task-4");
});

test("a cancelled later request cannot keep a Task busy past the remaining file's deadline", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-28T10:01:00Z") });
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const stopped: string[] = [];
  const { service, queried } = await conversation(t, desktop(BYTES).bridge, {
    attachments: [
      delivered(), delivered({ id: "later" }),
      delivered({ id: "second", threadId: "task-2" }), delivered({ id: "third", threadId: "task-3" }),
      delivered({ id: "fourth", threadId: "task-4" }),
    ],
    snapshot: (id, stop) => new Promise((_, reject) => {
      stop.addEventListener("abort", () => { stopped.push(id); reject(stop.reason); });
    }),
  });
  const first = ["att-1", "second", "third", "fourth"].map((id) => service.resolveContent(id, signal));
  await settle();
  assert.deepEqual(queried, ["task-1", "task-2", "task-3"]);
  t.mock.timers.tick(1_400);
  const leaving = new AbortController();
  const left = assert.rejects(service.resolveContent("later", leaving.signal));
  await settle();
  leaving.abort();
  await left;
  assert.deepEqual(stopped, []);
  t.mock.timers.tick(100);
  await Promise.all(first);
  assert.deepEqual(stopped.sort(), ["task-1", "task-2", "task-3"]);
  assert.equal(queried.length, 3);
});

test("a later file can still use the shared reply after the first file times out", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-28T10:01:00Z") });
  let answer!: (page: Conversation) => void;
  const { service, queried } = await conversation(t, desktop(BYTES).bridge, {
    attachments: [delivered(), delivered({ id: "later" })],
    snapshot: (_, stop) => new Promise((resolve, reject) => {
      answer = resolve;
      stop.addEventListener("abort", () => reject(stop.reason));
    }),
  });
  const first = service.resolveContent("att-1", signal);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(1_000);
  const later = service.resolveContent("later", signal);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(500);
  assert.equal((await first).url, "https://objects.example/att-1");
  answer(TASK);
  assert.match((await later).url, /^blob:/);
  assert.deepEqual(queried, ["task-1"]);
  assert.equal(service.peekContent("att-1")?.url, "https://objects.example/att-1");
});

test("when the deadline passes before timers run, neither queued queries nor disk reads start", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-28T10:01:00Z") });
  const { bridge, asked } = desktop(BYTES);
  const answers: Array<(page: Conversation) => void> = [];
  const attachments = [1, 2, 3, 4].map((i) => delivered({ id: `att-${i}`, threadId: `task-${i}` }));
  const { service, queried } = await conversation(t, bridge, {
    attachments, snapshot: () => new Promise((resolve) => answers.push(resolve)),
  });
  const files = attachments.map(({ id }) => service.resolveContent(id, signal));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(answers.length, 3);
  t.mock.timers.setTime(Date.now() + 1_501);
  for (const answer of answers) answer(TASK);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queried.length, 3);
  assert.deepEqual(asked, []);
  for (const { url } of await Promise.all(files)) assert.equal(url, "https://objects.example/att-1");
});

test("the disk is left alone once the conversation that asked is closed", async (t) => {
  let answer!: (page: Conversation) => void;
  const { bridge, asked } = desktop(BYTES);
  const { service, queried } = await conversation(t, bridge, { snapshot: () => new Promise((resolve) => { answer = resolve; }) });
  const reading = service.resolveContent("att-1", signal).catch(() => undefined);
  while (!queried.length) await new Promise((resolve) => setImmediate(resolve));
  service.dispose();
  answer(TASK);
  await reading;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(asked.length, 0);
});

test("a search ends with the last one who waits, and starts over when the file is shown again", async (t) => {
  const answers = new Map<string, (page: Conversation) => void>();
  const stopped: string[] = [];
  const { bridge, asked } = desktop(BYTES);
  const { service, queried } = await conversation(t, bridge, {
    attachments: [
      ...[1, 2, 3, 4].map((index) => delivered({ id: `att-${index}`, threadId: `task-${index}` })),
      delivered({ id: "att-1b", threadId: "task-1" }),
    ],
    snapshot: (threadId, stop) => new Promise((resolve, reject) => {
      answers.set(threadId, resolve);
      stop.addEventListener("abort", () => { stopped.push(threadId); reject(stop.reason); });
    }),
  });
  const until = async (done: () => boolean) => { while (!done()) await new Promise((resolve) => setImmediate(resolve)); };
  const leaving = new AbortController();
  const left = ["att-1", "att-2", "att-3"].map((id) => assert.rejects(service.resolveContent(id, leaving.signal)));
  const staying = service.resolveContent("att-1b", signal);
  await until(() => queried.length === 3);
  const next = service.resolveContent("att-4", signal);
  leaving.abort();
  await Promise.all(left);
  await until(() => queried.includes("task-4"));
  assert.deepEqual(stopped.sort(), ["task-2", "task-3"]);
  assert.equal(asked.length, 0);
  for (const id of ["task-1", "task-4"]) answers.get(id)!(TASK);
  assert.match((await staying).url, /^blob:/);
  assert.match((await next).url, /^blob:/);
  const again = service.resolveContent("att-2", signal);
  await until(() => queried.filter((id) => id === "task-2").length === 2);
  answers.get("task-2")!(TASK);
  assert.match((await again).url, /^blob:/);
});

test("a file published before the rest of its Run is found where it was, not by its name", async (t) => {
  const shared = new SharedDeliveredRunOutputs();
  const outputs = new RunOutputsService({
    runOutputs: async () => ({ files: [{ attachment: delivered(), workspacePath: "/new/chart.png" }], delivered: false }),
  } as never, shared);
  t.after(() => outputs.dispose());
  t.after(outputs.watch("task-1", "run-of-msg-1"));
  while (!shared.published("att-1")) await new Promise((resolve) => setImmediate(resolve));
  const { bridge, asked } = desktop(BYTES);
  const { service } = await conversation(t, bridge, {
    known: { output: (id) => shared.published(id) },
    snapshot: async () => task([reply("msg-1", ["/old/chart.png", "/new/chart.png"], "2026-12-28T10:00:00Z")]),
  });
  assert.match((await service.resolveContent("att-1", signal)).url, /^blob:/);
  assert.deepEqual(asked.map(({ path }) => path), ["/new/chart.png"]);
});

test("the picture of a page comes from the cloud, a delivered file of that name from this Mac", async (t) => {
  const page = delivered({ id: "page", name: "report.html", mimeType: "text/html", screenshotAttachmentId: "page-cover" });
  const { service, queried } = await conversation(t, desktop(BYTES).bridge, {
    known: { output: (id) => id === "shot" ? { runId: "run-of-msg-1", path: "/Users/alice/screenshot.webp" } : undefined },
    attachments: [delivered({ id: "cover", name: "screenshot.webp" }), page, delivered({ id: "page-cover", name: "screenshot.png" }), delivered({ id: "shot", name: "screenshot.webp" })],
    snapshot: async () => task([reply("msg-1", ["/Users/alice/screenshot.webp"], "2026-12-28T10:00:00Z")]),
  });
  assert.equal((await service.resolveContent("cover", signal)).url, "https://objects.example/att-1");
  assert.deepEqual(queried, []);
  await service.prepareDetails("page");
  assert.equal((await service.resolveContent("page-cover", signal)).url, "https://objects.example/att-1");
  assert.deepEqual(queried, []);
  assert.match((await service.resolveContent("shot", signal)).url, /^blob:/);
});

test("a computer ID that arrives late does not cost the local copy", async (t) => {
  const { service } = await conversation(t, desktop(BYTES, () => new Promise(() => {})).bridge);
  assert.match((await service.resolveContent("att-1", signal)).url, /^blob:/);
});

test("a copy that cannot be shown gives way to the upload for good", async (t) => {
  const { service } = await conversation(t, desktop(BYTES).bridge);
  assert.match((await service.resolveContent("att-1", signal)).url, /^blob:/);
  const again = await service.resolveContent("att-1", signal, { forceRefresh: true });
  assert.equal(again.url, "https://objects.example/att-1");
  assert.equal((await service.resolveContent("att-1", signal)).url, "https://objects.example/att-1");
  assert.equal((await service.resolveDownload("att-1", signal)).url, "https://downloads.example/att-1");
});

test("a draft gets an address of its own for this Mac's copy", async (t) => {
  const { service } = await conversation(t, desktop(BYTES).bridge);
  assert.equal(service.copyLocalUrl("att-1"), undefined);
  const { url } = await service.resolveContent("att-1", signal);
  const copy = service.copyLocalUrl("att-1")!;
  assert.match(copy, /^blob:/);
  assert.notEqual(copy, url);
  URL.revokeObjectURL(copy);
  assert.equal(await (await fetch(url)).text(), new TextDecoder().decode(BYTES));
});

test("a large file is compared every time a page opens it, once for showing and saving it", async (t) => {
  const stored = new Map([["dokod.localRunFiles.digested", "[]"], ["other", "kept"]]);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { removeItem: (key: string) => stored.delete(key) },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  });
  const digest = t.mock.method(crypto.subtle, "digest");
  const uploaded = new Uint8Array(17 * 1024 * 1024);
  const attachment = delivered({
    sizeBytes: String(uploaded.byteLength),
    sha256: createHash("sha256").update(uploaded).digest("hex"),
  });
  /** On a page of its own; every file has the same path, size and modification time. */
  const open = async (bytes: Uint8Array<ArrayBuffer>) => {
    const { service } = await conversation(t, desktop(bytes).bridge, { attachment });
    const content = await service.resolveContent("att-1", signal);
    const saved = await service.resolveDownload("att-1", signal);
    return [content.url, saved.url].map((url) => url.startsWith("blob:") ? "this Mac" : "upload");
  };

  assert.deepEqual(await open(uploaded), ["this Mac", "this Mac"]);
  assert.equal(digest.mock.callCount(), 1);
  const changed = uploaded.slice();
  changed[9_000_000] = 1;
  assert.deepEqual(await open(changed), ["upload", "upload"]);
  assert.equal(digest.mock.callCount(), 2);
  // Paths on this Mac that earlier pages kept are gone.
  assert.deepEqual([...stored.keys()], ["other"]);
});

test("a file shown before its upload is digested only once an upload is compared with it", async (t) => {
  const digest = t.mock.method(crypto.subtle, "digest");
  const localFiles = new LocalRunFilesService(() => desktop(BYTES).bridge);
  t.after(() => localFiles.dispose());
  localFiles.watch("task-1", "msg-1", PATH);
  await new Promise((resolve) => setTimeout(resolve));
  const shown = await localFiles.read(localFiles.file("task-1", "msg-1", PATH)!.attachmentId);
  assert.equal(digest.mock.callCount(), 0);

  const { id: attachmentId, ...upload } = delivered();
  localFiles.linkDelivered({ ...upload, attachmentId }, { computerId: MAC, threadId: "task-1", messageId: "msg-1", path: PATH });
  assert.equal((await localFiles.readUpload(attachmentId))?.url, shown.url);
  assert.equal(digest.mock.callCount(), 1);
});

test("tab intent shares the upload lookup with open without changing visible state", async t => {
  const { service, requests } = await conversation(t, null, { followsDeliveries: false });
  const [first, second] = await Promise.all([service.prefetchContent("att-1"), service.prefetchContent("att-1")]);
  assert.equal(first?.url, "https://objects.example/att-1");
  assert.deepEqual(second, first);
  assert.equal(service.store.items["att-1"], undefined);
  await service.prepare("att-1");
  assert.equal(service.peekContent("att-1")?.url, first?.url);
  assert.equal(requests(), 1);
});

test("repeated tab intent leaves a possible Mac copy to explicit open", async t => {
  const { bridge, asked } = desktop(BYTES);
  const { service, queried, requests } = await conversation(t, bridge);
  assert.equal(await service.prefetchContent("att-1"), null);
  assert.equal(await service.prefetchContent("att-1"), null);
  assert.deepEqual(asked, []);
  assert.deepEqual(queried, []);
  assert.equal(requests(), 1);
});
