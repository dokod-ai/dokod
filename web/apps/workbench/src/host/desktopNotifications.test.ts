import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export const t=key=>key", shortCircuit: true };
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

const { BrowserNotifications, notificationSettingsUrl } = await import("../modules/settings/infrastructure/web/browserNotifications.ts");
const { ACCOUNT_MARKER_KEY } = await import("../shared/localReadCache.ts");
const { bindDesktopNotifications } = await import("./desktopNotifications.ts");
const { TaskCompletionSoundTracker } = await import("../modules/agent/domain/taskCompletionSoundTracker.ts");
const flush = () => new Promise(resolve => setImmediate(resolve));

function environment() {
  const storage = new Map([[ACCOUNT_MARKER_KEY, "a"]]);
  const status = new EventTarget();
  const notes: Notice[] = [];
  const clicks: string[] = [];
  let requested = 0;
  class Notice {
    static permission = "default";
    static requestPermission = async () => {
      requested++;
      return Notice.permission = "granted";
    };
    onclick?: () => void;
    onerror?: () => void;
    closed = false;
    readonly title: string;
    readonly options: NotificationOptions;
    constructor(title: string, options: NotificationOptions) {
      this.title = title;
      this.options = options;
      notes.push(this);
    }
    close() { this.closed = true; }
  }
  const win = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
    navigator: { userAgent: "Chrome/131", permissions: { query: async () => status } },
    location: { origin: "https://example.org" },
    Notification: Notice,
    focus: () => clicks.push("focus"),
  });
  const doc = Object.assign(new EventTarget(), { visibilityState: "visible", hasFocus: () => true });
  Object.assign(globalThis, { window: win, document: doc });
  const notifications = new BrowserNotifications("a");
  return { win, doc, status, notes, storage, clicks, Notice, notifications, requests: () => requested };
}

describe("Browser desktop notifications", () => {

  it("only prompts on opt-in, synchronizes tabs, and preserves intent across permission revocation and re-grant", async () => {
    const { notifications: service, requests, Notice, storage, status, win } = environment();
    assert.equal(requests(), 0);
    await service.setEnabled(true);
    assert.equal(requests(), 1);
    const key = "dokod.notifications:a";
    const intentKey = key + ":intent";
    assert.equal(storage.get(intentKey), "1");
    assert.deepEqual(JSON.parse(storage.get(key)!), { enabled: true, doNotRemind: false });
    storage.set(intentKey, "0");
    storage.set(key, '{"enabled":false,"doNotRemind":true}');
    win.dispatchEvent(Object.assign(new Event("storage"), { key: intentKey }));
    assert.equal(service.store.preferred, false);
    assert.equal(service.store.enabled, false);
    await service.setEnabled(true);
    assert.equal(requests(), 1);
    assert.equal(storage.get(intentKey), "1");
    Notice.permission = "denied";
    status.dispatchEvent(new Event("change"));
    assert.equal(service.store.permission, "denied");
    assert.equal(service.store.enabled, false);
    assert.equal(service.store.preferred, true);
    assert.equal(storage.get(intentKey), "1");
    assert.deepEqual(JSON.parse(storage.get(key)!), { enabled: true, doNotRemind: false });
    Notice.permission = "granted";
    win.dispatchEvent(new Event("focus"));
    assert.equal(service.store.enabled, true);
    assert.equal(service.store.preferred, true);
    service.dispose();
  });

  it("handles rejection, unsupported browsers and late requests across logout", async () => {
    const { notifications: service, Notice, win, storage } = environment();
    Notice.requestPermission = async () => Notice.permission = "denied";
    await service.setEnabled(true);
    assert.equal(service.store.permission, "denied");
    assert.equal(service.store.preferred, true);
    assert.equal(service.store.enabled, false);
    assert.equal(storage.get("dokod.notifications:a:intent"), "1");
    assert.equal(storage.has("dokod.notifications:a"), false);

    // Simulate logout clearing account-scoped storage while a permission prompt is still in flight.
    const gate = Promise.withResolvers<NotificationPermission>();
    Notice.permission = "default";
    Notice.requestPermission = () => gate.promise;
    const pending = service.setEnabled(true);
    storage.delete("dokod.notifications:a");
    storage.delete("dokod.notifications:a:intent");
    storage.delete(ACCOUNT_MARKER_KEY);
    service.dispose();
    Notice.permission = "granted";
    gate.resolve("granted");
    await pending;
    assert.equal(storage.has("dokod.notifications:a"), false);
    assert.equal(storage.has("dokod.notifications:a:intent"), false);
    assert.equal(service.store.enabled, false);
    assert.equal(service.store.preferred, false);

    storage.set(ACCOUNT_MARKER_KEY, "a");
    Reflect.deleteProperty(win, "Notification");
    const unsupported = new BrowserNotifications("a");
    assert.equal(unsupported.store.permission, "unsupported");
    await unsupported.setEnabled(true);
    assert.equal(unsupported.store.enabled, false);
    assert.equal(unsupported.store.preferred, false);
    assert.equal(storage.has("dokod.notifications:a"), false);
    assert.equal(storage.has("dokod.notifications:a:intent"), false);
    unsupported.dispose();
  });

  it("detaches on pagehide, resumes once and invalidates open notifications across accounts", async () => {
    const { notifications: service, win, notes, clicks, storage } = environment();
    await service.setEnabled(true);
    const show = (id: string) => service.show(id, "title", "body", () => clicks.push(id), new AbortController().signal);
    show("1");
    win.dispatchEvent(Object.assign(new Event("pagehide"), { persisted: true }));
    show("2");
    assert.equal(notes.length, 1);
    assert.equal(notes[0].closed, true);
    win.dispatchEvent(new Event("pageshow"));
    show("2");
    storage.set(ACCOUNT_MARKER_KEY, "b");
    notes[1].onclick?.();
    assert.deepEqual(clicks, []);
    const next = new BrowserNotifications("b");
    assert.equal(next.store.enabled, false);
    await next.setEnabled(true);
    assert.equal(storage.get("dokod.notifications:b:intent"), "1");
    assert.equal(storage.has("dokod.notifications:b"), true);
    next.dispose();
  });

  it("allows cancelling in-flight permission requests in the same tab so a late grant stays off", async () => {
    const { notifications: service, Notice, storage } = environment();
    const key = "dokod.notifications:a";
    const intentKey = key + ":intent";
    const gate = Promise.withResolvers<NotificationPermission>();
    Notice.permission = "default";
    Notice.requestPermission = () => gate.promise;

    const requesting = service.setEnabled(true);
    assert.equal(service.store.requesting, true);
    assert.equal(service.store.preferred, true);
    assert.equal(storage.get(intentKey), "1");

    // Cancel while requestPermission() is still pending.
    await service.setEnabled(false);
    assert.equal(service.store.preferred, false);
    assert.equal(service.store.enabled, false);
    assert.equal(storage.get(intentKey), "0");
    assert.deepEqual(JSON.parse(storage.get(key)!), { enabled: false, doNotRemind: true });

    // Late grant arrives after user cancelled -> must stay off and not overwrite legacy key.
    Notice.permission = "granted";
    gate.resolve("granted");
    await requesting;
    assert.equal(service.store.requesting, false);
    assert.equal(service.store.preferred, false);
    assert.equal(service.store.enabled, false);
    assert.equal(storage.get(intentKey), "0");
    assert.deepEqual(JSON.parse(storage.get(key)!), { enabled: false, doNotRemind: true });

    // Also verify cancelling during a request that later rejects does not surface permissionFailed.
    const rejectGate = Promise.withResolvers<NotificationPermission>();
    Notice.permission = "default";
    Notice.requestPermission = () => rejectGate.promise;
    const secondRequest = service.setEnabled(true);
    assert.equal(service.store.requesting, true);
    await service.setEnabled(false);
    rejectGate.reject(new Error("prompt failed"));
    await secondRequest;
    assert.equal(service.store.requesting, false);
    assert.equal(service.store.preferred, false);
    assert.equal(service.store.error, "");
    service.dispose();
  });

});

const serverStart = Date.parse("2025-01-01T00:00:00Z");
async function bind(channel?: typeof BroadcastChannel) {
  const env = environment();
  const { notifications, clicks } = env;
  if (channel) Object.assign(env.win, { BroadcastChannel: channel });
  const lifetime = new AbortController();
  const handlers = new Map();
  const assistant = {
    selectedRouterConversationId: "main", routerViews: {},
    agent: { pendingReports: [] as { taskThreadId: string; taskRunId: string }[] },
  };
  const layout = { covered: false };
  let data = {};
  let replies: unknown[] = [];
  const tracker = new TaskCompletionSoundTracker({ onComplete() {}, delayMs: 0 });
  const workbench = {
    store: { surface: "home", threadsById: {} as Record<string, any>, taskDrawerThreadId: "" },
    peekThread(id: string) { return this.store.threadsById[id]; },
    onTaskAttention: tracker.onTaskAttention.bind(tracker),
    onRealtimeHint(name, handler) { handlers.set(name, handler); return () => handlers.delete(name); },
  };
  const dokod = { thread: { snapshot: async () => data }, assistant: { home: async () => ({ replies }) } };
  bindDesktopNotifications({
    lifetime: lifetime.signal, notifications, workbench,
    accountId: "a", dokod, apiTimeAt: () => serverStart,
    assistant: () => assistant, covered: () => layout.covered,
    openRouter(id) { assistant.selectedRouterConversationId = id; clicks.push(id); },
    openTask(id) { clicks.push(id); },
  });
  await notifications.setEnabled(true);
  const reply = async (id, runId, overrides = {}) => {
    data = {
      thread: { id, origin: "router", status: "open" },
      runs: [{ run: { id: runId, state: "completed" } }],
      messages: [{
        id: "message", role: "assistant", kind: "text", status: "completed", runId,
        createdAtUnixMs: String(serverStart + 200), textBody: { text: "**Ready** [notes](mention://drive-item/private)" },
        ...overrides,
      }],
    };
    handlers.get("dokod.thread.changed")?.apply({ threadId: id, currentRunState: "completed", progress: { runId } });
    await flush();
  };
  const question = async (rows: unknown[]) => {
    replies = rows;
    handlers.get("dokod.router.state.changed")?.apply({ routerConversationId: "side", resource: "replies" });
    await flush();
  };
  return { ...env, reply, question, lifetime, handlers, tracker, assistant, layout, workbench, dokod,
    selected: () => assistant.selectedRouterConversationId };
}

describe("Live task and router attention", () => {
  it("silences settled dispatch receipt runs for both native and explicit replies without blocking ordinary replies", async () => {
    const { notes, reply, question, lifetime, assistant, dokod } = await bind();
    // Even when routerViews[id] already exists from earlier boot, replies() is queried for fresh dispatchReceiptRunIds.
    assistant.routerViews.side = { replies: [], toolSettledRunIds: [], dispatchReceiptRunIds: [], handoffs: [], runLinks: [], guestConversations: [] };
    (dokod.assistant as Record<string, unknown>).replies = async (_id: string, _signal: AbortSignal, _after?: string, runIds?: readonly string[]) => ({
      replies: [],
      toolSettledRunIds: [],
      dispatchReceiptRunIds: (runIds ?? []).filter(id => id === "dispatch-native"),
    });
    await reply("side", "dispatch-native", { textBody: { text: "On it, looking into that now." } });
    assert.equal(notes.length, 0);

    const published = {
      routerConversationId: "side", id: "pub-1", runId: "dispatch-explicit", kind: "reply",
      origin: "explicit_reply", text: "Checking now.", createdAt: new Date(serverStart + 500).toISOString(),
    };
    dokod.assistant.home = async () => ({ replies: [published], dispatchReceiptRunIds: ["dispatch-explicit"] });
    await question([published]);
    assert.equal(notes.length, 0);

    await reply("side", "ordinary", { textBody: { text: "Here is the answer." } });
    assert.equal(notes.length, 1);
    assert.equal(notes[0].options.body, "Here is the answer.");
    lifetime.abort();
  });

  it("ignores cold start, stale replies, streamed text, internal items and focused active chat", async () => {
    const { notes, reply, handlers, lifetime, assistant, dokod } = await bind();
    for (const handler of handlers.values()) handler.reread();
    await reply("main", "front");
    await reply("side", "old", { updatedAtUnixMs: "1" });
    await reply("side", "pending", { status: "streaming" });
    await reply("side", "tool", { kind: "tool" });
    await reply("side", "hidden", { semantics: { userVisibleAssistantResponse: false } });
    assistant.routerViews.side = {
      replies: [],
      toolSettledRunIds: ["tool-settled"],
      suppressedNativeReplyRunIds: ["tool-settled"],
      handoffs: [],
      runLinks: [],
      guestConversations: [],
    };
    await reply("side", "tool-settled", { textBody: { text: "Done." } });
    // Unmounted background Router without routerView fetches authoritative suppressedNativeReplyRunIds via assistant.replies.
    let queriedRuns: readonly string[] = [];
    (dokod.assistant as Record<string, unknown>).replies = async (_id: string, _signal: AbortSignal, _after?: string, runIds?: readonly string[]) => {
      queriedRuns = runIds ?? [];
      return { replies: [], toolSettledRunIds: ["bg-tool-settled"], suppressedNativeReplyRunIds: ["bg-tool-settled"] };
    };
    await reply("unmounted-bg", "bg-tool-settled", { textBody: { text: "Done." } });
    assert.deepEqual(queriedRuns, ["bg-tool-settled"]);
    assert.equal(notes.length, 0);
    lifetime.abort();
    assert.equal(handlers.size, 0);
  });

  it("notifies once on another tab, summarizes choices and switches to that conversation on click", async () => {
    const { reply, notes, clicks, selected } = await bind();
    const text = "**Proceed?**\n\n\x60\x60\x60choices\nYes\nNo\n\x60\x60\x60";
    await reply("side", "new", { textBody: { text } });
    await reply("side", "new");
    assert.equal(notes.length, 1);
    assert.equal(notes[0].title, "settings.notifications.reply");
    assert.equal(notes[0].options.body, "Proceed?");
    notes[0].onclick?.();
    assert.deepEqual(clicks, ["focus", "side"]);
    assert.equal(notes[0].closed, true);
    assert.equal(selected(), "side");
    await reply("main", "new");
    assert.equal(notes[1].title, "settings.notifications.reply");
    assert.doesNotMatch(notes[1].options.body!, /mention|private|\*/);
    notes[1].onclick?.();
    assert.equal(selected(), "main");
  });

  it("handles hidden or blurred active chats and pending questions without replay", async () => {
    const { reply, question, doc, notes, notifications } = await bind();
    doc.visibilityState = "hidden";
    await reply("main", "background");
    doc.visibilityState = "visible";
    doc.hasFocus = () => false;
    await reply("main", "blur");
    const pending = { routerConversationId: "side", id: "q", createdAt: new Date(serverStart + 500).toISOString(), question: { pending: true, prompt: "Confirm?" } };
    await question([pending, { ...pending, id: "old", createdAt: "2020-01-01" }]);
    await question([pending]);
    assert.equal(notes.length, 3);
    assert.equal(notes[2].options.body, "Confirm?");
    await notifications.setEnabled(false);
    await reply("side", "disabled");
    assert.equal(notes.length, 3);
  });

  it("stays silent while waiting for permission, starts on grant, pauses on revoke, and resumes on re-grant", async () => {
    const { notifications, Notice, status, win, reply, notes, handlers, lifetime } = await bind();
    // Explicitly disable, deny permission, then express enable intent -> stays silent until granted.
    await notifications.setEnabled(false);
    assert.equal(handlers.size, 0);
    Notice.permission = "denied";
    win.dispatchEvent(new Event("focus"));
    await notifications.setEnabled(true);
    assert.equal(notifications.store.preferred, true);
    assert.equal(notifications.store.enabled, false);
    assert.equal(handlers.size, 0);

    // Grant permission -> listeners start automatically and deliver live replies.
    Notice.permission = "granted";
    status.dispatchEvent(new Event("change"));
    assert.equal(notifications.store.enabled, true);
    assert.equal(handlers.size, 2);
    await reply("side", "first-grant", { textBody: { text: "First alert" } });
    assert.equal(notes.length, 1);
    assert.equal(notes[0].options.body, "First alert");

    // Revoke permission -> listeners stop immediately, intent stays preserved.
    Notice.permission = "denied";
    status.dispatchEvent(new Event("change"));
    assert.equal(notifications.store.enabled, false);
    assert.equal(notifications.store.preferred, true);
    assert.equal(handlers.size, 0);

    // Re-grant permission -> listeners automatically resume and deliver live replies.
    Notice.permission = "granted";
    win.dispatchEvent(new Event("focus"));
    assert.equal(notifications.store.enabled, true);
    assert.equal(handlers.size, 2);
    await reply("side", "resumed", { textBody: { text: "Back online" } });
    assert.equal(notes.length, 2);
    assert.equal(notes[1].options.body, "Back online");
    lifetime.abort();
  });
});

describe("Notification recovery", () => {
  it("releases the failed browser receipt and its report alias without retrying on error", async () => {
    const { notifications, notes, storage } = environment();
    await notifications.setEnabled(true);
    const key = "dokod.notifications:a:seen";
    const signal = new AbortController().signal;
    const show = (tag: string, recordTags: string[] = []) =>
      notifications.show(tag, "title", "message", () => {}, signal, { recordTags });

    show("failed", ["report", "failed-only"]);
    show("other", ["report"]);
    notes[0].onerror?.();
    assert.equal(notes[0].closed, true);
    assert.deepEqual(JSON.parse(storage.get(key)!), ["report", "other"]);
    assert.equal(notes.length, 2);
    assert.equal(notifications.store.enabled, true);

    const otherTab = new BrowserNotifications("a");
    otherTab.show("other", "title", "message", () => {}, signal);
    show("failed", ["report"]);
    show("failed");
    assert.equal(notes.length, 3);
    otherTab.dispose();
    notifications.dispose();
  });

  it("allows a related notification after the browser refuses the original", async () => {
    const { notifications, notes } = environment();
    await notifications.setEnabled(true);
    const signal = new AbortController().signal;
    const showReport = () =>
      notifications.show("report", "report", "", () => {}, signal, { relatedTags: ["task"] });
    notifications.show("task", "task", "", () => {}, signal);
    showReport();
    assert.equal(notes.length, 1);
    notes[0].onerror?.();
    showReport();
    assert.deepEqual(notes.map(note => note.title), ["task", "report"]);
    notifications.dispose();
  });

  it("recovers corrupt receipts, keeps deduplication in memory on quota failure and clears errors", async () => {
    const { notifications, win, notes, storage } = environment();
    await notifications.setEnabled(true);
    const key = "dokod.notifications:a:seen";
    storage.set(key, "{");
    const signal = new AbortController().signal;
    const show = (tag: string) => notifications.show(tag, "title", "message", () => {}, signal);
    show("first");
    show("first");
    assert.deepEqual(JSON.parse(storage.get(key)!), ["first"]);
    win.localStorage.setItem = () => { throw new Error("quota"); };
    show("second");
    show("second");
    assert.equal(notes.length, 2);
    assert.equal(notifications.store.error, "saveFailed");
    win.dispatchEvent(new Event("focus"));
    assert.equal(notifications.store.error, "");
    notifications.dispose();
  });

  it("fails closed on a missing account marker and allows retry after storage and permission recover", async () => {
    const { notifications, Notice, storage, requests } = environment();
    storage.delete(ACCOUNT_MARKER_KEY);
    await notifications.setEnabled(true);
    assert.equal(requests(), 0);
    assert.equal(notifications.store.error, "saveFailed");
    storage.set(ACCOUNT_MARKER_KEY, "a");
    const request = Notice.requestPermission;
    Notice.requestPermission = async () => { throw new Error("blocked prompt"); };
    await notifications.setEnabled(true);
    assert.equal(notifications.store.error, "permissionFailed");
    Notice.requestPermission = request;
    await notifications.setEnabled(true);
    assert.equal(notifications.store.error, "");
    assert.equal(notifications.store.enabled, true);
    notifications.dispose();
  });
});

const pendingReply = (id: string) => ({
  routerConversationId: "side", id, runId: "one", createdAt: "2025-01-01T00:00:02Z",
  question: { pending: true, prompt: "Confirm " + id },
});

function task(id: string, state: string, lastActivityAt = "1999-01-01T00:00:00Z") {
  return { id, title: "Task", status: "open", origin: "task", currentRunState: state,
    progress: { runId: "one", lastActivityAt, state: state === "running" ? "working" : state === "waiting" ? "waiting" : "finished" } };
}

describe("Notification ownership and event boundaries", () => {
  it("delivers parallel questions, a published reply and distinct final message IDs in a single run", async () => {
    const { notes, question, reply } = await bind();
    const rows = [pendingReply("a"), pendingReply("b"), {
      ...pendingReply("c"), kind: "reply", question: undefined, text: "Done",
    }, { ...pendingReply("d"), origin: "native_mirror" }];
    await question(rows);
    await question(rows);
    await reply("side", "one", { id: "m1" });
    await reply("side", "one", { id: "m2" });
    assert.deepEqual(notes.map(note => note.title.split(".").at(-1)),
      ["question", "question", "reply", "reply", "reply"]);
    assert.equal(new Set(notes.map(note => note.options.tag)).size, 5);
  });

  it("only treats pending blocking interactions as confirmations, including approvals without assistant text", async () => {
    const { notes, dokod, handlers } = await bind();
    const progress = { runId: "one", state: "waiting", lastActivityAt: "2025-01-01T00:00:01Z" };
    const pending = { id: "auth", status: "pending", runId: "one", form: { title: "Approve?" } };
    dokod.thread.snapshot = async () => ({
      thread: { id: "side", origin: "router", status: "open", progress }, messages: [],
      runs: [{ run: { id: "one", state: "running" }, interactions: [pending] }],
      interactions: [pending, { ...pending, id: "previous", status: "answered" }],
    });
    handlers.get("dokod.thread.changed").apply({ threadId: "side", progress });
    await flush();
    assert.deepEqual(notes.map(note => [note.title, note.options.body]), [["settings.notifications.question", "Approve?"]]);
  });

  it("notifies once for completed Router runs awaiting authorization or secrets without a native interaction", async () => {
    const { notes, dokod, handlers, doc, clicks } = await bind();
    doc.visibilityState = "hidden";
    for (const [id, runId, text] of [
      ["main", "connect", "请**授权**后继续。"],
      ["side", "secrets", ""],
    ]) {
      const progress = { runId, state: "waiting", lastActivityAt: "2025-01-01T00:00:02Z" };
      dokod.thread.snapshot = async () => ({
        thread: { id, origin: "router", status: "open", progress },
        runs: [{ run: { id: runId, state: "completed" }, interactions: [] }],
        interactions: [],
        messages: text ? [{
          id: "final", role: "assistant", kind: "text", status: "completed", runId,
          createdAtUnixMs: String(serverStart + 1000), textBody: { text },
        }] : [],
      });
      for (let i = 0; i < 2; i++) {
        handlers.get("dokod.thread.changed").apply({ threadId: id, currentRunState: "completed", progress });
        await flush();
      }
    }
    assert.deepEqual(notes.map(note => [note.title, note.options.body]), [
      ["settings.notifications.question", "请授权后继续。"],
      ["settings.notifications.question", ""],
    ]);
    notes[1].onclick?.();
    assert.deepEqual(clicks, ["focus", "side"]);
  });

  it("marks foreground receipts before switching away and ignores metadata-only pushes", async () => {
    const { notes, reply, question, assistant, handlers, dokod } = await bind();
    assistant.selectedRouterConversationId = "side";
    const reading = reply("side", "one");
    assistant.selectedRouterConversationId = "main";
    await reading;
    await reply("side", "one");
    assistant.selectedRouterConversationId = "side";
    await question([pendingReply("a")]);
    assistant.selectedRouterConversationId = "main";
    await question([pendingReply("a"), pendingReply("b")]);
    assert.deepEqual(notes.map(note => note.options.body), ["Confirm b"]);
    let reads = 0;
    dokod.thread.snapshot = async () => { reads++; return {}; };
    handlers.get("dokod.thread.changed").apply({
      threadId: "side", currentRunState: "completed", threadState: { id: "side", pinned: true, title: "title" },
    });
    await flush();
    assert.equal(reads, 0);
  });

  it("coalesces bursts per conversation, including a trailing read after a failed request", async () => {
    const { notes, handlers, dokod } = await bind();
    const hint = (id = "side") => handlers.get("dokod.router.state.changed").apply({ routerConversationId: id, resource: "replies" });
    const gate = Promise.withResolvers<never>();
    const calls: string[] = [];
    dokod.assistant.home = async (_signal, _size, _bytes, id) => {
      calls.push(id);
      if (calls.length === 1) return gate.promise;
      return { replies: [pendingReply("tail")] };
    };
    hint();
    hint();
    await flush();
    hint();
    hint();
    hint("main");
    await flush();
    assert.deepEqual(calls, ["side", "main"]);
    gate.reject(new Error("offline"));
    await flush();
    assert.deepEqual(calls, ["side", "main", "side"]);
    assert.equal(notes.length, 1);
  });

  it("retries an isolated reply read once and filters old replies on recovery", async () => {
    const { notes, handlers, dokod, lifetime } = await bind();
    let reads = 0;
    dokod.assistant.home = async () => {
      if (++reads === 1) throw new Error("temporary");
      return { replies: [pendingReply("new"), { ...pendingReply("old"), createdAt: "2020-01-01" }] };
    };
    const replies = handlers.get("dokod.router.state.changed");
    replies.apply({ routerConversationId: "side", resource: "replies" });
    await flush();
    assert.equal(reads, 2);
    assert.deepEqual(notes.map(note => note.options.body), ["Confirm new"]);
    replies.reread();
    await flush();
    assert.equal(reads, 2);
    lifetime.abort();
  });

  it("recovers failed native and published reads on reconnect without replaying them", async () => {
    const { notes, handlers, dokod, reply, lifetime } = await bind();
    const snapshot = dokod.thread.snapshot;
    let snapshotReads = 0;
    let replyReads = 0;
    let online = false;
    dokod.thread.snapshot = async () => {
      snapshotReads++;
      if (!online) throw new Error("offline");
      return snapshot();
    };
    dokod.assistant.home = async () => {
      replyReads++;
      if (!online) throw new Error("offline");
      return { replies: [pendingReply("new")] };
    };
    const threads = handlers.get("dokod.thread.changed");
    const replies = handlers.get("dokod.router.state.changed");
    await reply("native", "run");
    replies.apply({ routerConversationId: "side", resource: "replies" });
    await flush();
    assert.deepEqual([snapshotReads, replyReads, notes.length], [2, 2, 0]);
    online = true;
    threads.reread();
    replies.reread();
    await flush();
    assert.deepEqual([snapshotReads, replyReads, notes.length], [3, 3, 2]);
    threads.reread();
    replies.reread();
    await flush();
    assert.deepEqual([snapshotReads, replyReads, notes.length], [3, 3, 2]);
    lifetime.abort();
  });

  it("recovers if the last offline request rejects after reconnect", async () => {
    const { notes, handlers, dokod, lifetime } = await bind();
    let reads = 0;
    const offline = Promise.withResolvers<never>();
    dokod.assistant.home = async () => {
      if (++reads === 1) throw new Error("offline");
      if (reads === 2) return offline.promise;
      return { replies: [pendingReply("recovered")] };
    };
    const replies = handlers.get("dokod.router.state.changed");
    replies.apply({ routerConversationId: "side", resource: "replies" });
    await flush();
    assert.equal(reads, 2);
    replies.reread();
    offline.reject(new Error("offline"));
    await flush();
    assert.equal(reads, 3);
    assert.deepEqual(notes.map(note => note.options.body), ["Confirm recovered"]);
    lifetime.abort();
  });

  it("respects the visible drawer, covered chats and delegated report ownership in both delivery orders", async () => {
    const { tracker, notes, workbench, layout, assistant, reply, dokod } = await bind();
    const finish = (id: string) => {
      tracker.observeThread(task(id, "running"));
      tracker.observeThread(task(id, "completed"));
    };
    workbench.store.taskDrawerThreadId = "open";
    finish("open");
    assert.equal(notes.length, 0);
    layout.covered = true;
    await reply("main", "covered");
    workbench.store.taskDrawerThreadId = "behind";
    finish("behind");
    assert.equal(notes.length, 2);
    layout.covered = false;
    assistant.agent.pendingReports = [{ taskThreadId: "delegated", taskRunId: "one" }];
    finish("delegated");
    await reply("side", "report");
    finish("first");
    assistant.routerViews.side = { runLinks: [{ relation: "report", routerRunId: "later", taskThreadId: "first", taskRunId: "one" }] };
    await reply("side", "later");
    assert.equal(notes.length, 4);

    // Unmounted Router native reply after pendingReports cleared: workSnapshot provides runLinks so it never notifies twice.
    (dokod.assistant as Record<string, unknown>).workSnapshot = async (
      _id: string,
      scope: { runIds?: readonly string[] },
    ) => ({
      handoffs: [],
      runLinks: scope.runIds?.includes("unmounted-report")
        ? [{ relation: "report", routerRunId: "unmounted-report", taskThreadId: "early-cleared", taskRunId: "one" }]
        : [],
    });
    assistant.agent.pendingReports = [];
    finish("early-cleared");
    await reply("unmounted", "unmounted-report");
    assert.equal(notes.length, 5);
  });

  it("lets a different focused tab suppress delivery even when only the hidden page got a hint", async () => {
    let peer;
    class Channel {
      onmessage;
      closed = false;
      constructor() { peer = this; }
      postMessage(data) {
        if (data.id === "main") this.onmessage({ data: { tag: data.tag, seen: true } });
      }
      close() { this.closed = true; }
    }
    const { notes, reply, doc, lifetime } = await bind(Channel);
    doc.visibilityState = "hidden";
    await reply("main", "focused-elsewhere");
    await reply("side", "unread");
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(notes.length, 1);
    assert.match(notes[0].options.tag!, /side/);
    await reply("side", "logout");
    lifetime.abort();
    assert.equal(peer.closed, true);
    assert.equal(notes.length, 1);
  });
});

describe("Concurrent conversation updates", () => {
  it("does not let an earlier visible wait silence the terminal outcome after a tab switch", async () => {
    const { handlers, notes, assistant, dokod, reply } = await bind();
    const gate = Promise.withResolvers<{ replies: unknown[] }>();
    dokod.assistant.home = () => gate.promise;
    handlers.get("dokod.router.state.changed").apply({ routerConversationId: "side", resource: "replies" });
    await flush();
    assistant.selectedRouterConversationId = "side";
    handlers.get("dokod.thread.changed").apply({ threadId: "side", progress: { runId: "one", state: "waiting" } });
    assistant.selectedRouterConversationId = "main";
    await reply("side", "one");
    gate.resolve({ replies: [] });
    await flush();
    assert.deepEqual(notes.map(note => note.title), ["settings.notifications.reply"]);
  });

  it("uses the live report links for an unmounted router regardless of which notification arrives first", async () => {
    const { tracker, dokod, handlers, notes } = await bind();
    const finish = (id: string) => {
      tracker.observeThread(task(id, "running"));
      tracker.observeThread(task(id, "completed"));
    };
    finish("first");
    dokod.assistant.home = async () => ({
      runLinks: ["first", "second"].map(id => ({
        taskThreadId: id, taskRunId: "one", routerRunId: id, relation: "report",
      })),
      replies: ["first", "second"].map(id => ({
        ...pendingReply(id), runId: id, text: id, question: undefined, kind: "reply",
      })),
    });
    handlers.get("dokod.router.state.changed").apply({ routerConversationId: "side", resource: "replies" });
    await flush();
    finish("second");
    assert.deepEqual(notes.map(note => note.options.body), ["Task", "second"]);
  });
});
