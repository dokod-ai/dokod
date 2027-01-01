import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  TASK_HOVER_NETWORK_DWELL_MS,
  TASK_PEEK_BRIDGE_SWITCH_DELAY_MS,
  TASK_PEEK_RAIL_OPEN_DELAY_MS,
  TASK_PEEK_RAIL_SWITCH_DELAY_MS,
  TASK_PEEK_SCROLL_COOLDOWN_MS,
  TASK_ROW_TOOLTIP_OPEN_DELAY_MS,
  applyTooltipAriaDescribedBy,
  createHomeTaskHoverCoordinator,
  createHomeTaskPeekController,
  createHomeTaskRowTooltipSession,
  isTaskRailScrollCoolingDown,
  resolveTaskPeekOpenDelayMs,
  resolveTaskPeekOverlayBridgeWidth,
  shouldEnterTaskPeekBridge,
  type HomeTaskHoverTimerApi,
  type HomeTaskRowTooltipAnchorLike,
  type TooltipDescribedControlLike,
} from "./homeTaskHoverPolicy.ts";

interface FakeTimers extends HomeTaskHoverTimerApi {
  advanceBy(ms: number): void;
  pendingCount(): number;
}

function createFakeTimers(initialNow = 1000): FakeTimers {
  let currentNow = initialNow;
  let nextHandle = 1;
  const scheduled = new Map<number, { dueAt: number; callback: () => void }>();

  return {
    now: () => currentNow,
    setTimeout(callback, delayMs) {
      const id = nextHandle++;
      scheduled.set(id, { dueAt: currentNow + Math.max(0, delayMs), callback });
      return id;
    },
    clearTimeout(handle) {
      scheduled.delete(handle);
    },
    advanceBy(ms) {
      const targetNow = currentNow + ms;
      while (true) {
        let earliestId: number | null = null;
        let earliestDue = Infinity;
        for (const [id, entry] of scheduled.entries()) {
          if (entry.dueAt <= targetNow && entry.dueAt < earliestDue) {
            earliestDue = entry.dueAt;
            earliestId = id;
          }
        }
        if (earliestId === null) break;
        const next = scheduled.get(earliestId)!;
        scheduled.delete(earliestId);
        currentNow = next.dueAt;
        next.callback();
      }
      currentNow = targetNow;
    },
    pendingCount: () => scheduled.size,
  };
}

class FakeControlElement implements TooltipDescribedControlLike {
  readonly tagName: string;
  readonly attributes = new Map<string, string>();
  readonly children: FakeControlElement[] = [];

  constructor(tagName: string, attrs: Record<string, string> = {}) {
    this.tagName = tagName.toLowerCase();
    for (const [k, v] of Object.entries(attrs)) {
      this.attributes.set(k, v);
    }
  }

  matches(selector: string): boolean {
    const parts = selector.split(",").map((s) => s.trim());
    for (const part of parts) {
      if (part === this.tagName) return true;
      if (part === '[role="button"]' && this.attributes.get("role") === "button") return true;
      if (part === "[tabindex]" && this.attributes.has("tabindex")) return true;
    }
    return false;
  }

  querySelector<T extends TooltipDescribedControlLike = TooltipDescribedControlLike>(
    selector: string,
  ): T | null {
    for (const child of this.children) {
      if (child.matches(selector)) return child as unknown as T;
      const nested = child.querySelector<T>(selector);
      if (nested) return nested;
    }
    return null;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
}

interface FakeTooltipAnchor extends HomeTaskRowTooltipAnchorLike {
  isConnected: boolean;
  dataset: {
    taskRowTooltip?: string;
    taskRowTooltipAlign?: string;
    taskRowTooltipKind?: string;
  };
}

function createFakeTooltipAnchor(options: {
  label?: string;
  align?: string;
  kind?: string;
  connected?: boolean;
}): FakeTooltipAnchor {
  return {
    isConnected: options.connected ?? true,
    dataset: {
      taskRowTooltip: options.label,
      taskRowTooltipAlign: options.align,
      taskRowTooltipKind: options.kind,
    },
  };
}

describe("homeTaskHoverPolicy", () => {

});

describe("HomeTaskHoverCoordinator", () => {
  it("sweeping 10 rows at 75ms/row switches in-memory peek without dismissing unread or enabling remote sync", () => {
    const timers = createFakeTimers();
    const peekController = createHomeTaskPeekController();
    const settledThreads: string[] = [];
    const syncSnapshots: Array<{ threadId: string | null; syncEnabled: boolean }> = [];
    peekController.subscribe(() => {
      syncSnapshots.push(peekController.get());
    });

    const coordinator = createHomeTaskHoverCoordinator({
      peekController,
      timers,
      canOpenPeek: () => true,
      onDwellSettled: (threadId) => settledThreads.push(threadId),
    });

    coordinator.requestOpen("task-0", { pointer: { x: 900, y: 100 } });
    timers.advanceBy(149);
    assert.equal(peekController.get().threadId, null);
    timers.advanceBy(1);
    assert.deepEqual(peekController.get(), { threadId: "task-0", syncEnabled: false });
    assert.deepEqual(settledThreads, []);

    // Sweep across 10 tasks at 75ms per row (each opens peek at 45ms, never reaching 220ms dwell).
    for (let i = 1; i <= 10; i += 1) {
      coordinator.leaveRow(`task-${i - 1}`, false);
      coordinator.requestOpen(`task-${i}`, { pointer: { x: 900, y: 100 + i * 32 } });
      timers.advanceBy(75);
      assert.deepEqual(peekController.get(), { threadId: `task-${i}`, syncEnabled: false });
    }

    // Zero unread dismissals / zero live sync / zero remote history or preview requests during sweep.
    assert.deepEqual(settledThreads, []);
    assert.equal(
      syncSnapshots.some((snap) => snap.syncEnabled),
      false,
    );

    // Resting on the final row until 220ms settles exactly that final row once.
    timers.advanceBy(TASK_HOVER_NETWORK_DWELL_MS);
    assert.deepEqual(peekController.get(), { threadId: "task-10", syncEnabled: true });
    assert.deepEqual(settledThreads, ["task-10"]);

    coordinator.dispose();
  });

  it("settles once on 220ms dwell and does not re-trigger refresh when entering the open peek card", () => {
    const timers = createFakeTimers();
    const peekController = createHomeTaskPeekController();
    const settledThreads: string[] = [];

    const coordinator = createHomeTaskHoverCoordinator({
      peekController,
      timers,
      canOpenPeek: () => true,
      onDwellSettled: (threadId) => settledThreads.push(threadId),
    });

    coordinator.requestOpen("task-a", { pointer: { x: 900, y: 120 } });
    timers.advanceBy(TASK_PEEK_RAIL_OPEN_DELAY_MS);
    assert.deepEqual(peekController.get(), { threadId: "task-a", syncEnabled: false });
    assert.deepEqual(settledThreads, []);

    // Dwell completes at 220ms: activates sync + unread + preview refresh once.
    timers.advanceBy(TASK_HOVER_NETWORK_DWELL_MS - TASK_PEEK_RAIL_OPEN_DELAY_MS);
    assert.deepEqual(peekController.get(), { threadId: "task-a", syncEnabled: true });
    assert.deepEqual(settledThreads, ["task-a"]);

    // User crosses from row A (even briefly touching neighbor row B in bridge mode) into Peek A.
    coordinator.leaveRow("task-a", false);
    coordinator.requestOpen("task-b", { isBridging: true, pointer: { x: 870, y: 150 } });
    timers.advanceBy(40);
    coordinator.enterPeek("task-a");

    // Must NOT fire a second refresh for task-a, and must cancel pending task-b open/dwell.
    assert.deepEqual(settledThreads, ["task-a"]);
    assert.deepEqual(peekController.get(), { threadId: "task-a", syncEnabled: true });
    timers.advanceBy(300);
    assert.deepEqual(settledThreads, ["task-a"]);
    assert.deepEqual(peekController.get(), { threadId: "task-a", syncEnabled: true });

    // After closing peek completely, a brand new hover session on task-a refreshes again.
    coordinator.closePeek();
    coordinator.requestOpen("task-a", { pointer: { x: 900, y: 120 } });
    timers.advanceBy(TASK_HOVER_NETWORK_DWELL_MS);
    assert.deepEqual(settledThreads, ["task-a", "task-a"]);

    coordinator.dispose();
  });

  it("entering the open peek card before 220ms settles immediately once and cancels the pending dwell timer", () => {
    const timers = createFakeTimers();
    const peekController = createHomeTaskPeekController();
    const settledThreads: string[] = [];

    const coordinator = createHomeTaskHoverCoordinator({
      peekController,
      timers,
      canOpenPeek: () => true,
      onDwellSettled: (threadId) => settledThreads.push(threadId),
    });

    coordinator.requestOpen("task-early", { pointer: { x: 900, y: 120 } });
    timers.advanceBy(TASK_PEEK_RAIL_OPEN_DELAY_MS);
    assert.deepEqual(peekController.get(), { threadId: "task-early", syncEnabled: false });
    assert.deepEqual(settledThreads, []);

    // Pointer enters peek card before 220ms -> settles once immediately.
    coordinator.leaveRow("task-early", true);
    coordinator.enterPeek("task-early");
    assert.deepEqual(peekController.get(), { threadId: "task-early", syncEnabled: true });
    assert.deepEqual(settledThreads, ["task-early"]);

    // Advancing past 220ms or re-entering peek must not trigger a duplicate settle.
    timers.advanceBy(300);
    coordinator.enterPeek("task-early");
    assert.deepEqual(settledThreads, ["task-early"]);

    coordinator.dispose();
  });

  it("recovers peek open and dwell refresh after the 160ms post-scroll cooldown expires", () => {
    const timers = createFakeTimers();
    const peekController = createHomeTaskPeekController();
    const settledThreads: string[] = [];

    const coordinator = createHomeTaskHoverCoordinator({
      peekController,
      timers,
      canOpenPeek: () => true,
      isAnchorValid: () => true,
      onDwellSettled: (threadId) => settledThreads.push(threadId),
    });

    // User scrolls while a peek was open and pointer was at (900, 120).
    coordinator.notifyScroll();
    coordinator.suppressUntilMove({ x: 900, y: 120 });
    coordinator.closePeek();

    // 40ms into the 160ms cooldown, user moves pointer onto task-new and stops moving.
    timers.advanceBy(40);
    coordinator.requestOpen("task-new", { ownerId: "card-new", pointer: { x: 900, y: 210 } });
    assert.equal(peekController.getThreadId(), null);

    // Cooldown expires at +120ms -> coordinator automatically starts opening task-new.
    timers.advanceBy(120);
    assert.equal(peekController.getThreadId(), null);
    assert.equal(coordinator.hasPendingOpen(), true);

    // 150ms later peek opens in memory-only mode; at 220ms dwell settles once.
    timers.advanceBy(TASK_PEEK_RAIL_OPEN_DELAY_MS);
    assert.deepEqual(peekController.get(), { threadId: "task-new", syncEnabled: false });
    assert.deepEqual(settledThreads, []);

    timers.advanceBy(TASK_HOVER_NETWORK_DWELL_MS - TASK_PEEK_RAIL_OPEN_DELAY_MS);
    assert.deepEqual(peekController.get(), { threadId: "task-new", syncEnabled: true });
    assert.deepEqual(settledThreads, ["task-new"]);

    coordinator.dispose();
  });

  it("does not open after scroll cooldown if pointer left the row or never moved from scroll point", () => {
    const timers = createFakeTimers();
    const peekController = createHomeTaskPeekController();
    const settledThreads: string[] = [];

    const coordinator = createHomeTaskHoverCoordinator({
      peekController,
      timers,
      canOpenPeek: () => true,
      isAnchorValid: () => true,
      onDwellSettled: (threadId) => settledThreads.push(threadId),
    });

    // Case 1: entered during cooldown, then left before cooldown ended -> must not open.
    coordinator.notifyScroll();
    timers.advanceBy(40);
    coordinator.requestOpen("task-left", { ownerId: "card-left", pointer: { x: 900, y: 210 } });
    timers.advanceBy(30);
    coordinator.leaveRow("task-left", false);
    timers.advanceBy(500);
    assert.equal(peekController.getThreadId(), null);
    assert.deepEqual(settledThreads, []);

    // Case 2: stationary cursor after scroll -> stays suppressed until pointer actually moves >= 3px.
    coordinator.notifyScroll();
    coordinator.suppressUntilMove({ x: 900, y: 210 });
    timers.advanceBy(40);
    coordinator.requestOpen("task-under", { pointer: { x: 900, y: 210 } });
    timers.advanceBy(400);
    assert.equal(peekController.getThreadId(), null);

    // First real mouse move inside that row after cooldown recovers peek open.
    coordinator.tryRecoverPostScrollHover("task-under", { x: 905, y: 212 });
    timers.advanceBy(TASK_PEEK_RAIL_OPEN_DELAY_MS);
    assert.deepEqual(peekController.get(), { threadId: "task-under", syncEnabled: false });

    coordinator.dispose();
  });
});

describe("HomeTaskRowTooltipSession & ARIA linkage", () => {

});

describe("resolveTaskPeekOverlayBridgeWidth", () => {
  it("omits the left-side bridge for right-rail peeks so leading row controls stay clickable", () => {
    assert.equal(resolveTaskPeekOverlayBridgeWidth("rail", { side: "left", sideOffset: 52 }), "0px");
  });

  it("keeps the hover bridge for non-left rail fallbacks and non-rail placement modes", () => {
    assert.equal(resolveTaskPeekOverlayBridgeWidth("rail", { side: "top", sideOffset: 6 }), "8px");
    assert.equal(resolveTaskPeekOverlayBridgeWidth("rail", { side: "bottom", sideOffset: 10 }), "12px");
    assert.equal(resolveTaskPeekOverlayBridgeWidth("palette", { side: "left", sideOffset: 12 }), "14px");
    assert.equal(resolveTaskPeekOverlayBridgeWidth("conversation", { side: "right", sideOffset: 14 }), "16px");
  });
});
