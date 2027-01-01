import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  computePinHubCounts,
  createPinHubVisibilityCoordinator,
  matchesPinHubQuery,
  nextPinHubTaskCursorToLoad,
  PIN_HUB_ALL_GROUP_LIMIT,
  resolvePinnedTaskTotalCount,
  resolvePinHubEmptyKey,
  resolvePinHubInboxHintMode,
  slicePinHubAllGroup,
  splitHighlightSegments,
} from "./pinHubAggregation.ts";

describe("pinHubAggregation", () => {

  it("advances pinned-task auto-pagination across page 3+ using cursor values and prevents duplicate/error loops", () => {
    // Page 1 loaded -> cursor-2 triggers page 2.
    const req1 = nextPinHubTaskCursorToLoad({
      open: true,
      unifiedMode: true,
      nextCursor: "cursor-2",
      hasMore: true,
      loading: false,
      error: "",
      lastRequestedCursor: null,
    });
    assert.equal(req1, "cursor-2");

    // While page 2 is in-flight, do not re-trigger.
    assert.equal(
      nextPinHubTaskCursorToLoad({
        open: true,
        unifiedMode: true,
        nextCursor: "cursor-2",
        hasMore: true,
        loading: true,
        error: "",
        lastRequestedCursor: req1,
      }),
      null,
    );

    // Same cursor after render without advancing must not duplicate.
    assert.equal(
      nextPinHubTaskCursorToLoad({
        open: true,
        unifiedMode: true,
        nextCursor: "cursor-2",
        hasMore: true,
        loading: false,
        error: "",
        lastRequestedCursor: req1,
      }),
      null,
    );

    // Page 2 completes and advances to cursor-3 -> triggers page 3 (even though hasMore stayed true!).
    const req2 = nextPinHubTaskCursorToLoad({
      open: true,
      unifiedMode: true,
      nextCursor: "cursor-3",
      hasMore: true,
      loading: false,
      error: "",
      lastRequestedCursor: req1,
    });
    assert.equal(req2, "cursor-3");

    // Page 3 completes with cursor-4 -> triggers page 4.
    const req3 = nextPinHubTaskCursorToLoad({
      open: true,
      unifiedMode: true,
      nextCursor: "cursor-4",
      hasMore: true,
      loading: false,
      error: "",
      lastRequestedCursor: req2,
    });
    assert.equal(req3, "cursor-4");

    // Page 4 completes with empty cursor -> stops.
    assert.equal(
      nextPinHubTaskCursorToLoad({
        open: true,
        unifiedMode: true,
        nextCursor: "",
        hasMore: false,
        loading: false,
        error: "",
        lastRequestedCursor: req3,
      }),
      null,
    );

    // Error stops auto-retrying; closing and reopening resets lastRequestedCursor to null.
    assert.equal(
      nextPinHubTaskCursorToLoad({
        open: true,
        unifiedMode: true,
        nextCursor: "cursor-5",
        hasMore: true,
        loading: false,
        error: "network failed",
        lastRequestedCursor: null,
      }),
      null,
    );
  });

  it("never subscribes or triggers inbox reloads when Pin Hub is closed with items, hidden, or readOnly, but enables closed-empty probe at 0 pins", () => {
    // Closed popover in visible pane with existing pins (> 0): pill is visible, so
    // no realtime subscription / no reload storm on generic inbox events.
    assert.equal(
      resolvePinHubInboxHintMode({
        readOnly: false,
        paneVisible: true,
        hubOpen: false,
        totalPinnedCount: 2,
      }),
      "none",
    );

    // Closed popover in visible pane with 0 pins across all categories: pill is
    // hidden, so use lightweight closed-empty probe to discover a 0->1 inbox pin
    // created in another tab without firing 20-page reloads.
    assert.equal(
      resolvePinHubInboxHintMode({
        readOnly: false,
        paneVisible: true,
        hubOpen: false,
        totalPinnedCount: 0,
      }),
      "closed-empty-probe",
    );

    // Hidden keep-alive pane: never subscribes or refreshes even if hubOpen was true or counts are 0.
    assert.equal(
      resolvePinHubInboxHintMode({
        readOnly: false,
        paneVisible: false,
        hubOpen: false,
        totalPinnedCount: 0,
      }),
      "none",
    );

    // Hidden browser tab while popup is open: stays subscribed to defer, but does NOT refresh immediately.
    assert.equal(
      resolvePinHubInboxHintMode({
        readOnly: false,
        paneVisible: true,
        hubOpen: true,
        totalPinnedCount: 3,
      }),
      "open-full-reload",
    );

    // Read-only mode: never subscribes or refreshes.
    assert.equal(
      resolvePinHubInboxHintMode({
        readOnly: true,
        paneVisible: true,
        hubOpen: false,
        totalPinnedCount: 0,
      }),
      "none",
    );
  });

  it("ref-counts singleton pinned-task visibility across overlapping Pin Hub instances", () => {
    const transitions: boolean[] = [];
    const coordinator = createPinHubVisibilityCoordinator((visible) => {
      transitions.push(visible);
    });

    const releaseA = coordinator.acquire();
    assert.equal(coordinator.activeCount, 1);
    assert.deepEqual(transitions, [true]);

    // Second Pin Hub opens while first is still open: no duplicate showPinned(true).
    const releaseB = coordinator.acquire();
    assert.equal(coordinator.activeCount, 2);
    assert.deepEqual(transitions, [true]);

    // First closes while second remains open: must NOT turn pinnedVisible off.
    releaseA();
    releaseA(); // idempotent double release
    assert.equal(coordinator.activeCount, 1);
    assert.deepEqual(transitions, [true]);

    // Last open instance closes: turns pinnedVisible off cleanly.
    releaseB();
    assert.equal(coordinator.activeCount, 0);
    assert.deepEqual(transitions, [true, false]);
  });
});

