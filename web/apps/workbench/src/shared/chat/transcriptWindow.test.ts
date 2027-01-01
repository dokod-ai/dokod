import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const FAILURE_STUB_URL =
  "data:text/javascript,export function runFailureMessage() { return ''; }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      specifier === "./failure" &&
      context.parentURL?.endsWith("/conversation.ts")
    ) {
      return { url: FAILURE_STUB_URL, shortCircuit: true };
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

import {
  TRANSCRIPT_MAX_WINDOW_ROWS,
  TRANSCRIPT_TAIL_WINDOW_ROWS,
  createTailWindow,
  expandWindowEarlier,
  expandWindowLater,
  focusWindowOnIndex,
  freezeOversizedWindowTail,
  mergeRowRanges,
  needsTranscriptWindowReconciliation,
  readVisibleRowRange,
  reconcileTranscriptWindow,
  shiftWindowAfterHeadRemoval,
  resolveWindowBounds,
  trimTailWindowIfOversized,
  type TranscriptWindow,
} from "./transcriptWindow.ts";
const { collectUnreadIdsBelowViewport } = await import(
  "./unreadAssistantReplyState.ts"
);

describe("transcriptWindow detached tail freeze & live-tail recovery", () => {
  it("caps mounted rows at TRANSCRIPT_MAX_WINDOW_ROWS when reading history away from bottom while messages stream in", () => {
    // User starts with 36 rows mounted at live tail (`end: null`), then scrolls
    // up to read rows 4..10 while 200 new messages arrive one-by-one.
    let win: TranscriptWindow = { start: 0, end: null };
    const readingRange = { min: 4, max: 10 };

    for (let totalRows = 36; totalRows <= 236; totalRows += 1) {
      if (win.end === null && totalRows - win.start > TRANSCRIPT_MAX_WINDOW_ROWS) {
        win = freezeOversizedWindowTail(win, totalRows, {
          holdRange: readingRange,
        });
      }
      const bounds = resolveWindowBounds(win, totalRows);
      const mountedCount = bounds.end - bounds.start;
      assert.ok(
        mountedCount <= TRANSCRIPT_MAX_WINDOW_ROWS,
        `mountedCount=${mountedCount} exceeded max=${TRANSCRIPT_MAX_WINDOW_ROWS} at totalRows=${totalRows}`,
      );
      // Reading anchor rows remain mounted and `start` does not jump.
      assert.equal(bounds.start, 0);
      assert.ok(bounds.start <= readingRange.min && readingRange.max < bounds.end);
    }

    const finalBounds = resolveWindowBounds(win, 236);
    assert.deepEqual(win, { start: 0, end: TRANSCRIPT_MAX_WINDOW_ROWS });
    assert.equal(finalBounds.end - finalBounds.start, TRANSCRIPT_MAX_WINDOW_ROWS);
    assert.equal(finalBounds.laterCount, 236 - TRANSCRIPT_MAX_WINDOW_ROWS);

    // Unread replies beyond the frozen tail window still drive the `↓ N 条新回复` indicator.
    const rowIndexByMessageId = new Map<string, number>([
      ["reply-100", 100],
      ["reply-150", 150],
      ["reply-235", 235],
    ]);
    const below = collectUnreadIdsBelowViewport({
      digest: {
        count: 3,
        overflowed: false,
        maxCount: 32,
        firstUnreadId: "reply-100",
        unreadIds: ["reply-100", "reply-150", "reply-235"],
      },
      viewportRect: { top: 0, bottom: 600, height: 600 },
      windowEnd: finalBounds.end,
      getRowRect: () => null,
      getRowIndex: (id) => rowIndexByMessageId.get(id),
    });
    assert.deepEqual(below, ["reply-100", "reply-150", "reply-235"]);

    // Scrolling back down seamlessly recovers live tail (`end: null`).
    let cursor = win;
    let steps = 0;
    while (cursor.end !== null && steps < 20) {
      cursor = expandWindowLater(cursor, 236);
      steps += 1;
      const b = resolveWindowBounds(cursor, 236);
      assert.ok(b.end - b.start <= TRANSCRIPT_MAX_WINDOW_ROWS);
    }
    assert.equal(cursor.end, null);
    assert.equal(resolveWindowBounds(cursor, 236).laterCount, 0);

    // Jumping directly to latest via `createTailWindow` also restores live tail.
    const snapped = createTailWindow(236);
    assert.deepEqual(snapped, {
      start: 236 - TRANSCRIPT_TAIL_WINDOW_ROWS,
      end: null,
    });
  });

  it("preserves active text selection and visible viewport rows during burst appends", () => {
    // Burst jump from 70 -> 140 while user is reading rows 68..74.
    const win: TranscriptWindow = { start: 0, end: null };
    const frozen = freezeOversizedWindowTail(win, 140, {
      holdRange: { min: 68, max: 74 },
    });
    assert.deepEqual(frozen, { start: 3, end: 75 });
    assert.equal(frozen.end! - frozen.start, TRANSCRIPT_MAX_WINDOW_ROWS);

    // Active text selection spanning more than maxRows (0..80) is never truncated,
    // while rows beyond the selection (81..199) are still detached.
    const heldSelection = freezeOversizedWindowTail(win, 200, {
      holdRange: { min: 0, max: 80 },
    });
    assert.deepEqual(heldSelection, { start: 0, end: 81 });
  });

  it("keeps live-tail near-bottom trimming unchanged when nearTail is true", () => {
    const win: TranscriptWindow = { start: 0, end: null };
    const trimmed = trimTailWindowIfOversized(win, 100);
    assert.deepEqual(trimmed, {
      start: 100 - TRANSCRIPT_TAIL_WINDOW_ROWS,
      end: null,
    });
  });

  it("merges selection and visible row ranges and reads visible DOM rows accurately", () => {
    assert.deepEqual(mergeRowRanges(null, { min: 3, max: 5 }), { min: 3, max: 5 });
    assert.deepEqual(mergeRowRanges({ min: 10, max: 14 }, null), { min: 10, max: 14 });
    assert.deepEqual(
      mergeRowRanges({ min: 10, max: 14 }, { min: 6, max: 18 }),
      { min: 6, max: 18 },
    );

    const makeChild = (index: number, top: number, bottom: number) => ({
      dataset: { index: String(index) },
      getBoundingClientRect: () => ({ top, bottom }),
    });
    const fakeList = {
      children: [
        makeChild(0, -300, -100),
        makeChild(1, -100, 0),
        makeChild(2, 0, 120),
        makeChild(3, 120, 350),
        makeChild(4, 350, 620),
        makeChild(5, 620, 900),
      ],
    } as unknown as HTMLElement;
    const fakeViewport = {
      getBoundingClientRect: () => ({ top: 0, bottom: 500, height: 500 }),
    } as unknown as HTMLElement;

    assert.deepEqual(readVisibleRowRange(fakeList, fakeViewport), { min: 2, max: 4 });
  });

  it("never freezes tail in following mode (e.g. Home newest-run anchored on latest prompt >1 screen above bottom)", () => {
    // Reproduces P1-1: Home newest-run mode stays `following` while top-anchored
    // at the user's latest prompt (row 10) and a long streaming reply grows
    // past TRANSCRIPT_MAX_WINDOW_ROWS (72 -> 80). Must keep `end: null` (zero
    // tail rows clipped) while preserving the visible prompt row and trimming
    // only older history above it.
    let win: TranscriptWindow = { start: 0, end: null };
    const visiblePromptRange = { min: 10, max: 18 };
    for (let totalRows = 72; totalRows <= 80; totalRows += 1) {
      win = reconcileTranscriptWindow(win, totalRows, {
        detached: false,
        holdRange: visiblePromptRange,
      });
      assert.equal(
        win.end,
        null,
        `following mode must never freeze finite end at totalRows=${totalRows}`,
      );
      const bounds = resolveWindowBounds(win, totalRows);
      assert.equal(bounds.laterCount, 0);
      assert.ok(
        bounds.start <= visiblePromptRange.min,
        `anchored prompt row ${visiblePromptRange.min} must remain mounted (start=${bounds.start})`,
      );
    }
    assert.deepEqual(win, { start: 10, end: null });

    // Even when anchored at row 1 (72 -> 80), all 7 newly appended rows stay mounted.
    const anchoredAtOne = reconcileTranscriptWindow(
      { start: 1, end: null },
      80,
      { detached: false, holdRange: { min: 1, max: 9 } },
    );
    assert.deepEqual(anchoredAtOne, { start: 1, end: null });

    // Once user scrolls down / sends a newer prompt near bottom, head trims to tailSize.
    const bottomFollowing = reconcileTranscriptWindow(
      { start: 1, end: null },
      80,
      { detached: false, holdRange: { min: 74, max: 79 } },
    );
    assert.deepEqual(bottomFollowing, {
      start: 80 - TRANSCRIPT_TAIL_WINDOW_ROWS,
      end: null,
    });
  });

  it("re-tightens oversized finite windows after selection clears and normalizes finite tail back to live tail", () => {
    // P2-2 part 1: Long text selection spanning rows 5..110 kept a finite window
    // expanded to [5, 111) (106 rows > 72).
    const heldFinite = reconcileTranscriptWindow(
      { start: 0, end: null },
      180,
      { detached: true, holdRange: { min: 5, max: 110 } },
    );
    assert.deepEqual(heldFinite, { start: 5, end: 111 });

    // Once selection clears and user is viewing rows 12..20, window tightens back to 72 rows.
    const tightenedTop = reconcileTranscriptWindow(heldFinite, 180, {
      detached: true,
      holdRange: { min: 12, max: 20 },
    });
    assert.deepEqual(tightenedTop, { start: 5, end: 5 + TRANSCRIPT_MAX_WINDOW_ROWS });
    assert.equal(
      tightenedTop.end! - tightenedTop.start,
      TRANSCRIPT_MAX_WINDOW_ROWS,
    );

    // If user scrolled to the bottom of the previously held range (95..104) before clearing selection,
    // tightening preserves rows 95..104 while restoring the 72-row cap.
    const tightenedLower = reconcileTranscriptWindow(heldFinite, 180, {
      detached: true,
      holdRange: { min: 95, max: 104 },
    });
    assert.equal(
      tightenedLower.end! - tightenedLower.start,
      TRANSCRIPT_MAX_WINDOW_ROWS,
    );
    assert.ok(tightenedLower.start <= 95 && 104 < tightenedLower.end!);

    // P2-2 part 2: When row count shrinks to or below a finite `end` (reaching true tail),
    // `reconcileTranscriptWindow` normalizes `end` back to `null` (live tail) so future
    // appends and `snapToLiveTail()` are never stuck behind a stale numeric `end`.
    const finiteAt80: TranscriptWindow = { start: 0, end: 72 };
    const normalizedExact = reconcileTranscriptWindow(finiteAt80, 72, {
      detached: true,
      holdRange: { min: 60, max: 71 },
    });
    assert.deepEqual(normalizedExact, { start: 0, end: null });

    const normalizedShrunk = reconcileTranscriptWindow(finiteAt80, 64, {
      detached: false,
      holdRange: { min: 55, max: 63 },
    });
    assert.deepEqual(normalizedShrunk, { start: 0, end: null });

    // Oversized finite window [5, 111) shrinking onto the true tail (totalRows = 111)
    // must normalize to { start: 5, end: null } without immediately re-freezing back
    // into a truncated finite end like [5, 77).
    const oversizedAtTail = reconcileTranscriptWindow(
      { start: 5, end: 111 },
      111,
      { detached: true, holdRange: { min: 10, max: 18 } },
    );
    assert.deepEqual(oversizedAtTail, { start: 5, end: null });
    assert.deepEqual(
      freezeOversizedWindowTail({ start: 5, end: 111 }, 111, {
        holdRange: { min: 10, max: 18 },
      }),
      { start: 5, end: null },
    );
  });

  it("keeps end: null when expandWindowEarlier fires near top while following, and skips hot-path reconciliation when <= 72 rows", () => {
    // P1-1 residual: scrolling near top in following mode (e.g. newest-run) must
    // expand start earlier while preserving live tail (`end: null`).
    const expandedFollowing = expandWindowEarlier(
      { start: 30, end: null },
      100,
      { preserveLiveTail: true },
    );
    assert.deepEqual(expandedFollowing, { start: 6, end: null });

    // Detached mode still bounds the sliding window to TRANSCRIPT_MAX_WINDOW_ROWS.
    const expandedDetached = expandWindowEarlier(
      { start: 30, end: null },
      100,
      { preserveLiveTail: false },
    );
    assert.deepEqual(expandedDetached, {
      start: 6,
      end: 6 + TRANSCRIPT_MAX_WINDOW_ROWS,
    });

    // Hot-path fast exit: live tail with <= 72 rows or already-bounded detached
    // window needs zero DOM geometry / selection reads.
    assert.equal(
      needsTranscriptWindowReconciliation({ start: 0, end: null }, 40),
      false,
    );
    assert.equal(
      needsTranscriptWindowReconciliation(
        { start: 0, end: null },
        TRANSCRIPT_MAX_WINDOW_ROWS,
      ),
      false,
    );
    assert.equal(
      needsTranscriptWindowReconciliation(
        { start: 0, end: TRANSCRIPT_MAX_WINDOW_ROWS },
        150,
      ),
      false,
    );
    // Oversized live tail or finite window at true tail requires reconciliation.
    assert.equal(
      needsTranscriptWindowReconciliation(
        { start: 0, end: null },
        TRANSCRIPT_MAX_WINDOW_ROWS + 1,
      ),
      true,
    );
    assert.equal(
      needsTranscriptWindowReconciliation({ start: 0, end: 72 }, 72),
      true,
    );
  });

  it("trims from the head (preserving end: null) on subsequent detached reconciliations when viewport is near the tail (P2-2)", () => {
    // 1. Oversized finite window [5, 111) reaches true tail when totalRows shrinks to 111.
    const normalized = reconcileTranscriptWindow(
      { start: 5, end: 111 },
      111,
      { detached: true, holdRange: { min: 95, max: 108 } },
    );
    assert.deepEqual(normalized, { start: 5, end: null });

    // 2. Subsequent detached reconciliation (e.g. selection cleared or streaming append)
    // while viewport is near the tail trims head (`start`) and keeps `end: null`
    // instead of truncating back into [5, 77).
    const nextNearTail = reconcileTranscriptWindow(normalized, 111, {
      detached: true,
      holdRange: { min: 95, max: 108 },
    });
    assert.deepEqual(nextNearTail, {
      start: 111 - TRANSCRIPT_MAX_WINDOW_ROWS,
      end: null,
    });
    assert.equal(111 - nextNearTail.start, TRANSCRIPT_MAX_WINDOW_ROWS);

    const nextAfterAppend = reconcileTranscriptWindow(nextNearTail, 112, {
      detached: true,
      holdRange: { min: 95, max: 108 },
    });
    assert.deepEqual(nextAfterAppend, {
      start: 112 - TRANSCRIPT_MAX_WINDOW_ROWS,
      end: null,
    });

    // 3. By contrast, when viewport is clearly in the upper half far from the tail,
    // detached reconciliation freezes `end` to protect the upper reading anchor.
    const upperReading = reconcileTranscriptWindow(normalized, 111, {
      detached: true,
      holdRange: { min: 10, max: 18 },
    });
    assert.deepEqual(upperReading, {
      start: 5,
      end: 5 + TRANSCRIPT_MAX_WINDOW_ROWS,
    });
  });

  it("never collapses to an empty [N, N) slice when totalRows shrinks below win.start (keep-alive trim / historyFocus swap)", () => {
    // 1. Live tail window { start: 50, end: null } after row list shrinks to 20 rows.
    const liveBounds = resolveWindowBounds({ start: 50, end: null }, 20);
    assert.deepEqual(liveBounds, {
      start: 0,
      end: 20,
      earlierCount: 0,
      laterCount: 0,
    });
    assert.equal(needsTranscriptWindowReconciliation({ start: 50, end: null }, 20), true);
    assert.deepEqual(
      reconcileTranscriptWindow({ start: 50, end: null }, 20, { detached: false }),
      { start: 0, end: null },
    );

    // 2. Finite detached window { start: 60, end: 90 } after shrinking to 45 rows.
    const finiteBounds = resolveWindowBounds({ start: 60, end: 90 }, 45);
    assert.deepEqual(finiteBounds, {
      start: 45 - TRANSCRIPT_TAIL_WINDOW_ROWS,
      end: 45,
      earlierCount: 45 - TRANSCRIPT_TAIL_WINDOW_ROWS,
      laterCount: 0,
    });
    assert.equal(needsTranscriptWindowReconciliation({ start: 60, end: 90 }, 45), true);
    assert.deepEqual(
      reconcileTranscriptWindow({ start: 60, end: 90 }, 45, { detached: true, tailSize: 20 }),
      { start: 25, end: null },
    );

    // 3. focusWindowOnIndex normalizes out-of-range win instead of returning stale { start: 50, end: null }.
    const focused = focusWindowOnIndex({ start: 50, end: null }, 5, 20);
    assert.deepEqual(focused, { start: 0, end: null });
  });
});

describe("shiftWindowAfterHeadRemoval", () => {
  it("keeps the drawn rows drawn when rows before them left", () => {
    assert.deepEqual(shiftWindowAfterHeadRemoval({ start: 110, end: null }, 30, 66), { start: 30, end: null });
    assert.deepEqual(shiftWindowAfterHeadRemoval({ start: 40, end: 100 }, 10, 90), { start: 10, end: 70 });
  });

  it("falls back to the full tail when the first drawn row left too", () => {
    assert.deepEqual(shiftWindowAfterHeadRemoval({ start: 10, end: null }, -1, 66), { start: 30, end: null });
    assert.deepEqual(shiftWindowAfterHeadRemoval({ start: 10, end: 40 }, -1, 20), { start: 0, end: null });
  });
});
