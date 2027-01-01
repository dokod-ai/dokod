import {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";

const PLACEHOLDER_HISTORY_TASK_LIMIT = 1;
export const TASKS_RAIL_IM_HINT_MIN_RUNNING = 2;

export const UX_HINT_DISMISS_KEYS = {
  firstCloudAgentLocalWorkspaceHint: "dokod.ux.dismissed.firstCloudAgentLocalWorkspaceHint.v1",
  imDelivery: "dokod.ux.dismissed.imDelivery.v1",
  githubConnectHint: "dokod.assistant.githubConnectHint.dismissed",
  workspaceExpandCard: "dokod.ux.dismissed.workspaceExpandCard.v1",
  secondComputerAgentPreselect: "dokod.ux.dismissed.secondComputerAgentPreselect.v1",
} as const;

export const INBOX_HAS_ARCHIVED_STORAGE_KEY = "dokod.ux.inboxHasArchived.v1";

export type UxHintDismissKey =
  (typeof UX_HINT_DISMISS_KEYS)[keyof typeof UX_HINT_DISMISS_KEYS];

export const PROACTIVE_UX_HINT_TOPICS = {
  firstCloudAgentLocalWorkspace: "firstCloudAgentLocalWorkspace",
  imDelivery: "imDelivery",
} as const;

export type ProactiveUxHintTopic =
  (typeof PROACTIVE_UX_HINT_TOPICS)[keyof typeof PROACTIVE_UX_HINT_TOPICS];

export type FloatingProactiveUxHintTopic =
  | typeof PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace
  | typeof PROACTIVE_UX_HINT_TOPICS.imDelivery;

export const FLOATING_PROACTIVE_UX_HINT_PRIORITY: readonly FloatingProactiveUxHintTopic[] = [
  PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace,
  PROACTIVE_UX_HINT_TOPICS.imDelivery,
];

export interface ProactiveUxHintSessionState {
  readonly claimedTopic: ProactiveUxHintTopic | null;
  readonly exhausted: boolean;
}

const PROACTIVE_SESSION_STORAGE_KEY = "dokod.ux.proactiveHintSession.v1";
const EMPTY_PROACTIVE_SESSION: ProactiveUxHintSessionState = {
  claimedTopic: null,
  exhausted: false,
};
const VALID_PROACTIVE_TOPICS = new Set<string>(
  Object.values(PROACTIVE_UX_HINT_TOPICS),
);

const DEFAULT_ACCOUNT_SCOPE = "__anonymous__";

let activeUxGuidanceAccountId = "";
const accountScopeListeners = new Set<() => void>();
const memoryFlagsByAccount = new Map<string, Set<string>>();
const dismissListeners = new Map<string, Set<() => void>>();
const proactiveSessionByAccount = new Map<string, ProactiveUxHintSessionState>();
const proactiveSessionListeners = new Map<string, Set<() => void>>();
const writtenProactiveSessionStorageKeys = new Set<string>();

function resolveAccountScope(accountId?: string): string {
  const normalized = (accountId ?? activeUxGuidanceAccountId).trim();
  return normalized || DEFAULT_ACCOUNT_SCOPE;
}

export function scopedUxStorageKey(key: string, accountId?: string): string {
  const normalized = (accountId ?? activeUxGuidanceAccountId).trim();
  return normalized ? `${key}:${normalized}` : "";
}

export function getActiveUxGuidanceAccount(): string {
  return activeUxGuidanceAccountId;
}

export function subscribeUxGuidanceAccount(listener: () => void): () => void {
  accountScopeListeners.add(listener);
  return () => {
    accountScopeListeners.delete(listener);
  };
}

export function useUxGuidanceAccount(accountId?: string): string {
  const activeAccount = useSyncExternalStore(
    subscribeUxGuidanceAccount,
    getActiveUxGuidanceAccount,
    getActiveUxGuidanceAccount,
  );
  return (accountId ?? activeAccount).trim();
}

function dismissListenerKey(key: string, accountId?: string): string {
  return `${resolveAccountScope(accountId)}:${key}`;
}

function getMemorySet(scope: string, create: boolean): Set<string> | undefined {
  let set = memoryFlagsByAccount.get(scope);
  if (!set && create) {
    set = new Set<string>();
    memoryFlagsByAccount.set(scope, set);
  }
  return set;
}

function notifyAccountScopeListeners(): void {
  for (const listener of accountScopeListeners) {
    listener();
  }
}

function notifyDismissListeners(scopedKey: string): void {
  const listeners = dismissListeners.get(scopedKey);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

function notifyProactiveSessionListeners(scope: string): void {
  const listeners = proactiveSessionListeners.get(scope);
  if (!listeners) return;
  for (const listener of listeners) {
    listener();
  }
}

function parseProactiveSession(raw: string | null): ProactiveUxHintSessionState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      claimedTopic?: unknown;
      exhausted?: unknown;
    };
    const exhausted = parsed?.exhausted === true;
    const claimedTopic =
      !exhausted &&
      typeof parsed?.claimedTopic === "string" &&
      VALID_PROACTIVE_TOPICS.has(parsed.claimedTopic)
        ? (parsed.claimedTopic as ProactiveUxHintTopic)
        : null;
    if (!exhausted && claimedTopic === null) return null;
    return { claimedTopic, exhausted };
  } catch {
    return null;
  }
}

function writeProactiveSessionStorage(
  storageKey: string,
  state: ProactiveUxHintSessionState | null,
): void {
  if (!storageKey || typeof window === "undefined") return;
  try {
    const storage = window.sessionStorage;
    if (!storage) return;
    if (state === null) {
      storage.removeItem(storageKey);
      writtenProactiveSessionStorageKeys.delete(storageKey);
    } else {
      storage.setItem(storageKey, JSON.stringify(state));
      writtenProactiveSessionStorageKeys.add(storageKey);
    }
  } catch {
    // Ignore restricted/private-mode sessionStorage errors; memory state remains authoritative.
  }
}

function clearProactiveSessionScope(scope: string, accountId?: string): void {
  proactiveSessionByAccount.delete(scope);
  const storageKey = scopedUxStorageKey(PROACTIVE_SESSION_STORAGE_KEY, accountId);
  if (storageKey) {
    writeProactiveSessionStorage(storageKey, null);
  }
  notifyProactiveSessionListeners(scope);
}

/**
 * Reads the current session's global proactive hint budget state for an account.
 * At most one proactive recommendation may be displayed in a given session.
 */
export function readProactiveUxHintSession(
  accountId?: string,
): ProactiveUxHintSessionState {
  const scope = resolveAccountScope(accountId);
  const cached = proactiveSessionByAccount.get(scope);
  if (cached) return cached;

  const storageKey = scopedUxStorageKey(PROACTIVE_SESSION_STORAGE_KEY, accountId);
  if (!storageKey || typeof window === "undefined") {
    return EMPTY_PROACTIVE_SESSION;
  }
  try {
    const hydrated = parseProactiveSession(
      window.sessionStorage?.getItem(storageKey) ?? null,
    );
    if (hydrated) {
      proactiveSessionByAccount.set(scope, hydrated);
      return hydrated;
    }
  } catch {
    // Ignore restricted sessionStorage errors.
  }
  proactiveSessionByAccount.set(scope, EMPTY_PROACTIVE_SESSION);
  return EMPTY_PROACTIVE_SESSION;
}

/**
 * Attempts to claim the single global proactive recommendation slot for `topic`
 * in the current session. Returns true if claimed (or already owned by `topic`),
 * false if the session budget is already exhausted or owned by another topic.
 */
export function claimProactiveUxHint(
  topic: ProactiveUxHintTopic,
  accountId?: string,
): boolean {
  const scope = resolveAccountScope(accountId);
  const current = readProactiveUxHintSession(accountId);
  if (current.exhausted) return false;
  if (current.claimedTopic !== null) {
    return current.claimedTopic === topic;
  }
  const next: ProactiveUxHintSessionState = {
    claimedTopic: topic,
    exhausted: false,
  };
  proactiveSessionByAccount.set(scope, next);
  const storageKey = scopedUxStorageKey(PROACTIVE_SESSION_STORAGE_KEY, accountId);
  writeProactiveSessionStorage(storageKey, next);
  notifyProactiveSessionListeners(scope);
  return true;
}

/**
 * Exhausts the current session's global proactive hint budget (entering session
 * cooldown) after a user dismisses or acts on a proactive recommendation.
 */
export function exhaustProactiveUxHintSession(accountId?: string): void {
  const scope = resolveAccountScope(accountId);
  const current = readProactiveUxHintSession(accountId);
  if (current.exhausted && current.claimedTopic === null) return;
  const next: ProactiveUxHintSessionState = {
    claimedTopic: null,
    exhausted: true,
  };
  proactiveSessionByAccount.set(scope, next);
  const storageKey = scopedUxStorageKey(PROACTIVE_SESSION_STORAGE_KEY, accountId);
  writeProactiveSessionStorage(storageKey, next);
  notifyProactiveSessionListeners(scope);
}

/**
 * Resets the session proactive hint budget (for logout or multi-session tests)
 * without clearing permanently dismissed localStorage keys.
 */
export function resetProactiveUxHintSession(accountId?: string): void {
  if (accountId !== undefined) {
    clearProactiveSessionScope(resolveAccountScope(accountId), accountId);
    return;
  }
  const scopes = new Set<string>([
    ...proactiveSessionByAccount.keys(),
    ...proactiveSessionListeners.keys(),
  ]);
  proactiveSessionByAccount.clear();
  if (typeof window !== "undefined") {
    try {
      for (const storageKey of [...writtenProactiveSessionStorageKeys]) {
        window.sessionStorage?.removeItem(storageKey);
      }
      const activeStorageKey = scopedUxStorageKey(PROACTIVE_SESSION_STORAGE_KEY);
      if (activeStorageKey) {
        window.sessionStorage?.removeItem(activeStorageKey);
      }
    } catch {
      // Ignore storage errors.
    }
  }
  writtenProactiveSessionStorageKeys.clear();
  for (const scope of scopes) {
    notifyProactiveSessionListeners(scope);
  }
}

export function subscribeProactiveUxHintSession(
  accountId: string | undefined,
  listener: () => void,
): () => void {
  const scope = resolveAccountScope(accountId);
  let listeners = proactiveSessionListeners.get(scope);
  if (!listeners) {
    listeners = new Set();
    proactiveSessionListeners.set(scope, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners?.delete(listener);
    if (listeners && listeners.size === 0) {
      proactiveSessionListeners.delete(scope);
    }
  };
}

/**
 * Resolves which cross-page floating recommendation should occupy the single
 * bottom-right floating card slot, strictly respecting priority order and the
 * global single-slot session budget.
 */
export function resolveFloatingProactiveUxHint(input: {
  readonly candidates: Readonly<Partial<Record<FloatingProactiveUxHintTopic, boolean>>>;
  /**
   * Higher-priority candidates that have already triggered and are awaiting a
   * settle delay before presentation. While a higher-priority topic is pending
   * and no topic owns the session yet, lower-priority topics defer so they
   * cannot steal the single-slot session budget before Priority 1 settles.
   */
  readonly pending?: Readonly<Partial<Record<FloatingProactiveUxHintTopic, boolean>>>;
  readonly session: ProactiveUxHintSessionState;
}): FloatingProactiveUxHintTopic | null {
  if (input.session.exhausted) return null;
  if (input.session.claimedTopic !== null) {
    if (
      (input.session.claimedTopic === PROACTIVE_UX_HINT_TOPICS.firstCloudAgentLocalWorkspace ||
        input.session.claimedTopic === PROACTIVE_UX_HINT_TOPICS.imDelivery) &&
      input.candidates[input.session.claimedTopic] === true
    ) {
      return input.session.claimedTopic;
    }
    return null;
  }
  for (const topic of FLOATING_PROACTIVE_UX_HINT_PRIORITY) {
    if (input.candidates[topic] === true) {
      return topic;
    }
    if (input.pending?.[topic] === true) {
      return null;
    }
  }
  return null;
}

export function useProactiveUxHintSession(
  accountId?: string,
): ProactiveUxHintSessionState {
  const effectiveAccountId = useUxGuidanceAccount(accountId);
  const subscribe = useCallback(
    (listener: () => void) =>
      subscribeProactiveUxHintSession(effectiveAccountId, listener),
    [effectiveAccountId],
  );
  const getSnapshot = useCallback(
    () => readProactiveUxHintSession(effectiveAccountId),
    [effectiveAccountId],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Sets the active account ID for UX discovery guidance state and notifies subscribers. */
export function setUxGuidanceAccount(accountId: string): void {
  const normalized = accountId.trim();
  if (activeUxGuidanceAccountId === normalized) return;
  activeUxGuidanceAccountId = normalized;
  notifyAccountScopeListeners();
}

/** Clears the active account scope (e.g. on unmount, logout, or test teardown). */
export function resetUxGuidanceAccount(clearMemory = false): void {
  activeUxGuidanceAccountId = "";
  if (clearMemory) {
    memoryFlagsByAccount.clear();
    resetProactiveUxHintSession();
  } else {
    memoryFlagsByAccount.delete(DEFAULT_ACCOUNT_SCOPE);
    clearProactiveSessionScope(DEFAULT_ACCOUNT_SCOPE);
  }
  notifyAccountScopeListeners();
}

export function readDismissedUxHint(key: string, accountId?: string): boolean {
  const scope = resolveAccountScope(accountId);
  if (getMemorySet(scope, false)?.has(key)) {
    return true;
  }
  const storageKey = scopedUxStorageKey(key, accountId);
  if (!storageKey || typeof window === "undefined") return false;
  try {
    if (window.localStorage.getItem(storageKey) === "1") {
      getMemorySet(scope, true)!.add(key);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function dismissUxHint(key: string, accountId?: string): void {
  const scope = resolveAccountScope(accountId);
  // Record in account-scoped memory BEFORE attempting storage persistence so
  // restricted/disabled storage never rolls back an explicit user dismissal.
  getMemorySet(scope, true)!.add(key);
  const storageKey = scopedUxStorageKey(key, accountId);
  if (storageKey && typeof window !== "undefined") {
    try {
      window.localStorage.setItem(storageKey, "1");
    } catch {
      // Ignore storage quota / private-mode errors; memory state remains authoritative.
    }
  }
  notifyDismissListeners(dismissListenerKey(key, accountId));
}

export function useDismissedUxHint(
  key: UxHintDismissKey,
  accountId?: string,
): {
  readonly dismissed: boolean;
  readonly dismiss: () => void;
} {
  const effectiveAccountId = useUxGuidanceAccount(accountId);

  const readCurrent = useCallback(
    () => readDismissedUxHint(key, effectiveAccountId),
    [effectiveAccountId, key],
  );

  const [dismissed, setDismissed] = useState<boolean>(readCurrent);

  useEffect(() => {
    const storageKey = scopedUxStorageKey(key, effectiveAccountId);
    setDismissed(readCurrent());
    const sync = () => setDismissed(readCurrent());
    const listenerKey = dismissListenerKey(key, effectiveAccountId);
    let listeners = dismissListeners.get(listenerKey);
    if (!listeners) {
      listeners = new Set();
      dismissListeners.set(listenerKey, listeners);
    }
    listeners.add(sync);

    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || (storageKey !== "" && event.key === storageKey)) {
        sync();
      }
    };
    if (typeof window !== "undefined") {
      window.addEventListener("storage", handleStorage);
    }
    return () => {
      listeners.delete(sync);
      if (listeners.size === 0) {
        dismissListeners.delete(listenerKey);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("storage", handleStorage);
      }
    };
  }, [effectiveAccountId, key, readCurrent]);

  const dismiss = useCallback(() => {
    dismissUxHint(key, effectiveAccountId);
    setDismissed(true);
  }, [effectiveAccountId, key]);

  return { dismissed, dismiss };
}

export function readInboxHasArchivedFlag(accountId?: string): boolean {
  return readDismissedUxHint(INBOX_HAS_ARCHIVED_STORAGE_KEY, accountId);
}

export function markInboxHasArchivedFlag(accountId?: string): void {
  dismissUxHint(INBOX_HAS_ARCHIVED_STORAGE_KEY, accountId);
}

/**
 * Default Agent preselection policy when opening the Add Computer dialog in
 * cloud mode:
 * - 1st Cloud Computer (`existingCloudComputerCount === 0`): preselect all.
 * - 1st time preparing to create the 2nd Cloud Computer (`existingCloudComputerCount === 1`,
 *   not yet seen for this account): preselect all.
 * - Subsequent opens (reopening for the 2nd computer, or creating a 3rd+ computer): none selected.
 */
export function shouldPreselectAgentsForNewComputer(
  existingCloudComputerCount: number,
  accountId?: string,
): boolean {
  if (existingCloudComputerCount === 0) return true;
  if (existingCloudComputerCount === 1) {
    return !readDismissedUxHint(
      UX_HINT_DISMISS_KEYS.secondComputerAgentPreselect,
      accountId,
    );
  }
  return false;
}

export function markSecondComputerAgentPreselectSeen(accountId?: string): void {
  dismissUxHint(UX_HINT_DISMISS_KEYS.secondComputerAgentPreselect, accountId);
}

export interface HistoricalTaskDiscoveryInput {
  readonly workbenchThreads: readonly {
    readonly id: string;
    readonly origin?: string;
  }[];
  readonly workbenchLoading: boolean;
  readonly workbenchThreadsFromNetwork: boolean;
  readonly showRouterThreads: boolean;
  readonly progressSections: {
    readonly active: { readonly loaded: boolean };
    readonly completed: { readonly loaded: boolean };
  };
  readonly progressCounts: {
    readonly working?: number;
    readonly needs_me?: number;
    readonly done?: number;
  };
}

/**
 * Counts only real (non-router) task threads and reports whether historical task
 * data has actually resolved, so onboarding placeholder selection waits for history
 * to resolve. Router conversations are excluded even when "Show router conversations"
 * is enabled.
 */
export function computeHistoricalTaskDiscoveryState(
  input: HistoricalTaskDiscoveryInput,
  mode: "exact" | "placeholder" = "exact",
): { readonly known: boolean; readonly count: number } {
  const hasServerCounts =
    typeof input.progressCounts.working === "number" ||
    typeof input.progressCounts.needs_me === "number" ||
    typeof input.progressCounts.done === "number";
  // Server progressCounts include router threads when `showRouterThreads` is on;
  // only trust them as a non-router total when router threads are excluded.
  const serverNonRouterTotal =
    !input.showRouterThreads && hasServerCounts
      ? (input.progressCounts.working ?? 0) +
        (input.progressCounts.needs_me ?? 0) +
        (input.progressCounts.done ?? 0)
      : 0;
  // Placeholder history check only needs to know whether any task exists.
  const countLimit = mode === "placeholder" ? PLACEHOLDER_HISTORY_TASK_LIMIT : Infinity;
  if (serverNonRouterTotal >= countLimit) return { known: true, count: countLimit };
  let listed = 0;
  for (const { origin } of input.workbenchThreads) {
    if (origin === "router") continue;
    listed += 1;
    if (listed >= countLimit) return { known: true, count: countLimit };
  }
  const count = Math.max(listed, serverNonRouterTotal);
  const allProgressLoaded =
    input.progressSections.active.loaded && input.progressSections.completed.loaded;
  const known =
    count >= PLACEHOLDER_HISTORY_TASK_LIMIT ||
    input.workbenchThreadsFromNetwork ||
    !input.workbenchLoading ||
    allProgressLoaded ||
    (!input.showRouterThreads && hasServerCounts);
  return { known, count };
}

export const TASKS_RAIL_IM_HINT_DELAY_MS = 45_000;

export function hasLongRunningTask(startedAtMs: number | undefined, nowMs: number) {
  return startedAtMs !== undefined && nowMs - startedAtMs > TASKS_RAIL_IM_HINT_DELAY_MS;
}

/**
 * Unified `imDelivery` recommendation gate for the right-hand Tasks rail.
 * Triggers only when the account has no bound IM channel (disconnected/reconnecting
 * active bindings count as bound so transient disconnects never re-trigger it),
 * and the user has >= 2 parallel tasks, 1 long-running task (>45s), or a freshly
 * completed task with deliverables.
 */
export function shouldShowImDeliveryHint(input: {
  readonly runningTaskCount: number;
  readonly longRunning?: boolean;
  readonly completedWithDeliverable?: boolean;
  readonly imKnown: boolean;
  readonly hasBoundIm: boolean;
  readonly dismissed: boolean;
}): boolean {
  return (
    (input.runningTaskCount >= TASKS_RAIL_IM_HINT_MIN_RUNNING ||
      (input.runningTaskCount === 1 && input.longRunning === true) ||
      input.completedWithDeliverable === true) &&
    input.imKnown &&
    !input.hasBoundIm &&
    !input.dismissed
  );
}

/** P2-8: Show the primary onboarding "Connect services" CTA inside InboxEmptyState only when no connector/IM is connected and user has no archive history. InboxEmptyState itself (connector icons + description + subtle digest trigger) stays the default active empty state. */
export function shouldShowInboxOnboardingEmpty(input: {
  readonly hasConnectedConnectors: boolean;
  readonly hasConnectedIm: boolean;
  readonly hasArchived: boolean;
}): boolean {
  return (
    !input.hasConnectedConnectors &&
    !input.hasConnectedIm &&
    !input.hasArchived
  );
}
