import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  hasBoundImChannel,
  hasConnectedImChannel,
  imConnectionStore,
  resetImConnectionState,
  setImConnectionAccount,
  syncImConnectionState,
} from "./imConnectionState.ts";
import {
  PROACTIVE_UX_HINT_TOPICS,
  UX_HINT_DISMISS_KEYS,
  claimProactiveUxHint,
  computeHistoricalTaskDiscoveryState,
  dismissUxHint,
  exhaustProactiveUxHintSession,
  getActiveUxGuidanceAccount,
  hasLongRunningTask,
  markInboxHasArchivedFlag,
  markSecondComputerAgentPreselectSeen,
  readDismissedUxHint,
  readInboxHasArchivedFlag,
  readProactiveUxHintSession,
  resetProactiveUxHintSession,
  resetUxGuidanceAccount,
  resolveFloatingProactiveUxHint,
  scopedUxStorageKey,
  setUxGuidanceAccount,
  shouldPreselectAgentsForNewComputer,
  shouldShowImDeliveryHint,
  shouldShowInboxOnboardingEmpty,
} from "./uxDiscoveryGuidance.ts";
import type { ProactiveUxHintTopic } from "./uxDiscoveryGuidance.ts";

function canShowProactiveUxHint(topic: ProactiveUxHintTopic, accountId?: string): boolean {
  const session = readProactiveUxHintSession(accountId);
  return !session.exhausted && (session.claimedTopic === null || session.claimedTopic === topic);
}

function isProactiveUxHintClaimedBy(topic: ProactiveUxHintTopic, accountId?: string): boolean {
  const session = readProactiveUxHintSession(accountId);
  return !session.exhausted && session.claimedTopic === topic;
}

describe("hasConnectedImChannel, hasBoundImChannel & account-scoped IM store (P1-5)", () => {
  it("distinguishes healthy connected IM from bound-but-reconnecting/offline IM bindings", () => {
    assert.equal(hasConnectedImChannel(undefined), false);
    assert.equal(hasConnectedImChannel([]), false);
    assert.equal(hasBoundImChannel(undefined), false);
    assert.equal(hasBoundImChannel([]), false);

    // Pending & expired are neither connected nor bound.
    assert.equal(
      hasBoundImChannel([
        { bindingStatus: "pending", listenerConnected: true },
        { bindingStatus: "expired", listenerConnected: true },
      ]),
      false,
    );

    // Disconnected/reconnecting/error active bindings count as BOUND (never re-trigger unbound-IM hint),
    // even though hasConnectedImChannel returns false until healthy.
    const disconnectedActive = [
      { bindingStatus: "active", listenerConnected: false },
    ];
    const erroredActive = [
      { bindingStatus: "active", lastError: "reconnecting", listenerConnected: false },
    ];
    assert.equal(hasConnectedImChannel(disconnectedActive), false);
    assert.equal(hasBoundImChannel(disconnectedActive), true);
    assert.equal(hasConnectedImChannel(erroredActive), false);
    assert.equal(hasBoundImChannel(erroredActive), true);

    const healthyActive = [
      { bindingStatus: "active", listenerConnected: true },
    ];
    assert.equal(hasConnectedImChannel(healthyActive), true);
    assert.equal(hasBoundImChannel(healthyActive), true);
  });

  it("isolates IM state per account, ignores stale cross-account writes", async () => {
    resetImConnectionState();
    setImConnectionAccount("acct-A");
    syncImConnectionState([{ bindingStatus: "active", listenerConnected: true }], true, "acct-A");
    assert.equal(imConnectionStore.known, true);
    assert.equal(imConnectionStore.hasBoundIm, true);

    // Switching to acct-B clears acct-A's connected state.
    setImConnectionAccount("acct-B");
    assert.equal(imConnectionStore.accountId, "acct-B");
    assert.equal(imConnectionStore.known, false);
    assert.equal(imConnectionStore.hasBoundIm, false);

    // Late write from acct-A must not pollute acct-B.
    syncImConnectionState([{ bindingStatus: "active", listenerConnected: true }], true, "acct-A");
    assert.equal(imConnectionStore.known, false);
    assert.equal(imConnectionStore.hasBoundIm, false);

    syncImConnectionState([], true, "acct-B");
    assert.equal(imConnectionStore.known, true);
    assert.equal(imConnectionStore.authoritative, true);
    assert.equal(imConnectionStore.hasBoundIm, false);
    resetImConnectionState();
  });

  it("distinguishes localStorage cached unbound state from server-authoritative sync", () => {
    resetImConnectionState();
    const storageMap = new Map<string, string>([
      ["dokod.ux.imBound.v1:acct-cached-unbound", "0"],
    ]);
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        localStorage: {
          getItem: (key: string) => storageMap.get(key) ?? null,
          setItem: (key: string, value: string) => storageMap.set(key, String(value)),
        },
      },
    });
    try {
      setImConnectionAccount("acct-cached-unbound");
      assert.equal(imConnectionStore.known, true);
      assert.equal(imConnectionStore.hasBoundIm, false);
      assert.equal(
        imConnectionStore.authoritative,
        false,
        "Cached unbound state must not be treated as server-authoritative",
      );

      syncImConnectionState(
        [{ bindingStatus: "active", listenerConnected: false, lastError: "reconnecting" }],
        true,
        "acct-cached-unbound",
      );
      assert.equal(imConnectionStore.authoritative, true);
      assert.equal(imConnectionStore.hasBoundIm, true);
    } finally {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: originalWindow,
      });
      resetImConnectionState();
    }
  });
});

describe("Global proactive UX hint budget & session cooldown", () => {
  it("allows at most 1 proactive hint per session across all topics, enters cooldown on dismiss/click, and isolates accounts", () => {
    resetUxGuidanceAccount(true);
    const sessionStorageMap = new Map<string, string>();
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        localStorage: {
          getItem: () => null,
          setItem: () => {},
        },
        sessionStorage: {
          getItem: (key: string) => sessionStorageMap.get(key) ?? null,
          setItem: (key: string, value: string) => {
            sessionStorageMap.set(key, String(value));
          },
          removeItem: (key: string) => {
            sessionStorageMap.delete(key);
          },
        },
      },
    });
    try {
      setUxGuidanceAccount("acct-1");
      assert.deepEqual(readProactiveUxHintSession("acct-1"), {
        claimedTopic: null,
        exhausted: false,
      });
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.imDelivery, "acct-1"), true);
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace, "acct-1"), true);

      // Claiming imDelivery locks the session slot to imDelivery only.
      assert.equal(claimProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.imDelivery, "acct-1"), true);
      assert.equal(isProactiveUxHintClaimedBy(PROACTIVE_UX_HINT_TOPICS.imDelivery, "acct-1"), true);
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.imDelivery, "acct-1"), true);
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace, "acct-1"), false);
      assert.equal(claimProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace, "acct-1"), false);

      // Account B has its own independent budget.
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace, "acct-2"), true);
      assert.equal(claimProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace, "acct-2"), true);
      assert.equal(isProactiveUxHintClaimedBy(PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace, "acct-2"), true);
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.imDelivery, "acct-2"), false);

      // Exhausting acct-1's session (user dismissed or clicked the hint) blocks ALL topics for this session.
      exhaustProactiveUxHintSession("acct-1");
      assert.deepEqual(readProactiveUxHintSession("acct-1"), {
        claimedTopic: null,
        exhausted: true,
      });
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.imDelivery, "acct-1"), false);
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace, "acct-1"), false);
      assert.equal(claimProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.imDelivery, "acct-1"), false);

      // Unmount / StrictMode resetUxGuidanceAccount(false) must preserve acct-1's session cooldown
      // so page reload or navigation never resets the per-session hint budget.
      resetUxGuidanceAccount();
      setUxGuidanceAccount("acct-1");
      assert.deepEqual(readProactiveUxHintSession("acct-1"), {
        claimedTopic: null,
        exhausted: true,
      });
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.imDelivery, "acct-1"), false);

      // Starting a new session for acct-1 lifts cooldown while leaving acct-2 untouched.
      resetProactiveUxHintSession("acct-1");
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.imDelivery, "acct-1"), true);
      assert.equal(isProactiveUxHintClaimedBy(PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace, "acct-2"), true);
    } finally {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: originalWindow,
      });
      resetUxGuidanceAccount(true);
    }
  });

  it("keeps session budget authoritative in memory when sessionStorage throws", () => {
    resetUxGuidanceAccount(true);
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        localStorage: {
          getItem() {
            throw new Error("storage disabled");
          },
          setItem() {
            throw new Error("storage disabled");
          },
        },
        sessionStorage: {
          getItem() {
            throw new Error("storage disabled");
          },
          setItem() {
            throw new Error("storage disabled");
          },
          removeItem() {
            throw new Error("storage disabled");
          },
        },
      },
    });
    try {
      assert.equal(claimProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace, "u-1"), true);
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.imDelivery, "u-1"), false);
      exhaustProactiveUxHintSession("u-1");
      assert.equal(canShowProactiveUxHint(PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace, "u-1"), false);
    } finally {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: originalWindow,
      });
      resetUxGuidanceAccount(true);
    }
  });

  it("resolves unified bottom-right floating hint priority and respects session lock/exhaustion", () => {
    const fresh = { claimedTopic: null, exhausted: false } as const;
    assert.equal(
      resolveFloatingProactiveUxHint({
        candidates: { firstCloudAgentLocalWorkspace: false, imDelivery: false },
        session: fresh,
      }),
      null,
    );
    assert.equal(
      resolveFloatingProactiveUxHint({
        candidates: { firstCloudAgentLocalWorkspace: true, imDelivery: true },
        session: fresh,
      }),
      PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace,
    );
    assert.equal(
      resolveFloatingProactiveUxHint({
        candidates: { firstCloudAgentLocalWorkspace: false, imDelivery: true },
        session: fresh,
      }),
      PROACTIVE_UX_HINT_TOPICS.imDelivery,
    );
    // Once imDelivery claimed the session, a later higher-priority candidate cannot hijack the slot.
    assert.equal(
      resolveFloatingProactiveUxHint({
        candidates: { firstCloudAgentLocalWorkspace: true, imDelivery: true },
        session: { claimedTopic: PROACTIVE_UX_HINT_TOPICS.imDelivery, exhausted: false },
      }),
      PROACTIVE_UX_HINT_TOPICS.imDelivery,
    );
    // While Priority 1 is pending its settle delay, Priority 2 defers rather than stealing the session slot.
    assert.equal(
      resolveFloatingProactiveUxHint({
        candidates: { firstCloudAgentLocalWorkspace: false, imDelivery: true },
        pending: { firstCloudAgentLocalWorkspace: true },
        session: fresh,
      }),
      null,
    );
    // When the claimed topic is no longer an active candidate, other floating hints stay silent.
    assert.equal(
      resolveFloatingProactiveUxHint({
        candidates: { firstCloudAgentLocalWorkspace: true, imDelivery: false },
        session: {
          claimedTopic: PROACTIVE_UX_HINT_TOPICS.imDelivery,
          exhausted: false,
        },
      }),
      null,
    );
    // Exhausted session suppresses all floating hints.
    assert.equal(
      resolveFloatingProactiveUxHint({
        candidates: { firstCloudAgentLocalWorkspace: true, imDelivery: true },
        session: { claimedTopic: null, exhausted: true },
      }),
      null,
    );
  });

});

describe("Account-scoped UX hint dismissals with disabled storage (P1-6)", () => {
  it("scopes keys by account ID and retains dismissal in memory even when localStorage throws", () => {
    resetUxGuidanceAccount(true);
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        localStorage: {
          getItem() {
            throw new Error("storage disabled");
          },
          setItem() {
            throw new Error("storage disabled");
          },
        },
      },
    });
    try {
      setUxGuidanceAccount("user-1");
      assert.equal(
        scopedUxStorageKey(UX_HINT_DISMISS_KEYS.workspaceExpandCard),
        `${UX_HINT_DISMISS_KEYS.workspaceExpandCard}:user-1`,
      );
      assert.equal(readDismissedUxHint(UX_HINT_DISMISS_KEYS.workspaceExpandCard), false);

      // Dismissing must stick in memory even though localStorage throws.
      dismissUxHint(UX_HINT_DISMISS_KEYS.workspaceExpandCard);
      assert.equal(readDismissedUxHint(UX_HINT_DISMISS_KEYS.workspaceExpandCard), true);

      // Switching to another account isolates the dismissal.
      setUxGuidanceAccount("user-2");
      assert.equal(readDismissedUxHint(UX_HINT_DISMISS_KEYS.workspaceExpandCard), false);

      // Inbox archive flag is also account-scoped.
      assert.equal(readInboxHasArchivedFlag("user-1"), false);
      markInboxHasArchivedFlag("user-1");
      assert.equal(readInboxHasArchivedFlag("user-1"), true);
      assert.equal(readInboxHasArchivedFlag("user-2"), false);
    } finally {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: originalWindow,
      });
      resetUxGuidanceAccount(true);
    }
  });

  it("isolates GitHub connect hint and UX dismissals across Account A -> logout -> Account B (P1-8)", () => {
    resetUxGuidanceAccount(true);
    const storageMap = new Map<string, string>([
      // Pre-existing legacy global key must not pollute newly logged-in accounts.
      [UX_HINT_DISMISS_KEYS.githubConnectHint, "1"],
    ]);
    const originalWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        localStorage: {
          getItem(key: string) {
            return storageMap.get(key) ?? null;
          },
          setItem(key: string, value: string) {
            storageMap.set(key, String(value));
          },
        },
      },
    });
    try {
      // Signed-out state never reads legacy global key or writes to localStorage.
      assert.equal(getActiveUxGuidanceAccount(), "");
      assert.equal(scopedUxStorageKey(UX_HINT_DISMISS_KEYS.githubConnectHint), "");
      assert.equal(readDismissedUxHint(UX_HINT_DISMISS_KEYS.githubConnectHint), false);
      dismissUxHint(UX_HINT_DISMISS_KEYS.githubConnectHint);
      assert.equal(storageMap.size, 1);

      // Account A logs in: neither signed-out dismissal nor legacy global key affects A.
      setUxGuidanceAccount("acct-A");
      assert.equal(
        scopedUxStorageKey(UX_HINT_DISMISS_KEYS.githubConnectHint),
        `${UX_HINT_DISMISS_KEYS.githubConnectHint}:acct-A`,
      );
      assert.equal(readDismissedUxHint(UX_HINT_DISMISS_KEYS.githubConnectHint), false);
      dismissUxHint(UX_HINT_DISMISS_KEYS.githubConnectHint);
      assert.equal(readDismissedUxHint(UX_HINT_DISMISS_KEYS.githubConnectHint), true);
      assert.equal(
        storageMap.get(`${UX_HINT_DISMISS_KEYS.githubConnectHint}:acct-A`),
        "1",
      );

      // Account A logs out and new Account B logs in on the same browser.
      resetUxGuidanceAccount();
      assert.equal(getActiveUxGuidanceAccount(), "");
      setUxGuidanceAccount("acct-B");
      assert.equal(readDismissedUxHint(UX_HINT_DISMISS_KEYS.githubConnectHint), false);
      assert.equal(
        readDismissedUxHint(UX_HINT_DISMISS_KEYS.githubConnectHint, "acct-B"),
        false,
      );

      // Returning to Account A preserves A's persisted dismissal.
      setUxGuidanceAccount("acct-A");
      assert.equal(readDismissedUxHint(UX_HINT_DISMISS_KEYS.githubConnectHint), true);
    } finally {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: originalWindow,
      });
      resetUxGuidanceAccount(true);
    }
  });
});

describe("UX discovery & retirement gates (P1-5, P1-6, P2-8, P2-10)", () => {
  const emptySections = (loaded = false) => ({
    active: { loaded },
    completed: { loaded },
  });

  it("waits for task history and excludes router threads when showRouterThreads is on", () => {
    const loadingState = computeHistoricalTaskDiscoveryState({
      workbenchThreads: [],
      workbenchLoading: true,
      workbenchThreadsFromNetwork: false,
      showRouterThreads: false,
      progressSections: emptySections(false),
      progressCounts: {},
    });
    assert.equal(loadingState.known, false);

    // When showRouterThreads is enabled, server progressCounts include router threads
    // and must NOT inflate the real-task retirement count.
    const withRouterShown = computeHistoricalTaskDiscoveryState({
      workbenchThreads: [
        { id: "r1", origin: "router" },
        { id: "r2", origin: "router" },
        { id: "r3", origin: "router" },
        { id: "r4", origin: "router" },
        { id: "t1", origin: "task" },
      ],
      workbenchLoading: false,
      workbenchThreadsFromNetwork: true,
      showRouterThreads: true,
      progressSections: emptySections(true),
      progressCounts: { working: 0, needs_me: 0, done: 6 },
    });
    assert.equal(withRouterShown.known, true);
    assert.equal(withRouterShown.count, 1);
  });

});

describe("shouldPreselectAgentsForNewComputer", () => {
  it("preselects only for the 1st computer or the 1st time preparing to create a 2nd computer, scoped by account", () => {
    resetUxGuidanceAccount(true);
    setUxGuidanceAccount("acct-A");
    try {
      // 1st computer: always preselects
      assert.equal(shouldPreselectAgentsForNewComputer(0), true);
      // 2nd computer, first time: preselects
      assert.equal(shouldPreselectAgentsForNewComputer(1), true);
      // 3rd+ computer: never preselects even if never marked seen
      assert.equal(shouldPreselectAgentsForNewComputer(2), false);
      assert.equal(shouldPreselectAgentsForNewComputer(5), false);

      markSecondComputerAgentPreselectSeen();
      // Subsequent opens for the 2nd computer default to unchecked
      assert.equal(shouldPreselectAgentsForNewComputer(1), false);
      // 1st computer (if user deleted their only computer) still preselects
      assert.equal(shouldPreselectAgentsForNewComputer(0), true);

      // Account B is isolated and still sees the 1st-time 2nd-computer preselect
      setUxGuidanceAccount("acct-B");
      assert.equal(shouldPreselectAgentsForNewComputer(1), true);
      assert.equal(shouldPreselectAgentsForNewComputer(2), false);
    } finally {
      resetUxGuidanceAccount(true);
    }
  });
});
