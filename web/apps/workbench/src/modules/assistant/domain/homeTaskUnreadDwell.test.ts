import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { beforeEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return {
            url: pathToFileURL(fileURLToPath(candidate)).href,
            shortCircuit: true,
          };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  HOME_TASK_UNREAD_DWELL_MS,
  attachWindowAttentionListeners,
  collectConversationDwellResizeTargets,
  createConversationTaskDwellController,
  encodeTaskReportRunToken,
  formatTaskReportRunsAttribute,
  isConversationViewportInert,
  isTaskReportRectVisibleInViewport,
  resolveConversationDwellDismissAction,
  resolveHomeTaskCompletionUnreadOptions,
  startedWaitingSince,
} = await import("./homeTaskUnreadDwell.ts");

const {
  acknowledgeHomeTaskBubbleHighlight,
  acknowledgeHomeTaskUnread,
  clearHomeTasksTabUnread,
  homeTasksUnreadStore,
  isHomeTaskPeekRead,
  markHomeTaskPeekRead,
  markHomeTaskUnread,
  resolveHomeTaskCompletedRunId,
  resolveHomeTaskPeekReadToken,
} = await import("./homeTasksUnread.ts");

const { shouldDismissHomeTaskUnreadOnHover } = await import("./homeTaskRowState.ts");

interface FakeScheduler {
  readonly now: () => number;
  readonly setTimeout: (callback: () => void, ms: number) => number;
  readonly clearTimeout: (timerId: number) => void;
  advanceBy(ms: number): void;
  pendingCount(): number;
}

function createFakeScheduler(startMs = 1_000): FakeScheduler {
  let currentMs = startMs;
  let nextId = 1;
  const tasks = new Map<number, { readonly dueAt: number; readonly callback: () => void }>();

  return {
    now: () => currentMs,
    setTimeout(callback, ms) {
      const id = nextId;
      nextId += 1;
      tasks.set(id, { dueAt: currentMs + Math.max(0, ms), callback });
      return id;
    },
    clearTimeout(timerId) {
      tasks.delete(timerId);
    },
    advanceBy(ms) {
      const targetMs = currentMs + Math.max(0, ms);
      while (true) {
        let earliestId: number | null = null;
        let earliestDue = Infinity;
        for (const [id, entry] of tasks) {
          if (entry.dueAt <= targetMs && entry.dueAt < earliestDue) {
            earliestDue = entry.dueAt;
            earliestId = id;
          }
        }
        if (earliestId === null) break;
        const entry = tasks.get(earliestId)!;
        tasks.delete(earliestId);
        currentMs = entry.dueAt;
        entry.callback();
      }
      currentMs = targetMs;
    },
    pendingCount: () => tasks.size,
  };
}

interface FakeEventTarget {
  addEventListener(
    type: string,
    listener: () => void,
    options?: AddEventListenerOptions | boolean,
  ): void;
  removeEventListener(
    type: string,
    listener: () => void,
    options?: EventListenerOptions | boolean,
  ): void;
  emit(type: string): void;
  listenerCount(): number;
}

function createFakeEventTarget(): FakeEventTarget {
  const listeners = new Map<string, Set<{ readonly fn: () => void; readonly capture: boolean }>>();
  const isCapture = (options?: AddEventListenerOptions | EventListenerOptions | boolean) =>
    typeof options === "boolean" ? options : Boolean(options?.capture);

  return {
    addEventListener(type, listener, options) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add({ fn: listener, capture: isCapture(options) });
    },
    removeEventListener(type, listener, options) {
      const set = listeners.get(type);
      if (!set) return;
      const cap = isCapture(options);
      for (const entry of set) {
        if (entry.fn === listener && entry.capture === cap) {
          set.delete(entry);
          break;
        }
      }
      if (set.size === 0) listeners.delete(type);
    },
    emit(type) {
      const set = listeners.get(type);
      if (!set) return;
      for (const entry of [...set]) {
        entry.fn();
      }
    },
    listenerCount() {
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
  };
}

function resetUnreadStore(): void {
  homeTasksUnreadStore.tabUnreadDoneIds = [];
  homeTasksUnreadStore.highlightToneById = {};
  homeTasksUnreadStore.peekReadById = {};
}

function makeRect(top: number, height: number, left = 0, width = 600) {
  return {
    top,
    bottom: top + height,
    left,
    right: left + width,
    width,
    height,
  };
}

describe("right-rail task unread dot decoupling & conversation 5s dwell rules", () => {
  beforeEach(() => {
    resetUnreadStore();
  });

  it("keeps right-rail unread dot when a completed reply immediately enters the conversation viewport (< 5s)", () => {
    const decision = resolveHomeTaskCompletionUnreadOptions({
      isSelected: false,
      isTasksTabVisible: false,
      isVisibleInChat: true,
    });
    assert.deepEqual(decision, {
      includeTabDot: true,
      includeBubbleHighlight: false,
    });

    const thread = { id: "task-1", progress: { runId: "run-1" } };
    const runId = resolveHomeTaskCompletedRunId(thread);
    const token = resolveHomeTaskPeekReadToken(thread);
    markHomeTaskUnread(thread.id, "info", {
      includeTabDot: true,
      includeBubbleHighlight: true,
    });

    // Conversation bubble highlight fade (320ms) only clears highlightToneById,
    // leaving right-rail tabUnreadDoneIds and row unread dot intact.
    acknowledgeHomeTaskBubbleHighlight(thread.id);
    assert.equal(homeTasksUnreadStore.highlightToneById[thread.id], undefined);
    assert.deepEqual(homeTasksUnreadStore.tabUnreadDoneIds, [thread.id]);
    assert.equal(isHomeTaskPeekRead(thread, homeTasksUnreadStore), false);

    // Conversation 5s dwell controller: reply enters viewport, stay < 5s -> still unread.
    const scheduler = createFakeScheduler();
    const controller = createConversationTaskDwellController({
      isAttentionActive: () => true,
      isTaskReplyVisibleInViewport: () => true,
      onDwellCompleted: ({ threadId, token: doneToken }) => {
        markHomeTaskPeekRead(threadId, doneToken);
      },
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    controller.syncTargets([{ threadId: thread.id, runId, token }]);
    scheduler.advanceBy(320);
    assert.equal(isHomeTaskPeekRead(thread, homeTasksUnreadStore), false);
    assert.deepEqual(homeTasksUnreadStore.tabUnreadDoneIds, [thread.id]);

    scheduler.advanceBy(HOME_TASK_UNREAD_DWELL_MS - 321);
    assert.equal(isHomeTaskPeekRead(thread, homeTasksUnreadStore), false);
    assert.deepEqual(homeTasksUnreadStore.tabUnreadDoneIds, [thread.id]);

    controller.dispose();
    assert.equal(scheduler.pendingCount(), 0);
  });

  it("clears the right-rail unread dot after stably dwelling on the matching run reply in conversation for 5s", () => {
    const scheduler = createFakeScheduler();
    const thread = { id: "task-2", progress: { runId: "run-2" } };
    const runId = resolveHomeTaskCompletedRunId(thread);
    const token = resolveHomeTaskPeekReadToken(thread);
    markHomeTaskUnread(thread.id, "info", {
      includeTabDot: true,
      includeBubbleHighlight: true,
    });

    const completed: string[] = [];
    const controller = createConversationTaskDwellController({
      isAttentionActive: () => true,
      isTaskReplyVisibleInViewport: (target) =>
        target.threadId === thread.id && target.runId === "run-2",
      onDwellCompleted: ({ threadId, runId: doneRunId, token: doneToken }) => {
        completed.push(`${threadId}:${doneRunId}:${doneToken}`);
        markHomeTaskPeekRead(threadId, doneToken);
      },
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    controller.syncTargets([{ threadId: thread.id, runId, token }]);
    // Harmless scroll/reconcile ticks while still inside the viewport must NOT reset the 5s timer.
    scheduler.advanceBy(2_000);
    controller.reconcile();
    scheduler.advanceBy(2_000);
    controller.reconcile();
    assert.equal(completed.length, 0);
    assert.equal(isHomeTaskPeekRead(thread, homeTasksUnreadStore), false);

    // Reaching full 5s continuous dwell clears both row dot (peekRead) and tab unread.
    scheduler.advanceBy(1_000);
    assert.deepEqual(completed, ["task-2:run-2:run-2"]);
    assert.equal(isHomeTaskPeekRead(thread, homeTasksUnreadStore), true);
    assert.deepEqual(homeTasksUnreadStore.tabUnreadDoneIds, []);
    assert.equal(scheduler.pendingCount(), 0);

    controller.dispose();
  });

  it("binds conversation dwell strictly to (threadId, runId) so Run A's visible report never clears Run B's unread dot (P1-1)", () => {
    // 1. Report attribute formatting strictly requires confirmed reportTaskRunId and excludes dispatched/superseded links.
    const attr = formatTaskReportRunsAttribute(
      [
        { threadId: "task-1", reportTaskRunId: "run-a" },
        { threadId: "task-missing-run" },
        { threadId: "task-dispatched", dispatched: true, reportTaskRunId: "run-d" },
        { threadId: "task-superseded", reportTaskRunId: "run-s" },
      ],
      new Set(["task-superseded"]),
    );
    assert.equal(attr, encodeTaskReportRunToken("task-1", "run-a"));

    // 2. Old Run A reply stays visible in viewport, while task completes Run B (e.g. IM-only push).
    const scheduler = createFakeScheduler();
    const visibleReportTokens = new Set<string>([
      encodeTaskReportRunToken("task-1", "run-a"),
    ]);
    const completed: string[] = [];

    const controller = createConversationTaskDwellController({
      isAttentionActive: () => true,
      isTaskReplyVisibleInViewport: (target) =>
        visibleReportTokens.has(encodeTaskReportRunToken(target.threadId, target.runId)),
      onDwellCompleted: ({ threadId, runId }) => completed.push(`${threadId}:${runId}`),
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    // Unconfirmed runId is conservatively ignored.
    controller.syncTargets([{ threadId: "task-1", runId: "", token: "t-empty" }]);
    assert.equal(scheduler.pendingCount(), 0);

    // Run B unread dot must NOT start a timer against Run A's visible reply.
    controller.syncTargets([{ threadId: "task-1", runId: "run-b", token: "run-b" }]);
    assert.equal(scheduler.pendingCount(), 0);
    scheduler.advanceBy(10_000);
    assert.deepEqual(completed, []);

    // Once Run B's own report reply enters the viewport, 5s dwell clears Run B.
    visibleReportTokens.add(encodeTaskReportRunToken("task-1", "run-b"));
    controller.reconcile();
    assert.equal(scheduler.pendingCount(), 1);
    scheduler.advanceBy(HOME_TASK_UNREAD_DWELL_MS);
    assert.deepEqual(completed, ["task-1:run-b"]);

    // 3. Even if Run A's 5s callback races with Run B completing before syncTargets flushes,
    //    live re-verification rejects clearing Run B.
    assert.deepEqual(
      resolveConversationDwellDismissAction({
        target: { threadId: "task-1", runId: "run-a", token: "run-a" },
        entry: {
          status: "done",
          archived: false,
          unreadDone: true,
          peekRead: false,
          completedRunId: "run-b",
          peekReadToken: "run-b",
        },
        hasTabUnread: true,
      }),
      { kind: "none" },
    );
    assert.deepEqual(
      resolveConversationDwellDismissAction({
        target: { threadId: "task-1", runId: "run-b", token: "run-b" },
        entry: {
          status: "done",
          archived: false,
          unreadDone: true,
          peekRead: false,
          completedRunId: "run-b",
          peekReadToken: "run-b",
        },
        hasTabUnread: true,
      }),
      { kind: "mark-peek-read", token: "run-b" },
    );

    controller.dispose();
  });

  it("pauses and resets conversation dwell when narrow-layout overlay marks conversation inert (P1-2)", () => {
    // Ancestor inert detection covers `<section class="dokod-assistant-conversation" inert>`.
    const section = {
      inert: true,
      hasAttribute: (name: string) => name === "inert",
      parentElement: null,
    };
    const viewport = {
      inert: false,
      hasAttribute: () => false,
      parentElement: section,
    };
    assert.equal(isConversationViewportInert(viewport), true);
    section.inert = false;
    section.hasAttribute = () => false;
    assert.equal(isConversationViewportInert(viewport), false);

    // Timer resets when overlay opens mid-dwell, and requires a full fresh 5s after closing.
    const scheduler = createFakeScheduler();
    let overlayOpen = false;
    const completed: string[] = [];

    const controller = createConversationTaskDwellController({
      isAttentionActive: () => !overlayOpen && !isConversationViewportInert(viewport),
      isTaskReplyVisibleInViewport: () => true,
      onDwellCompleted: ({ threadId, runId }) => completed.push(`${threadId}:${runId}`),
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    controller.syncTargets([{ threadId: "task-inert", runId: "run-1", token: "run-1" }]);
    scheduler.advanceBy(3_500);
    assert.deepEqual(completed, []);

    // Narrow-layout Inbox/Tasks overlay covers conversation -> inert -> reset immediately.
    overlayOpen = true;
    section.inert = true;
    controller.reconcile();
    assert.equal(scheduler.pendingCount(), 0);
    scheduler.advanceBy(10_000);
    assert.deepEqual(completed, []);

    // Closing overlay requires a brand-new continuous 5s dwell.
    overlayOpen = false;
    section.inert = false;
    controller.reconcile();
    scheduler.advanceBy(HOME_TASK_UNREAD_DWELL_MS - 1);
    assert.deepEqual(completed, []);
    scheduler.advanceBy(1);
    assert.deepEqual(completed, ["task-inert:run-1"]);

    controller.dispose();
  });

  it("resets timer and does not clear when scrolling away before 5s", () => {
    const scheduler = createFakeScheduler();
    let visible = true;
    const completed: string[] = [];

    const controller = createConversationTaskDwellController({
      isAttentionActive: () => true,
      isTaskReplyVisibleInViewport: () => visible,
      onDwellCompleted: ({ threadId }) => completed.push(threadId),
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    controller.syncTargets([{ threadId: "task-scroll", runId: "r1", token: "r1" }]);
    scheduler.advanceBy(HOME_TASK_UNREAD_DWELL_MS - 1);
    assert.deepEqual(completed, []);

    visible = false;
    controller.reconcile();
    assert.equal(scheduler.pendingCount(), 0);
    scheduler.advanceBy(10_000);
    assert.deepEqual(completed, []);

    visible = true;
    controller.reconcile();
    scheduler.advanceBy(HOME_TASK_UNREAD_DWELL_MS - 1);
    assert.deepEqual(completed, []);
    scheduler.advanceBy(1);
    assert.deepEqual(completed, ["task-scroll"]);

    controller.dispose();
  });

  it("resets timer on page hide/blur and recovers on interaction when returning from iframe without top-level focus (P2-3)", () => {
    const scheduler = createFakeScheduler();
    const win = createFakeEventTarget();
    const doc = createFakeEventTarget();
    let documentHidden = false;
    let windowFocused = true;
    const completed: string[] = [];

    const isAttentive = () => !documentHidden && windowFocused;
    let monitor: ReturnType<typeof attachWindowAttentionListeners> | null = null;
    const controller = createConversationTaskDwellController({
      isAttentionActive: () => (monitor ? monitor.checkAttentive() : isAttentive()),
      isTaskReplyVisibleInViewport: () => true,
      onDwellCompleted: ({ threadId }) => completed.push(threadId),
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });
    monitor = attachWindowAttentionListeners({
      win,
      doc,
      isAttentive,
      onAttentionChange: (attentive) => {
        if (!attentive) {
          controller.resetAll();
        } else {
          controller.reconcile();
        }
      },
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    controller.syncTargets([{ threadId: "task-iframe", runId: "r1", token: "r1" }]);
    scheduler.advanceBy(2_000);

    // Moving focus into a same-page iframe emits `blur` while `document.hasFocus()` stays true -> must NOT reset.
    win.emit("blur");
    scheduler.advanceBy(10);
    assert.equal(controller.getPendingTimerThreadIds().has("task-iframe"), true);

    // Switching to another OS app sets hasFocus=false -> resets timer immediately.
    windowFocused = false;
    win.emit("blur");
    assert.equal(controller.getPendingTimerThreadIds().size, 0);
    scheduler.advanceBy(10_000);
    assert.deepEqual(completed, []);

    // Returning to the app while focus was in an iframe: top-level `window.focus` is NOT emitted,
    // `document.hasFocus()` flips back to true, and first pointer/wheel/key interaction restores dwell.
    windowFocused = true;
    win.emit("pointermove");
    assert.equal(controller.getPendingTimerThreadIds().has("task-iframe"), true);

    // Requires full fresh 5s continuous dwell after focus recovery.
    scheduler.advanceBy(HOME_TASK_UNREAD_DWELL_MS - 1);
    assert.deepEqual(completed, []);
    scheduler.advanceBy(1);
    assert.deepEqual(completed, ["task-iframe"]);

    // Tab hidden also resets cleanly and dispose removes every listener.
    documentHidden = true;
    doc.emit("visibilitychange");
    monitor.dispose();
    controller.dispose();
    assert.equal(win.listenerCount(), 0);
    assert.equal(doc.listenerCount(), 0);
    assert.equal(scheduler.pendingCount(), 0);
  });

  it("tracks multiple parallel unread tasks independently without overwriting timers", () => {
    const scheduler = createFakeScheduler();
    const visibleIds = new Set<string>(["task-a"]);
    const completed: string[] = [];

    const controller = createConversationTaskDwellController({
      isAttentionActive: () => true,
      isTaskReplyVisibleInViewport: ({ threadId }) => visibleIds.has(threadId),
      onDwellCompleted: ({ threadId }) => completed.push(threadId),
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    controller.syncTargets([
      { threadId: "task-a", runId: "ra", token: "ra" },
      { threadId: "task-b", runId: "rb", token: "rb" },
      { threadId: "task-c", runId: "rc", token: "rc" },
    ]);
    assert.deepEqual([...controller.getPendingTimerThreadIds()], ["task-a"]);

    scheduler.advanceBy(2_000);
    visibleIds.add("task-b");
    visibleIds.add("task-c");
    controller.reconcile();
    assert.equal(controller.getPendingTimerThreadIds().size, 3);

    scheduler.advanceBy(2_000);
    visibleIds.delete("task-c");
    controller.reconcile();
    assert.deepEqual(
      [...controller.getPendingTimerThreadIds()].sort(),
      ["task-a", "task-b"],
    );

    scheduler.advanceBy(1_000);
    assert.deepEqual(completed, ["task-a"]);
    assert.deepEqual([...controller.getPendingTimerThreadIds()], ["task-b"]);

    scheduler.advanceBy(2_000);
    assert.deepEqual(completed, ["task-a", "task-b"]);
    assert.equal(scheduler.pendingCount(), 0);

    controller.dispose();
  });

  it("re-checks visibility after inner content (.chat-column/.chat-column__flow) resizes from image decode while honoring .chat-dock occlusion (P2-2)", () => {
    const dockEl = { tag: "dock" };
    const columnEl = { tag: "column" };
    const flowEl = { tag: "flow" };
    const viewport = {
      parentElement: {
        querySelector: (selector: string) =>
          selector === ":scope > .chat-dock" ? dockEl : null,
      },
      querySelector: (selector: string) => {
        if (selector === ":scope > .chat-column") return columnEl;
        if (selector === ":scope > .chat-column > .chat-column__flow") return flowEl;
        return null;
      },
      firstElementChild: columnEl,
    };
    const resizeTargets = collectConversationDwellResizeTargets(viewport);
    assert.deepEqual(resizeTargets, [viewport, dockEl, columnEl, flowEl]);

    // Before image decode shrinks the block above, reply sits behind `.chat-dock` (top=700, dock top=680).
    const viewportRect = makeRect(0, 800);
    const dockRect = makeRect(680, 120);
    let containerRect = makeRect(700, 90);
    let footerRect = makeRect(760, 28);

    const scheduler = createFakeScheduler();
    const completed: string[] = [];
    const controller = createConversationTaskDwellController({
      isAttentionActive: () => true,
      isTaskReplyVisibleInViewport: () =>
        isTaskReportRectVisibleInViewport({
          containerRect,
          footerRect,
          viewportRect,
          dockRect,
        }),
      onDwellCompleted: ({ threadId, runId }) => completed.push(`${threadId}:${runId}`),
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    controller.syncTargets([{ threadId: "task-img", runId: "run-img", token: "run-img" }]);
    assert.equal(scheduler.pendingCount(), 0);

    // Image finishes decoding and `.chat-column__flow` shrinks, lifting reply above `.chat-dock`.
    containerRect = makeRect(420, 180);
    footerRect = makeRect(570, 28);
    controller.reconcile();
    assert.equal(scheduler.pendingCount(), 1);

    scheduler.advanceBy(HOME_TASK_UNREAD_DWELL_MS);
    assert.deepEqual(completed, ["task-img:run-img"]);

    controller.dispose();
  });

  it("clears right-rail unread dot immediately on right-rail hover without 5s wait and preserves active clear-all", () => {
    const thread = { id: "task-hover", progress: { runId: "run-hover" } };
    const token = resolveHomeTaskPeekReadToken(thread);
    markHomeTaskUnread(thread.id, "info", {
      includeTabDot: true,
      includeBubbleHighlight: true,
    });

    // Right-rail hover eligibility is true for unread done task and immediately clears both row dot and tab dot.
    assert.equal(
      shouldDismissHomeTaskUnreadOnHover({
        status: "done",
        unreadDone: true,
        peekRead: isHomeTaskPeekRead(thread, homeTasksUnreadStore),
      }),
      true,
    );
    markHomeTaskPeekRead(thread.id, token);
    assert.equal(isHomeTaskPeekRead(thread, homeTasksUnreadStore), true);
    assert.deepEqual(homeTasksUnreadStore.tabUnreadDoneIds, []);
    assert.equal(homeTasksUnreadStore.highlightToneById[thread.id], undefined);
    assert.equal(
      shouldDismissHomeTaskUnreadOnHover({
        status: "done",
        unreadDone: true,
        peekRead: isHomeTaskPeekRead(thread, homeTasksUnreadStore),
      }),
      false,
    );

    // Active single-task acknowledge and mark-all tab unread read remain intact.
    markHomeTaskUnread("t-1", "info", {
      includeTabDot: true,
      includeBubbleHighlight: true,
    });
    markHomeTaskUnread("t-2", "danger", {
      includeTabDot: true,
      includeBubbleHighlight: false,
    });
    acknowledgeHomeTaskUnread("t-1");
    assert.deepEqual(homeTasksUnreadStore.tabUnreadDoneIds, ["t-2"]);
    clearHomeTasksTabUnread();
    assert.deepEqual(homeTasksUnreadStore.tabUnreadDoneIds, []);
  });
});

describe("newly waiting Tasks", () => {
  it("does not take an older waiting Task loaded by a later page for one that started waiting", () => {
    const baselineAtMs = Date.parse("2026-12-12T10:00:00Z");
    const older = "2026-12-12T09:00:00Z";
    assert.equal(startedWaitingSince({ wasRunning: false, lastActivityAt: older, baselineAtMs }), false);
    assert.equal(startedWaitingSince({ wasRunning: true, lastActivityAt: older, baselineAtMs }), true);
    assert.equal(
      startedWaitingSince({ wasRunning: false, lastActivityAt: "2026-12-12T10:05:00Z", baselineAtMs }),
      true,
    );
  });
});
