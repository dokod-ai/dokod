import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isProgrammaticRevealActive } from "./revealScrollMotion.ts";

const FAILURE_STUB_URL =
  "data:text/javascript,export function runFailureMessage() { return ''; }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "@dokod/ui-system/motion") {
      return { url: "data:text/javascript,export const prefersReducedMotion = () => true", shortCircuit: true };
    }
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

const { THREAD_READ_ORDINAL_STORAGE_KEY_PREFIX, createThreadReadHighWaterStore } = await import("./threadReadPosition.ts");
const {
  UNREAD_DIVIDER_FADE_MS,
  UNREAD_DIVIDER_HOLD_MS,
  UNREAD_JUMP_TOP_OFFSET_PX,
  UNREAD_SHIMMER_DWELL_MS,
  UNREAD_SHIMMER_STAGGER_MS,
  collectLoadedUnreadIdsAboveViewport,
  computeEffectiveViewportRect,
  computeMinVisibleHeightForUnread,
  computeRevealScrollDeltaInViewport,
  createThreadUnreadAssistantReplyTracker,
  createUnreadDigestPublishKey,
  createUnreadReplyViewportController,
  hasOwnUserMessageAfter,
  isDocumentWindowFocused,
  isElementOrAncestorInert,
  isEligibleUnreadAssistantReply,
  isOwnUserTranscriptMessage,
  isRectQualifiedInViewport,
  isTargetComfortablyVisibleInViewport,
  isUnreadMessageAboveViewport,
  isUnreadMessageBelowViewport,
  isUnreadReplyEntryQualified,
  isUserAttentive,
  mayHaveEarlierUnreadReply,
  resolveFirstUnreadReplyId,
  collectUnreadIdsBelowViewport,
  selectThreadScopedUnreadDigest,
  selectUnreadReplyReadTargetNode,
  selectUnreadReplyTargetNode,
  shouldCommitRevealedLanding,
  shouldDismissUnreadDivider,
} = await import("./unreadAssistantReplyState.ts");

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem(key: string) {
        return map.get(key) ?? null;
      },
      setItem(key: string, value: string) {
        map.set(key, value);
      },
      removeItem(key: string) {
        map.delete(key);
      },
    },
  };
}

function makeMessage(
  overrides: Partial<{
    id: string;
    threadId: string;
    runId: string;
    role: string;
    kind: string;
    ordinal: number | string;
    text: string;
    child: boolean;
    commentary: boolean;
    bodyTruncated: boolean;
    occurredAtUnixMs: number | string;
    createdAtUnixMs: number | string;
    notice: Record<string, unknown>;
    semantics: {
      memorySync?: boolean;
      userVisibleAssistantResponse?: boolean;
    };
  }> = {},
) {
  const id = overrides.id ?? "msg-1";
  const text = overrides.text ?? "Assistant reply body";
  return {
    id,
    threadId: overrides.threadId ?? "sess-1",
    runId: overrides.runId ?? "run-1",
    role: overrides.role ?? "assistant",
    kind: overrides.kind ?? "text",
    status: "completed",
    ordinal: overrides.ordinal ?? 1,
    version: "1",
    ...(text !== undefined ? { textBody: { text } } : {}),
    ...(overrides.child !== undefined ? { child: overrides.child } : {}),
    ...(overrides.commentary
      ? {
          agentItem: { item: { assistantText: { text, phase: "ASSISTANT_PHASE_COMMENTARY" } } },
        }
      : {}),
    ...(overrides.bodyTruncated !== undefined
      ? { bodyTruncated: overrides.bodyTruncated }
      : {}),
    ...(overrides.occurredAtUnixMs !== undefined
      ? { occurredAtUnixMs: overrides.occurredAtUnixMs }
      : {}),
    ...(overrides.createdAtUnixMs !== undefined
      ? { createdAtUnixMs: overrides.createdAtUnixMs }
      : {}),
    ...(overrides.notice !== undefined ? { notice: overrides.notice } : {}),
    ...(overrides.semantics !== undefined ? { semantics: overrides.semantics } : {}),
  } as never;
}

describe("createThreadReadHighWaterStore", () => {
  it("isolates persisted lastReadOrdinal per account and ignores signed-out state", () => {
    const { map, storage } = createMemoryStorage();
    let currentAccount = "";
    const store = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => currentAccount,
      now: () => 1_000,
    });

    // Signed-out account never persists or reads stored ordinals.
    store.advance("sess-1", 10);
    assert.equal(store.read("sess-1"), null);
    assert.equal(map.size, 0);

    // Account A writes under its own scoped key.
    currentAccount = "acct-a";
    assert.equal(store.advance("sess-1", 12), 12);
    assert.equal(store.read("sess-1"), 12);
    assert.ok(map.has(`${THREAD_READ_ORDINAL_STORAGE_KEY_PREFIX}:acct-a`));

    // Account B sees clean state for the same session ID.
    currentAccount = "acct-b";
    assert.equal(store.read("sess-1"), null);
    assert.equal(store.advance("sess-1", 4), 4);
    assert.equal(store.read("sess-1"), 4);

    // Switching back to Account A rehydrates Account A's value.
    currentAccount = "acct-a";
    assert.equal(store.read("sess-1"), 12);
  });

  it("advances monotonically, preserves seedIfMissing, and respects TTL / LRU", () => {
    const { storage } = createMemoryStorage();
    let nowMs = 10_000;
    const store = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      maxEntries: 2,
      ttlMs: 5_000,
      now: () => nowMs,
    });

    assert.equal(store.seedIfMissing("s1", 8), 8);
    // seedIfMissing must not overwrite an existing entry.
    assert.equal(store.seedIfMissing("s1", 20), 8);
    // advance must not regress.
    assert.equal(store.advance("s1", 5), 8);
    assert.equal(store.advance("s1", 15), 15);

    nowMs = 11_000;
    store.advance("s2", 3);
    nowMs = 12_000;
    store.advance("s3", 7);
    // maxEntries = 2 evicts oldest ("s1").
    assert.equal(store.read("s1"), null);
    assert.equal(store.read("s2"), 3);
    assert.equal(store.read("s3"), 7);

    // Entries expire past TTL.
    nowMs = 20_000;
    assert.equal(store.read("s2"), null);
    assert.equal(store.read("s3"), null);
  });
});

describe("the read position shared between devices", () => {
  const replies = [
    makeMessage({ id: "u1", role: "user", ordinal: 1, text: "hi" }),
    makeMessage({ id: "a2", ordinal: 2 }),
    makeMessage({ id: "a3", ordinal: 3 }),
    makeMessage({ id: "a4", ordinal: 4 }),
  ];
  const device = () => createThreadReadHighWaterStore({
    storage: createMemoryStorage().storage, getAccountId: () => "acct-1",
  });
  const open = (store: ReturnType<typeof device>) => createThreadUnreadAssistantReplyTracker({
    threadId: "sess-1", highWaterStore: store,
  }).sync({ messages: replies, baselineReady: true, isActivelyFollowing: false }).unreadIds;

  it("opens at the same unread replies on a device that never opened the conversation", () => {
    const store = device();
    store.mergeServerOrdinal("sess-1", "2");
    assert.deepEqual([...open(store)], ["a3", "a4"]);
  });

  it("catches up with what was read elsewhere", () => {
    const store = device();
    store.advance("sess-1", 1);
    store.updateUnreadReplies?.("sess-1", [["a2", 2], ["a3", 3], ["a4", 4]]);
    store.mergeServerOrdinal("sess-1", "3");
    assert.deepEqual([...open(store)], ["a4"]);
  });

  it("keeps what this device read when the server is behind or has nothing", () => {
    for (const server of ["2", undefined]) {
      const store = device();
      store.advance("sess-1", 3);
      store.mergeServerOrdinal("sess-1", server);
      assert.deepEqual([...open(store)], ["a4"]);
    }
  });

  it("announces each move and each server position, and nothing after release", () => {
    const store = device();
    const seen: unknown[] = [];
    const release = store.subscribeReadPosition((...move) => seen.push(move));
    store.advance("sess-1", 2);
    store.advance("sess-1", 2);
    store.mergeServerOrdinal("sess-1", undefined);
    store.mergeServerOrdinal("sess-1", "1");
    release();
    store.advance("sess-1", 3);
    assert.deepEqual(seen, [["sess-1", 2, undefined], ["sess-1", 2, undefined], ["sess-1", 2, 1]]);
  });

  it("opens everything as unread where another device saw the conversation before its first reply", () => {
    const first = device();
    const seen: unknown[] = [];
    first.subscribeReadPosition((...move) => seen.push(move));
    createThreadUnreadAssistantReplyTracker({ threadId: "sess-1", highWaterStore: first })
      .sync({ messages: replies.slice(0, 1), baselineReady: true, isActivelyFollowing: false });
    assert.deepEqual(seen, [["sess-1", 0, undefined]]);
    const second = device();
    second.mergeServerOrdinal("sess-1", "0");
    assert.deepEqual([...open(second)], ["a2", "a3", "a4"]);
  });

  it("keeps the starting point of a first visit to itself until the owner reads further", () => {
    const { storage } = createMemoryStorage();
    const visit = () => createThreadReadHighWaterStore({ storage, getAccountId: () => "acct-1" });
    const seen: unknown[] = [];
    const first = visit();
    first.subscribeReadPosition((...move) => seen.push(move));
    assert.deepEqual([...open(first)], []);
    first.mergeServerOrdinal("sess-1", undefined);
    first.mergeServerOrdinal("sess-1", "2");
    first.updateUnreadReplies?.("sess-1", [["a6", 6]]);
    first.syncReadOrdinalsAbove?.("sess-1", [7], 4);
    // Still a guess after a reload.
    const again = visit();
    again.subscribeReadPosition((...move) => seen.push(move));
    again.mergeServerOrdinal("sess-1", undefined);
    assert.equal(again.read("sess-1"), 4);
    assert.deepEqual(seen, []);
    again.advance("sess-1", 5);
    assert.deepEqual(seen, [["sess-1", 5, undefined]]);
  });

  it("does not take a reply read out of order for everything before it", () => {
    const store = device();
    const seen: unknown[] = [];
    store.subscribeReadPosition((...move) => seen.push(move));
    store.syncReadOrdinalsAbove?.("sess-1", [9]);
    store.mergeServerOrdinal("sess-1", undefined);
    assert.deepEqual(seen, []);
  });

  it("replaces a first visit's starting point with a position further on", () => {
    const store = device();
    open(store);
    const seen: unknown[] = [];
    store.subscribeReadPosition((...move) => seen.push(move));
    store.mergeServerOrdinal("sess-1", "6");
    assert.equal(store.read("sess-1"), 6);
    assert.deepEqual(seen.at(-1), ["sess-1", 6, 6]);
  });
});

describe("createThreadUnreadAssistantReplyTracker", () => {
  it("seeds baseline without marking historical replies unread on first visit", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-1",
      highWaterStore,
    });

    // While still loading, baseline does not settle.
    const loadingResult = tracker.sync({
      messages: [makeMessage({ id: "a1", ordinal: 2 })],
      baselineReady: false,
      isActivelyFollowing: false,
    });
    assert.equal(loadingResult.unreadIds.size, 0);

    // First ready snapshot seeds high-water mark and stays quiet.
    const readyResult = tracker.sync({
      messages: [
        makeMessage({ id: "u1", role: "user", ordinal: 1, text: "hi" }),
        makeMessage({ id: "a1", ordinal: 2 }),
        makeMessage({ id: "a2", ordinal: 4 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.equal(readyResult.unreadIds.size, 0);
    assert.equal(tracker.getLastReadOrdinal(), 4);
    assert.equal(highWaterStore.read("sess-1"), 4);
  });

  it("does not enqueue while actively following, and enqueues only while away or detached", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-1",
      highWaterStore,
    });

    const baseMessages = [
      makeMessage({ id: "u1", role: "user", ordinal: 1, text: "prompt" }),
      makeMessage({ id: "a1", ordinal: 2 }),
    ];
    tracker.sync({
      messages: baseMessages,
      baselineReady: true,
      isActivelyFollowing: true,
    });
    assert.equal(tracker.getLastReadOrdinal(), 2);

    // Live reply while actively following: read immediately, zero unread.
    const afterLive = [
      ...baseMessages,
      makeMessage({ id: "a2", ordinal: 3 }),
    ];
    tracker.sync({
      messages: afterLive,
      baselineReady: true,
      isActivelyFollowing: true,
    });
    assert.equal(tracker.getUnreadIds().size, 0);
    assert.equal(tracker.getLastReadOrdinal(), 3);

    // Reply arriving while detached / hidden tab: enqueued as unread, high-water stays at 3.
    const afterAway = [
      ...afterLive,
      makeMessage({ id: "a3", ordinal: 4 }),
      makeMessage({ id: "a4", ordinal: 5 }),
    ];
    tracker.sync({
      messages: afterAway,
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a3", "a4"]);
    assert.equal(tracker.getLastReadOrdinal(), 3);

    // Transitioning back to following does not wipe unread queue until acknowledged.
    tracker.sync({
      messages: afterAway,
      baselineReady: true,
      isActivelyFollowing: true,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a3", "a4"]);

    // Acknowledging each reply advances high-water mark once and deduplicates repeats.
    assert.equal(tracker.markRead("a3"), true);
    assert.equal(tracker.markRead("a3"), false);
    assert.deepEqual([...tracker.getUnreadIds()], ["a4"]);
    assert.equal(tracker.getLastReadOrdinal(), 4);
    assert.equal(highWaterStore.read("sess-1"), 4);

    assert.equal(tracker.markRead("a4"), true);
    assert.equal(tracker.markRead("a4"), false);
    assert.equal(tracker.getUnreadIds().size, 0);
    assert.equal(tracker.getLastReadOrdinal(), 5);
    assert.equal(highWaterStore.read("sess-1"), 5);

    // Re-syncing streaming/edited updates for consumed IDs never re-enqueues them.
    tracker.sync({
      messages: [
        ...afterLive,
        makeMessage({ id: "a3", ordinal: 4, text: "updated" }),
        makeMessage({ id: "a4", ordinal: 5, text: "updated" }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.equal(tracker.getUnreadIds().size, 0);
  });

  it("enqueues replies above stored high-water mark when returning to a session", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    highWaterStore.advance("sess-return", 6);

    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-return",
      highWaterStore,
    });

    tracker.sync({
      messages: [
        makeMessage({ id: "a-old", threadId: "sess-return", ordinal: 6 }),
        makeMessage({ id: "u-new", threadId: "sess-return", role: "user", ordinal: 7, text: "q" }),
        makeMessage({ id: "a-new-1", threadId: "sess-return", ordinal: 8 }),
        makeMessage({ id: "a-new-2", threadId: "sess-return", ordinal: 9 }),
      ],
      baselineReady: true,
      isActivelyFollowing: true,
    });

    assert.deepEqual([...tracker.getUnreadIds()], ["a-new-1", "a-new-2"]);
    assert.equal(tracker.getLastReadOrdinal(), 6);
  });

  it("ignores older paginated history, non-text/system/commentary rows, and prunes settled commentary", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-1",
      highWaterStore,
    });

    const initial = [makeMessage({ id: "a10", ordinal: 10 })];
    tracker.sync({
      messages: initial,
      baselineReady: true,
      isActivelyFollowing: true,
    });

    // Prepend older history + non-eligible messages while detached.
    const withNoise = [
      makeMessage({ id: "a-older", ordinal: 5 }),
      ...initial,
      makeMessage({ id: "tool-11", kind: "tool_call", ordinal: 11 }),
      makeMessage({ id: "reason-12", kind: "reasoning", ordinal: 12 }),
      makeMessage({ id: "notice-13", ordinal: 13, notice: { text: "sys" } }),
      makeMessage({ id: "child-14", ordinal: 14, child: true }),
      makeMessage({ id: "other-sess-16", threadId: "sess-other", ordinal: 16 }),
      makeMessage({ id: "blank-17", ordinal: 17, text: "   " }),
      makeMessage({
        id: "mem-18",
        ordinal: 18,
        semantics: { memorySync: true },
      }),
      makeMessage({
        id: "hidden-19",
        ordinal: 19,
        semantics: { userVisibleAssistantResponse: false },
      }),
      makeMessage({ id: "interim-20", ordinal: 20, text: "Checking..." }),
    ];

    tracker.sync({
      messages: withNoise,
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["interim-20"]);

    // Once the tool starts and settles interim-20 as commentary, prune it.
    tracker.sync({
      messages: [
        ...initial,
        makeMessage({
          id: "interim-20",
          ordinal: 20,
          text: "Checking...",
          commentary: true,
          semantics: { userVisibleAssistantResponse: false },
        }),
        makeMessage({ id: "final-21", ordinal: 21, text: "All done." }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["final-21"]);
  });

  it("caps shimmer capacity to maxUnreadIds without evicting earliest unreads or falsely advancing read watermark", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-cap",
      highWaterStore,
      maxUnreadIds: 2,
    });

    tracker.sync({
      messages: [makeMessage({ id: "a1", threadId: "sess-cap", ordinal: 1 })],
      baselineReady: true,
      isActivelyFollowing: true,
    });

    tracker.sync({
      messages: [
        makeMessage({ id: "a1", threadId: "sess-cap", ordinal: 1 }),
        makeMessage({ id: "a2", threadId: "sess-cap", ordinal: 2 }),
        makeMessage({ id: "a3", threadId: "sess-cap", ordinal: 3 }),
        makeMessage({ id: "a4", threadId: "sess-cap", ordinal: 4 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    // All unread replies remain tracked in chronological order, while shimmer capacity is capped to newest 2.
    assert.deepEqual([...tracker.getUnreadIds()], ["a2", "a3", "a4"]);
    assert.deepEqual([...tracker.getShimmerUnreadIds()], ["a3", "a4"]);
    assert.equal(tracker.isShimmerEligible("a2"), false);
    assert.equal(tracker.isShimmerEligible("a3"), true);
    // Earliest unread a2 is NEVER falsely marked as read.
    assert.equal(tracker.getLastReadOrdinal(), 1);
  });

  it("persists only the contiguous read high-water mark when newer replies are read first or arrive live", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-contig",
      highWaterStore,
    });

    const base = [makeMessage({ id: "a10", threadId: "sess-contig", ordinal: 10 })];
    tracker.sync({
      messages: base,
      baselineReady: true,
      isActivelyFollowing: true,
    });
    assert.equal(tracker.getLastReadOrdinal(), 10);

    // Away replies a11, a12, a13 arrive.
    const withThree = [
      ...base,
      makeMessage({ id: "a11", threadId: "sess-contig", ordinal: 11 }),
      makeMessage({ id: "a12", threadId: "sess-contig", ordinal: 12 }),
      makeMessage({ id: "a13", threadId: "sess-contig", ordinal: 13 }),
    ];
    tracker.sync({
      messages: withThree,
      baselineReady: true,
      isActivelyFollowing: false,
    });

    // Reading a13 first must NOT persist 13 while a11 and a12 are still unread.
    assert.equal(tracker.markRead("a13"), true);
    assert.equal(tracker.getLastReadOrdinal(), 10);
    assert.equal(highWaterStore.read("sess-contig"), 10);

    // Returning to active following and receiving live a14 must STILL not skip a11/a12.
    tracker.sync({
      messages: [
        ...withThree,
        makeMessage({ id: "a14", threadId: "sess-contig", ordinal: 14 }),
      ],
      baselineReady: true,
      isActivelyFollowing: true,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a11", "a12"]);
    assert.equal(tracker.getLastReadOrdinal(), 10);
    assert.equal(highWaterStore.read("sess-contig"), 10);

    // Simulating switching away and returning still preserves a11 and a12,
    // without re-reminding already-read a13.
    const reentered = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-contig",
      highWaterStore,
    });
    reentered.sync({
      messages: withThree,
      baselineReady: true,
      isActivelyFollowing: true,
    });
    assert.equal(reentered.isUnread("a11"), true);
    assert.equal(reentered.isUnread("a12"), true);
    assert.equal(reentered.isUnread("a13"), false);

    // Reading a11 advances contiguous boundary only to 11 (blocked by a12).
    assert.equal(tracker.markRead("a11"), true);
    assert.equal(tracker.getLastReadOrdinal(), 11);
    assert.equal(highWaterStore.read("sess-contig"), 11);

    // Reading a12 unblocks everything through 14.
    assert.equal(tracker.markRead("a12"), true);
    assert.equal(tracker.getUnreadIds().size, 0);
    assert.equal(tracker.getLastReadOrdinal(), 14);
    assert.equal(highWaterStore.read("sess-contig"), 14);
  });

  it("preserves queued unread replies across historyFocus locate and returnToLatest", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-focus",
      highWaterStore,
    });

    const latestBase = [
      makeMessage({ id: "a49", threadId: "sess-focus", ordinal: 49 }),
    ];
    tracker.sync({
      messages: latestBase,
      baselineReady: true,
      isActivelyFollowing: true,
    });

    const withUnread = [
      ...latestBase,
      makeMessage({ id: "a50", threadId: "sess-focus", ordinal: 50 }),
      makeMessage({ id: "a51", threadId: "sess-focus", ordinal: 51 }),
    ];
    tracker.sync({
      messages: withUnread,
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a50", "a51"]);

    // Locating an older message temporarily replaces the projection with an earlier slice.
    tracker.sync({
      messages: [
        makeMessage({ id: "a1", threadId: "sess-focus", ordinal: 1 }),
        makeMessage({ id: "a2", threadId: "sess-focus", ordinal: 2 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
      historyFocused: true,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a50", "a51"]);

    // Returning to latest preserves a50/a51 and enqueues a52 that arrived while focused.
    tracker.sync({
      messages: [
        ...withUnread,
        makeMessage({
          id: "a52",
          threadId: "sess-focus",
          ordinal: 52,
          occurredAtUnixMs: 4_500,
        }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
      historyFocused: false,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a50", "a51", "a52"]);
  });

  it("enqueues a streaming reply whose first visible token arrives after a higher-ordinal tool row", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-stream-order",
      highWaterStore,
    });

    const base = [
      makeMessage({ id: "u1", threadId: "sess-stream-order", role: "user", ordinal: 1, text: "go" }),
      makeMessage({ id: "a10", threadId: "sess-stream-order", ordinal: 10 }),
    ];
    tracker.sync({
      messages: base,
      baselineReady: true,
      isActivelyFollowing: true,
    });

    // Tool call 12 arrives while following (and blank placeholder 11 is filtered out or empty).
    const withTool = [
      ...base,
      makeMessage({ id: "a11", threadId: "sess-stream-order", ordinal: 11, text: "   " }),
      makeMessage({ id: "tool-12", threadId: "sess-stream-order", kind: "tool_call", ordinal: 12 }),
    ];
    tracker.sync({
      messages: withTool,
      baselineReady: true,
      isActivelyFollowing: true,
    });
    assert.equal(tracker.getLastReadOrdinal(), 10);

    // User switches away and reply 11 emits its first visible text keeping ordinal 11.
    tracker.sync({
      messages: [
        ...base,
        makeMessage({ id: "a11", threadId: "sess-stream-order", ordinal: 11, text: "Here is the answer." }),
        makeMessage({ id: "tool-12", threadId: "sess-stream-order", kind: "tool_call", ordinal: 12 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a11"]);
  });

});

describe("shared unread replies", () => {
  const page = { baselineReady: true, isActivelyFollowing: false };
  const reply = (id: string, ordinal: number) => makeMessage({ id, ordinal, threadId: "t" });
  function shared() {
    const highWaterStore = createThreadReadHighWaterStore({ storage: null, getAccountId: () => "account" });
    highWaterStore.seedIfMissing("t", 1);
    const tracker = createThreadUnreadAssistantReplyTracker({ threadId: "t", highWaterStore });
    return { tracker, highWaterStore };
  }

  it("excludes silent dispatch receipt runs and retracts only that ID without consuming earlier replies", () => {
    const { tracker, highWaterStore } = shared();
    const earlier = makeMessage({ id: "earlier", runId: "run-earlier", ordinal: 2, threadId: "t" });
    const dispatch = makeMessage({ id: "dispatch", runId: "run-dispatch", ordinal: 3, threadId: "t", text: "On it." });
    // Before replies() settles dispatchReceiptRunIds, both may appear unread.
    tracker.sync({ ...page, messages: [earlier, dispatch] });
    assert.deepEqual(tracker.getDigest().unreadIds, ["earlier", "dispatch"]);
    // Once run-dispatch is confirmed as a dispatch receipt, only that ID is retracted
    // without advancing lastReadOrdinal or consuming earlier unreads.
    tracker.sync({ ...page, messages: [earlier, dispatch], silentRunIds: new Set(["run-dispatch"]) });
    assert.deepEqual(tracker.getDigest().unreadIds, ["earlier"]);
    assert.deepEqual(highWaterStore.readUnreadReplies?.("t"), [["earlier", 2]]);
    assert.equal(highWaterStore.read("t"), 1);
  });

  it("prunes hidden raw page edges and settled commentary on first sync, preserving both off-page sides", () => {
    const { tracker, highWaterStore } = shared();
    highWaterStore.updateUnreadReplies?.("t", [["older", 2], ["folded", 3], ["done", 5], ["later", 6]]);
    const visible = reply("answer", 4);
    tracker.sync({
      ...page, hasMoreOlder: true, messages: [visible],
      rawMessages: [reply("folded", 3), visible, reply("done", 5)],
    });
    assert.deepEqual(tracker.getDigest().unreadIds, ["older", "answer", "later"]);
    assert.deepEqual(new Map(highWaterStore.readUnreadReplies?.("t")), new Map([["older", 2], ["answer", 4], ["later", 6]]));
    tracker.sync({ ...page, messages: [], rawMessages: [reply("older", 2)], historyFocused: true });
    assert.deepEqual(tracker.getDigest().unreadIds, ["answer", "later"]);
    tracker.sync({ ...page, messages: [], rawMessages: [visible] });
    assert.deepEqual(tracker.getDigest().unreadIds, ["later"]);
  });

  it("prunes an initially focused hidden target without consuming a gap in the live transcript", () => {
    const { tracker, highWaterStore } = shared();
    highWaterStore.updateUnreadReplies?.("t", [["hidden", 4], ["tail", 6]]);
    tracker.sync({ ...page, historyFocused: true, rawMessages: [reply("hidden", 4)], messages: [] });
    assert.deepEqual(tracker.getDigest().unreadIds, ["tail"]);
    assert.equal(highWaterStore.read("t"), 1);
    tracker.sync({ ...page, messages: [reply("earlier", 2), reply("tail", 6)] });
    assert.deepEqual(tracker.getDigest().unreadIds, ["earlier", "tail"]);
  });

  it("treats the first page after a hidden pane resumes as catch-up even before background polling finishes", () => {
    const { tracker } = shared();
    tracker.sync({ ...page, messages: [reply("base", 1)] });
    tracker.sync({ ...page, paneVisible: false, messages: [reply("base", 1)] });
    const messages = [reply("base", 1), reply("away", 2), reply("away2", 3)];
    tracker.sync({ ...page, isActivelyFollowing: true, messages });
    tracker.sync({ ...page, isActivelyFollowing: true, messages: [...messages, reply("live", 4)] });
    assert.deepEqual(tracker.getDigest().unreadIds, ["away", "away2"]);
  });

  it("does not fast-read earlier replies when filling a reconnect gap at live bottom", () => {
    const { tracker, highWaterStore } = shared();
    const live = { ...page, isActivelyFollowing: true };
    tracker.sync({ ...live, messages: [reply("base", 1)] });
    const tail = [reply("tail", 10), reply("latest", 11)];
    tracker.sync({ ...live, messages: tail, hasMoreOlder: true });
    tracker.sync({ ...live, messages: [reply("missed", 2), ...tail] });
    assert.deepEqual(tracker.getDigest().unreadIds, ["missed"]);
    assert.equal(highWaterStore.read("t"), 1);
  });

  it("honors a confirmed owner input on the first loaded page", () => {
    const { tracker, highWaterStore } = shared();
    highWaterStore.updateUnreadReplies?.("t", [["old", 2], ["new", 4]]);
    const own = makeMessage({ id: "sent", threadId: "t", role: "user", ordinal: 3 });
    tracker.sync({ ...page, messages: [reply("old", 2), own, reply("new", 4)] });
    assert.deepEqual(tracker.getDigest().unreadIds, ["new"]);
    assert.equal(highWaterStore.read("t"), 3);
  });

  it("keeps a hidden pane from writing stale replies or advancing shared read state", () => {
    const { tracker, highWaterStore } = shared();
    const messages = [reply("old", 2)];
    tracker.sync({ ...page, messages });
    highWaterStore.advance("t", 2);
    highWaterStore.updateUnreadReplies?.("t", [["new", 4]]);
    const changes: string[] = [];
    highWaterStore.subscribeUnreadReplies?.(id => changes.push(id));
    tracker.sync({ ...page, paneVisible: false, messages: [...messages, reply("stale", 3)] });
    assert.deepEqual(changes, []);
    assert.deepEqual(highWaterStore.readUnreadReplies?.("t"), [["new", 4]]);
    assert.equal(highWaterStore.read("t"), 2);
    tracker.sync({ ...page, messages });
    assert.deepEqual(tracker.getDigest().unreadIds, ["new"]);
  });

  it("removes acknowledged IDs even when the out-of-order history is capped", () => {
    const highWaterStore = createThreadReadHighWaterStore({
      storage: null, getAccountId: () => "account", maxOrdinalsAbove: 1,
    });
    highWaterStore.seedIfMissing("t", 1);
    const tracker = createThreadUnreadAssistantReplyTracker({ threadId: "t", highWaterStore });
    tracker.sync({ ...page, messages: [reply("first", 2), reply("second", 3), reply("third", 4)] });
    highWaterStore.updateUnreadReplies?.("t", [["late", 5]]);
    tracker.markManyRead(["second", "third"]);
    assert.deepEqual(highWaterStore.readUnreadReplies?.("t"), [["first", 2], ["late", 5]]);
  });

  it("preserves a concurrent background arrival when a local send clears through its anchor", () => {
    const { tracker, highWaterStore } = shared();
    tracker.sync({ ...page, messages: [reply("old", 2)] });
    highWaterStore.updateUnreadReplies?.("t", [["new", 4]]);
    tracker.markAllRead(3);
    assert.deepEqual(highWaterStore.readUnreadReplies?.("t"), [["new", 4]]);
  });

  it("reads live following replies immediately while keeping imported catch-up replies", () => {
    const { tracker, highWaterStore } = shared();
    tracker.sync({ ...page, messages: [] });
    highWaterStore.updateUnreadReplies?.("t", [["away", 2]]);
    tracker.sync({ ...page, isActivelyFollowing: true, messages: [reply("away", 2), reply("live", 3)] });
    assert.deepEqual(tracker.getDigest().unreadIds, ["away"]);
    assert.deepEqual(highWaterStore.readState?.("t")?.readOrdinalsAbove, [3]);
  });

  it("publishes no transient unread while following at live bottom and protects arrivals during blur", async () => {
    const { JSDOM } = await import("jsdom");
    const { act, createElement } = await import("react");
    const { window } = new JSDOM("<main></main>", { pretendToBeVisual: true });
    const previous = Object.getOwnPropertyDescriptors(globalThis);
    const observed = new Set<Element>();
    class ResizeObserver {
      observe(element: Element) { observed.add(element); }
      disconnect() { observed.clear(); }
    }
    const globals = { window, document: window.document, ResizeObserver, IS_REACT_ACT_ENVIRONMENT: true };
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, value });
    }
    let focused = true;
    window.document.hasFocus = () => focused;
    try {
      const { createRoot } = await import("react-dom/client");
      const { useUnreadAssistantReplyShimmer } = await import("./useUnreadAssistantReplyShimmer.ts");
      const viewport = window.document.createElement("div");
      viewport.className = "chat-viewport";
      const dock = window.document.createElement("div");
      dock.className = "chat-dock";
      const listRef = { current: window.document.createElement("div") };
      viewport.append(listRef.current);
      window.document.body.append(viewport, dock);
      const root = createRoot(window.document.querySelector("main")!);
      const changes: Array<[number, number | undefined, boolean]> = [];
      function Probe({ count, bottom, baselineReady }: { count: number; bottom: boolean; baselineReady: boolean }) {
        const messages = Array.from({ length: count }, (_, i) => reply("reply" + i, i + 1));
        useUnreadAssistantReplyShimmer({
          enabled: true, threadId: "t", messages, rawMessages: messages, baselineReady,
          paneVisible: true, followEndMode: "following", isAtLiveBottom: bottom,
          listRef, rowIndexByMessageId: new Map(), windowStart: 0, windowEnd: count,
          onUnreadDigestChange: (digest, _, ready) => changes.push([digest.count, digest.belowUnreadIds?.length, ready]),
        });
        return null;
      }
      const render = (count: number, bottom = true, baselineReady = true) =>
        act(async () => root.render(createElement(Probe, { count, bottom, baselineReady })));
      try {
        await render(0, true, false);
        await render(0);
        await render(1);
        assert.deepEqual(changes, [[0, 0, false], [0, 0, true]]);
        focused = false;
        await render(2);
        focused = true;
        await render(2);
        assert.deepEqual(changes.at(-1), [1, 0, true]);
        await render(3, false);
        assert.deepEqual(changes.at(-1), [2, 0, true]);
        // Growing the streaming list must not trigger an unread viewport scan.
        assert.equal(observed.has(viewport), true);
        assert.equal(observed.has(dock), true);
        assert.equal(observed.has(listRef.current), false);
      } finally {
        await act(async () => root.unmount());
      }
    } finally {
      window.close();
      for (const key of Object.keys(globals)) {
        if (previous[key]) Object.defineProperty(globalThis, key, previous[key]!);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });

  it("does not clear owner unreads for a guest input", () => {
    const { tracker, highWaterStore } = shared();
    const messages = [reply("old", 2)];
    tracker.sync({ ...page, messages });
    const guest = Object.assign(makeMessage({ id: "guest", threadId: "t", role: "user", ordinal: 3 }),
      { input: { guestSender: { userId: "guest" } } });
    tracker.sync({ ...page, messages: [...messages, guest] });
    assert.equal(isOwnUserTranscriptMessage(guest, "t"), false);
    assert.deepEqual(tracker.getDigest().unreadIds, ["old"]);
    assert.equal(highWaterStore.read("t"), 1);
  });

  it("recovers an off-page unread across trackers and explicitly reads through the newest reply", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({ storage, getAccountId: () => "account" });
    highWaterStore.seedIfMissing("t", 2);
    highWaterStore.updateUnreadReplies?.("t", [["off-page", 3], ["visible", 5]]);
    highWaterStore.resetMemory();
    const tracker = createThreadUnreadAssistantReplyTracker({ threadId: "t", highWaterStore });
    tracker.sync({
      messages: [makeMessage({ id: "visible", threadId: "t", ordinal: 5 })],
      baselineReady: true,
      hasMoreOlder: true,
      isActivelyFollowing: true,
    });
    assert.deepEqual(tracker.getDigest().unreadIds, ["off-page", "visible"]);
    tracker.markAllRead();
    assert.equal(tracker.getDigest().count, 0);
    assert.equal(highWaterStore.read("t"), 5);
    highWaterStore.resetMemory();
    assert.deepEqual(highWaterStore.readUnreadReplies?.("t"), []);
  });

  it("clears only the replies through the local send position", () => {
    const highWaterStore = createThreadReadHighWaterStore({ storage: null, getAccountId: () => "account" });
    highWaterStore.seedIfMissing("t", 1);
    highWaterStore.updateUnreadReplies?.("t", [["old", 2], ["later", 4]]);
    const tracker = createThreadUnreadAssistantReplyTracker({ threadId: "t", highWaterStore });
    tracker.sync({ messages: [], baselineReady: true, isActivelyFollowing: false });
    tracker.sync({
      messages: [{ ...makeMessage({ id: "recovered", role: "user", threadId: "t", ordinal: 0 }), optimisticPrompt: true }],
      baselineReady: true, isActivelyFollowing: false, hasMoreOlder: true,
    });
    assert.deepEqual(tracker.getDigest().unreadIds, ["old", "later"]);
    tracker.markAllRead(3);
    assert.deepEqual(tracker.getDigest().unreadIds, ["later"]);
    assert.equal(highWaterStore.read("t"), 3);
  });

  it("clears older unread replies on a new own input and keeps a reply after that input", () => {
    const highWaterStore = createThreadReadHighWaterStore({ storage: null, getAccountId: () => "account" });
    highWaterStore.seedIfMissing("t", 1);
    highWaterStore.updateUnreadReplies?.("t", [["old", 2]]);
    const tracker = createThreadUnreadAssistantReplyTracker({ threadId: "t", highWaterStore });
    tracker.sync({ messages: [], baselineReady: true, isActivelyFollowing: false });
    tracker.sync({
      messages: [
        makeMessage({ id: "sent", threadId: "t", ordinal: 3, role: "user" }),
        makeMessage({ id: "new", threadId: "t", ordinal: 4 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.deepEqual(tracker.getDigest().unreadIds, ["new"]);
    assert.equal(highWaterStore.read("t"), 3);
  });
});

describe("isEligibleUnreadAssistantReply & isUnreadReplyEntryQualified", () => {
  it("accepts truncated assistant text replies even without local body text", () => {
    const truncated = makeMessage({
      id: "t1",
      ordinal: 9,
      text: "",
      bodyTruncated: true,
    });
    assert.equal(isEligibleUnreadAssistantReply(truncated, "sess-1"), true);
  });

  it("qualifies short replies at >=35% and tall replies at >=120px visible", () => {
    // Non-intersecting or zero-height
    assert.equal(
      isUnreadReplyEntryQualified({
        isIntersecting: false,
        intersectionRatio: 1,
        boundingClientRect: { height: 200 },
        intersectionRect: { height: 200 },
      }),
      false,
    );
    assert.equal(
      isUnreadReplyEntryQualified({
        isIntersecting: true,
        intersectionRatio: 0,
        boundingClientRect: { height: 0 },
        intersectionRect: { height: 0 },
      }),
      false,
    );

    // Short reply (100px): 34px (<35%) fails, 35px (>=35%) passes.
    assert.equal(
      isUnreadReplyEntryQualified({
        isIntersecting: true,
        intersectionRatio: 0.34,
        boundingClientRect: { height: 100 },
        intersectionRect: { height: 34 },
      }),
      false,
    );
    assert.equal(
      isUnreadReplyEntryQualified({
        isIntersecting: true,
        intersectionRatio: 0.35,
        boundingClientRect: { height: 100 },
        intersectionRect: { height: 35 },
      }),
      true,
    );

    // Tall reply (2000px): 100px fails, 120px passes even with ratio 0.06.
    assert.equal(
      isUnreadReplyEntryQualified({
        isIntersecting: true,
        intersectionRatio: 0.05,
        boundingClientRect: { height: 2000 },
        intersectionRect: { height: 100 },
      }),
      false,
    );
    assert.equal(
      isUnreadReplyEntryQualified({
        isIntersecting: true,
        intersectionRatio: 0.06,
        boundingClientRect: { height: 2000 },
        intersectionRect: { height: 120 },
      }),
      true,
    );
  });

  it("re-verifies exact 120px / 35% overlap via viewport bounding rects at dwell end", () => {
    const viewport = {
      top: 0,
      bottom: 800,
      left: 0,
      right: 600,
      width: 600,
      height: 800,
    };

    // 600px tall reply: 100px visible fails, 120px and 140px visible pass.
    assert.equal(
      isRectQualifiedInViewport(
        { top: 700, bottom: 1300, left: 0, right: 600, width: 600, height: 600 },
        viewport,
      ),
      false,
    );
    assert.equal(
      isRectQualifiedInViewport(
        { top: 680, bottom: 1280, left: 0, right: 600, width: 600, height: 600 },
        viewport,
      ),
      true,
    );
    assert.equal(
      isRectQualifiedInViewport(
        { top: 660, bottom: 1260, left: 0, right: 600, width: 600, height: 600 },
        viewport,
      ),
      true,
    );

    // 1000px tall reply: 130px visible passes, nudging back to 110px fails.
    assert.equal(
      isRectQualifiedInViewport(
        { top: 670, bottom: 1670, left: 0, right: 600, width: 600, height: 1000 },
        viewport,
      ),
      true,
    );
    assert.equal(
      isRectQualifiedInViewport(
        { top: 690, bottom: 1690, left: 0, right: 600, width: 600, height: 1000 },
        viewport,
      ),
      false,
    );

    // Detached/off-screen rect fails.
    assert.equal(
      isRectQualifiedInViewport(
        { top: 900, bottom: 1200, left: 0, right: 600, width: 600, height: 300 },
        viewport,
      ),
      false,
    );
  });

  it("preserves off-page unread replies above the current tail window and loads unread replies during upward pagination", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    highWaterStore.advance("sess-pages", 10);

    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-pages",
      highWaterStore,
    });

    // Initial tail page [20..22] settles with stored high-water = 10.
    tracker.sync({
      messages: [
        makeMessage({ id: "a20", threadId: "sess-pages", ordinal: 20 }),
        makeMessage({ id: "a21", threadId: "sess-pages", ordinal: 21 }),
        makeMessage({ id: "a22", threadId: "sess-pages", ordinal: 22 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a20", "a21", "a22"]);
    assert.equal(tracker.getLastReadOrdinal(), 10);

    // Bottom visible reply a22 shimmers first; watermark must stay at 10.
    assert.equal(tracker.markRead("a22"), true);
    assert.deepEqual([...tracker.getUnreadIds()], ["a20", "a21"]);
    assert.equal(tracker.getLastReadOrdinal(), 10);
    assert.equal(highWaterStore.read("sess-pages"), 10);

    // User scrolls up and paginates earlier messages [8, 10, 18, 19]:
    // <= 10 are older history (ignored), while 18 & 19 (> 10) are unread.
    tracker.sync({
      messages: [
        makeMessage({ id: "a8", threadId: "sess-pages", ordinal: 8 }),
        makeMessage({ id: "a10", threadId: "sess-pages", ordinal: 10 }),
        makeMessage({ id: "a18", threadId: "sess-pages", ordinal: 18 }),
        makeMessage({ id: "a19", threadId: "sess-pages", ordinal: 19 }),
        makeMessage({ id: "a20", threadId: "sess-pages", ordinal: 20 }),
        makeMessage({ id: "a21", threadId: "sess-pages", ordinal: 21 }),
        makeMessage({ id: "a22", threadId: "sess-pages", ordinal: 22 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a20", "a21", "a18", "a19"]);
    assert.equal(tracker.isUnread("a8"), false);
    assert.equal(tracker.isUnread("a10"), false);

    // Suppose a tail refresh temporarily shows only [21..23]; off-page unreads
    // a18, a19, a20 (< currentPageMinOrdinal 21) must NOT be pruned or skipped!
    tracker.sync({
      messages: [
        makeMessage({ id: "a21", threadId: "sess-pages", ordinal: 21 }),
        makeMessage({ id: "a22", threadId: "sess-pages", ordinal: 22 }),
        makeMessage({ id: "a23", threadId: "sess-pages", ordinal: 23 }),
      ],
      baselineReady: true,
      isActivelyFollowing: true,
    });
    assert.equal(tracker.isUnread("a18"), true);
    assert.equal(tracker.isUnread("a19"), true);
    assert.equal(tracker.isUnread("a20"), true);
    assert.equal(tracker.isUnread("a21"), true);
    assert.equal(tracker.getLastReadOrdinal(), 10);

    // Reading a21 still cannot advance watermark past a18..a20.
    assert.equal(tracker.markRead("a21"), true);
    assert.equal(tracker.getLastReadOrdinal(), 10);

    // Reading a18, a19, a20 in turn finally unblocks contiguous watermark to 23.
    assert.equal(tracker.markRead("a18"), true);
    assert.equal(tracker.getLastReadOrdinal(), 18);
    assert.equal(tracker.markRead("a19"), true);
    assert.equal(tracker.getLastReadOrdinal(), 19);
    assert.equal(tracker.markRead("a20"), true);
    assert.equal(tracker.getUnreadIds().size, 0);
    assert.equal(tracker.getLastReadOrdinal(), 23);
  });
});

describe("isUserAttentive & unread divider anchor resolution", () => {

  it("tells a newly sent message from an older one loaded above the divider", () => {
    const divider = makeMessage({ id: "a5", ordinal: 5 });
    const older = makeMessage({ id: "u2", role: "user", ordinal: 2 });
    const sent = makeMessage({ id: "u6", role: "user", ordinal: 6 });
    assert.equal(hasOwnUserMessageAfter([older, divider], "sess-1", "a5"), false);
    assert.equal(hasOwnUserMessageAfter([older, divider, sent], "sess-1", "a5"), true);
    assert.equal(hasOwnUserMessageAfter([sent], "sess-1", "a5"), false);
  });

  it("identifies own user messages and anchors the unread divider after max(lastOwnUserMessage, lastReadOrdinal)", () => {
    const u1 = makeMessage({ id: "u1", role: "user", ordinal: 1, text: "first" });
    const a1 = makeMessage({ id: "a1", ordinal: 2, text: "reply 1" });
    const u2 = makeMessage({ id: "u2", role: "user", ordinal: 3, text: "second" });
    const tool = makeMessage({ id: "t1", kind: "tool_call", ordinal: 4, text: "" });
    const commentary = makeMessage({
      id: "n1",
      ordinal: 5,
      text: "thinking",
      commentary: true,
      semantics: { userVisibleAssistantResponse: false },
    });
    const a2 = makeMessage({ id: "a2", ordinal: 6, text: "reply 2" });
    const a3 = makeMessage({ id: "a3", ordinal: 7, text: "reply 3" });
    const noticeUser = makeMessage({ id: "u-notice", role: "user", ordinal: 8, text: "sys", notice: { text: "sys" } });

    assert.equal(isOwnUserTranscriptMessage(u1, "sess-1"), true);
    assert.equal(isOwnUserTranscriptMessage(noticeUser, "sess-1"), false);
    assert.equal(isOwnUserTranscriptMessage(a1, "sess-1"), false);

    const messages = [u1, a1, u2, tool, commentary, a2, a3, noticeUser];

    const firstUnread = (
      lastReadOrdinal: number,
      options: {
        readonly readOrdinalsAbove?: readonly number[];
        readonly silentRunIds?: ReadonlySet<string>;
        readonly from?: typeof messages;
      } = {},
    ) =>
      resolveFirstUnreadReplyId({
        messages: options.from ?? messages,
        threadId: "sess-1",
        read: { lastReadOrdinal, readOrdinalsAbove: options.readOrdinalsAbove ?? [] },
        silentRunIds: options.silentRunIds,
      });

    // Read position behind u2: starts after u2 and skips rows that are not replies.
    assert.equal(firstUnread(1), "a2");
    // Read position ahead of u2: skips what has been read.
    assert.equal(firstUnread(6), "a3");
    assert.equal(firstUnread(7), null);
    // a2 was read out of order.
    assert.equal(firstUnread(1, { readOrdinalsAbove: [6] }), "a3");
    // A silent run's reply is not news.
    const silent = { ...a2, runId: "silent" };
    assert.equal(
      firstUnread(1, { from: [u2, silent, a3], silentRunIds: new Set(["silent"]) }),
      "a3",
    );
    // Nothing came after the reader's own last message.
    assert.equal(firstUnread(0, { from: [u1, a1, u2] }), null);
    // First visit: nothing has been read yet, so nothing is unread either.
    assert.equal(resolveFirstUnreadReplyId({ messages, threadId: "sess-1", read: null }), null);
  });

  it("knows when an earlier unread reply may still be on the server", () => {
    const page = [makeMessage({ id: "a50", ordinal: 50 }), makeMessage({ id: "a51", ordinal: 51 })];
    const earlier = (lastReadOrdinal: number, hasMoreOlder = true, messages = page) =>
      mayHaveEarlierUnreadReply({
        messages,
        threadId: "sess-1",
        read: { lastReadOrdinal, readOrdinalsAbove: [] },
        hasMoreOlder,
      });
    assert.equal(earlier(20), true);
    assert.equal(earlier(49), false);
    assert.equal(earlier(20, false), false);
    // Sending a message read everything before it.
    assert.equal(
      earlier(20, true, [makeMessage({ id: "u50", role: "user", ordinal: 50 }), page[1]!]),
      false,
    );
  });

  it("trims effective viewport bottom by floating .chat-dock overlap", () => {
    const viewport = {
      top: 0,
      bottom: 800,
      left: 0,
      right: 600,
      width: 600,
      height: 800,
    };
    const dock = {
      top: 700,
      bottom: 800,
      left: 0,
      right: 600,
      width: 600,
      height: 100,
    };
    const effective = computeEffectiveViewportRect(viewport, dock);
    assert.equal(effective.bottom, 700);
    assert.equal(effective.height, 700);

    // A 100px reply hidden behind the floating composer (710..810) fails.
    assert.equal(
      isRectQualifiedInViewport(
        { top: 710, bottom: 810, left: 0, right: 600, width: 600, height: 100 },
        effective,
      ),
      false,
    );
    // Once scrolled above .chat-dock (620..720 -> 80px visible >= 35%), it passes.
    assert.equal(
      isRectQualifiedInViewport(
        { top: 620, bottom: 720, left: 0, right: 600, width: 600, height: 100 },
        effective,
      ),
      true,
    );
  });
});

function createFakeScheduler() {
  let nowMs = 0;
  let nextId = 1;
  const tasks = new Map<number, { runAt: number; callback: () => void }>();

  return {
    now: () => nowMs,
    setTimeout(callback: () => void, ms: number): number {
      const id = nextId++;
      tasks.set(id, { runAt: nowMs + Math.max(0, ms), callback });
      return id;
    },
    clearTimeout(id: number): void {
      tasks.delete(id);
    },
    advanceBy(ms: number): void {
      const target = nowMs + ms;
      while (true) {
        let earliestId: number | null = null;
        let earliestTime = Infinity;
        for (const [id, task] of tasks) {
          if (task.runAt <= target && task.runAt < earliestTime) {
            earliestTime = task.runAt;
            earliestId = id;
          }
        }
        if (earliestId === null) break;
        const task = tasks.get(earliestId)!;
        tasks.delete(earliestId);
        nowMs = task.runAt;
        task.callback();
      }
      nowMs = target;
    },
  };
}

function createFakeViewportHarness(options?: {
  readonly viewportHeight?: number;
  readonly dockHeight?: number;
}) {
  let currentViewportHeight = options?.viewportHeight ?? 600;
  let currentDockHeight = options?.dockHeight ?? 0;
  const makeViewportRect = (height: number) => ({
    top: 0,
    bottom: height,
    left: 0,
    right: 500,
    width: 500,
    height,
  });
  let viewportRect = makeViewportRect(currentViewportHeight);
  const makeDockRect = (height: number) =>
    height > 0
      ? {
          top: currentViewportHeight - height,
          bottom: currentViewportHeight,
          left: 0,
          right: 500,
          width: 500,
          height,
        }
      : null;
  let dockRect = makeDockRect(currentDockHeight);

  const viewport = {
    isConnected: true,
    getBoundingClientRect: () => viewportRect,
  };

  interface FakeMessageNode {
    id: string;
    top: number;
    height: number;
    shimmerStarts: number;
    row: {
      isConnected: boolean;
      attributes: Map<string, string>;
      hasAttribute(name: string): boolean;
      setAttribute(name: string, value: string): void;
      removeAttribute(name: string): void;
    };
    target: {
      isConnected: boolean;
      getBoundingClientRect(): {
        top: number;
        bottom: number;
        left: number;
        right: number;
        width: number;
        height: number;
      };
    };
  }

  const nodes = new Map<string, FakeMessageNode>();
  const activeObservers = new Set<{
    callback: (entries: readonly {
      target: FakeMessageNode["target"];
      isIntersecting: boolean;
      intersectionRatio: number;
      boundingClientRect: { height: number };
      intersectionRect: { height: number };
    }[]) => void;
    observed: Set<FakeMessageNode["target"]>;
    rootMarginBottomInset: number;
  }>();

  const makeEntry = (
    node: FakeMessageNode,
    rootMarginBottomInset: number,
  ) => {
    const rect = node.target.getBoundingClientRect();
    const effectiveBottom = viewportRect.bottom - rootMarginBottomInset;
    const visibleHeight = Math.max(
      0,
      Math.min(rect.bottom, effectiveBottom) - Math.max(rect.top, viewportRect.top),
    );
    const isIntersecting = visibleHeight > 0;
    return {
      target: node.target,
      isIntersecting,
      intersectionRatio: rect.height > 0 ? visibleHeight / rect.height : 0,
      boundingClientRect: { height: rect.height },
      intersectionRect: { height: visibleHeight },
    };
  };

  const emitForNodes = (targetNodes: FakeMessageNode[]) => {
    for (const obs of [...activeObservers]) {
      const entries = targetNodes
        .filter((node) => obs.observed.has(node.target))
        .map((node) => makeEntry(node, obs.rootMarginBottomInset));
      if (entries.length > 0) {
        obs.callback(entries);
      }
    }
  };

  return {
    viewport,
    get dockRect() {
      return dockRect;
    },
    setDockHeight(nextHeight: number) {
      currentDockHeight = nextHeight;
      dockRect = makeDockRect(nextHeight);
    },
    setViewportHeight(nextHeight: number) {
      currentViewportHeight = nextHeight;
      viewportRect = makeViewportRect(nextHeight);
      dockRect = makeDockRect(currentDockHeight);
    },
    addMessage(id: string, top: number, height: number): FakeMessageNode {
      const attributes = new Map<string, string>();
      const node: FakeMessageNode = {
        id,
        top,
        height,
        shimmerStarts: 0,
        row: {
          isConnected: true,
          attributes,
          hasAttribute(name) {
            return attributes.has(name);
          },
          setAttribute(name, value) {
            if (name === "data-unread-shimmer" && value === "active") {
              node.shimmerStarts += 1;
            }
            attributes.set(name, value);
          },
          removeAttribute(name) {
            attributes.delete(name);
          },
        },
        target: {
          isConnected: true,
          getBoundingClientRect() {
            return {
              top: node.top,
              bottom: node.top + node.height,
              left: 0,
              right: 500,
              width: 500,
              height: node.height,
            };
          },
        },
      };
      nodes.set(id, node);
      return node;
    },
    setPosition(id: string, top: number) {
      const node = nodes.get(id);
      if (!node) throw new Error(`missing node ${id}`);
      node.top = top;
      emitForNodes([node]);
    },
    scrollAllBy(deltaY: number) {
      for (const node of nodes.values()) {
        node.top += deltaY;
      }
      emitForNodes([...nodes.values()]);
    },
    resolveMessageDom(id: string) {
      const node = nodes.get(id);
      if (!node || !node.row.isConnected) return null;
      return { row: node.row, target: node.target };
    },
    createObserver(
      callback: (entries: readonly {
        target: FakeMessageNode["target"];
        isIntersecting: boolean;
        intersectionRatio: number;
        boundingClientRect: { height: number };
        intersectionRect: { height: number };
      }[]) => void,
      observerOptions: { readonly rootMargin: string },
    ) {
      const match = /0px 0px -(\d+)px 0px/.exec(observerOptions.rootMargin);
      const rootMarginBottomInset = match ? Number(match[1]) : 0;
      const obs = {
        callback,
        observed: new Set<FakeMessageNode["target"]>(),
        rootMarginBottomInset,
      };
      activeObservers.add(obs);
      return {
        observe(target: FakeMessageNode["target"]) {
          obs.observed.add(target);
          const node = [...nodes.values()].find((n) => n.target === target);
          if (node) {
            obs.callback([makeEntry(node, rootMarginBottomInset)]);
          }
        },
        unobserve(target: FakeMessageNode["target"]) {
          obs.observed.delete(target);
        },
        disconnect() {
          obs.observed.clear();
          activeObservers.delete(obs);
        },
      };
    },
    getNode(id: string) {
      return nodes.get(id)!;
    },
  };
}

describe("idle-away and strict viewport-only unread shimmer flow", () => {
  it("queues replies arriving while foreground-focused idle-away, shimmers only in-viewport replies on return, and keeps off-screen unreads until scrolled in", () => {
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-idle-viewport",
      highWaterStore,
    });
    const harness = createFakeViewportHarness({ viewportHeight: 600 });

    let documentHidden = false;
    let hasFocus = true;
    const paneVisible = true;
    let followEndMode: "following" | "detached" = "following";
    let messages = [
      makeMessage({
        id: "a1",
        threadId: "sess-idle-viewport",
        ordinal: 1,
        occurredAtUnixMs: 1_000,
      }),
    ];
    harness.addMessage("a1", -900, 200);

    const checkUserAttentive = () =>
      isUserAttentive({
        paneVisible,
        documentHidden,
        hasFocus,
      });

    const controller = createUnreadReplyViewportController({
      checkUserAttentive,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    const syncAll = () => {
      const attentive = checkUserAttentive();
      tracker.sync({
        messages,
        baselineReady: true,
        isActivelyFollowing: followEndMode === "following" && attentive,
      });
      controller.sync({
        tracker,
        isUserAttentive: attentive,
        viewport: harness.viewport,
        resolveMessageDom: harness.resolveMessageDom,
      });
    };

    // Baseline settles while active.
    syncAll();
    assert.equal(tracker.getLastReadOrdinal(), 1);
    assert.equal(tracker.getUnreadIds().size, 0);

    // 1. User unfocuses window while replies arrive:
    hasFocus = false;
    syncAll();

    // Three replies arrive while unfocused:
    // a2 and a3 sit above the viewport (off-screen), while a4 sits inside the viewport (bottom).
    const a2 = harness.addMessage("a2", -650, 220);
    const a3 = harness.addMessage("a3", -350, 220);
    const a4 = harness.addMessage("a4", 320, 220);
    messages = [
      ...messages,
      makeMessage({
        id: "a2",
        threadId: "sess-idle-viewport",
        ordinal: 2,
        occurredAtUnixMs: scheduler.now(),
      }),
      makeMessage({
        id: "a3",
        threadId: "sess-idle-viewport",
        ordinal: 3,
        occurredAtUnixMs: scheduler.now() + 100,
      }),
      makeMessage({
        id: "a4",
        threadId: "sess-idle-viewport",
        ordinal: 4,
        occurredAtUnixMs: scheduler.now() + 200,
      }),
    ];
    syncAll();

    // All three enter unread queue; none shimmer while unfocused; watermark stays at 1.
    assert.deepEqual([...tracker.getUnreadIds()], ["a2", "a3", "a4"]);
    assert.equal(tracker.getLastReadOrdinal(), 1);
    assert.equal(highWaterStore.read("sess-idle-viewport"), 1);
    scheduler.advanceBy(1_000);
    assert.equal(a2.shimmerStarts, 0);
    assert.equal(a3.shimmerStarts, 0);
    assert.equal(a4.shimmerStarts, 0);

    // 2. User refocuses window.
    hasFocus = true;
    syncAll();

    // Before DWELL_MS, a4 has not flashed yet.
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS - 10);
    assert.equal(a4.shimmerStarts, 0);

    // After DWELL_MS, ONLY in-viewport a4 shimmers and marks read;
    // off-screen a2 & a3 stay unread and watermark MUST stay at 1.
    scheduler.advanceBy(20);
    assert.equal(a4.shimmerStarts, 1);
    assert.equal(a3.shimmerStarts, 0);
    assert.equal(a2.shimmerStarts, 0);
    assert.deepEqual([...tracker.getUnreadIds()], ["a2", "a3"]);
    assert.equal(tracker.getLastReadOrdinal(), 1);
    assert.equal(highWaterStore.read("sess-idle-viewport"), 1);

    // 3. User scrolls up slightly so a3 peeks into viewport briefly (< DWELL_MS),
    // then scrolls back down -> a3 must NOT be marked read or flash.
    followEndMode = "detached";
    harness.scrollAllBy(500); // a2: -150..70 (70px visible < 77px 35%), a3: 150..370 (in view), a4: 820..1040
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS / 2);
    assert.equal(a3.shimmerStarts, 0);
    harness.scrollAllBy(-500);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 2);
    assert.equal(a3.shimmerStarts, 0);
    assert.deepEqual([...tracker.getUnreadIds()], ["a2", "a3"]);

    // 4. User scrolls up to read a3 and dwells -> ONLY a3 shimmers; a2 stays unread & watermark stays 1.
    harness.scrollAllBy(500);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS + 10);
    assert.equal(a3.shimmerStarts, 1);
    assert.equal(a2.shimmerStarts, 0);
    assert.deepEqual([...tracker.getUnreadIds()], ["a2"]);
    assert.equal(tracker.getLastReadOrdinal(), 1);
    assert.equal(highWaterStore.read("sess-idle-viewport"), 1);

    // 5. User reads a3 briefly, then scrolls further up so a2 enters viewport and
    // dwells -> a2 shimmers and contiguous watermark finally advances to 4!
    scheduler.advanceBy(300);
    harness.scrollAllBy(300); // a2: 150..370 (fully in view)
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS + 10);
    assert.equal(a2.shimmerStarts, 1);
    assert.equal(tracker.getUnreadIds().size, 0);
    assert.equal(tracker.getLastReadOrdinal(), 4);
    assert.equal(highWaterStore.read("sess-idle-viewport"), 4);

    // 6. Normal active reading (foreground, focused, following):
    // new reply a5 arrives -> marked read immediately with zero shimmer.
    followEndMode = "following";
    scheduler.advanceBy(1_000);
    const a5 = harness.addMessage("a5", 320, 200);
    messages = [
      ...messages,
      makeMessage({
        id: "a5",
        threadId: "sess-idle-viewport",
        ordinal: 5,
        occurredAtUnixMs: scheduler.now(),
      }),
    ];
    syncAll();
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 3);
    assert.equal(a5.shimmerStarts, 0);
    assert.equal(tracker.getUnreadIds().size, 0);
    assert.equal(tracker.getLastReadOrdinal(), 5);

    // Silence unused-variable check on documentHidden/hasFocus while testing blur return too.
    hasFocus = false;
    syncAll();
    const a6 = harness.addMessage("a6", -400, 200);
    const a7 = harness.addMessage("a7", 300, 200);
    messages = [
      ...messages,
      makeMessage({
        id: "a6",
        threadId: "sess-idle-viewport",
        ordinal: 6,
        occurredAtUnixMs: scheduler.now(),
      }),
      makeMessage({
        id: "a7",
        threadId: "sess-idle-viewport",
        ordinal: 7,
        occurredAtUnixMs: scheduler.now() + 50,
      }),
    ];
    syncAll();
    assert.deepEqual([...tracker.getUnreadIds()], ["a6", "a7"]);
    assert.equal(tracker.getLastReadOrdinal(), 5);

    // Refocus window: only in-viewport a7 shimmers; off-screen a6 waits for scroll.
    documentHidden = false;
    hasFocus = true;
    syncAll();
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS + 10);
    assert.equal(a7.shimmerStarts, 1);
    assert.equal(a6.shimmerStarts, 0);
    assert.deepEqual([...tracker.getUnreadIds()], ["a6"]);
    assert.equal(tracker.getLastReadOrdinal(), 5);

    scheduler.advanceBy(300);
    harness.setPosition("a6", 120);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS + 10);
    assert.equal(a6.shimmerStarts, 1);
    assert.equal(tracker.getUnreadIds().size, 0);
    assert.equal(tracker.getLastReadOrdinal(), 7);
  });

  it("staggers multiple in-viewport unread replies without touching off-screen or dock-occluded replies", () => {
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-stagger-dock",
      highWaterStore,
    });
    // 600px viewport with 100px floating .chat-dock at bottom (visible band: 0..500).
    const harness = createFakeViewportHarness({
      viewportHeight: 600,
      dockHeight: 100,
    });

    let hasFocus = true;
    const checkUserAttentive = () =>
      isUserAttentive({
        paneVisible: true,
        documentHidden: false,
        hasFocus,
      });

    const controller = createUnreadReplyViewportController({
      checkUserAttentive,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    const base = [
      makeMessage({
        id: "a1",
        threadId: "sess-stagger-dock",
        ordinal: 1,
        occurredAtUnixMs: 1_000,
      }),
    ];
    tracker.sync({
      messages: base,
      baselineReady: true,
      isActivelyFollowing: true,
    });

    // Unfocus window and receive 4 messages:
    // a2 above viewport, a3 & a4 visible inside 0..500, a5 occluded behind .chat-dock (510..600).
    hasFocus = false;
    const a2 = harness.addMessage("a2", -300, 150);
    const a3 = harness.addMessage("a3", 60, 150);
    const a4 = harness.addMessage("a4", 260, 150);
    const a5 = harness.addMessage("a5", 510, 90);
    const allMessages = [
      ...base,
      makeMessage({ id: "a2", threadId: "sess-stagger-dock", ordinal: 2 }),
      makeMessage({ id: "a3", threadId: "sess-stagger-dock", ordinal: 3 }),
      makeMessage({ id: "a4", threadId: "sess-stagger-dock", ordinal: 4 }),
      makeMessage({ id: "a5", threadId: "sess-stagger-dock", ordinal: 5 }),
    ];
    tracker.sync({
      messages: allMessages,
      baselineReady: true,
      isActivelyFollowing: false,
    });
    controller.sync({
      tracker,
      isUserAttentive: false,
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });

    // Refocus window.
    hasFocus = true;
    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });

    // At DWELL_MS: a3 shimmers immediately (step 0); a4 waits for stagger; a2 & a5 untouched.
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(a3.shimmerStarts, 1);
    assert.equal(a4.shimmerStarts, 0);
    assert.equal(a2.shimmerStarts, 0);
    assert.equal(a5.shimmerStarts, 0);

    // At DWELL_MS + STAGGER_MS: a4 shimmers; off-screen a2 & dock-occluded a5 still untouched.
    scheduler.advanceBy(UNREAD_SHIMMER_STAGGER_MS);
    assert.equal(a4.shimmerStarts, 1);
    assert.equal(a2.shimmerStarts, 0);
    assert.equal(a5.shimmerStarts, 0);
    assert.deepEqual([...tracker.getUnreadIds()], ["a2", "a5"]);
    assert.equal(tracker.getLastReadOrdinal(), 1);

    // Scroll down so a5 clears .chat-dock (moves to 380..470) -> a5 dwells & shimmers!
    harness.setPosition("a5", 380);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(a5.shimmerStarts, 1);
    assert.deepEqual([...tracker.getUnreadIds()], ["a2"]);
    assert.equal(tracker.getLastReadOrdinal(), 1);

    // Scroll up so a2 enters viewport -> a2 dwells & shimmers -> watermark advances to 5!
    scheduler.advanceBy(300);
    harness.setPosition("a2", 100);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(a2.shimmerStarts, 1);
    assert.equal(tracker.getUnreadIds().size, 0);
    assert.equal(tracker.getLastReadOrdinal(), 5);
  });

  it("preserves true earliest firstUnreadId past maxUnreadIds and recovers exact count when remaining <= maxUnreadIds", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-digest",
      highWaterStore,
      maxUnreadIds: 3,
    });

    const base = [makeMessage({ id: "a1", threadId: "sess-digest", ordinal: 1 })];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    assert.equal(tracker.getDigest().count, 0);
    assert.equal(tracker.getDigest().overflowed, false);
    assert.equal(tracker.getDigest().firstUnreadId, null);

    // 4 replies arrive while detached -> exceeds cap of 3 -> overflowed=true, TRUE earliest unread is still a2.
    const burst = [
      ...base,
      makeMessage({ id: "a2", threadId: "sess-digest", ordinal: 2 }),
      makeMessage({ id: "a3", threadId: "sess-digest", ordinal: 3 }),
      makeMessage({ id: "a4", threadId: "sess-digest", ordinal: 4 }),
      makeMessage({ id: "a5", threadId: "sess-digest", ordinal: 5 }),
    ];
    tracker.sync({ messages: burst, baselineReady: true, isActivelyFollowing: false });
    assert.deepEqual(tracker.getDigest(), {
      count: 4,
      overflowed: true,
      maxCount: 3,
      firstUnreadId: "a2",
      unreadIds: ["a2", "a3", "a4", "a5"],
    });
    assert.equal(tracker.getLastReadOrdinal(), 1);

    // Reading a2 brings remaining count to 3 (<= maxCount) -> recovers exact count with overflowed=false.
    tracker.markRead("a2");
    assert.deepEqual(tracker.getDigest(), {
      count: 3,
      overflowed: false,
      maxCount: 3,
      firstUnreadId: "a3",
      unreadIds: ["a3", "a4", "a5"],
    });
    assert.equal(tracker.getLastReadOrdinal(), 2);

    tracker.markRead("a3");
    tracker.markRead("a4");
    tracker.markRead("a5");
    assert.deepEqual(tracker.getDigest(), {
      count: 0,
      overflowed: false,
      maxCount: 3,
      firstUnreadId: null,
      unreadIds: [],
    });
    assert.equal(tracker.getLastReadOrdinal(), 5);
  });

  it("never falsely marks historical slice messages unread during historyFocus even without ordinals", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-history-safe",
      highWaterStore,
    });

    tracker.sync({
      messages: [makeMessage({ id: "a100", threadId: "sess-history-safe", ordinal: 100 })],
      baselineReady: true,
      isActivelyFollowing: true,
    });
    assert.equal(tracker.getDigest().count, 0);

    // Jump to an earlier historical slice containing messages with ordinal 0 / older IDs.
    tracker.sync({
      messages: [
        makeMessage({ id: "old-zero", threadId: "sess-history-safe", ordinal: 0 }),
        makeMessage({ id: "old-5", threadId: "sess-history-safe", ordinal: 5 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
      historyFocused: true,
    });
    assert.equal(tracker.getDigest().count, 0);
    assert.equal(tracker.getDigest().firstUnreadId, null);
  });
});

describe("unread jump bug-fix regressions (highlight, effective viewport, off-page locate)", () => {
  it("acknowledges read state and advances firstUnreadId even while data-chat-reveal-highlight is active, without playing an overlapping shimmer", () => {
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-jump-highlight",
      highWaterStore,
    });
    const harness = createFakeViewportHarness({ viewportHeight: 600 });

    const base = [
      makeMessage({ id: "a1", threadId: "sess-jump-highlight", ordinal: 1 }),
    ];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });

    const a2 = harness.addMessage("a2", 900, 180);
    const a3 = harness.addMessage("a3", 1200, 180);
    const allMessages = [
      ...base,
      makeMessage({ id: "a2", threadId: "sess-jump-highlight", ordinal: 2 }),
      makeMessage({ id: "a3", threadId: "sess-jump-highlight", ordinal: 3 }),
    ];
    tracker.sync({
      messages: allMessages,
      baselineReady: true,
      isActivelyFollowing: false,
    });

    const digestHistory: (string | null)[] = [];
    const controller = createUnreadReplyViewportController({
      checkUserAttentive: () => true,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      onUnreadChanged: (liveTracker) => {
        digestHistory.push(liveTracker.getDigest().firstUnreadId);
      },
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });

    assert.equal(tracker.getDigest().firstUnreadId, "a2");

    // Simulate clicking "2 条新回复 ↓": jump scrolls a2 into view and applies 2s reveal highlight.
    a2.row.setAttribute("data-chat-reveal-highlight", "true");
    harness.setPosition("a2", UNREAD_JUMP_TOP_OFFSET_PX);

    // After dwell (while reveal highlight is STILL active), a2 MUST be marked read
    // and firstUnreadId MUST advance to a3, while unread shimmer stays suppressed.
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.isUnread("a2"), false);
    assert.equal(tracker.getDigest().count, 1);
    assert.equal(tracker.getDigest().firstUnreadId, "a3");
    assert.equal(tracker.getLastReadOrdinal(), 2);
    assert.equal(a2.shimmerStarts, 0);
    assert.equal(a2.row.hasAttribute("data-unread-shimmer"), false);
    assert.equal(digestHistory.includes("a3"), true);

    // Second click jumps to a3 (with reveal highlight active); a3 is also marked read cleanly.
    a3.row.setAttribute("data-chat-reveal-highlight", "true");
    harness.setPosition("a3", UNREAD_JUMP_TOP_OFFSET_PX);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.getDigest().count, 0);
    assert.equal(tracker.getDigest().firstUnreadId, null);
    assert.equal(tracker.getLastReadOrdinal(), 3);
    assert.equal(a3.shimmerStarts, 0);
  });

  it("recheck() starts read dwell for an already-observed qualified reply without needing a new IntersectionObserver threshold crossing", () => {
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-recheck",
      highWaterStore,
    });
    const harness = createFakeViewportHarness({
      viewportHeight: 400,
      dockHeight: 260, // effective viewport: 0..140
    });

    const base = [makeMessage({ id: "a1", threadId: "sess-recheck", ordinal: 1 })];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });

    // Start partially peeking only 30px above dock (< 70px required for 140px effective viewport).
    const a2 = harness.addMessage("a2", 110, 500);
    tracker.sync({
      messages: [
        ...base,
        makeMessage({ id: "a2", threadId: "sess-recheck", ordinal: 2 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    const controller = createUnreadReplyViewportController({
      checkUserAttentive: () => true,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 2);
    assert.equal(tracker.isUnread("a2"), true);

    // Move target into qualified range WITHOUT emitting a new IntersectionObserver event
    // (simulates an ultra-tall message staying between two IO thresholds or zero-scroll reveal).
    a2.top = 36;
    controller.recheck();
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.isUnread("a2"), false);
    assert.equal(tracker.getLastReadOrdinal(), 2);
  });

  it("aligns once inside the effective viewport without rebound and guarantees landed replies qualify as readable even with a tall composer dock", () => {
    // 1. Spacious viewport with floating 110px .chat-dock (effective 0..590).
    const spaciousViewport = {
      top: 0,
      bottom: 700,
      left: 0,
      right: 600,
      width: 600,
      height: 700,
    };
    const spaciousDock = {
      top: 590,
      bottom: 700,
      left: 0,
      right: 600,
      width: 600,
      height: 110,
    };
    const spaciousEffective = computeEffectiveViewportRect(
      spaciousViewport,
      spaciousDock,
    );
    assert.equal(spaciousEffective.height, 590);

    const offscreenReply = {
      top: 1200,
      bottom: 1440,
      left: 0,
      right: 600,
      width: 600,
      height: 240,
    };
    const delta1 = computeRevealScrollDeltaInViewport(
      spaciousEffective,
      offscreenReply,
      { align: "top", topOffset: UNREAD_JUMP_TOP_OFFSET_PX },
    );
    // Lands at top = 56px to keep the unread divider comfortably visible.
    const landedSpacious = {
      ...offscreenReply,
      top: offscreenReply.top - delta1,
      bottom: offscreenReply.bottom - delta1,
    };
    assert.equal(landedSpacious.top, UNREAD_JUMP_TOP_OFFSET_PX);
    // Single-pass idempotence: re-computing delta produces 0 (no second-scroll fight/rebound).
    assert.equal(
      computeRevealScrollDeltaInViewport(spaciousEffective, landedSpacious, {
        align: "top",
        topOffset: UNREAD_JUMP_TOP_OFFSET_PX,
      }),
      0,
    );
    assert.equal(isRectQualifiedInViewport(landedSpacious, spaciousEffective), true);

    // Dock-occluded reply must NEVER early-exit as "comfortably visible".
    const dockOccludedReply = {
      top: 600,
      bottom: 680,
      left: 0,
      right: 600,
      width: 600,
      height: 80,
    };
    assert.equal(
      isTargetComfortablyVisibleInViewport(spaciousEffective, dockOccludedReply),
      false,
    );

    // 2. Narrow effective viewports caused by tall multi-line .chat-dock (140px and 90px remaining).
    for (const effectiveHeight of [140, 90, 48]) {
      const narrowEffective = {
        top: 0,
        bottom: effectiveHeight,
        left: 0,
        right: 600,
        width: 600,
        height: effectiveHeight,
      };
      for (const replyHeight of [40, 100, 500]) {
        const reply = {
          top: 900,
          bottom: 900 + replyHeight,
          left: 0,
          right: 600,
          width: 600,
          height: replyHeight,
        };
        const delta = computeRevealScrollDeltaInViewport(narrowEffective, reply, {
          align: "top",
          topOffset: UNREAD_JUMP_TOP_OFFSET_PX,
        });
        const landed = {
          ...reply,
          top: reply.top - delta,
          bottom: reply.bottom - delta,
        };
        // Re-running alignment at landed position is strictly 0 (zero rebound).
        assert.equal(
          computeRevealScrollDeltaInViewport(narrowEffective, landed, {
            align: "top",
            topOffset: UNREAD_JUMP_TOP_OFFSET_PX,
          }),
          0,
        );
        // Landed reply ALWAYS satisfies read visibility in the narrow effective viewport.
        assert.equal(
          isRectQualifiedInViewport(landed, narrowEffective),
          true,
          `expected landed reply (h=${replyHeight}) to qualify in narrow effective viewport (h=${effectiveHeight})`,
        );
      }

      // Barely peeking reply (15% of narrow effective viewport) still does NOT falsely qualify.
      const peekingHeight = Math.max(1, Math.floor(effectiveHeight * 0.15));
      const peekingReply = {
        top: effectiveHeight - peekingHeight,
        bottom: effectiveHeight - peekingHeight + 500,
        left: 0,
        right: 600,
        width: 600,
        height: 500,
      };
      assert.equal(
        computeMinVisibleHeightForUnread(500, effectiveHeight) > peekingHeight,
        true,
      );
      assert.equal(isRectQualifiedInViewport(peekingReply, narrowEffective), false);
    }

    // 3. End-to-end controller verification in a narrow 90px effective viewport (tall 310px dock in 400px viewport).
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-narrow-dock",
      highWaterStore,
    });
    const harness = createFakeViewportHarness({
      viewportHeight: 400,
      dockHeight: 310, // effective viewport: 0..90
    });
    const base = [
      makeMessage({ id: "a1", threadId: "sess-narrow-dock", ordinal: 1 }),
    ];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });

    const tallUnread = harness.addMessage("a2", 800, 500);
    tracker.sync({
      messages: [
        ...base,
        makeMessage({ id: "a2", threadId: "sess-narrow-dock", ordinal: 2 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    const controller = createUnreadReplyViewportController({
      checkUserAttentive: () => true,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });
    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });

    const narrowEffective = computeEffectiveViewportRect(
      harness.viewport.getBoundingClientRect(),
      harness.dockRect,
    );
    const scrollDelta = computeRevealScrollDeltaInViewport(
      narrowEffective,
      tallUnread.target.getBoundingClientRect(),
      { align: "top", topOffset: UNREAD_JUMP_TOP_OFFSET_PX },
    );
    harness.setPosition("a2", tallUnread.top - scrollDelta);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.isUnread("a2"), false);
    assert.equal(tracker.getLastReadOrdinal(), 2);
  });

  it("keeps unread replies queued while an earlier page is shown, and advances through off-page and live-tail unreads", () => {
    // End-to-end flow: earliest unread a45 is off-page earlier than the live window 80..82.
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-offpage-unread",
      highWaterStore,
    });
    const harness = createFakeViewportHarness({ viewportHeight: 600 });

    // Baseline settles at ordinal 40.
    tracker.sync({
      messages: [makeMessage({ id: "a40", threadId: "sess-offpage-unread", ordinal: 40 })],
      baselineReady: true,
      isActivelyFollowing: true,
    });

    // Away arrival adds a45 (ord 45), then live page jumps ahead to 80..82 (a45 leaves loaded page).
    tracker.sync({
      messages: [
        makeMessage({ id: "a40", threadId: "sess-offpage-unread", ordinal: 40 }),
        makeMessage({ id: "a45", threadId: "sess-offpage-unread", ordinal: 45 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    const livePage = [
      makeMessage({ id: "a80", threadId: "sess-offpage-unread", ordinal: 80 }),
      makeMessage({ id: "a82", threadId: "sess-offpage-unread", ordinal: 82 }),
    ];
    tracker.sync({
      messages: livePage,
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.deepEqual(tracker.getDigest().unreadIds, ["a45", "a80", "a82"]);
    assert.equal(tracker.getDigest().firstUnreadId, "a45");

    // The server returns focused slice 44..46 around a45 (historyFocused = true).
    const focusedSlice = [
      makeMessage({ id: "a44", threadId: "sess-offpage-unread", ordinal: 44 }),
      makeMessage({ id: "a45", threadId: "sess-offpage-unread", ordinal: 45 }),
      makeMessage({ id: "a46", threadId: "sess-offpage-unread", ordinal: 46 }),
    ];
    tracker.sync({
      messages: focusedSlice,
      baselineReady: true,
      isActivelyFollowing: false,
      historyFocused: true,
    });
    // Historical a44/a46 are NOT enqueued; queued ["a45", "a80", "a82"] are preserved.
    assert.deepEqual(tracker.getDigest().unreadIds, ["a45", "a80", "a82"]);

    // Mount a45 in DOM, observe via controller, align with reveal highlight, and dwell.
    const a45Node = harness.addMessage("a45", 900, 160);
    const controller = createUnreadReplyViewportController({
      checkUserAttentive: () => true,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });
    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });
    a45Node.row.setAttribute("data-chat-reveal-highlight", "true");
    harness.setPosition("a45", UNREAD_JUMP_TOP_OFFSET_PX);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);

    // a45 is acknowledged even during historyFocus + reveal highlight; cursor advances to a80!
    assert.equal(tracker.isUnread("a45"), false);
    assert.equal(tracker.getDigest().firstUnreadId, "a80");
    assert.equal(tracker.getLastReadOrdinal(), 45);

    // If a located unread settled as commentary, historyFocused sync prunes it.
    tracker.sync({
      messages: [
        makeMessage({
          id: "a80",
          threadId: "sess-offpage-unread",
          ordinal: 80,
          commentary: true,
          semantics: { userVisibleAssistantResponse: false },
        }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
      historyFocused: true,
    });
    assert.deepEqual(tracker.getDigest().unreadIds, ["a82"]);
    assert.equal(tracker.getDigest().firstUnreadId, "a82");
  });

  it("suppresses overlapping shimmer while data-chat-reveal-pending is active during a smooth jump glide, yet still acknowledges read state", () => {
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-smooth-glide",
      highWaterStore,
    });
    const harness = createFakeViewportHarness({ viewportHeight: 600 });

    const base = [makeMessage({ id: "a1", threadId: "sess-smooth-glide", ordinal: 1 })];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    const a2 = harness.addMessage("a2", 900, 180);
    const a3 = harness.addMessage("a3", 1200, 180);
    tracker.sync({
      messages: [
        ...base,
        makeMessage({ id: "a2", threadId: "sess-smooth-glide", ordinal: 2 }),
        makeMessage({ id: "a3", threadId: "sess-smooth-glide", ordinal: 3 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    const controller = createUnreadReplyViewportController({
      checkUserAttentive: () => true,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });
    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });

    // Smooth glide starts: data-chat-reveal-pending is set BEFORE data-chat-reveal-highlight.
    a2.row.setAttribute("data-chat-reveal-pending", "true");
    // Mid-glide (t=60ms), a2 enters the effective viewport; dwell completes at t=200ms
    // before the 240ms glide finishes and sets data-chat-reveal-highlight.
    harness.setPosition("a2", 120);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.isUnread("a2"), false);
    assert.equal(tracker.getDigest().firstUnreadId, "a3");
    assert.equal(a2.shimmerStarts, 0);
    assert.equal(a2.row.hasAttribute("data-unread-shimmer"), false);

    // Glide finishes and hands off to data-chat-reveal-highlight.
    a2.row.removeAttribute("data-chat-reveal-pending");
    a2.row.setAttribute("data-chat-reveal-highlight", "true");
    assert.equal(a2.row.hasAttribute("data-unread-shimmer"), false);
  });

  it("handles live .chat-dock resize via recheck(): growing dock cancels mid-dwell read and shrinking dock uncovers & acknowledges unread reply", () => {
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-dock-resize",
      highWaterStore,
    });
    // Start with 100px dock (effective viewport: 0..500).
    const harness = createFakeViewportHarness({
      viewportHeight: 600,
      dockHeight: 100,
    });

    const base = [makeMessage({ id: "a1", threadId: "sess-dock-resize", ordinal: 1 })];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    // a2 sits at 360..500 (140px visible above 100px dock).
    harness.addMessage("a2", 360, 140);
    tracker.sync({
      messages: [
        ...base,
        makeMessage({ id: "a2", threadId: "sess-dock-resize", ordinal: 2 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    const controller = createUnreadReplyViewportController({
      checkUserAttentive: () => true,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });
    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });

    // Halfway through dwell, composer grows to 260px (effective viewport shrinks to 0..340),
    // occluding a2 completely -> recheck() cancels the pending dwell timer.
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS / 2);
    harness.setDockHeight(260);
    assert.equal(controller.recheck(), true);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 2);
    assert.equal(tracker.isUnread("a2"), true);

    // Composer shrinks back to 100px -> recheck() immediately restarts dwell and marks a2 read.
    harness.setDockHeight(100);
    assert.equal(controller.recheck(), true);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.isUnread("a2"), false);
    assert.equal(tracker.getLastReadOrdinal(), 2);
    // Once unread drains to 0, observer disconnects and recheck() returns false.
    assert.equal(controller.recheck(), false);
  });

  it("keeps default center reveal alignment above floating .chat-dock and falls back to row when inner markdown has zero height", () => {
    const narrowEffective = computeEffectiveViewportRect(
      { top: 0, bottom: 420, left: 0, right: 600, width: 600, height: 420 },
      { top: 180, bottom: 420, left: 0, right: 600, width: 600, height: 240 },
    );
    assert.equal(narrowEffective.height, 180);

    const quoteTarget = {
      top: 900,
      bottom: 980,
      left: 0,
      right: 600,
      width: 600,
      height: 80,
    };
    const centerDelta = computeRevealScrollDeltaInViewport(
      narrowEffective,
      quoteTarget,
    );
    const landedCenter = {
      ...quoteTarget,
      top: quoteTarget.top - centerDelta,
      bottom: quoteTarget.bottom - centerDelta,
    };
    assert.equal(landedCenter.top >= narrowEffective.top, true);
    assert.equal(landedCenter.bottom <= narrowEffective.bottom, true);

    // Truncated reply with empty 0-height `.chat-markdown` falls back to row so read dwell is never stalled.
    const rowNode = { offsetHeight: 84, getBoundingClientRect: () => ({ height: 84 }) };
    const emptyMarkdown = { offsetHeight: 0, getBoundingClientRect: () => ({ height: 0 }) };
    const populatedMarkdown = { offsetHeight: 62, getBoundingClientRect: () => ({ height: 62 }) };
    assert.equal(
      selectUnreadReplyTargetNode(rowNode, [null, emptyMarkdown]),
      rowNode,
    );
    assert.equal(
      selectUnreadReplyTargetNode(rowNode, [emptyMarkdown, populatedMarkdown]),
      populatedMarkdown,
    );
  });

  it("refreshes missing ordinal on a queued unread when located inside a historyFocused slice", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-history-ordinal",
      highWaterStore,
    });
    tracker.sync({
      messages: [makeMessage({ id: "a10", threadId: "sess-history-ordinal", ordinal: 10 })],
      baselineReady: true,
      isActivelyFollowing: true,
    });
    // Enqueue a11 with ordinal 0 (placeholder) and a15 with ordinal 15.
    tracker.sync({
      messages: [
        makeMessage({ id: "a10", threadId: "sess-history-ordinal", ordinal: 10 }),
        makeMessage({ id: "a11", threadId: "sess-history-ordinal", ordinal: 0 }),
        makeMessage({ id: "a15", threadId: "sess-history-ordinal", ordinal: 15 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    // Mark a15 read first; contiguous watermark stays at 10 because a11 has ordinal 0.
    tracker.markRead("a15");
    assert.equal(tracker.getLastReadOrdinal(), 10);

    // Locating a11 in a historyFocused slice supplies its real ordinal 11.
    const res = tracker.sync({
      messages: [makeMessage({ id: "a11", threadId: "sess-history-ordinal", ordinal: 11 })],
      baselineReady: true,
      isActivelyFollowing: false,
      historyFocused: true,
    });
    assert.equal(res.changed, true);
    // Marking a11 read now flushes contiguous watermark all the way to 15.
    tracker.markRead("a11");
    assert.equal(tracker.getLastReadOrdinal(), 15);
  });

  it("never advances read state on an empty bodyTruncated summary row and rebinds + resets dwell when hydrated markdown replaces the observed node", () => {
    const rowNode = { offsetHeight: 84, getBoundingClientRect: () => ({ height: 84 }) };
    const emptyMarkdown = { offsetHeight: 0, getBoundingClientRect: () => ({ height: 0 }) };
    const populatedMarkdown = { offsetHeight: 160, getBoundingClientRect: () => ({ height: 160 }) };

    // Scroll target may fall back to row so jumping still reaches the truncated message...
    assert.equal(
      selectUnreadReplyTargetNode(rowNode, [null, emptyMarkdown]),
      rowNode,
    );
    // ...but read target MUST return null while markdown is 0-height or bodyTruncated has no body.
    assert.equal(
      selectUnreadReplyReadTargetNode(rowNode, [null, emptyMarkdown], {
        bodyTruncated: true,
      }),
      null,
    );
    assert.equal(
      selectUnreadReplyReadTargetNode(rowNode, [null, null], {
        bodyTruncated: true,
      }),
      null,
    );
    // Once body text renders with height > 0, read target binds the markdown element.
    assert.equal(
      selectUnreadReplyReadTargetNode(rowNode, [null, populatedMarkdown], {
        bodyTruncated: true,
      }),
      populatedMarkdown,
    );
    // Pure non-markdown row (e.g. card/attachment with no markdown element and not truncated) still resolves row.
    assert.equal(
      selectUnreadReplyReadTargetNode(rowNode, [null, null], {
        bodyTruncated: false,
      }),
      rowNode,
    );

    // End-to-end controller rebind test:
    // 1. Empty truncated reply resolves null -> never marked read even after > DWELL_MS.
    // 2. Old node starts dwelling; before dwell finishes, node rebinds to newly hydrated
    //    markdown positioned OFF-SCREEN -> old dwell timer is cancelled and reply stays unread
    //    until the hydrated markdown itself enters the viewport and dwells.
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-rebind-truncated",
      highWaterStore,
    });
    const harness = createFakeViewportHarness({ viewportHeight: 600 });

    const base = [
      makeMessage({ id: "a1", threadId: "sess-rebind-truncated", ordinal: 1 }),
    ];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    tracker.sync({
      messages: [
        ...base,
        makeMessage({
          id: "a2",
          threadId: "sess-rebind-truncated",
          ordinal: 2,
          text: "",
          bodyTruncated: true,
        }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    const rowPlaceholder = harness.addMessage("a2-row", 100, 80);
    const hydratedBody = harness.addMessage("a2-body", 900, 300); // off-screen below viewport!
    let mode: "empty-truncated" | "placeholder-row" | "hydrated-body" =
      "empty-truncated";

    const controller = createUnreadReplyViewportController({
      checkUserAttentive: () => true,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });
    const resolveMessageDom = (id: string) => {
      if (id !== "a2") return null;
      if (mode === "empty-truncated") return null;
      if (mode === "placeholder-row") {
        return { row: rowPlaceholder.row, target: rowPlaceholder.target };
      }
      return { row: rowPlaceholder.row, target: hydratedBody.target };
    };

    // Phase 1: Empty truncated summary returns null -> cannot mark read.
    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom,
    });
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 3);
    assert.equal(tracker.isUnread("a2"), true);

    // Phase 2: Bind placeholder node in-viewport, advance half dwell, then swap target to
    // off-screen hydrated markdown -> sync() MUST unobserve old node & cancel dwell timer!
    mode = "placeholder-row";
    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom,
    });
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS / 2);
    mode = "hydrated-body";
    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom,
    });
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 3);
    assert.equal(tracker.isUnread("a2"), true);
    assert.equal(tracker.getLastReadOrdinal(), 1);

    // Phase 3: Scroll hydrated markdown itself into view and dwell -> now marks read!
    harness.setPosition("a2-body", 80);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.isUnread("a2"), false);
    assert.equal(tracker.getLastReadOrdinal(), 2);
  });

  it("returns true 0px effective viewport height when .chat-dock fully occludes the viewport so replies are never falsely marked read", () => {
    const viewport = {
      top: 0,
      bottom: 400,
      left: 0,
      right: 600,
      width: 600,
      height: 400,
    };
    const fullCoverDock = {
      top: -20,
      bottom: 400,
      left: 0,
      right: 600,
      width: 600,
      height: 420,
    };
    const effective = computeEffectiveViewportRect(viewport, fullCoverDock);
    assert.equal(effective.height, 0);
    assert.equal(effective.bottom, 0);

    const tallReply = {
      top: 0,
      bottom: 500,
      left: 0,
      right: 600,
      width: 600,
      height: 500,
    };
    assert.equal(isRectQualifiedInViewport(tallReply, effective), false);
    assert.equal(isTargetComfortablyVisibleInViewport(effective, tallReply), false);

    // End-to-end controller check: 400px dock covering 400px viewport must NEVER mark read.
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-full-occlude",
      highWaterStore,
    });
    const harness = createFakeViewportHarness({
      viewportHeight: 400,
      dockHeight: 400,
    });
    const base = [makeMessage({ id: "a1", threadId: "sess-full-occlude", ordinal: 1 })];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    harness.addMessage("a2", 0, 500);
    tracker.sync({
      messages: [
        ...base,
        makeMessage({ id: "a2", threadId: "sess-full-occlude", ordinal: 2 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    const controller = createUnreadReplyViewportController({
      checkUserAttentive: () => true,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });
    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 3);
    assert.equal(tracker.isUnread("a2"), true);
    assert.equal(tracker.getLastReadOrdinal(), 1);

    // Once dock shrinks to 200px (effective height = 200px), recheck() acknowledges a2!
    harness.setDockHeight(200);
    controller.recheck();
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.isUnread("a2"), false);
    assert.equal(tracker.getLastReadOrdinal(), 2);
  });

  it("re-evaluates read qualification when only viewport height shrinks (lowering threshold while dock height and exposed pixels stay constant)", () => {
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-viewport-resize",
      highWaterStore,
    });
    // Start with 600px viewport & 100px dock -> effective 0..500 (threshold 120px).
    const harness = createFakeViewportHarness({
      viewportHeight: 600,
      dockHeight: 100,
    });
    const base = [
      makeMessage({ id: "a1", threadId: "sess-viewport-resize", ordinal: 1 }),
    ];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    // Reply exposes 80px above the dock (420..500) -> 80px < 120px threshold -> stays unread.
    const a2 = harness.addMessage("a2", 420, 500);
    tracker.sync({
      messages: [
        ...base,
        makeMessage({ id: "a2", threadId: "sess-viewport-resize", ordinal: 2 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    const controller = createUnreadReplyViewportController({
      checkUserAttentive: () => true,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });
    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 2);
    assert.equal(tracker.isUnread("a2"), true);

    // Viewport shrinks to 240px while dock remains 100px -> effective 0..140 (threshold 70px).
    // Reply still exposes 80px (60..140) -> now 80px >= 70px! Without emitting IO, recheck() marks read!
    harness.setViewportHeight(240);
    a2.top = 60;
    controller.recheck();
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.isUnread("a2"), false);
    assert.equal(tracker.getLastReadOrdinal(), 2);
  });
});

describe("unread replies below the viewport", () => {
  const viewport = {
    top: 0,
    bottom: 700,
    left: 0,
    right: 800,
    width: 800,
    height: 700,
  };
  const dock = {
    top: 600,
    bottom: 700,
    left: 0,
    right: 800,
    width: 800,
    height: 100,
  };

  it("detects unread replies sitting above the viewport", () => {
    // Fully above viewport
    assert.equal(
      isUnreadMessageAboveViewport(
        { top: -160, bottom: -20, left: 0, right: 800, width: 800, height: 140 },
        viewport,
      ),
      true,
    );
    // Peeking only 10px into top edge (< 35% of 100px)
    assert.equal(
      isUnreadMessageAboveViewport(
        { top: -90, bottom: 10, left: 0, right: 800, width: 800, height: 100 },
        viewport,
      ),
      true,
    );
    // Clearly visible inside viewport -> NOT above
    assert.equal(
      isUnreadMessageAboveViewport(
        { top: 20, bottom: 160, left: 0, right: 800, width: 800, height: 140 },
        viewport,
      ),
      false,
    );
  });

  it("offers nothing below when the unread replies are above", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-above",
      highWaterStore,
    });

    const base = [makeMessage({ id: "a1", threadId: "sess-above", ordinal: 1 })];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    const all = [
      ...base,
      makeMessage({ id: "a2", threadId: "sess-above", ordinal: 2 }),
      makeMessage({ id: "a3", threadId: "sess-above", ordinal: 3 }),
      makeMessage({ id: "a4", threadId: "sess-above", ordinal: 4 }),
    ];
    tracker.sync({ messages: all, baselineReady: true, isActivelyFollowing: false });
    // User jumped to bottom and read latest a4, leaving a2 and a3 unread above viewport.
    assert.equal(tracker.markRead("a4"), true);

    const rects = new Map([
      ["a2", { top: -520, bottom: -360, left: 0, right: 800, width: 800, height: 160 }],
      ["a3", { top: -320, bottom: -160, left: 0, right: 800, width: 800, height: 160 }],
      ["a4", { top: 420, bottom: 560, left: 0, right: 800, width: 800, height: 140 }],
    ]);
    const rowIndices = new Map([
      ["a1", 0],
      ["a2", 1],
      ["a3", 2],
      ["a4", 3],
    ]);

    assert.deepEqual(
      collectUnreadIdsBelowViewport({
        digest: tracker.getDigest(),
        viewportRect: viewport,
        dockRect: dock,
        windowEnd: 4,
        getRowRect: (id) => rects.get(id) ?? null,
        getRowIndex: (id) => rowIndices.get(id),
        getUnreadOrdinal: (id) => tracker.getUnreadOrdinal(id),
        loadedMinOrdinal: 1,
        loadedMaxOrdinal: 4,
      }),
      [],
    );
  });

  it("lists replies further down or behind the dock", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-below",
      highWaterStore,
    });

    const base = [makeMessage({ id: "a1", threadId: "sess-below", ordinal: 1 })];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    tracker.sync({
      messages: [
        ...base,
        makeMessage({ id: "a2", threadId: "sess-below", ordinal: 2 }),
        makeMessage({ id: "a3", threadId: "sess-below", ordinal: 3 }),
        makeMessage({ id: "a4", threadId: "sess-below", ordinal: 4 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    // a2 is currently inside visible band (0..600), a3 is occluded behind dock (610..690), a4 is further below.
    const rects = new Map([
      ["a2", { top: 200, bottom: 360, left: 0, right: 800, width: 800, height: 160 }],
      ["a3", { top: 610, bottom: 690, left: 0, right: 800, width: 800, height: 80 }],
      ["a4", { top: 760, bottom: 900, left: 0, right: 800, width: 800, height: 140 }],
    ]);
    const rowIndices = new Map([
      ["a1", 0],
      ["a2", 1],
      ["a3", 2],
      ["a4", 3],
    ]);

    const below = collectUnreadIdsBelowViewport({
      digest: tracker.getDigest(),
      viewportRect: viewport,
      dockRect: dock,
      windowEnd: 4,
      getRowRect: (id) => rects.get(id) ?? null,
      getRowIndex: (id) => rowIndices.get(id),
      getUnreadOrdinal: (id) => tracker.getUnreadOrdinal(id),
      loadedMinOrdinal: 1,
      loadedMaxOrdinal: 4,
    });

    assert.deepEqual(below, ["a3", "a4"]);
  });

  it("leaves out unread replies above and drops the ones below as they are read", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-both",
      highWaterStore,
      maxUnreadIds: 2,
    });

    const base = [makeMessage({ id: "a1", threadId: "sess-both", ordinal: 1 })];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    tracker.sync({
      messages: [
        ...base,
        makeMessage({ id: "a2", threadId: "sess-both", ordinal: 2 }),
        makeMessage({ id: "a3", threadId: "sess-both", ordinal: 3 }),
        makeMessage({ id: "a4", threadId: "sess-both", ordinal: 4 }),
        makeMessage({ id: "a5", threadId: "sess-both", ordinal: 5 }),
        makeMessage({ id: "a6", threadId: "sess-both", ordinal: 6 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    // User is parked in the middle: a2 & a3 above, a4/a5/a6 below.
    const rects = new Map([
      ["a2", { top: -500, bottom: -360, left: 0, right: 800, width: 800, height: 140 }],
      ["a3", { top: -300, bottom: -160, left: 0, right: 800, width: 800, height: 140 }],
      ["a4", { top: 760, bottom: 900, left: 0, right: 800, width: 800, height: 140 }],
      ["a5", { top: 960, bottom: 1100, left: 0, right: 800, width: 800, height: 140 }],
      ["a6", { top: 1160, bottom: 1300, left: 0, right: 800, width: 800, height: 140 }],
    ]);
    const rowIndices = new Map([
      ["a1", 0],
      ["a2", 1],
      ["a3", 2],
      ["a4", 3],
      ["a5", 4],
      ["a6", 5],
    ]);

    const evaluate = () =>
      collectUnreadIdsBelowViewport({
        digest: tracker.getDigest(),
        viewportRect: viewport,
        dockRect: dock,
        windowEnd: 6,
        getRowRect: (id) => rects.get(id) ?? null,
        getRowIndex: (id) => rowIndices.get(id),
        getUnreadOrdinal: (id) => tracker.getUnreadOrdinal(id),
        loadedMinOrdinal: 1,
        loadedMaxOrdinal: 6,
      });

    assert.deepEqual(evaluate(), ["a4", "a5", "a6"]);
    tracker.markRead("a2");
    tracker.markRead("a3");
    assert.deepEqual(evaluate(), ["a4", "a5", "a6"]);
    tracker.markRead("a4");
    assert.deepEqual(evaluate(), ["a5", "a6"]);
    tracker.markRead("a5");
    tracker.markRead("a6");
    assert.deepEqual(evaluate(), []);
  });

  it("classifies unmounted rows by rendered row coordinates rather than raw message indices", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-row-coords",
      highWaterStore,
    });

    // Simulate a thread with many folded tool calls where message indices (e.g. 40, 95)
    // are much larger than rendered row indices (e.g. rows.length = 25, window = [10, 20)).
    const base = [makeMessage({ id: "a1", threadId: "sess-row-coords", ordinal: 1 })];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    const noisyMessages = [
      ...base,
      ...Array.from({ length: 38 }, (_, i) =>
        makeMessage({
          id: `tool-early-${i}`,
          threadId: "sess-row-coords",
          kind: "tool_call",
          ordinal: 2 + i,
        }),
      ),
      // Message index 39 (>= windowEnd 20!), but rendered row index is 5 (< windowStart 10 -> ABOVE!)
      makeMessage({ id: "a-above-unmounted", threadId: "sess-row-coords", ordinal: 50 }),
      ...Array.from({ length: 40 }, (_, i) =>
        makeMessage({
          id: `tool-late-${i}`,
          threadId: "sess-row-coords",
          kind: "tool_call",
          ordinal: 51 + i,
        }),
      ),
      // Rendered row index is 22 (>= windowEnd 20 -> BELOW!)
      makeMessage({ id: "a-below-unmounted", threadId: "sess-row-coords", ordinal: 100 }),
    ];
    tracker.sync({
      messages: noisyMessages,
      baselineReady: true,
      isActivelyFollowing: false,
    });

    const rowIndices = new Map([
      ["a-above-unmounted", 5],
      ["a-below-unmounted", 22],
    ]);

    const below = collectUnreadIdsBelowViewport({
      digest: tracker.getDigest(),
      viewportRect: viewport,
      dockRect: dock,
      windowEnd: 20,
      getRowRect: () => null, // Neither is mounted in DOM
      getRowIndex: (id) => rowIndices.get(id),
      getUnreadOrdinal: (id) => tracker.getUnreadOrdinal(id),
      loadedMinOrdinal: 1,
      loadedMaxOrdinal: 100,
    });

    assert.deepEqual(below, ["a-below-unmounted"]);
  });

  it("classifies off-page unloaded unreads by ordinal bounds and historyFocus, and stays quiet when all unreads are in view", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-offpage",
      highWaterStore,
    });

    tracker.sync({
      messages: [makeMessage({ id: "a10", threadId: "sess-offpage", ordinal: 10 })],
      baselineReady: true,
      isActivelyFollowing: true,
    });
    tracker.sync({
      messages: [
        makeMessage({ id: "a10", threadId: "sess-offpage", ordinal: 10 }),
        makeMessage({ id: "a20", threadId: "sess-offpage", ordinal: 20 }),
        makeMessage({ id: "a50", threadId: "sess-offpage", ordinal: 50 }),
        makeMessage({ id: "a80", threadId: "sess-offpage", ordinal: 80 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    // Loaded page covers ordinals 40..60: a20 is unloaded above (<40), a50 is in viewport, a80 is unloaded below (>60).
    const offPageBelow = collectUnreadIdsBelowViewport({
      digest: tracker.getDigest(),
      viewportRect: viewport,
      dockRect: dock,
      windowEnd: 1,
      getRowRect: (id) =>
        id === "a50"
          ? { top: 120, bottom: 280, left: 0, right: 800, width: 800, height: 160 }
          : null,
      getRowIndex: (id) => (id === "a50" ? 0 : undefined),
      getUnreadOrdinal: (id) => tracker.getUnreadOrdinal(id),
      loadedMinOrdinal: 40,
      loadedMaxOrdinal: 60,
    });
    assert.deepEqual(offPageBelow, ["a80"]);

    // When only a50 remains and sits inside the visible viewport, nothing is offered below.
    tracker.markRead("a20");
    tracker.markRead("a80");
    const inViewOnly = collectUnreadIdsBelowViewport({
      digest: tracker.getDigest(),
      viewportRect: viewport,
      dockRect: dock,
      windowEnd: 1,
      getRowRect: (id) =>
        id === "a50"
          ? { top: 120, bottom: 280, left: 0, right: 800, width: 800, height: 160 }
          : null,
      getRowIndex: (id) => (id === "a50" ? 0 : undefined),
      getUnreadOrdinal: (id) => tracker.getUnreadOrdinal(id),
      loadedMinOrdinal: 40,
      loadedMaxOrdinal: 60,
    });
    assert.deepEqual(inViewOnly, []);

    // During historyFocus viewing an earlier slice without a50 mounted, a50 is below viewport.
    const historySlice = collectUnreadIdsBelowViewport({
      digest: tracker.getDigest(),
      historyFocused: true,
      viewportRect: viewport,
      dockRect: dock,
      windowEnd: 2,
      getRowRect: () => null,
      getRowIndex: () => undefined,
      getUnreadOrdinal: (id) => tracker.getUnreadOrdinal(id),
      loadedMinOrdinal: 1,
      loadedMaxOrdinal: 5,
    });
    assert.deepEqual(historySlice, ["a50"]);
  });

  it("handles hidden/zero-height viewports and historyFocus with earlier unloaded unreads", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-hidden-history",
      highWaterStore,
    });

    tracker.sync({
      messages: [makeMessage({ id: "a10", threadId: "sess-hidden-history", ordinal: 10 })],
      baselineReady: true,
      isActivelyFollowing: true,
    });
    tracker.sync({
      messages: [
        makeMessage({ id: "a10", threadId: "sess-hidden-history", ordinal: 10 }),
        makeMessage({ id: "a20", threadId: "sess-hidden-history", ordinal: 20 }),
        makeMessage({ id: "a80", threadId: "sess-hidden-history", ordinal: 80 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    // Hidden / unmeasured viewport when not historyFocused stays quiet.
    const hiddenBelow = collectUnreadIdsBelowViewport({
      digest: tracker.getDigest(),
      historyFocused: false,
      viewportRect: { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 },
      windowEnd: 0,
      getRowRect: () => null,
      getRowIndex: () => undefined,
      getUnreadOrdinal: (id) => tracker.getUnreadOrdinal(id),
      loadedMinOrdinal: 10,
      loadedMaxOrdinal: 80,
    });
    assert.deepEqual(hiddenBelow, []);

    // During historyFocus on mid-thread slice 40..60 (even with null viewportRect),
    // a20 (<40) is above and a80 (>60) below.
    const midHistoryBelow = collectUnreadIdsBelowViewport({
      digest: tracker.getDigest(),
      historyFocused: true,
      viewportRect: null,
      windowEnd: 0,
      getRowRect: () => null,
      getRowIndex: () => undefined,
      getUnreadOrdinal: (id) => tracker.getUnreadOrdinal(id),
      loadedMinOrdinal: 40,
      loadedMaxOrdinal: 60,
    });
    assert.deepEqual(midHistoryBelow, ["a80"]);
  });

  it("suppresses repeated DOM geometry scans and read dwell across BOTH programmatic glide and reveal pin, then resumes on full release", () => {
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-glide-scan-suppress",
      highWaterStore: createThreadReadHighWaterStore({
        storage,
        getAccountId: () => "acct-1",
        now: scheduler.now,
      }),
    });
    const harness = createFakeViewportHarness({
      viewportHeight: 600,
      dockHeight: 100,
    });
    const dataset: Record<string, string | undefined> = {
      chatProgrammaticGlide: "true",
    };
    (harness.viewport as unknown as { dataset: Record<string, string | undefined> }).dataset =
      dataset;

    let viewportRectReads = 0;
    let dockRectReads = 0;
    let unreadChangeNotifications = 0;

    const origVpRect = harness.viewport.getBoundingClientRect.bind(harness.viewport);
    harness.viewport.getBoundingClientRect = () => {
      viewportRectReads += 1;
      return origVpRect();
    };

    const controller = createUnreadReplyViewportController({
      checkUserAttentive: () => true,
      isProgrammaticRevealActive: (vp) =>
        isProgrammaticRevealActive(
          vp as unknown as { dataset?: Record<string, string | undefined> },
        ),
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => {
        dockRectReads += 1;
        return harness.dockRect;
      },
      onUnreadChanged: () => {
        unreadChangeNotifications += 1;
      },
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    const base = [
      makeMessage({ id: "a1", threadId: "sess-glide-scan-suppress", ordinal: 1 }),
    ];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    tracker.sync({
      messages: [
        ...base,
        makeMessage({ id: "a2", threadId: "sess-glide-scan-suppress", ordinal: 2 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
    });

    harness.addMessage("a2", 80, 150);

    controller.sync({
      tracker,
      isUserAttentive: true,
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });

    // Reset counters after initial sync setup.
    viewportRectReads = 0;
    dockRectReads = 0;
    unreadChangeNotifications = 0;

    // Phase 1: While programmatic glide is active, IntersectionObserver ticks and
    // recheck() must NOT scan DOM geometry or advance read state.
    harness.scrollAllBy(-20);
    harness.scrollAllBy(-20);
    assert.equal(controller.recheck(), false);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 2);
    assert.equal(viewportRectReads, 0);
    assert.equal(dockRectReads, 0);
    assert.equal(unreadChangeNotifications, 0);
    assert.equal(tracker.isUnread("a2"), true);

    // Phase 2: Glide finishes and transitions into post-landing pin stabilization.
    // Unread scanning and dwell timers must STAY paused across pin as well.
    delete dataset.chatProgrammaticGlide;
    dataset.chatRevealPin = "true";
    harness.scrollAllBy(-10);
    assert.equal(controller.recheck(), false);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 2);
    assert.equal(viewportRectReads, 0);
    assert.equal(dockRectReads, 0);
    assert.equal(unreadChangeNotifications, 0);
    assert.equal(tracker.isUnread("a2"), true);

    // Phase 3: Once pin fully releases and triggers recheck(), exposure detection
    // resumes immediately and acknowledges the landed unread reply after dwell.
    delete dataset.chatRevealPin;
    assert.equal(controller.recheck(), true);
    assert.ok(viewportRectReads > 0);
    assert.ok(dockRectReads > 0);
    assert.equal(unreadChangeNotifications, 1);

    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.isUnread("a2"), false);
    assert.equal(tracker.getLastReadOrdinal(), 2);
  });
});

describe("audit regressions: out-of-order read persistence, unverified earlier gap, warm thread digest handoff, and inert overlay gating", () => {
  it("persists out-of-order read ordinals above watermark across refresh, stays backwards-compatible with legacy entries, and caps storage size", () => {
    const { storage, map } = createMemoryStorage();
    // Seed a legacy entry without `readOrdinalsAbove`.
    map.set(
      `${THREAD_READ_ORDINAL_STORAGE_KEY_PREFIX}:acct-1`,
      JSON.stringify({
        "sess-legacy": { lastReadOrdinal: 10, updatedAt: 1_000 },
      }),
    );

    const store1 = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      maxOrdinalsAbove: 3,
      now: () => 2_000,
    });
    assert.deepEqual(store1.readState?.("sess-legacy"), {
      lastReadOrdinal: 10,
      readOrdinalsAbove: [],
    });

    const tracker1 = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-legacy",
      highWaterStore: store1,
    });
    const page = [
      makeMessage({ id: "a12", threadId: "sess-legacy", ordinal: 12 }),
      makeMessage({ id: "a15", threadId: "sess-legacy", ordinal: 15 }),
      makeMessage({ id: "a20", threadId: "sess-legacy", ordinal: 20 }),
    ];
    tracker1.sync({
      messages: page,
      baselineReady: true,
      isActivelyFollowing: false,
    });
    assert.deepEqual([...tracker1.getUnreadIds()], ["a12", "a15", "a20"]);

    // Read C (ord 20) while leaving A (ord 12) and B (ord 15) unread.
    assert.equal(tracker1.markRead("a20"), true);
    assert.equal(tracker1.getLastReadOrdinal(), 10);
    assert.deepEqual(store1.readState?.("sess-legacy"), {
      lastReadOrdinal: 10,
      readOrdinalsAbove: [20],
    });

    // Simulate full browser refresh with a brand-new store reading from storage.
    const store2 = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      maxOrdinalsAbove: 3,
      now: () => 3_000,
    });
    const tracker2 = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-legacy",
      highWaterStore: store2,
    });
    tracker2.sync({
      messages: page,
      baselineReady: true,
      isActivelyFollowing: false,
    });
    // C (a20) must NOT be re-enqueued after refresh; A & B remain unread.
    assert.deepEqual([...tracker2.getUnreadIds()], ["a12", "a15"]);
    assert.equal(tracker2.isUnread("a20"), false);

    // Reading A and B unblocks contiguous watermark to 20 and prunes `readOrdinalsAbove`.
    assert.equal(tracker2.markRead("a12"), true);
    assert.equal(tracker2.getLastReadOrdinal(), 12);
    assert.equal(tracker2.markRead("a15"), true);
    assert.equal(tracker2.getLastReadOrdinal(), 20);
    assert.deepEqual(store2.readState?.("sess-legacy"), {
      lastReadOrdinal: 20,
      readOrdinalsAbove: [],
    });

    // Cap enforcement keeps only the newest `maxOrdinalsAbove` ordinals strictly > watermark.
    store2.syncReadOrdinalsAbove?.("sess-legacy", [5, 20, 25, 21, 23, 22, 24, 24]);
    assert.deepEqual(store2.readState?.("sess-legacy"), {
      lastReadOrdinal: 20,
      readOrdinalsAbove: [23, 24, 25],
    });

    // Calling syncReadOrdinalsAbove on a missing/evicted thread with empty ordinals
    // must NOT write a bogus `lastReadOrdinal: 0` entry, and with non-empty ordinals
    // must preserve the caller's fallback watermark.
    assert.deepEqual(store2.syncReadOrdinalsAbove?.("sess-missing", []), []);
    assert.equal(store2.read("sess-missing"), null);
    assert.deepEqual(store2.syncReadOrdinalsAbove?.("sess-evicted", [45], 30), [45]);
    assert.deepEqual(store2.readState?.("sess-evicted"), {
      lastReadOrdinal: 30,
      readOrdinalsAbove: [45],
    });
  });

  it("refuses to advance contiguous watermark across an unverified earlier pagination gap after tail-only refresh, then recovers earlier unreads on upward pagination", () => {
    const { storage } = createMemoryStorage();
    const store1 = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: () => 1_000,
    });
    store1.advance("sess-gap", 10);

    // Refresh loads ONLY the tail page [30..32] while `hasMoreOlder: true`
    // (earlier unread A at ord 12 is still unloaded in (10, 30)).
    const tracker1 = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-gap",
      highWaterStore: store1,
    });
    const tailPage = [
      makeMessage({ id: "a30", threadId: "sess-gap", ordinal: 30 }),
      makeMessage({ id: "a31", threadId: "sess-gap", ordinal: 31 }),
      makeMessage({ id: "a32", threadId: "sess-gap", ordinal: 32 }),
    ];
    tracker1.sync({
      messages: tailPage,
      baselineReady: true,
      isActivelyFollowing: false,
      hasMoreOlder: true,
    });
    assert.deepEqual([...tracker1.getUnreadIds()], ["a30", "a31", "a32"]);

    // User reads the entire tail page and receives a live reply a33 while following.
    assert.equal(tracker1.markRead("a30"), true);
    assert.equal(tracker1.markRead("a31"), true);
    assert.equal(tracker1.markRead("a32"), true);
    tracker1.sync({
      messages: [
        ...tailPage,
        makeMessage({ id: "a33", threadId: "sess-gap", ordinal: 33 }),
      ],
      baselineReady: true,
      isActivelyFollowing: true,
      hasMoreOlder: true,
    });
    // Contiguous high-water MUST stay at 10 (cannot leap over unloaded (10, 30)),
    // while [30, 31, 32, 33] are persisted in `readOrdinalsAbove`.
    assert.equal(tracker1.getUnreadIds().size, 0);
    assert.equal(tracker1.getLastReadOrdinal(), 10);
    assert.deepEqual(store1.readState?.("sess-gap"), {
      lastReadOrdinal: 10,
      readOrdinalsAbove: [30, 31, 32, 33],
    });

    // Second refresh loading [31..33] does NOT re-remind [31..33], and still guards (10, 31).
    const store2 = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: () => 2_000,
    });
    const tracker2 = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-gap",
      highWaterStore: store2,
    });
    tracker2.sync({
      messages: [
        makeMessage({ id: "a31", threadId: "sess-gap", ordinal: 31 }),
        makeMessage({ id: "a32", threadId: "sess-gap", ordinal: 32 }),
        makeMessage({ id: "a33", threadId: "sess-gap", ordinal: 33 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
      hasMoreOlder: true,
    });
    assert.equal(tracker2.getUnreadIds().size, 0);
    assert.equal(tracker2.getLastReadOrdinal(), 10);

    // User paginates upward and loads [10, 12 (A), 30..33]:
    // - a12 (> 10 and not in readOrdinalsAbove) is recovered as unread!
    // - a30 (in readOrdinalsAbove) is NOT falsely re-enqueued!
    // - Reaching ord 10 closes the earlier gap.
    tracker2.sync({
      messages: [
        makeMessage({ id: "a10", threadId: "sess-gap", ordinal: 10 }),
        makeMessage({ id: "a12", threadId: "sess-gap", ordinal: 12 }),
        makeMessage({ id: "a30", threadId: "sess-gap", ordinal: 30 }),
        makeMessage({ id: "a31", threadId: "sess-gap", ordinal: 31 }),
        makeMessage({ id: "a32", threadId: "sess-gap", ordinal: 32 }),
        makeMessage({ id: "a33", threadId: "sess-gap", ordinal: 33 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
      hasMoreOlder: true,
    });
    assert.deepEqual([...tracker2.getUnreadIds()], ["a12"]);
    assert.equal(tracker2.isUnread("a30"), false);
    assert.equal(tracker2.getLastReadOrdinal(), 10);

    // Reading A (a12) finally advances contiguous watermark all the way to 33 and clears `readOrdinalsAbove`.
    assert.equal(tracker2.markRead("a12"), true);
    assert.equal(tracker2.getUnreadIds().size, 0);
    assert.equal(tracker2.getLastReadOrdinal(), 33);
    assert.deepEqual(store2.readState?.("sess-gap"), {
      lastReadOrdinal: 33,
      readOrdinalsAbove: [],
    });
  });

  it("lifts the unverified earlier gap once older history is exhausted (hasMoreOlder: false) and guards reconnect snapshot jumps", () => {
    const { storage } = createMemoryStorage();
    const store = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    store.advance("sess-exhaust", 10);

    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-exhaust",
      highWaterStore: store,
    });
    tracker.sync({
      messages: [makeMessage({ id: "a20", threadId: "sess-exhaust", ordinal: 20 })],
      baselineReady: true,
      isActivelyFollowing: false,
      hasMoreOlder: true,
    });
    assert.equal(tracker.markRead("a20"), true);
    assert.equal(tracker.getLastReadOrdinal(), 10);

    // Server reports no older pages exist (`hasMoreOlder: false`): watermark advances to 20.
    tracker.sync({
      messages: [makeMessage({ id: "a20", threadId: "sess-exhaust", ordinal: 20 })],
      baselineReady: true,
      isActivelyFollowing: false,
      hasMoreOlder: false,
    });
    assert.equal(tracker.getLastReadOrdinal(), 20);
    assert.deepEqual(store.readState?.("sess-exhaust"), {
      lastReadOrdinal: 20,
      readOrdinalsAbove: [],
    });

    // Reconnect snapshot jumps ahead from 20 to [50..51] with `hasMoreOlder: true`:
    // reading 50..51 must NOT leap over skipped (20, 50).
    tracker.sync({
      messages: [
        makeMessage({ id: "a50", threadId: "sess-exhaust", ordinal: 50 }),
        makeMessage({ id: "a51", threadId: "sess-exhaust", ordinal: 51 }),
      ],
      baselineReady: true,
      isActivelyFollowing: false,
      hasMoreOlder: true,
    });
    assert.equal(tracker.markRead("a50"), true);
    assert.equal(tracker.markRead("a51"), true);
    assert.equal(tracker.getLastReadOrdinal(), 20);
    assert.deepEqual(store.readState?.("sess-exhaust"), {
      lastReadOrdinal: 20,
      readOrdinalsAbove: [50, 51],
    });
  });

  it("pauses unread dwell read acknowledgement while an ancestor conversation section is inert (narrow-screen right rail overlay)", () => {
    const inertSection = { inert: true, parentElement: null };
    const viewportNode = { inert: false, parentElement: inertSection };
    assert.equal(isElementOrAncestorInert(viewportNode), true);
    assert.equal(
      isElementOrAncestorInert({
        hasAttribute: (name: string) => name === "inert",
        parentElement: null,
      }),
      true,
    );
    assert.equal(
      isElementOrAncestorInert({ inert: false, parentElement: null }),
      false,
    );

    assert.equal(
      isUserAttentive({
        paneVisible: true,
        documentHidden: false,
        hasFocus: true,
        viewportInert: true,
      }),
      false,
    );

    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-inert",
      highWaterStore,
    });
    const harness = createFakeViewportHarness({
      viewportHeight: 600,
      dockHeight: 100,
    });

    let overlayInert = false;
    const isAttentiveNow = () =>
      isUserAttentive({
        paneVisible: true,
        documentHidden: false,
        hasFocus: true,
        viewportInert: overlayInert,
      });

    const controller = createUnreadReplyViewportController({
      checkUserAttentive: isAttentiveNow,
      createObserver: (cb, opts) =>
        harness.createObserver(cb as never, opts) as never,
      getDockRect: () => harness.dockRect,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    const base = [makeMessage({ id: "a1", threadId: "sess-inert", ordinal: 1 })];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });

    // Overlay opens (`inert = true`): arriving reply a2 MUST be queued as unread
    // and MUST NOT acknowledge read while covered by the overlay.
    overlayInert = true;
    tracker.sync({
      messages: [
        ...base,
        makeMessage({ id: "a2", threadId: "sess-inert", ordinal: 2 }),
      ],
      baselineReady: true,
      isActivelyFollowing: isAttentiveNow(),
    });
    assert.equal(tracker.isUnread("a2"), true);

    harness.addMessage("a2", 80, 150);
    controller.sync({
      tracker,
      isUserAttentive: isAttentiveNow(),
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 3);
    assert.equal(tracker.isUnread("a2"), true);
    assert.equal(tracker.getLastReadOrdinal(), 1);

    // Overlay closes (`inert = false`): dwell starts, then overlay re-opens mid-dwell
    // before 140ms completes -> read MUST still be cancelled!
    overlayInert = false;
    controller.sync({
      tracker,
      isUserAttentive: isAttentiveNow(),
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });
    scheduler.advanceBy(Math.floor(UNREAD_SHIMMER_DWELL_MS / 2));
    overlayInert = true;
    controller.sync({
      tracker,
      isUserAttentive: isAttentiveNow(),
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS * 2);
    assert.equal(tracker.isUnread("a2"), true);
    assert.equal(tracker.getLastReadOrdinal(), 1);

    // Overlay closes cleanly for a full dwell -> a2 is marked read and watermark advances to 2.
    overlayInert = false;
    controller.sync({
      tracker,
      isUserAttentive: isAttentiveNow(),
      viewport: harness.viewport,
      resolveMessageDom: harness.resolveMessageDom,
    });
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.isUnread("a2"), false);
    assert.equal(tracker.getLastReadOrdinal(), 2);
  });
});

describe("decoupled shimmer stagger and downward scroll-past read progression", () => {
  it("commits markRead immediately at dwell end without waiting for shimmer stagger, and cancels pending shimmers on blur or viewport swap", () => {
    const scheduler = createFakeScheduler();
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
      now: scheduler.now,
    });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-decoupled",
      highWaterStore,
    });
    const harnessA = createFakeViewportHarness({ viewportHeight: 800, dockHeight: 100 });
    const harnessB = createFakeViewportHarness({ viewportHeight: 800, dockHeight: 100 });
    const msg = (id: string, ordinal: number) =>
      makeMessage({ id, threadId: "sess-decoupled", ordinal });

    let attentive = true;
    let activeHarness = harnessA;
    const syncCtrl = (h = activeHarness) => {
      activeHarness = h;
      controller.sync({
        tracker,
        isUserAttentive: attentive,
        viewport: h.viewport,
        resolveMessageDom: h.resolveMessageDom,
      });
    };
    const controller = createUnreadReplyViewportController({
      checkUserAttentive: () => attentive,
      createObserver: (cb, opts) =>
        (opts.root === harnessA.viewport ? harnessA : harnessB).createObserver(
          cb as never,
          opts,
        ) as never,
      getDockRect: (vp) => (vp === harnessA.viewport ? harnessA.dockRect : harnessB.dockRect),
      onUnreadChanged: () => syncCtrl(),
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
    });

    const base = [msg("a1", 1)];
    tracker.sync({ messages: base, baselineReady: true, isActivelyFollowing: true });
    const [a2, a3, a4, a5] = ["a2", "a3", "a4", "a5"].map((id, i) =>
      harnessA.addMessage(id, 20 + i * 160, 140),
    );
    const firstBurst = [...base, ...["a2", "a3", "a4", "a5"].map((id, i) => msg(id, 2 + i))];
    tracker.sync({ messages: firstBurst, baselineReady: true, isActivelyFollowing: false });
    syncCtrl(harnessA);

    // Dwell end marks all 4 read immediately while shimmer still staggers.
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.equal(tracker.getUnreadIds().size, 0);
    assert.equal(tracker.getLastReadOrdinal(), 5);
    assert.equal(highWaterStore.read("sess-decoupled"), 5);
    assert.deepEqual([a2.shimmerStarts, a3.shimmerStarts, a4.shimmerStarts, a5.shimmerStarts], [1, 0, 0, 0]);

    // Scrolling a4 off-screen before its stagger skips shimmer without reverting read state.
    a4.top = -400;
    scheduler.advanceBy(UNREAD_SHIMMER_STAGGER_MS * 3);
    assert.deepEqual([a2.shimmerStarts, a3.shimmerStarts, a4.shimmerStarts, a5.shimmerStarts], [1, 1, 0, 1]);

    // Viewport swap cancels pending staggered shimmers for the old viewport.
    const a6 = harnessA.addMessage("a6", 20, 140);
    const a7 = harnessA.addMessage("a7", 180, 140);
    const secondBurst = [...firstBurst, msg("a6", 6), msg("a7", 7)];
    tracker.sync({ messages: secondBurst, baselineReady: true, isActivelyFollowing: false });
    scheduler.advanceBy(500);
    syncCtrl(harnessA);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.deepEqual([a6.shimmerStarts, a7.shimmerStarts], [1, 0]);

    const a8 = harnessB.addMessage("a8", 20, 140);
    const a9 = harnessB.addMessage("a9", 180, 140);
    tracker.sync({
      messages: [...secondBurst, msg("a8", 8), msg("a9", 9)],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    syncCtrl(harnessB);
    scheduler.advanceBy(UNREAD_SHIMMER_DWELL_MS);
    assert.deepEqual([a7.shimmerStarts, a8.shimmerStarts, a9.shimmerStarts], [0, 1, 0]);

    // Losing attention cancels live pending staggered shimmer (a9) without reverting read state.
    attentive = false;
    syncCtrl(harnessB);
    scheduler.advanceBy(UNREAD_SHIMMER_STAGGER_MS * 2);
    assert.equal(a9.shimmerStarts, 0);
    assert.equal(tracker.getLastReadOrdinal(), 9);
  });

  it("collects mounted and unmounted rows above viewport on downward scroll without touching unloaded pages", () => {
    const { storage } = createMemoryStorage();
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-down-scroll",
      highWaterStore: createThreadReadHighWaterStore({ storage, getAccountId: () => "acct-1" }),
    });
    const msg = (id: string, ordinal: number) =>
      makeMessage({ id, threadId: "sess-down-scroll", ordinal });
    const rect = (top: number, height: number) => ({
      top,
      bottom: top + height,
      left: 0,
      right: 800,
      width: 800,
      height,
    });

    tracker.sync({ messages: [msg("a10", 10)], baselineReady: true, isActivelyFollowing: true });
    // Unloaded earlier unread a20 remains off-page after jumping to newer page [a45, a50, a55].
    tracker.sync({
      messages: [msg("a10", 10), msg("a20", 20)],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    tracker.sync({
      messages: [msg("a45", 45), msg("a50", 50), msg("a55", 55)],
      baselineReady: true,
      isActivelyFollowing: false,
      hasMoreOlder: true,
    });

    const viewportRect = rect(0, 600);
    const dockRect = rect(500, 100);
    const rowIndices = new Map([["a45", 2], ["a50", 6], ["a55", 12]]);
    const passed = collectLoadedUnreadIdsAboveViewport({
      digest: tracker.getDigest(),
      viewportRect,
      dockRect,
      windowStart: 5,
      getRowRect: (id) => (id === "a50" ? rect(-220, 180) : id === "a55" ? rect(620, 180) : null),
      getRowIndex: (id) => rowIndices.get(id),
    });

    // Collects virtualized-above a45 and mounted-above a50, never unloaded off-page a20.
    assert.deepEqual(passed, ["a45", "a50"]);
    assert.equal(tracker.markManyRead(passed), 2);
    assert.deepEqual([...tracker.getUnreadIds()], ["a20", "a55"]);

    const below = collectUnreadIdsBelowViewport({
      digest: tracker.getDigest(),
      viewportRect,
      dockRect,
      windowEnd: 10,
      getRowRect: () => null,
      getRowIndex: (id) => rowIndices.get(id),
      getUnreadOrdinal: (id) => tracker.getUnreadOrdinal(id),
      loadedMinOrdinal: 45,
      loadedMaxOrdinal: 55,
    });
    assert.deepEqual(below, ["a55"]);
  });

  it("markManyRead persists contiguous high-water in a single storage write", () => {
    const { storage } = createMemoryStorage();
    let setItemCalls = 0;
    const origSetItem = storage.setItem.bind(storage);
    storage.setItem = (key: string, value: string) => {
      setItemCalls += 1;
      origSetItem(key, value);
    };
    const highWaterStore = createThreadReadHighWaterStore({ storage, getAccountId: () => "acct-1" });
    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "sess-batch-flush",
      highWaterStore,
    });
    const msg = (id: string, ordinal: number) =>
      makeMessage({ id, threadId: "sess-batch-flush", ordinal });

    tracker.sync({ messages: [msg("a1", 1)], baselineReady: true, isActivelyFollowing: true });
    tracker.sync({
      messages: [msg("a1", 1), ...["a2", "a3", "a4", "a5"].map((id, i) => msg(id, 2 + i))],
      baselineReady: true,
      isActivelyFollowing: false,
    });
    setItemCalls = 0;

    assert.equal(tracker.markManyRead(["a2", "a3", "a4", "a5", "a5", "missing"]), 4);
    assert.equal(tracker.getUnreadIds().size, 0);
    assert.equal(tracker.getLastReadOrdinal(), 5);
    assert.equal(highWaterStore.read("sess-batch-flush"), 5);
    assert.equal(setItemCalls, 1);
  });

  it("caps stored unreadReplies per thread and coalesces debounced storage writes", async () => {
    const { map, storage } = createMemoryStorage();
    let setItemCalls = 0;
    const origSetItem = storage.setItem.bind(storage);
    storage.setItem = (key: string, value: string) => {
      setItemCalls += 1;
      origSetItem(key, value);
    };
    let accountId = "acct-debounce";
    const store = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => accountId,
      maxUnreadReplies: 5,
      persistDebounceMs: 25,
    });

    store.seedIfMissing("t-cap", 1);
    store.updateUnreadReplies?.("t-cap", [
      ["m2", 2],
      ["m3", 3],
      ["m4", 4],
      ["m5", 5],
      ["m6", 6],
      ["m7", 7],
      ["m8", 8],
    ]);
    // Only the newest 5 unread replies are kept, and writes are deferred instead of synchronous.
    assert.deepEqual(store.readUnreadReplies?.("t-cap"), [
      ["m4", 4],
      ["m5", 5],
      ["m6", 6],
      ["m7", 7],
      ["m8", 8],
    ]);
    assert.equal(setItemCalls, 0);

    // Burst of further updates coalesces into a single deferred write.
    store.advance("t-cap", 4);
    store.updateUnreadReplies?.("t-cap", [["m9", 9]]);
    assert.equal(setItemCalls, 0);
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(setItemCalls, 1);

    // Switching accounts flushes any pending write before hydrating the next account.
    store.updateUnreadReplies?.("t-cap", [["m10", 10]]);
    assert.equal(setItemCalls, 1);
    accountId = "acct-other";
    assert.equal(store.read("t-cap"), null);
    assert.equal(setItemCalls, 2);
    assert.ok(map.has(`${THREAD_READ_ORDINAL_STORAGE_KEY_PREFIX}:acct-debounce`));

    // Pending write is canceled cleanly on resetMemory().
    store.seedIfMissing("t-cancel", 2);
    store.resetMemory();
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(setItemCalls, 2);
  });

  it("flushes debounced unread writes on suspendLocalReadCache() but drops them on clearLocalReadCache() and cross-window logout/switch", async () => {
    const {
      ACCOUNT_MARKER_KEY,
      clearLocalReadCache,
      setLocalReadCacheAccount,
      suspendLocalReadCache,
    } = await import("../localReadCache.ts");
    const { threadReadHighWaterStore } = await import("./threadReadPosition.ts");
    const { map, storage } = createMemoryStorage();
    const browserStorage = {
      ...storage,
      get length() {
        return map.size;
      },
      key(index: number) {
        return [...map.keys()][index] ?? null;
      },
    };
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: browserStorage });
    try {
      // 1. Page refresh within 350ms: suspendLocalReadCache() must flush pending debounced writes before resetMemory().
      setLocalReadCacheAccount("acct-b3");
      threadReadHighWaterStore.seedIfMissing("t-refresh", 1);
      threadReadHighWaterStore.updateUnreadReplies?.("t-refresh", [["m2", 2]]);
      const storageKey = `${THREAD_READ_ORDINAL_STORAGE_KEY_PREFIX}:acct-b3`;
      assert.equal(map.has(storageKey), false);

      suspendLocalReadCache();
      assert.equal(map.has(storageKey), true);
      assert.ok(map.get(storageKey)!.includes("m2"));

      // 2. Real logout within 350ms: clearLocalReadCache() cancels pending write and leaves storage clean.
      setLocalReadCacheAccount("acct-b3");
      threadReadHighWaterStore.updateUnreadReplies?.("t-refresh", [["m3", 3]]);
      clearLocalReadCache();
      assert.equal(map.has(storageKey), false);
      await new Promise((resolve) => setTimeout(resolve, 400));
      assert.equal(map.has(storageKey), false);

      // 3. Cross-window logout (marker removed in localStorage) before 350ms timer fires must NOT resurrect old unread data.
      setLocalReadCacheAccount("acct-s2");
      const s2Key = `${THREAD_READ_ORDINAL_STORAGE_KEY_PREFIX}:acct-s2`;
      threadReadHighWaterStore.seedIfMissing("t-cross", 1);
      threadReadHighWaterStore.updateUnreadReplies?.("t-cross", [["m4", 4]]);
      map.delete(ACCOUNT_MARKER_KEY);
      threadReadHighWaterStore.flushPersist?.();
      assert.equal(map.has(s2Key), false);

      // 4. Cross-window account switch (marker changed to another account) must also block deferred write.
      setLocalReadCacheAccount("acct-s2-old");
      const s2OldKey = `${THREAD_READ_ORDINAL_STORAGE_KEY_PREFIX}:acct-s2-old`;
      threadReadHighWaterStore.seedIfMissing("t-cross-2", 1);
      threadReadHighWaterStore.updateUnreadReplies?.("t-cross-2", [["m5", 5]]);
      map.set(ACCOUNT_MARKER_KEY, "acct-s2-new");
      threadReadHighWaterStore.flushPersist?.();
      assert.equal(map.has(s2OldKey), false);
    } finally {
      clearLocalReadCache();
      if (prevStorage) Object.defineProperty(globalThis, "localStorage", prevStorage);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  it("handles restricted localStorage and indexedDB getters throwing SecurityError without failing cache cleanup or persist checks", async () => {
    const {
      clearLocalReadCache,
      getLocalReadCacheAccount,
      isLocalReadCacheAccountCurrentForPersist,
      setLocalReadCacheAccount,
      suspendLocalReadCache,
    } = await import("../localReadCache.ts");
    const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    const prevIdb = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      get() {
        throw new DOMException("blocked", "SecurityError");
      },
    });
    try {
      assert.doesNotThrow(() => setLocalReadCacheAccount("acct-sec"));
      assert.equal(getLocalReadCacheAccount(), "acct-sec");
      assert.equal(isLocalReadCacheAccountCurrentForPersist("acct-sec"), true);
      assert.doesNotThrow(() => suspendLocalReadCache());
      assert.equal(getLocalReadCacheAccount(), "");
      assert.doesNotThrow(() => clearLocalReadCache());
      assert.equal(getLocalReadCacheAccount(), "");
    } finally {
      if (prevStorage) Object.defineProperty(globalThis, "localStorage", prevStorage);
      else Reflect.deleteProperty(globalThis, "localStorage");
      if (prevIdb) Object.defineProperty(globalThis, "indexedDB", prevIdb);
      else Reflect.deleteProperty(globalThis, "indexedDB");
      clearLocalReadCache();
    }
  });

  it("does not offer a downward jump past the cached tail while following on tab return", () => {
    const input = {
      digest: { count: 1, overflowed: false, maxCount: 32, firstUnreadId: "a2", unreadIds: ["a2"] },
      viewportRect: { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 },
      windowEnd: 1,
      getRowRect: () => null,
      getRowIndex: () => undefined,
      getUnreadOrdinal: () => 2,
      loadedMaxOrdinal: 1,
    };
    assert.deepEqual(collectUnreadIdsBelowViewport({ ...input, isFollowingLiveTail: true }), []);
    assert.deepEqual(collectUnreadIdsBelowViewport({ ...input, isFollowingLiveTail: false }), ["a2"]);
  });

  it("offers no loaded tail replies while following live tail across monitor blur/refocus", () => {
    const viewport = { top: 0, bottom: 600, left: 0, right: 800, width: 800, height: 600 };
    const dock = { top: 500, bottom: 600, left: 0, right: 800, width: 800, height: 100 };
    const digest: UnreadAssistantDigest = {
      count: 1,
      overflowed: false,
      maxCount: 32,
      firstUnreadId: "a2",
      unreadIds: ["a2"],
    };
    const rowRects = new Map([
      ["a2", { top: 510, bottom: 590, left: 0, right: 800, width: 800, height: 80 }],
    ]);
    const rowIndex = new Map([["a2", 1]]);

    // While following the live tail (e.g. blurred across monitors or mid-chase),
    // a loaded tail reply sitting behind .chat-dock must not show a false "below" pill.
    const liveTailBelow = collectUnreadIdsBelowViewport({
      digest,
      isFollowingLiveTail: true,
      viewportRect: viewport,
      dockRect: dock,
      windowEnd: 2,
      getRowRect: (id) => rowRects.get(id) ?? null,
      getRowIndex: (id) => rowIndex.get(id),
    });
    assert.deepEqual(liveTailBelow, []);

    // Once detached (user scrolled up), the same reply below the effective viewport shows "below".
    const detachedBelow = collectUnreadIdsBelowViewport({
      digest,
      isFollowingLiveTail: false,
      viewportRect: viewport,
      dockRect: dock,
      windowEnd: 2,
      getRowRect: (id) => rowRects.get(id) ?? null,
      getRowIndex: (id) => rowIndex.get(id),
    });
    assert.deepEqual(detachedBelow, ["a2"]);

    // Unmounted rows past windowEnd still report "below" even if isFollowingLiveTail is true.
    const offWindowBelow = collectUnreadIdsBelowViewport({
      digest: { ...digest, firstUnreadId: "a3", unreadIds: ["a3"] },
      isFollowingLiveTail: true,
      viewportRect: viewport,
      dockRect: dock,
      windowEnd: 2,
      getRowRect: () => null,
      getRowIndex: () => 2,
    });
    assert.deepEqual(offWindowBelow, ["a3"]);
  });

  it("checks rawMessages boundaries in mayHaveEarlierUnreadReply when projected page is empty", () => {
    const read = { lastReadOrdinal: 1, readOrdinalsAbove: [] };
    const rawTool = makeMessage({ id: "tool-10", ordinal: 10, threadId: "t", kind: "tool_call" });
    assert.equal(
      mayHaveEarlierUnreadReply({
        messages: [],
        rawMessages: [rawTool],
        threadId: "t",
        read,
        hasMoreOlder: true,
      }),
      true,
    );
    const rawAdjacent = makeMessage({ id: "tool-2", ordinal: 2, threadId: "t", kind: "tool_call" });
    assert.equal(
      mayHaveEarlierUnreadReply({
        messages: [],
        rawMessages: [rawAdjacent],
        threadId: "t",
        read,
        hasMoreOlder: true,
      }),
      false,
    );
  });

  it("acknowledges loaded unreads on window refocus at bottom only when unobstructed (never while inert or after tab hide)", async () => {
    const { JSDOM } = await import("jsdom");
    const { act, createElement } = await import("react");
    const { clearLocalReadCache, setLocalReadCacheAccount } = await import("../localReadCache.ts");
    const { threadReadHighWaterStore } = await import("./threadReadPosition.ts");
    const { window } = new JSDOM("<main></main>", { pretendToBeVisual: true });
    const previous = Object.getOwnPropertyDescriptors(globalThis);
    const globals = { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true };
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, value });
    }
    let focused = true;
    let hidden = false;
    window.document.hasFocus = () => focused;
    Object.defineProperty(window.document, "hidden", { configurable: true, get: () => hidden });
    setLocalReadCacheAccount("acct-refocus-inert");
    threadReadHighWaterStore.resetMemory();
    try {
      const { createRoot } = await import("react-dom/client");
      const { useUnreadAssistantReplyShimmer } = await import("./useUnreadAssistantReplyShimmer.ts");
      const hostSection = window.document.createElement("section");
      const viewport = window.document.createElement("div");
      viewport.className = "chat-viewport";
      const listRef = { current: window.document.createElement("div") };
      viewport.append(listRef.current);
      hostSection.append(viewport);
      window.document.body.append(hostSection);
      const root = createRoot(window.document.querySelector("main")!);
      let latestCount = -1;
      let latestHandle: ReturnType<typeof useUnreadAssistantReplyShimmer> | null = null;
      const makeReply = (id: string, ordinal: number) =>
        makeMessage({ id, ordinal, threadId: "t-refocus" });
      function Probe({ count }: { count: number }) {
        const messages = Array.from({ length: count }, (_, i) => makeReply(`r${i + 1}`, i + 1));
        latestHandle = useUnreadAssistantReplyShimmer({
          enabled: true,
          threadId: "t-refocus",
          messages,
          rawMessages: messages,
          baselineReady: true,
          paneVisible: true,
          followEndMode: "following",
          isAtLiveBottom: true,
          listRef,
          rowIndexByMessageId: new Map(),
          windowStart: 0,
          windowEnd: count,
          onUnreadDigestChange: (digest) => {
            latestCount = digest.count;
          },
        });
        return null;
      }
      const render = (count: number) =>
        act(async () => root.render(createElement(Probe, { count })));
      try {
        await render(1);
        assert.equal(latestCount, 0);
        assert.equal(threadReadHighWaterStore.read("t-refocus"), 1);

        // 1. Overlay covers the conversation (`inert`), window blurs and refocuses:
        //    unread replies must NEVER be marked read.
        hostSection.setAttribute("inert", "");
        focused = false;
        await act(async () => {
          window.dispatchEvent(new window.Event("blur"));
        });
        await render(3);
        assert.equal(latestCount, 2);
        focused = true;
        await act(async () => {
          window.dispatchEvent(new window.Event("focus"));
        });
        assert.equal(latestCount, 2);
        assert.equal(threadReadHighWaterStore.read("t-refocus"), 1);
        // Direct acknowledgeLoadedUnreads must also refuse while inert.
        await act(async () => {
          latestHandle!.acknowledgeLoadedUnreads();
        });
        assert.equal(latestCount, 2);
        assert.equal(threadReadHighWaterStore.read("t-refocus"), 1);

        // 2. Unobstructed window blurs, new reply arrives, and window refocuses at bottom:
        //    loaded unreads are acknowledged.
        hostSection.removeAttribute("inert");
        await render(3);
        focused = false;
        await act(async () => {
          window.dispatchEvent(new window.Event("blur"));
        });
        await render(4);
        assert.equal(latestCount, 3);
        focused = true;
        await act(async () => {
          window.dispatchEvent(new window.Event("focus"));
        });
        assert.equal(latestCount, 0);
        assert.equal(threadReadHighWaterStore.read("t-refocus"), 4);

        // 3. Switching away to another browser tab (`hidden = true`) and returning
        //    does NOT auto-acknowledge (tab return hands off to open-at-first-unread).
        focused = false;
        await act(async () => {
          window.dispatchEvent(new window.Event("blur"));
        });
        hidden = true;
        await act(async () => {
          window.document.dispatchEvent(new window.Event("visibilitychange"));
        });
        await render(5);
        assert.equal(latestCount, 1);
        hidden = false;
        focused = true;
        await act(async () => {
          window.document.dispatchEvent(new window.Event("visibilitychange"));
          window.dispatchEvent(new window.Event("focus"));
        });
        assert.equal(latestCount, 1);
        assert.equal(threadReadHighWaterStore.read("t-refocus"), 4);
      } finally {
        await act(async () => root.unmount());
      }
    } finally {
      window.close();
      clearLocalReadCache();
      threadReadHighWaterStore.resetMemory();
      for (const key of Object.keys(globals)) {
        if (previous[key]) Object.defineProperty(globalThis, key, previous[key]!);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });

  it("reads what the reader scrolls to in an unfocused window, and nothing once they stop scrolling", async (t) => {
    const { JSDOM } = await import("jsdom");
    const { act, createElement } = await import("react");
    const { clearLocalReadCache, setLocalReadCacheAccount } = await import("../localReadCache.ts");
    const { threadReadHighWaterStore } = await import("./threadReadPosition.ts");
    const { window } = new JSDOM("<main></main>", { pretendToBeVisual: true });
    const previous = Object.getOwnPropertyDescriptors(globalThis);
    class IntersectionObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    const globals = { window, document: window.document, IntersectionObserver, IS_REACT_ACT_ENVIRONMENT: true };
    for (const [key, value] of Object.entries(globals)) {
      Object.defineProperty(globalThis, key, { configurable: true, value });
    }
    window.document.hasFocus = () => false;
    let now = 0;
    t.mock.method(performance, "now", () => now);
    const frames: (() => void)[] = [];
    const timers = new Map<number, () => void>();
    let timerId = 0;
    window.requestAnimationFrame = ((run: () => void) => frames.push(run)) as typeof window.requestAnimationFrame;
    window.setTimeout = ((run: () => void) => {
      timers.set(++timerId, run);
      return timerId;
    }) as unknown as typeof window.setTimeout;
    window.clearTimeout = ((id: number) => void timers.delete(id)) as typeof window.clearTimeout;
    setLocalReadCacheAccount("acct-unfocused-scroll");
    threadReadHighWaterStore.resetMemory();
    try {
      const { createRoot } = await import("react-dom/client");
      const { noteReaderScroll, useUnreadAssistantReplyShimmer } = await import("./useUnreadAssistantReplyShimmer.ts");
      const box = (top: number, height: number) =>
        ({ top, bottom: top + height, left: 0, right: 700, width: 700, height }) as DOMRect;
      const viewport = window.document.createElement("div");
      viewport.className = "chat-viewport";
      viewport.getBoundingClientRect = () => box(0, 600);
      const listRef = { current: window.document.createElement("div") };
      viewport.append(listRef.current);
      window.document.body.append(viewport);
      const tops = new Map([["r1", 0], ["r2", 900], ["r3", 1_800]]);
      for (const id of tops.keys()) {
        const row = window.document.createElement("div");
        row.className = "chat-row";
        row.dataset.assistantMarkdown = "true";
        row.dataset.chatMessage = id;
        const body = window.document.createElement("div");
        body.className = "chat-markdown";
        body.getBoundingClientRect = () => box(tops.get(id)!, 60);
        row.append(body);
        listRef.current.append(row);
      }
      const root = createRoot(window.document.querySelector("main")!);
      let digest: UnreadAssistantDigest | null = null;
      let handle: ReturnType<typeof useUnreadAssistantReplyShimmer> | null = null;
      function Probe({ count }: { count: number }) {
        const messages = Array.from({ length: count }, (_, i) =>
          makeMessage({ id: `r${i + 1}`, ordinal: i + 1, threadId: "t-unfocused" }));
        handle = useUnreadAssistantReplyShimmer({
          enabled: true, threadId: "t-unfocused", messages, rawMessages: messages, baselineReady: true,
          paneVisible: true, followEndMode: "detached", isAtLiveBottom: false, listRef,
          rowIndexByMessageId: new Map(messages.map((message, index) => [message.id, index])),
          windowStart: 0, windowEnd: count, onUnreadDigestChange: (next) => { digest = next; },
        });
        return null;
      }
      const render = (count: number) => act(async () => root.render(createElement(Probe, { count })));
      /** Moves the rows, then lets the frame and the read dwell run. */
      const scroll = (by: number, options: { reader: boolean; reachedEnd?: boolean }) =>
        act(async () => {
          for (const [id, top] of tops) tops.set(id, top - by);
          if (options.reader) noteReaderScroll(viewport);
          if (options.reachedEnd) handle!.onUserDownwardScroll({ reachedLiveBottom: true });
          viewport.dispatchEvent(new window.Event("scroll"));
          for (const run of frames.splice(0)) run();
          for (const [id, run] of [...timers]) {
            timers.delete(id);
            run();
          }
        });
      try {
        await render(1);
        await render(3);
        assert.deepEqual(digest!.unreadIds, ["r2", "r3"]);

        await scroll(700, { reader: false });
        assert.deepEqual(digest!.unreadIds, ["r2", "r3"], "the page scrolling by itself reads nothing");

        await scroll(10, { reader: true });
        assert.deepEqual(digest!.unreadIds, ["r3"], "a reply that stayed on screen is read");
        assert.deepEqual(digest!.belowUnreadIds, ["r3"]);

        now += 5_000;
        await scroll(700, { reader: false });
        assert.deepEqual(digest!.unreadIds, ["r3"], "the reader may have left since their last scroll");

        await scroll(500, { reader: true, reachedEnd: true });
        assert.deepEqual(digest!.unreadIds, [], "reaching the end reads the rest");
        await scroll(-1_000, { reader: true });
        assert.deepEqual(digest!.belowUnreadIds, [], "scrolling back up does not bring the pill back");
      } finally {
        await act(async () => root.unmount());
      }
    } finally {
      window.close();
      clearLocalReadCache();
      threadReadHighWaterStore.resetMemory();
      for (const key of Object.keys(globals)) {
        if (previous[key]) Object.defineProperty(globalThis, key, previous[key]!);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  });

  it("does not clear unread replies on a focused Matter slice owner message", () => {
    const replyB = makeMessage({ id: "a5", ordinal: 5, threadId: "t1", role: "assistant", text: "Matter B reply" });
    const focusedUserA = {
      ...makeMessage({
        id: "u6",
        ordinal: 6,
        threadId: "t1",
        role: "user",
        text: "Follow-up inside Matter A slice",
      }),
      input: { inputId: "inp-focused-a", inputOrigin: "user" },
    };
    const fullStreamUser = {
      ...makeMessage({
        id: "u7",
        ordinal: 7,
        threadId: "t1",
        role: "user",
        text: "Full-stream message",
      }),
      input: { inputId: "inp-full", inputOrigin: "user" },
    };
    const focusedMap = { "inp-focused-a": "mat_a", "inp-full": "" };
    const read = { lastReadOrdinal: 2, readOrdinalsAbove: [] };

    // Focused Matter owner message must not count as a full-stream owner message.
    assert.equal(
      resolveFirstUnreadReplyId({
        messages: [replyB, focusedUserA],
        threadId: "t1",
        read,
        focusedMatterByInputId: focusedMap,
      }),
      "a5",
    );
    assert.equal(
      hasOwnUserMessageAfter([replyB, focusedUserA], "t1", "a5", focusedMap),
      false,
    );
    assert.equal(
      mayHaveEarlierUnreadReply({
        messages: [replyB, focusedUserA],
        threadId: "t1",
        read,
        hasMoreOlder: true,
        focusedMatterByInputId: focusedMap,
      }),
      true,
    );

    // An ordinary full-stream owner message still clears unread replies before it.
    assert.equal(
      resolveFirstUnreadReplyId({
        messages: [replyB, focusedUserA, fullStreamUser],
        threadId: "t1",
        read,
        focusedMatterByInputId: focusedMap,
      }),
      null,
    );
    assert.equal(
      hasOwnUserMessageAfter([replyB, focusedUserA, fullStreamUser], "t1", "a5", focusedMap),
      true,
    );
  });

  it("holds unread clearing for unconfirmed remote owner inputs until focus mapping is confirmed", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    highWaterStore.advance("t-cross", 2);

    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "t-cross",
      highWaterStore,
    });
    const replyB = makeMessage({ id: "a5", ordinal: 5, threadId: "t-cross", role: "assistant", text: "Matter B reply" });
    const remoteUserA = {
      ...makeMessage({ id: "u6", ordinal: 6, threadId: "t-cross", role: "user", text: "From device 2 in Matter A" }),
      input: { inputId: "inp-remote-a", inputOrigin: "user" },
    };
    const remoteFree = {
      ...makeMessage({ id: "u7", ordinal: 7, threadId: "t-cross", role: "user", text: "Free message from device 2" }),
      input: { inputId: "inp-remote-free", inputOrigin: "user" },
    };

    // Initial sync with Matter B unread reply.
    tracker.sync({
      messages: [replyB],
      baselineReady: true,
      isActivelyFollowing: false,
      focusedMatterByInputId: {},
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a5"]);

    // Device 2 sends a focused message, but the focus mapping hasn't arrived yet.
    // Because inp-remote-a is unconfirmed, unread reply a5 must NOT be cleared.
    tracker.sync({
      messages: [replyB, remoteUserA],
      baselineReady: true,
      isActivelyFollowing: false,
      focusedMatterByInputId: {},
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a5"]);
    assert.equal(highWaterStore.read("t-cross"), 2);

    // Focus mapping arrives confirming inp-remote-a belongs to mat_a -> a5 stays unread.
    tracker.sync({
      messages: [replyB, remoteUserA],
      baselineReady: true,
      isActivelyFollowing: false,
      focusedMatterByInputId: { "inp-remote-a": "mat_a" },
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a5"]);
    assert.equal(highWaterStore.read("t-cross"), 2);

    // Later a confirmed free full-stream message arrives -> clears a5 and advances watermark.
    tracker.sync({
      messages: [replyB, remoteUserA, remoteFree],
      baselineReady: true,
      isActivelyFollowing: false,
      focusedMatterByInputId: { "inp-remote-a": "mat_a", "inp-remote-free": "" },
    });
    assert.deepEqual([...tracker.getUnreadIds()], []);
    assert.equal(highWaterStore.read("t-cross"), 7);
  });

  it("readAboveOnly mode marks only viewed slice replies in readOrdinalsAbove without advancing watermark or seeding 0", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });

    // First-visit guard: no existing read entry -> readAboveOnly must NOT create a 0 entry.
    const freshTracker = createThreadUnreadAssistantReplyTracker({
      threadId: "t-fresh",
      highWaterStore,
    });
    freshTracker.sync({
      messages: [makeMessage({ id: "a4", ordinal: 4, threadId: "t-fresh" })],
      baselineReady: true,
      isActivelyFollowing: true,
      readAboveOnly: true,
    });
    assert.equal(highWaterStore.read("t-fresh"), null);

    // Existing watermark at 2; replyB (ordinal 5, other Matter) and replyA (ordinal 8, focused Matter).
    highWaterStore.advance("t-slice", 2);
    highWaterStore.updateUnreadReplies?.("t-slice", [["a5", 5], ["a8", 8]]);

    const sliceTracker = createThreadUnreadAssistantReplyTracker({
      threadId: "t-slice",
      highWaterStore,
    });
    const replyA = makeMessage({ id: "a8", ordinal: 8, threadId: "t-slice", text: "Matter A reply" });
    sliceTracker.sync({
      messages: [replyA],
      baselineReady: true,
      isActivelyFollowing: true,
      readAboveOnly: true,
    });
    assert.deepEqual([...sliceTracker.getUnreadIds()], ["a8"]);

    // Dwell acknowledges a8: recorded in readOrdinalsAbove, lastReadOrdinal remains 2, a5 stays unread.
    assert.equal(sliceTracker.markRead("a8"), true);
    assert.equal(highWaterStore.read("t-slice"), 2);
    assert.deepEqual(highWaterStore.readState?.("t-slice")?.readOrdinalsAbove, [8]);
    assert.deepEqual(highWaterStore.readUnreadReplies?.("t-slice"), [["a5", 5]]);

    // markAllRead in readAboveOnly mode is a no-op.
    sliceTracker.markAllRead(10);
    assert.equal(highWaterStore.read("t-slice"), 2);
  });

  it("exiting readAboveOnly back to full stream preserves other-Matter replies arrived while focused", () => {
    const { storage } = createMemoryStorage();
    const highWaterStore = createThreadReadHighWaterStore({
      storage,
      getAccountId: () => "acct-1",
    });
    highWaterStore.advance("t-exit", 2);

    const tracker = createThreadUnreadAssistantReplyTracker({
      threadId: "t-exit",
      highWaterStore,
    });
    const baseMsg = makeMessage({ id: "a2", ordinal: 2, threadId: "t-exit", text: "Old reply" });
    // 1. Settle baseline in full stream at ordinal 2.
    tracker.sync({
      messages: [baseMsg],
      baselineReady: true,
      isActivelyFollowing: true,
      readAboveOnly: false,
    });
    assert.deepEqual([...tracker.getUnreadIds()], []);

    // 2. Enter focused Matter A slice (readAboveOnly: true).
    const matterAMsg = makeMessage({ id: "a4", ordinal: 4, threadId: "t-exit", text: "Matter A reply" });
    tracker.sync({
      messages: [matterAMsg],
      baselineReady: true,
      isActivelyFollowing: true,
      readAboveOnly: true,
    });
    tracker.markRead("a4");

    // 3. Exit back to full stream while following bottom; Matter B replies (ordinal 3 and 6)
    // arrived during focus and MUST stay unread instead of being silently consumed.
    const matterBEarly = makeMessage({ id: "a3", ordinal: 3, threadId: "t-exit", text: "Matter B early" });
    const matterBLate = makeMessage({ id: "a6", ordinal: 6, threadId: "t-exit", text: "Matter B late" });
    tracker.sync({
      messages: [baseMsg, matterBEarly, matterAMsg, matterBLate],
      baselineReady: true,
      isActivelyFollowing: true,
      readAboveOnly: false,
    });
    assert.deepEqual([...tracker.getUnreadIds()], ["a3", "a6"]);
    assert.equal(highWaterStore.read("t-exit"), 2);
  });
});
