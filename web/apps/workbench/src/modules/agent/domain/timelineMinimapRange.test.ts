import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(){return '';}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n" || specifier === "../../i18n") {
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
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  classifyMinimapMutationRecords,
  deriveTimelineMinimapStructure,
  resolveTimelineMinimapRunAssistantText,
  scanVisibleTranscriptRowRange,
  stabilizeMessageIndexMap,
  stabilizeTimelineMinimapStructure,
} = await import("./timelineMinimapRange.ts");

function makeMsg(
  id: string,
  role: "user" | "assistant",
  text: string,
  threadId = "sess-1",
) {
  return {
    id,
    runId: `run-${id}`,
    threadId,
    role,
    kind: "text",
    status: "completed",
    ordinal: 1,
    version: 1,
    textBody: { text },
  } as unknown as Parameters<typeof deriveTimelineMinimapStructure>[0][number];
}

function bruteForceScan(input: {
  readonly rects: readonly { top: number; bottom: number; height: number }[];
  readonly msgIndices: readonly (number | undefined)[];
  readonly visibleTop: number;
  readonly visibleBottom: number;
  readonly currentTop: number;
}) {
  let visibleStart: number | null = null;
  let visibleEnd: number | null = null;
  let currentStart: number | null = null;
  let currentEnd: number | null = null;
  for (let i = 0; i < input.rects.length; i += 1) {
    const msgIdx = input.msgIndices[i];
    if (msgIdx === undefined) continue;
    const rect = input.rects[i]!;
    if (rect.height <= 0) continue;
    if (rect.bottom > input.visibleTop + 2 && rect.top < input.visibleBottom - 2) {
      visibleStart = visibleStart === null ? msgIdx : Math.min(visibleStart, msgIdx);
      visibleEnd = visibleEnd === null ? msgIdx : Math.max(visibleEnd, msgIdx);
    }
    if (rect.bottom > input.currentTop && rect.top < input.visibleBottom - 2) {
      currentStart = currentStart === null ? msgIdx : Math.min(currentStart, msgIdx);
      currentEnd = currentEnd === null ? msgIdx : Math.max(currentEnd, msgIdx);
    }
  }
  return { visibleStart, visibleEnd, currentStart, currentEnd };
}

describe("timelineMinimapRange structure stabilization", () => {

});

describe("scanVisibleTranscriptRowRange", () => {
  const ROW_COUNT = 80;
  const ROW_HEIGHT = 120;
  const VIEWPORT_HEIGHT = 600;

  function buildRows(scrollTop: number, opts?: { zeroHeightIndices?: Set<number>; unmappedIndices?: Set<number> }) {
    const rects: { top: number; bottom: number; height: number }[] = [];
    const msgIndices: (number | undefined)[] = [];
    let y = -scrollTop;
    for (let i = 0; i < ROW_COUNT; i += 1) {
      if (opts?.zeroHeightIndices?.has(i)) {
        // Simulate display:none row returning { top: 0, bottom: 0, height: 0 }.
        rects.push({ top: 0, bottom: 0, height: 0 });
      } else {
        rects.push({ top: y, bottom: y + ROW_HEIGHT, height: ROW_HEIGHT });
        y += ROW_HEIGHT;
      }
      msgIndices.push(opts?.unmappedIndices?.has(i) ? undefined : i * 2);
    }
    return { rects, msgIndices };
  }

  it("tail early-exit matches linear scan and reads <= 8 rows on an 80-row transcript at bottom", () => {
    const scrollTop = ROW_COUNT * ROW_HEIGHT - VIEWPORT_HEIGHT;
    const { rects, msgIndices } = buildRows(scrollTop);
    const visibleTop = 0;
    const visibleBottom = VIEWPORT_HEIGHT;
    const currentTop = visibleTop + 25;

    let readCount = 0;
    const actual = scanVisibleTranscriptRowRange({
      rowCount: ROW_COUNT,
      getMsgIndex: (i) => msgIndices[i],
      getRect: (i) => {
        readCount += 1;
        return rects[i]!;
      },
      visibleTop,
      visibleBottom,
      currentTop,
      preferTail: true,
    });
    const expected = bruteForceScan({ rects, msgIndices, visibleTop, visibleBottom, currentTop });

    assert.deepEqual(actual, expected);
    assert.ok(readCount <= 8, `expected <= 8 getRect calls at bottom, got ${readCount}`);
  });

  it("start early-exit matches linear scan and reads <= 8 rows at top", () => {
    const { rects, msgIndices } = buildRows(0);
    const visibleTop = 0;
    const visibleBottom = VIEWPORT_HEIGHT;
    const currentTop = visibleTop + 25;

    let readCount = 0;
    const actual = scanVisibleTranscriptRowRange({
      rowCount: ROW_COUNT,
      getMsgIndex: (i) => msgIndices[i],
      getRect: (i) => {
        readCount += 1;
        return rects[i]!;
      },
      visibleTop,
      visibleBottom,
      currentTop,
      preferStart: true,
    });
    const expected = bruteForceScan({ rects, msgIndices, visibleTop, visibleBottom, currentTop });

    assert.deepEqual(actual, expected);
    assert.ok(readCount <= 8, `expected <= 8 getRect calls at top, got ${readCount}`);
  });

  it("binary search matches linear scan at arbitrary scroll offsets with zero-height & unmapped rows and never reads any row twice", () => {
    const zeroHeightIndices = new Set([0, 17, 39, 40, 41, 79]);
    const unmappedIndices = new Set([10, 38, 42]);

    for (const scrollTop of [0, 350, 2_400, 4_550, 6_800, 8_200]) {
      const { rects, msgIndices } = buildRows(scrollTop, { zeroHeightIndices, unmappedIndices });
      const visibleTop = 100;
      const visibleBottom = 100 + VIEWPORT_HEIGHT;
      const currentTop = visibleTop + 25;

      const readsPerIndex = new Map<number, number>();
      let totalReads = 0;
      const actual = scanVisibleTranscriptRowRange({
        rowCount: ROW_COUNT,
        getMsgIndex: (i) => msgIndices[i],
        getRect: (i) => {
          totalReads += 1;
          readsPerIndex.set(i, (readsPerIndex.get(i) ?? 0) + 1);
          return rects[i]!;
        },
        visibleTop,
        visibleBottom,
        currentTop,
      });
      const expected = bruteForceScan({ rects, msgIndices, visibleTop, visibleBottom, currentTop });

      assert.deepEqual(actual, expected, `mismatch at scrollTop=${scrollTop}`);
      for (const [idx, count] of readsPerIndex) {
        assert.equal(count, 1, `row ${idx} was measured ${count} times at scrollTop=${scrollTop}`);
      }
      assert.ok(
        totalReads <= 20,
        `expected <= 20 binary-search getRect calls at scrollTop=${scrollTop}, got ${totalReads}`,
      );
    }
  });

  it("forceFullScan matches linear scan when FLIP insert transforms temporarily make row rects non-monotonic", () => {
    const visibleTop = 0;
    const visibleBottom = 600;
    const currentTop = 25;
    // Simulate a mid-thread FLIP insert where row 5 is translated above the viewport
    // while row 4 (earlier in DOM) is still visually inside the viewport, making
    // bottom coordinates non-monotonic across DOM indices.
    const rects = [
      { top: -500, bottom: -380, height: 120 },
      { top: -380, bottom: -260, height: 120 },
      { top: -260, bottom: -140, height: 120 },
      { top: -140, bottom: -20, height: 120 },
      { top: 40, bottom: 160, height: 120 }, // visible earlier row
      { top: -180, bottom: -60, height: 120 }, // FLIP-translated newly inserted row above viewport
      { top: 200, bottom: 320, height: 120 },
      { top: 320, bottom: 440, height: 120 },
      { top: 440, bottom: 560, height: 120 },
    ];
    const msgIndices = rects.map((_, idx) => idx * 2);

    const expected = bruteForceScan({ rects, msgIndices, visibleTop, visibleBottom, currentTop });
    const actualTail = scanVisibleTranscriptRowRange({
      rowCount: rects.length,
      getMsgIndex: (i) => msgIndices[i],
      getRect: (i) => rects[i]!,
      visibleTop,
      visibleBottom,
      currentTop,
      preferTail: true,
      forceFullScan: true,
    });
    const actualMid = scanVisibleTranscriptRowRange({
      rowCount: rects.length,
      getMsgIndex: (i) => msgIndices[i],
      getRect: (i) => rects[i]!,
      visibleTop,
      visibleBottom,
      currentTop,
      forceFullScan: true,
    });

    assert.deepEqual(actualTail, expected);
    assert.deepEqual(actualMid, expected);
    assert.equal(actualTail.visibleStart, 8);
    assert.equal(actualTail.visibleEnd, 16);
  });
});

describe("classifyMinimapMutationRecords", () => {
  const makeEl = (opts: {
    closestMatch?: boolean;
    attrs?: string[];
    containsRowOrRoot?: boolean;
  }) => ({
    closest: () => (opts.closestMatch ? {} : null),
    hasAttribute: (name: string) => Boolean(opts.attrs?.includes(name)),
    querySelector: () => (opts.containsRowOrRoot ? {} : null),
  });

});
