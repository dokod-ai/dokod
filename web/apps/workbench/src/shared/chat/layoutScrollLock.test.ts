import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  beginProgrammaticLayoutScroll,
  compensateTranscriptLayoutInScope,
  completeProgrammaticLayoutScroll,
  isProgrammaticLayoutScroll,
  markProgrammaticLayoutScroll,
  registerLayoutScrollParticipant,
  runWithTranscriptLayoutLock,
  yieldProgrammaticLayoutScroll,
} from "./layoutScrollLock.ts";
import {
  captureScrollAnchorSnapshot,
  compensateFromSnapshot,
  type ScrollAnchorSnapshot,
} from "./transcriptScrollAnchor.ts";

interface MockBlockSpec {
  readonly selectorTag: string;
  topInRow: number;
  height: number;
  width: number;
}

class MockBlockElement {
  isConnected = true;
  readonly row: MockRowElement;
  readonly spec: MockBlockSpec;

  constructor(row: MockRowElement, spec: MockBlockSpec) {
    this.row = row;
    this.spec = spec;
  }

  getBoundingClientRect(): DOMRect {
    const rowRect = this.row.getBoundingClientRect();
    const top = rowRect.top + this.spec.topInRow;
    return {
      top,
      bottom: top + this.spec.height,
      left: 0,
      right: this.spec.width,
      width: this.spec.width,
      height: this.spec.height,
      x: 0,
      y: top,
      toJSON() {
        return {};
      },
    };
  }
}

class MockRowElement {
  readonly dataset: Record<string, string | undefined>;
  readonly list: MockListElement;
  readonly blocks: MockBlockElement[] = [];
  isConnected = true;
  offsetTop = 0;
  offsetHeight = 0;
  width = 680;

  constructor(
    list: MockListElement,
    key: string,
    offsetTop: number,
    offsetHeight: number,
    blocks: MockBlockSpec[] = [],
  ) {
    this.list = list;
    this.dataset = { rowKey: key };
    this.offsetTop = offsetTop;
    this.offsetHeight = offsetHeight;
    for (const spec of blocks) {
      this.blocks.push(new MockBlockElement(this, spec));
    }
  }

  get offsetParent(): MockListElement {
    return this.list;
  }

  contains(node: unknown): boolean {
    return this.blocks.includes(node as MockBlockElement);
  }

  querySelectorAll(): MockBlockElement[] {
    return this.blocks;
  }

  getBoundingClientRect(): DOMRect {
    const listTop = this.list.getBoundingClientRect().top;
    const top = listTop + this.offsetTop;
    return {
      top,
      bottom: top + this.offsetHeight,
      left: 0,
      right: this.width,
      width: this.width,
      height: this.offsetHeight,
      x: 0,
      y: top,
      toJSON() {
        return {};
      },
    };
  }
}

class MockListElement {
  readonly viewport: MockViewportElement;
  readonly rows: MockRowElement[] = [];

  constructor(viewport: MockViewportElement) {
    this.viewport = viewport;
  }

  setRows(
    specs: ReadonlyArray<{
      readonly key: string;
      readonly height: number;
      readonly blocks?: MockBlockSpec[];
    }>,
  ): void {
    this.rows.length = 0;
    let y = 0;
    for (const spec of specs) {
      const row = new MockRowElement(this, spec.key, y, spec.height, spec.blocks);
      this.rows.push(row);
      y += spec.height;
    }
    this.viewport.setScrollHeight(y);
  }

  reflowHeights(
    nextHeights: Readonly<Record<string, number>>,
    blockUpdates?: Readonly<Record<string, ReadonlyArray<{ topInRow: number; height: number }>>>,
  ): void {
    let y = 0;
    for (const row of this.rows) {
      const key = row.dataset.rowKey!;
      row.offsetTop = y;
      if (nextHeights[key] !== undefined) {
        row.offsetHeight = nextHeights[key]!;
      }
      const blocks = blockUpdates?.[key];
      if (blocks) {
        blocks.forEach((update, idx) => {
          const block = row.blocks[idx];
          if (block) {
            block.spec.topInRow = update.topInRow;
            block.spec.height = update.height;
          }
        });
      }
      y += row.offsetHeight;
    }
    this.viewport.setScrollHeight(y);
  }

  querySelectorAll(selector: string): MockRowElement[] {
    if (selector === ":scope > [data-row-key]") {
      return this.rows;
    }
    return [];
  }

  querySelector(selector: string): MockRowElement | null {
    const match = /^:scope > \[data-row-key="(.+)"\]$/.exec(selector);
    if (!match) return null;
    const key = match[1]!.replace(/\\(["\\])/g, "$1");
    return this.rows.find((row) => row.dataset.rowKey === key) ?? null;
  }

  getBoundingClientRect(): DOMRect {
    const top = -this.viewport.scrollTop;
    return {
      top,
      bottom: top + this.viewport.scrollHeight,
      left: 0,
      right: 680,
      width: 680,
      height: this.viewport.scrollHeight,
      x: 0,
      y: top,
      toJSON() {
        return {};
      },
    };
  }
}

class MockViewportElement {
  isConnected = true;
  private _clientHeight = 600;
  clientHeightReads = 0;
  rectReads = 0;
  scrollHeight = 0;
  private _scrollTop = 0;
  onScrollEvent?: () => void;

  get clientHeight(): number {
    this.clientHeightReads += 1;
    return this._clientHeight;
  }

  set clientHeight(value: number) {
    this._clientHeight = value;
  }

  get scrollTop(): number {
    return this._scrollTop;
  }

  set scrollTop(value: number) {
    const maxScrollTop = Math.max(0, this.scrollHeight - this._clientHeight);
    const clamped = Math.max(0, Math.min(maxScrollTop, value));
    this._scrollTop = clamped;
  }

  setScrollHeight(nextHeight: number): void {
    this.scrollHeight = nextHeight;
    const maxScrollTop = Math.max(0, this.scrollHeight - this._clientHeight);
    if (this._scrollTop > maxScrollTop) {
      // Simulate native browser shrink-clamping and queued scroll event.
      this._scrollTop = maxScrollTop;
      this.onScrollEvent?.();
    }
  }

  getBoundingClientRect(): DOMRect {
    this.rectReads += 1;
    return {
      top: 0,
      bottom: this._clientHeight,
      left: 0,
      right: 720,
      width: 720,
      height: this._clientHeight,
      x: 0,
      y: 0,
      toJSON() {
        return {};
      },
    };
  }
}

function makeScopeRoot(contained: readonly unknown[]): ParentNode {
  return {
    contains(node: unknown) {
      return contained.includes(node);
    },
  } as unknown as ParentNode;
}

describe("layoutScrollLock & same-frame anchor compensation", () => {
  it("locks detached reading row in the same frame when right panel opens (narrower) and closes (wider + shrink-clamped)", () => {
    const viewport = new MockViewportElement();
    const list = new MockListElement(viewport);
    const scope = makeScopeRoot([viewport]);
    list.setRows([
      { key: "r1", height: 400 },
      { key: "r2", height: 400 },
      { key: "r3", height: 400 },
      { key: "r4", height: 400 },
      { key: "r5", height: 400 },
      { key: "r6", height: 400 },
    ]);
    // User is detached, reading row r4 at visual offset +8px from viewport top
    // (r3 leaves only an 8px sliver <= 12px, so r4 is selected as the primary reading anchor).
    // r4 docTop = 1200 -> scrollTop = 1192.
    viewport.scrollTop = 1192;
    assert.equal(list.rows[3]!.getBoundingClientRect().top, 8);

    let storedAnchor: ScrollAnchorSnapshot | null = captureScrollAnchorSnapshot(
      list as unknown as HTMLElement,
      viewport as unknown as HTMLElement,
    );
    const unregister = registerLayoutScrollParticipant({
      viewport: viewport as unknown as HTMLElement,
      isActive: () => true,
      captureBeforeLayout: () =>
        captureScrollAnchorSnapshot(
          list as unknown as HTMLElement,
          viewport as unknown as HTMLElement,
        ),
      compensateAfterLayout: (captured) => {
        const snap = (captured as ScrollAnchorSnapshot | undefined) ?? storedAnchor;
        assert.ok(snap);
        compensateFromSnapshot(
          list as unknown as HTMLElement,
          viewport as unknown as HTMLElement,
          snap,
        );
        storedAnchor = captureScrollAnchorSnapshot(
          list as unknown as HTMLElement,
          viewport as unknown as HTMLElement,
        );
      },
    });

    try {
      // 1. Right panel opens -> column narrows -> rows above r4 wrap taller (+150px each).
      runWithTranscriptLayoutLock(scope, () => {
        list.reflowHeights({ r1: 550, r2: 550, r3: 550, r4: 500, r5: 500, r6: 500 });
      });

      // r4 docTop is now 1650; scrollTop must be compensated synchronously to 1642 so visual top remains 8px.
      assert.equal(viewport.scrollTop, 1642);
      assert.equal(list.rows[3]!.getBoundingClientRect().top, 8);

      // 2. Right panel closes -> column widens -> content shrinks sharply, triggering browser shrink clamp.
      let sawProgrammaticDuringClamp = false;
      viewport.onScrollEvent = () => {
        sawProgrammaticDuringClamp = isProgrammaticLayoutScroll(
          viewport as unknown as HTMLElement,
          viewport.scrollTop,
        );
      };
      // Move user near bottom first (reading r5 at offset +10px: docTop=2150, scrollTop=2140, max=2550).
      viewport.scrollTop = 2140;
      assert.equal(list.rows[4]!.getBoundingClientRect().top, 10);

      runWithTranscriptLayoutLock(scope, () => {
        // Total height shrinks from 3150 -> 2100 (maxScrollTop 2550 -> 1500), forcing browser clamp from 2140 -> 1500!
        list.reflowHeights({ r1: 350, r2: 350, r3: 350, r4: 350, r5: 350, r6: 350 });
      });

      assert.equal(sawProgrammaticDuringClamp, true);
      // r5 new docTop = 1400; desired visual top = 10 -> compensated scrollTop = 1390.
      assert.equal(viewport.scrollTop, 1390);
      assert.equal(list.rows[4]!.getBoundingClientRect().top, 10);

      // 3. Subsequent async height rebound (e.g. collapsed reply / code block / inline HTML above r5)
      // reuses the refreshed storedAnchor and keeps r5 pinned at +10px.
      list.reflowHeights({ r2: 520 }); // +170px async expansion above r5
      assert.ok(storedAnchor);
      const asyncRes = compensateFromSnapshot(
        list as unknown as HTMLElement,
        viewport as unknown as HTMLElement,
        storedAnchor,
      );
      assert.equal(asyncRes.compensated, true);
      assert.equal(viewport.scrollTop, 1560);
      assert.equal(list.rows[4]!.getBoundingClientRect().top, 10);
    } finally {
      unregister();
    }
  });

  it("preserves intra-row block offset when reading mid-way through a tall message during column reflow", () => {
    const viewport = new MockViewportElement();
    const list = new MockListElement(viewport);
    const scope = makeScopeRoot([viewport]);

    list.setRows([
      { key: "r1", height: 200 },
      {
        key: "r2-long",
        height: 1200,
        blocks: [
          { selectorTag: "p", topInRow: 0, height: 300, width: 680 },
          { selectorTag: ".chat-code", topInRow: 320, height: 240, width: 680 },
          { selectorTag: "p", topInRow: 580, height: 300, width: 680 },
        ],
      },
      { key: "r3", height: 600 },
    ]);

    // User scrolled mid-reply into r2-long: r2-long starts at docTop=200.
    // scrollTop = 500 -> r2-long visual top = -300, block[1] (.chat-code) visual top = +20px.
    viewport.scrollTop = 500;
    assert.equal(list.rows[1]!.blocks[1]!.getBoundingClientRect().top, 20);

    const unregister = registerLayoutScrollParticipant({
      viewport: viewport as unknown as HTMLElement,
      isActive: () => true,
      captureBeforeLayout: () =>
        captureScrollAnchorSnapshot(
          list as unknown as HTMLElement,
          viewport as unknown as HTMLElement,
        ),
      compensateAfterLayout: (captured) => {
        compensateFromSnapshot(
          list as unknown as HTMLElement,
          viewport as unknown as HTMLElement,
          captured as ScrollAnchorSnapshot,
        );
      },
    });

    try {
      runWithTranscriptLayoutLock(scope, () => {
        // Column narrows: r1 grows +60px, and block[0] inside r2-long wraps +140px taller.
        list.reflowHeights(
          { r1: 260, "r2-long": 1340 },
          {
            "r2-long": [
              { topInRow: 0, height: 440 },
              { topInRow: 460, height: 240 },
              { topInRow: 720, height: 300 },
            ],
          },
        );
      });

      // block[1] docTop moved from 520 -> 720 (+200px); scrollTop must advance 500 -> 700
      // so block[1] stays pinned at +20px from viewport top.
      assert.equal(viewport.scrollTop, 700);
      assert.equal(list.rows[1]!.blocks[1]!.getBoundingClientRect().top, 20);
    } finally {
      unregister();
    }
  });

  it("aligns following mode synchronously in the same frame for both bottom-pinned and newest-run top-anchored semantics", () => {
    const viewport = new MockViewportElement();
    const list = new MockListElement(viewport);
    const scope = makeScopeRoot([viewport]);
    list.setRows([
      { key: "u1", height: 400 },
      { key: "a1", height: 500 },
      { key: "u2", height: 100 },
      { key: "a2", height: 900 },
    ]);
    // Latest user message u2 docTop = 900; reply a2 = 900 (> 600px viewport).
    // Newest-run top-anchored target = u2.docTop - 24 = 876 (< maxScrollTop 1300).
    let followTarget: "bottom" | "newest-run" = "newest-run";
    viewport.scrollTop = 876;

    const unregister = registerLayoutScrollParticipant({
      viewport: viewport as unknown as HTMLElement,
      isActive: () => true,
      captureBeforeLayout: () => ({ mode: "following" }),
      compensateAfterLayout: () => {
        const maxScrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
        if (followTarget === "bottom") {
          viewport.scrollTop = maxScrollTop;
          return;
        }
        const latestUserDocTop = list.rows[2]!.offsetTop;
        viewport.scrollTop = Math.min(Math.max(0, latestUserDocTop - 24), maxScrollTop);
      },
    });

    try {
      // Narrower column: messages above u2 grow taller (u2 docTop 900 -> 1150).
      runWithTranscriptLayoutLock(scope, () => {
        list.reflowHeights({ u1: 500, a1: 650, u2: 120, a2: 1050 });
      });
      assert.equal(viewport.scrollTop, 1126); // 1150 - 24

      // Wider column: messages above u2 shrink (u2 docTop 1150 -> 760).
      runWithTranscriptLayoutLock(scope, () => {
        list.reflowHeights({ u1: 320, a1: 440, u2: 90, a2: 850 });
      });
      assert.equal(viewport.scrollTop, 736); // 760 - 24

      // Bottom-following mode aligns directly to maxScrollTop on both expand and collapse.
      followTarget = "bottom";
      viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight;
      runWithTranscriptLayoutLock(scope, () => {
        list.reflowHeights({ u1: 500, a1: 700, u2: 120, a2: 1080 });
      });
      assert.equal(viewport.scrollTop, viewport.scrollHeight - viewport.clientHeight);
    } finally {
      unregister();
    }
  });

  it("isolates programmatic layout scrolls from user scroll & window-edge detection, and yields immediately on user scroll, selection, or explicit jump", () => {
    const viewport = new MockViewportElement();
    viewport.setScrollHeight(3000);
    viewport.scrollTop = 1200;
    const vpEl = viewport as unknown as HTMLElement;

    let nowMs = 1_000;
    const now = () => nowMs;

    // 1. Active phase during synchronous layout commit + settled async scroll match.
    beginProgrammaticLayoutScroll(vpEl, { now, windowMs: 180 });
    assert.equal(isProgrammaticLayoutScroll(vpEl, 1200, nowMs), true);
    assert.equal(isProgrammaticLayoutScroll(vpEl, 950, nowMs), true);

    completeProgrammaticLayoutScroll(vpEl, 1340, { now, windowMs: 180 });
    // Exact or sub-2px scroll event is recognized as programmatic.
    assert.equal(isProgrammaticLayoutScroll(vpEl, 1340, nowMs + 8), true);
    assert.equal(isProgrammaticLayoutScroll(vpEl, 1341.5, nowMs + 16), true);

    // 2. Simulates ConversationMessages < 900px edge check & useThreadConversationScroll onScroll:
    // neither triggers while programmatic guard holds.
    let detachedByFalseScroll = false;
    let windowShifted = false;
    const handleScroll = (scrollTop: number) => {
      if (isProgrammaticLayoutScroll(vpEl, scrollTop, nowMs + 16)) {
        return;
      }
      detachedByFalseScroll = true;
      if (scrollTop < 900) windowShifted = true;
    };
    handleScroll(1340);
    assert.equal(detachedByFalseScroll, false);
    assert.equal(windowShifted, false);

    // 3. Immediate yield on user scroll / selectstart / explicit jump.
    yieldProgrammaticLayoutScroll(vpEl);
    assert.equal(isProgrammaticLayoutScroll(vpEl, 1340, nowMs + 16), false);

    // 4. Mid-lock yield prevents completeProgrammaticLayoutScroll from re-arming the guard.
    beginProgrammaticLayoutScroll(vpEl, { now, windowMs: 180 });
    yieldProgrammaticLayoutScroll(vpEl);
    completeProgrammaticLayoutScroll(vpEl, 800, { now, windowMs: 180 });
    assert.equal(isProgrammaticLayoutScroll(vpEl, 800, nowMs), false);
    handleScroll(800);
    assert.equal(detachedByFalseScroll, true);
    assert.equal(windowShifted, true);

    // 5. Divergent scrollTop (> 2px away from expected) yields automatically.
    markProgrammaticLayoutScroll(vpEl, 1500, { now, windowMs: 180 });
    assert.equal(isProgrammaticLayoutScroll(vpEl, 1500, nowMs + 10), true);
    assert.equal(isProgrammaticLayoutScroll(vpEl, 1460, nowMs + 10), false);
    assert.equal(isProgrammaticLayoutScroll(vpEl, 1500, nowMs + 10), false);

    // 6. Guard expires cleanly past windowMs deadline.
    markProgrammaticLayoutScroll(vpEl, 1500, { now, windowMs: 180 });
    assert.equal(isProgrammaticLayoutScroll(vpEl, 1500, nowMs + 180), true);
    assert.equal(isProgrammaticLayoutScroll(vpEl, 1500, nowMs + 181), false);
  });

  it("avoids pre-write clientHeight reads, reuses cached detached anchors, and preserves 0-jump compensation", () => {
    const viewport = new MockViewportElement();
    const list = new MockListElement(viewport);
    const scope = makeScopeRoot([viewport]);
    list.setRows([
      { key: "r1", height: 420 },
      { key: "r2", height: 420 },
      { key: "r3", height: 420 },
      { key: "r4", height: 420 },
      { key: "r5", height: 420 },
    ]);
    // Detached user reads r4 at visual offset +12px (r4 docTop=1260 -> scrollTop=1248).
    viewport.scrollTop = 1248;
    let cachedAnchor: ScrollAnchorSnapshot | null = captureScrollAnchorSnapshot(
      list as unknown as HTMLElement,
      viewport as unknown as HTMLElement,
    );
    assert.ok(cachedAnchor);

    // Reset layout-read counters before the right-rail collapse width commit.
    viewport.clientHeightReads = 0;
    viewport.rectReads = 0;

    let clientHeightReadsBeforeWrite = -1;
    let rectReadsBeforeWrite = -1;
    let compensations = 0;

    const unregister = registerLayoutScrollParticipant({
      viewport: viewport as unknown as HTMLElement,
      isActive: () => cachedAnchor !== null && cachedAnchor.clientHeight > 0,
      captureBeforeLayout: () => cachedAnchor,
      compensateAfterLayout: (captured) => {
        compensations += 1;
        compensateFromSnapshot(
          list as unknown as HTMLElement,
          viewport as unknown as HTMLElement,
          captured as ScrollAnchorSnapshot,
        );
        cachedAnchor = captureScrollAnchorSnapshot(
          list as unknown as HTMLElement,
          viewport as unknown as HTMLElement,
        );
      },
    });

    try {
      runWithTranscriptLayoutLock(scope, () => {
        // Snapshot read counters at the exact moment width is about to be committed.
        clientHeightReadsBeforeWrite = viewport.clientHeightReads;
        rectReadsBeforeWrite = viewport.rectReads;
        // Simulate right rail collapsing -> wider column -> rows shrink and trigger clamp.
        list.reflowHeights({ r1: 300, r2: 300, r3: 300, r4: 300, r5: 300 });
      });

      assert.equal(clientHeightReadsBeforeWrite, 0, "must not read clientHeight before commitLayout");
      assert.equal(rectReadsBeforeWrite, 0, "must not read bounding rects before commitLayout");
      assert.equal(compensations, 1);
      assert.ok(viewport.clientHeightReads > 0, "must verify visibility once after commitLayout");
      // r4 new docTop = 900; desired visual top = +12px -> scrollTop compensated to 888.
      assert.equal(viewport.scrollTop, 888);
      assert.equal(list.rows[3]!.getBoundingClientRect().top, 12);
    } finally {
      unregister();
    }
  });

  it("skips post-write compensation cleanly when a viewport has zero height after commit", () => {
    const viewport = new MockViewportElement();
    viewport.clientHeight = 0;
    const scope = makeScopeRoot([viewport]);
    viewport.clientHeightReads = 0;

    let readsBeforeWrite = -1;
    let compensated = false;
    const unregister = registerLayoutScrollParticipant({
      viewport: viewport as unknown as HTMLElement,
      isActive: () => true,
      captureBeforeLayout: () => ({ mode: "following" }),
      compensateAfterLayout: () => {
        compensated = true;
      },
    });

    try {
      runWithTranscriptLayoutLock(scope, () => {
        readsBeforeWrite = viewport.clientHeightReads;
      });
      assert.equal(readsBeforeWrite, 0);
      assert.equal(compensated, false);
      assert.equal(isProgrammaticLayoutScroll(viewport as unknown as HTMLElement, 0), false);
    } finally {
      unregister();
    }
  });

  it("coalesces nested locks and deduplicates multiple active participants on the same viewport", () => {
    const viewport = new MockViewportElement();
    const scope = makeScopeRoot([viewport]);
    viewport.setScrollHeight(2000);
    viewport.scrollTop = 900;

    let primaryCompensations = 0;
    let duplicateCompensations = 0;

    const unregisterPrimary = registerLayoutScrollParticipant({
      viewport: viewport as unknown as HTMLElement,
      isActive: () => true,
      captureBeforeLayout: () => ({ mode: "following" }),
      compensateAfterLayout: () => {
        primaryCompensations += 1;
        viewport.scrollTop = viewport.scrollHeight - viewport.clientHeight;
      },
    });
    const unregisterDuplicate = registerLayoutScrollParticipant({
      viewport: viewport as unknown as HTMLElement,
      isActive: () => true,
      captureBeforeLayout: () => ({ mode: "duplicate" }),
      compensateAfterLayout: () => {
        duplicateCompensations += 1;
      },
    });

    try {
      runWithTranscriptLayoutLock(scope, () => {
        // Nested layout lock and in-scope compensation for the same width commit must merge.
        runWithTranscriptLayoutLock(scope, () => {
          viewport.setScrollHeight(1600);
        });
        compensateTranscriptLayoutInScope(scope);
      });

      assert.equal(primaryCompensations, 1);
      assert.equal(duplicateCompensations, 0);
      assert.equal(viewport.scrollTop, 1000);

      // Direct compensateTranscriptLayoutInScope also deduplicates per viewport.
      compensateTranscriptLayoutInScope(scope);
      assert.equal(primaryCompensations, 2);
      assert.equal(duplicateCompensations, 0);
    } finally {
      unregisterPrimary();
      unregisterDuplicate();
    }
  });

  it("clears programmatic scroll guards if commitLayout throws", () => {
    const viewport = new MockViewportElement();
    const scope = makeScopeRoot([viewport]);
    const unregister = registerLayoutScrollParticipant({
      viewport: viewport as unknown as HTMLElement,
      isActive: () => true,
      captureBeforeLayout: () => ({ mode: "following" }),
      compensateAfterLayout: () => {},
    });

    try {
      assert.throws(() => {
        runWithTranscriptLayoutLock(scope, () => {
          assert.equal(
            isProgrammaticLayoutScroll(viewport as unknown as HTMLElement, 0),
            true,
          );
          throw new Error("boom");
        });
      }, /boom/);
      assert.equal(
        isProgrammaticLayoutScroll(viewport as unknown as HTMLElement, 0),
        false,
      );
    } finally {
      unregister();
    }
  });
});
