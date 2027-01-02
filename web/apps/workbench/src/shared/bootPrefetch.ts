import { DokodServerError, type DokodClient } from "@dokod/sdk";
import { bootPrefetchDefaults } from "@dokod/sdk/boot-prefetch";
import {
  accountSessionSignal,
  discardBootBatch,
  confirmBootPrefetchAccount,
  createWebDokodClient,
  getBootPrefetchConfirmedAccountId,
  getBootPrefetchGeneration,
  onBootPrefetchPoolCleared,
} from "./dokodClient";
import type { IDriveItemSummaryCatalog, IDriveUploads } from "../modules/drive/contract";
import {
  AUTOMATION_PAGE_SIZE,
  DEFAULT_AUTOMATION_FILTER,
  LAST_SELECTED_AUTOMATION_STORAGE_KEY,
  selectDefaultAutomation,
} from "../modules/automations/domain/models";
import { INITIAL_OUTLINE_READ } from "./initialConversationRead";
import { resolveBootTarget } from "../host/workbench-location";
import {
  isRestoredInboxRailVisible,
  readExplicitUrlRouterConversationId,
  readLastAccountSideRouterId,
  readSavedRouterTabTarget,
  readSavedSideRouterId,
} from "./assistantBootPrefs";

export interface BootPrefetchOptions {
  readonly ttlMs?: number;
  readonly now?: () => number;
  /** When set, the prefetched result is only reusable while confirmed account matches. */
  readonly expectedAccountId?: string;
  /** Identity reads survive their own transient HTTP retry, never an account change. */
  readonly isIdentityRead?: boolean;
}

const DETERMINISTIC_NON_TRANSIENT_REASONS = new Set([
  "NOT_FOUND",
  "PERMISSION_DENIED",
  "UNAUTHENTICATED",
]);

function isDeterministicPrefetchError(error: unknown): boolean {
  return (
    error instanceof DokodServerError &&
    DETERMINISTIC_NON_TRANSIENT_REASONS.has(error.reason)
  );
}

/**
 * Starts a speculative SDK read immediately, bound to the current document/auth
 * generation and TTL. Only its first consumer can claim it; unconsumed entries
 * are released on TTL expiry, BFCache `pagehide`, auth invalidation, or
 * transient failure.
 */
export function prefetchBootRead<T>(
  read: (signal: AbortSignal) => Promise<T>,
  options?: BootPrefetchOptions,
): (signal: AbortSignal) => Promise<T> {
  const ttlMs = options?.ttlMs ?? bootPrefetchDefaults.ttlMs;
  const now = options?.now ?? Date.now;
  const session = accountSessionSignal();
  const createdGeneration = getBootPrefetchGeneration();
  const expiresAt = now() + ttlMs;
  const expectedAccountId = options?.expectedAccountId;
  const isIdentityRead = options?.isIdentityRead === true;

  const controller = new AbortController();
  let invalidated = false;
  let claimed = false;
  let pending: Promise<T> | undefined;
  let ttlTimer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (ttlTimer !== null) {
      clearTimeout(ttlTimer);
      ttlTimer = null;
    }
  };

  let releaseClear = () => {};
  const releaseUnclaimed = (abortRequest: boolean) => {
    clearTimer();
    const hadPending = pending !== undefined;
    pending = undefined;
    if (!claimed) {
      releaseClear();
      releaseClear = () => {};
    }
    if (abortRequest && hadPending && !controller.signal.aborted) {
      try {
        controller.abort();
      } catch {
        // Ignore abort errors from custom controllers.
      }
    }
  };

  const checkAccount = () => {
    session.throwIfAborted();
    const confirmed = getBootPrefetchConfirmedAccountId();
    if ((expectedAccountId !== undefined && confirmed !== expectedAccountId) ||
        (!isIdentityRead && getBootPrefetchGeneration() !== createdGeneration && !confirmed)) {
      throw new DOMException("Boot account invalidated", "AbortError");
    }
  };

  const isStillValid = () => !invalidated && now() <= expiresAt &&
    (isIdentityRead || getBootPrefetchGeneration() === createdGeneration);

  releaseClear = onBootPrefetchPoolCleared(() => {
    if (isIdentityRead && !session.aborted) return;
    invalidated = true;
    releaseUnclaimed(true);
    if (claimed) controller.abort();
  });

  if (ttlMs > 0) {
    ttlTimer = setTimeout(() => {
      ttlTimer = null;
      if (claimed) return;
      invalidated = true;
      releaseUnclaimed(true);
    }, ttlMs);
    if (typeof ttlTimer === "object" && ttlTimer !== null && "unref" in ttlTimer) {
      (ttlTimer as { unref?: () => void }).unref?.();
    }
  }

  const started = read(controller.signal);
  pending = started;
  void started.then(
    () => {},
    (error) => {
      if (isIdentityRead) return;
      if (!claimed && pending === started && !isDeterministicPrefetchError(error)) {
        invalidated = true;
        releaseUnclaimed(false);
      }
    },
  );

  const readFresh = async (signal: AbortSignal) => {
    const value = await read(AbortSignal.any([session, signal]));
    signal.throwIfAborted();
    checkAccount();
    return value;
  };

  return async (signal: AbortSignal) => {
    signal.throwIfAborted();
    checkAccount();
    if (!pending || !isStillValid()) {
      if (!claimed) {
        invalidated = true;
        releaseUnclaimed(true);
      }
      return readFresh(signal);
    }
    claimed = true;
    const result = pending;
    pending = undefined;
    clearTimer();

    const abort = () => {
      if (!controller.signal.aborted) {
        controller.abort(signal.reason);
      }
    };
    signal.addEventListener("abort", abort, { once: true });
    try {
      signal.throwIfAborted();
      const value = await result;
      signal.throwIfAborted();
      checkAccount();
      if (!isIdentityRead && !isStillValid()) {
        return readFresh(signal);
      }
      return value;
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      checkAccount();
      if (isIdentityRead) throw error;
      if (!isStillValid() || !isDeterministicPrefetchError(error)) {
        return readFresh(signal);
      }
      throw error;
    } finally {
      signal.removeEventListener("abort", abort);
      releaseClear();
      releaseClear = () => {};
    }
  };
}

export function startBootReads(
  path: string,
  dokod = createWebDokodClient(),
  search = typeof window !== "undefined" ? window.location.search : "",
  options?: { readonly ttlMs?: number; readonly now?: () => number },
) {
  if (typeof window !== "undefined") {
    window.__dokodBootReadsStarted = true;
  }
  const readOptions = options ? { ttlMs: options.ttlMs, now: options.now } : undefined;
  const session = accountSessionSignal();
  const rawAccountGet = dokod.account.get;
  dokod.account.get = prefetchBootRead(
    async (signal) => {
      try {
        const account = await rawAccountGet(signal);
        signal.throwIfAborted();
        session.throwIfAborted();
        confirmBootPrefetchAccount(account.id);
        return account;
      } catch (error) {
        if (!session.aborted && !signal.aborted) discardBootBatch();
        throw error;
      }
    },
    { ...readOptions, isIdentityRead: true },
  );
  const target = resolveBootTarget(path, search);
  const prefetchComputersAndAgents = () => {
    const listComputers = dokod.computer.list;
    const firstComputers = prefetchBootRead(
      (signal) => listComputers(0, signal),
      readOptions,
    );
    dokod.computer.list = (offset, signal, listOpts) =>
      offset === 0 &&
      !listOpts?.query &&
      (listOpts?.limit === undefined || listOpts.limit === 100)
        ? firstComputers(signal)
        : listComputers(offset, signal, listOpts);

    const listAgents = dokod.agentManage.listAgents;
    const firstAgents = prefetchBootRead((signal) => listAgents(signal), readOptions);
    dokod.agentManage.listAgents = (signal, computerId) =>
      computerId === undefined ? firstAgents(signal) : listAgents(signal, computerId);
  };
  if (target.isWorkbench) {
    dokod.realtime.endpoint = prefetchBootRead(dokod.realtime.endpoint, readOptions);
  }
  if (target.isHome) {
    // The HTML early fetch made the same choice: the URL's conversation, else
    // the side conversation the last account was on, else the main one.
    // A guessed side conversation is used only through
    // `prefetchAccountSideRouterHome`, once the confirmed account matches.
    const firstRouterId = readExplicitUrlRouterConversationId(search) || readLastAccountSideRouterId();
    const home = dokod.assistant.home;
    const firstHome = prefetchBootRead(
      (signal) =>
        firstRouterId
          ? home(signal, undefined, undefined, firstRouterId)
          : home(signal),
      readOptions,
    );
    dokod.assistant.home = (signal, pageSize, maxBodyBytes, routerConversationId) =>
      (routerConversationId ?? "") === firstRouterId &&
      pageSize === undefined &&
      maxBodyBytes === undefined
        ? firstHome(signal)
        : home(signal, pageSize, maxBodyBytes, routerConversationId);

    dokod.assistant.pendingItems = prefetchBootRead(dokod.assistant.pendingItems, readOptions);

    // Only speculatively read Inbox on boot when the user's viewport can dock
    // the right rail and the restored layout has it open on the Inbox tab.
    if (isRestoredInboxRailVisible()) {
      const listInbox = dokod.inbox.list;
      const firstInbox = prefetchBootRead(
        (signal) => listInbox({ state: "active", pageSize: 50 }, signal),
        readOptions,
      );
      dokod.inbox.list = (query, signal) =>
        query.state === "active" && query.pageSize === 50 && !query.cursor
          ? firstInbox(signal)
          : listInbox(query, signal);
    }

    prefetchComputersAndAgents();

    const threadId = target.isLegacyTasksDeepLink ? target.threadId : "";
    if (threadId) {
      const listQueued = dokod.agentExecute.queuedInputs;
      const firstQueued = prefetchBootRead(
        (signal) => listQueued(threadId, undefined, signal, []),
        readOptions,
      );
      dokod.agentExecute.queuedInputs = (id, after, signal, recoveryInputIds) =>
        id === threadId && !after && (!recoveryInputIds || recoveryInputIds.length === 0)
          ? firstQueued(signal)
          : listQueued(id, after, signal, recoveryInputIds);

      // Read-only conversation tail prefetch matching ThreadService's first outline page.
      const getSnapshot = dokod.thread.snapshot;
      const firstSnapshot = prefetchBootRead(
        (signal) =>
          getSnapshot(threadId, undefined, signal, INITIAL_OUTLINE_READ),
        readOptions,
      );
      dokod.thread.snapshot = (id, cursor, signal, snapshotOpts) => {
        const opts = typeof snapshotOpts === "object" ? snapshotOpts : undefined;
        const isInitialRead =
          id === threadId &&
          !cursor &&
          !opts?.newerCursor &&
          opts?.summarizeTools === INITIAL_OUTLINE_READ.summarizeTools &&
          opts.viewMode === INITIAL_OUTLINE_READ.viewMode &&
          opts.maxBodyBytes === INITIAL_OUTLINE_READ.maxBodyBytes &&
          opts.pageSize === INITIAL_OUTLINE_READ.pageSize;
        return isInitialRead
          ? firstSnapshot(signal)
          : getSnapshot(id, cursor, signal, snapshotOpts);
      };
    }
  } else if (target.surface === "computers" || target.surface === "workspaces") {
    prefetchComputersAndAgents();

    const getRouterProfile = dokod.assistant.routerProfile.get;
    const firstRouterProfile = prefetchBootRead(
      (signal) => getRouterProfile(signal),
      readOptions,
    );
    dokod.assistant.routerProfile.get = (signal) => firstRouterProfile(signal);
  }
  return dokod;
}

/**
 * Binds confirmed-account consistency to Assistant Home reads and starts the
 * first-packet read for the confirmed account's restored side conversation
 * while L1 chunks are still loading. When the last account of this profile was
 * on that conversation, the read claims the one already started at boot.
 *
 * Does not start a duplicate read for default main conversations (which claim
 * the HTML boot read) or when the URL already specified an explicit target.
 */
export function prefetchAccountSideRouterHome(
  dokod: DokodClient,
  accountId: string,
  pathname = typeof window !== "undefined" ? window.location.pathname : "",
  search = typeof window !== "undefined" ? window.location.search : "",
  options?: { readonly ttlMs?: number; readonly now?: () => number },
): string | null {
  confirmBootPrefetchAccount(accountId);
  const session = accountSessionSignal();
  const baseHome = dokod.assistant.home;
  const accountCheckedHome: DokodClient["assistant"]["home"] = (
    signal,
    pageSize,
    maxBodyBytes,
    routerConversationId,
  ) => {
    if (session.aborted || getBootPrefetchConfirmedAccountId() !== accountId) {
      return Promise.reject(new DOMException("Account retired", "AbortError"));
    }
    return baseHome(signal, pageSize, maxBodyBytes, routerConversationId);
  };
  dokod.assistant.home = accountCheckedHome;

  const target = resolveBootTarget(pathname, search);
  if (!target.isHome) return null;
  if (readExplicitUrlRouterConversationId(search)) return null;
  const sideRouterId = readSavedSideRouterId(accountId);
  if (!sideRouterId) return null;
  const sideHome = prefetchBootRead(
    (signal) => accountCheckedHome(signal, undefined, undefined, sideRouterId),
    {
      ...(options ? { ttlMs: options.ttlMs, now: options.now } : {}),
      expectedAccountId: accountId,
    },
  );
  dokod.assistant.home = (signal, pageSize, maxBodyBytes, routerConversationId) =>
    routerConversationId === sideRouterId &&
    pageSize === undefined &&
    maxBodyBytes === undefined
      ? sideHome(signal)
      : accountCheckedHome(signal, pageSize, maxBodyBytes, routerConversationId);
  return sideRouterId;
}

/**
 * Extended TTL for idle/hover subpage prewarms so navigating back to Home (or
 * another unmounted surface) after browsing a subpage still consumes the
 * prefetched read without a duplicate network request.
 */
export const SUBPAGE_PREWARM_TTL_MS = 60_000;

export type SubpagePrewarmSlotKey = "home" | "assets" | "automations";

export interface SubpagePrewarmOptions {
  readonly ttlMs?: number;
  readonly now?: () => number;
  readonly signal?: AbortSignal;
  readonly storage?: Pick<Storage, "getItem"> | null;
}

export interface SubpageAssistantHomePrewarmOptions extends SubpagePrewarmOptions {
  /** Override the target Router conversation ID (defaults to saved tab preference). */
  readonly routerConversationId?: string;
}

export interface SubpagePrewarmResult {
  readonly started: boolean;
  readonly alreadyWarm: boolean;
  readonly skippedReason?: "local_draft" | "guard";
  readonly targetKey?: string;
  readonly promise: Promise<void>;
}

interface ActiveSubpagePrewarmEntry<T> {
  readonly key: string;
  readonly accountId: string;
  readonly generation: number;
  readonly expiresAt: number;
  readonly now: () => number;
  claimed: boolean;
  invalidated: boolean;
  readonly claim: (signal: AbortSignal) => Promise<T>;
  readonly cancel: () => void;
  readonly settled: Promise<void>;
}

interface SubpagePrewarmSlot<T, Fn> {
  readonly original: Fn;
  active: ActiveSubpagePrewarmEntry<T> | null;
}

interface SubpagePrewarmRegistry {
  home?: SubpagePrewarmSlot<
    Awaited<ReturnType<DokodClient["assistant"]["home"]>>,
    DokodClient["assistant"]["home"]
  >;
  assets?: SubpagePrewarmSlot<
    Awaited<ReturnType<DokodClient["drive"]["children"]>>,
    DokodClient["drive"]["children"]
  >;
  automations?: SubpagePrewarmSlot<
    Awaited<ReturnType<DokodClient["automation"]["list"]>>,
    DokodClient["automation"]["list"]
  >;
  automationRuns?: SubpagePrewarmSlot<
    Awaited<ReturnType<DokodClient["automation"]["runs"]>>,
    DokodClient["automation"]["runs"]
  >;
  automationGitHubCatalog?: SubpagePrewarmSlot<
    Awaited<ReturnType<DokodClient["automation"]["github"]["catalog"]>>,
    DokodClient["automation"]["github"]["catalog"]
  >;
  automationGitHubRepos?: SubpagePrewarmSlot<
    Awaited<ReturnType<DokodClient["automation"]["github"]["repositories"]>>,
    DokodClient["automation"]["github"]["repositories"]
  >;
}

const subpagePrewarmRegistries = new WeakMap<DokodClient, SubpagePrewarmRegistry>();

const DRIVE_DEFAULT_SORT = { order: "name", direction: "asc" } as const;
const AUTOMATION_RUNS_INITIAL_PAGE_SIZE = 6;

function readRememberedAutomationId(storage?: Pick<Storage, "getItem"> | null): string {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== "undefined"
          ? window.sessionStorage
          : null;
    return store?.getItem(LAST_SELECTED_AUTOMATION_STORAGE_KEY)?.trim() ?? "";
  } catch {
    return "";
  }
}

function getSubpageRegistry(dokod: DokodClient): SubpagePrewarmRegistry {
  let registry = subpagePrewarmRegistries.get(dokod);
  if (!registry) {
    registry = {};
    subpagePrewarmRegistries.set(dokod, registry);
  }
  return registry;
}

function isEntryValidForAccount<T>(
  entry: ActiveSubpagePrewarmEntry<T> | null,
  accountId: string,
  expectedKey?: string,
  nowOverride?: () => number,
): boolean {
  if (!entry || entry.claimed || entry.invalidated) return false;
  if (!accountId || entry.accountId !== accountId) return false;
  if (getBootPrefetchConfirmedAccountId() !== accountId) return false;
  if (getBootPrefetchGeneration() !== entry.generation) return false;
  if (expectedKey !== undefined && entry.key !== expectedKey) return false;
  const now = nowOverride ?? entry.now;
  if (now() > entry.expiresAt) return false;
  return true;
}

function startSubpagePrewarmSlot<T, Fn>(
  slot: SubpagePrewarmSlot<T, Fn>,
  params: {
    readonly key: string;
    readonly accountId: string;
    readonly read: (signal: AbortSignal) => Promise<T>;
    readonly options?: SubpagePrewarmOptions;
  },
): SubpagePrewarmResult {
  const { key, accountId, read, options } = params;
  const trimmedAccount = accountId.trim();
  if (
    !trimmedAccount ||
    options?.signal?.aborted ||
    getBootPrefetchConfirmedAccountId() !== trimmedAccount
  ) {
    return {
      started: false,
      alreadyWarm: false,
      skippedReason: "guard",
      promise: Promise.resolve(),
    };
  }

  const now = options?.now ?? Date.now;
  const existing = slot.active;
  if (existing && isEntryValidForAccount(existing, trimmedAccount, key, now)) {
    return {
      started: false,
      alreadyWarm: true,
      targetKey: key,
      promise: existing.settled,
    };
  }

  if (existing) {
    existing.cancel();
    slot.active = null;
  }

  const ttlMs = options?.ttlMs ?? SUBPAGE_PREWARM_TTL_MS;
  const generation = getBootPrefetchGeneration();
  const expiresAt = now() + ttlMs;
  const internalController = new AbortController();
  let releasePoolListener = () => {};
  let releaseSignalListener = () => {};

  let settleDone = () => {};
  const settled = new Promise<void>((resolve) => {
    settleDone = resolve;
  });

  let entry: ActiveSubpagePrewarmEntry<T> | null = null;

  const releaseListeners = () => {
    releasePoolListener();
    releasePoolListener = () => {};
    releaseSignalListener();
    releaseSignalListener = () => {};
  };

  const wrappedRead = (prefetchSignal: AbortSignal): Promise<T> => {
    const combined = AbortSignal.any([prefetchSignal, internalController.signal]);
    const req = read(combined);
    void req.then(
      () => {
        settleDone();
      },
      (error) => {
        // Transient/non-deterministic failures invalidate the slot so the next
        // hover or navigation retries cleanly.
        if (entry && !entry.claimed && !isDeterministicPrefetchError(error)) {
          entry.invalidated = true;
          if (slot.active === entry) slot.active = null;
          releaseListeners();
        }
        settleDone();
      },
    );
    return req;
  };

  const claimFn = prefetchBootRead(wrappedRead, {
    ttlMs,
    now,
    expectedAccountId: trimmedAccount,
  });

  const createdEntry: ActiveSubpagePrewarmEntry<T> = {
    key,
    accountId: trimmedAccount,
    generation,
    expiresAt,
    now,
    claimed: false,
    invalidated: false,
    claim: (callerSignal) => {
      releaseListeners();
      return claimFn(callerSignal);
    },
    cancel: () => {
      if (createdEntry.invalidated) return;
      createdEntry.invalidated = true;
      releaseListeners();
      if (slot.active === createdEntry) slot.active = null;
      if (!createdEntry.claimed && !internalController.signal.aborted) {
        try {
          internalController.abort();
        } catch {
          // Ignore abort errors.
        }
      }
      settleDone();
    },
    settled,
  };
  entry = createdEntry;

  releasePoolListener = onBootPrefetchPoolCleared(() => {
    createdEntry.cancel();
  });

  if (options?.signal) {
    const onAbort = () => createdEntry.cancel();
    options.signal.addEventListener("abort", onAbort, { once: true });
    releaseSignalListener = () => options.signal?.removeEventListener("abort", onAbort);
  }

  slot.active = createdEntry;
  return {
    started: true,
    alreadyWarm: false,
    targetKey: key,
    promise: settled,
  };
}

function ensureHomeSubpageSlot(dokod: DokodClient) {
  const registry = getSubpageRegistry(dokod);
  if (registry.home) return registry.home;
  const original = dokod.assistant.home;
  const slot: NonNullable<SubpagePrewarmRegistry["home"]> = {
    original,
    active: null,
  };
  registry.home = slot;
  dokod.assistant.home = (signal, pageSize, maxBodyBytes, routerConversationId) => {
    const active = slot.active;
    const requestedKey = routerConversationId ?? "";
    if (
      active &&
      pageSize === undefined &&
      maxBodyBytes === undefined &&
      isEntryValidForAccount(active, active.accountId, requestedKey)
    ) {
      active.claimed = true;
      slot.active = null;
      return active.claim(signal);
    }
    return slot.original(signal, pageSize, maxBodyBytes, routerConversationId);
  };
  return slot;
}

function ensureDriveRootSubpageSlot(dokod: DokodClient) {
  const registry = getSubpageRegistry(dokod);
  if (registry.assets) return registry.assets;
  const original = dokod.drive.children;
  const slot: NonNullable<SubpagePrewarmRegistry["assets"]> = {
    original,
    active: null,
  };
  registry.assets = slot;
  dokod.drive.children = (folderId, cursor, signal, sort) => {
    const active = slot.active;
    const matchesDefaultRoot =
      folderId === "root" &&
      !cursor &&
      (!sort ||
        (sort.order === DRIVE_DEFAULT_SORT.order &&
          sort.direction === DRIVE_DEFAULT_SORT.direction));
    if (
      active &&
      matchesDefaultRoot &&
      isEntryValidForAccount(active, active.accountId, "root")
    ) {
      active.claimed = true;
      slot.active = null;
      return active.claim(signal);
    }
    return slot.original(folderId, cursor, signal, sort);
  };
  return slot;
}

function ensureAutomationsListSubpageSlot(dokod: DokodClient) {
  const registry = getSubpageRegistry(dokod);
  if (registry.automations) return registry.automations;
  const original = dokod.automation.list;
  const slot: NonNullable<SubpagePrewarmRegistry["automations"]> = {
    original,
    active: null,
  };
  registry.automations = slot;
  dokod.automation.list = (pageSize, pageToken, signal, filter) => {
    const active = slot.active;
    const matchesDefaultList =
      pageSize === AUTOMATION_PAGE_SIZE &&
      !pageToken &&
      filter === undefined;
    if (
      active &&
      matchesDefaultList &&
      isEntryValidForAccount(active, active.accountId, "all")
    ) {
      active.claimed = true;
      slot.active = null;
      return active.claim(signal);
    }
    return slot.original(pageSize, pageToken, signal, filter);
  };
  return slot;
}

function ensureAutomationRunsSubpageSlot(dokod: DokodClient) {
  const registry = getSubpageRegistry(dokod);
  if (registry.automationRuns) return registry.automationRuns;
  const original = dokod.automation.runs;
  const slot: NonNullable<SubpagePrewarmRegistry["automationRuns"]> = {
    original,
    active: null,
  };
  registry.automationRuns = slot;
  dokod.automation.runs = (id, pageSize, pageToken, signal) => {
    const active = slot.active;
    const matchesDefaultRuns =
      pageSize === AUTOMATION_RUNS_INITIAL_PAGE_SIZE && !pageToken;
    if (
      active &&
      matchesDefaultRuns &&
      isEntryValidForAccount(active, active.accountId, id)
    ) {
      active.claimed = true;
      slot.active = null;
      return active.claim(signal);
    }
    return slot.original(id, pageSize, pageToken, signal);
  };
  return slot;
}

function ensureAutomationGitHubCatalogSubpageSlot(dokod: DokodClient) {
  const registry = getSubpageRegistry(dokod);
  if (registry.automationGitHubCatalog) return registry.automationGitHubCatalog;
  const original = dokod.automation.github.catalog;
  const slot: NonNullable<SubpagePrewarmRegistry["automationGitHubCatalog"]> = {
    original,
    active: null,
  };
  registry.automationGitHubCatalog = slot;
  dokod.automation.github.catalog = (signal) => {
    const active = slot.active;
    if (active && isEntryValidForAccount(active, active.accountId, "catalog")) {
      active.claimed = true;
      slot.active = null;
      return active.claim(signal);
    }
    return slot.original(signal);
  };
  return slot;
}

function ensureAutomationGitHubReposSubpageSlot(dokod: DokodClient) {
  const registry = getSubpageRegistry(dokod);
  if (registry.automationGitHubRepos) return registry.automationGitHubRepos;
  const original = dokod.automation.github.repositories;
  const slot: NonNullable<SubpagePrewarmRegistry["automationGitHubRepos"]> = {
    original,
    active: null,
  };
  registry.automationGitHubRepos = slot;
  dokod.automation.github.repositories = (signal) => {
    const active = slot.active;
    if (active && isEntryValidForAccount(active, active.accountId, "repos")) {
      active.claimed = true;
      slot.active = null;
      return active.claim(signal);
    }
    return slot.original(signal);
  };
  return slot;
}

/**
 * Speculatively prefetches read-only `/v1/assistant/home` while the user is on
 * a non-Home workbench subpage so switching back to Home consumes it with zero
 * duplicate requests. Bound to confirmed `accountId`, `bootPrefetchGeneration`,
 * and extended TTL; immediately cancelled on logout, account switch, or abort.
 */
export function prefetchSubpageAssistantHome(
  dokod: DokodClient,
  accountId: string,
  options?: SubpageAssistantHomePrewarmOptions,
): SubpagePrewarmResult {
  const trimmedAccount = accountId.trim();
  if (
    !trimmedAccount ||
    options?.signal?.aborted ||
    getBootPrefetchConfirmedAccountId() !== trimmedAccount
  ) {
    return {
      started: false,
      alreadyWarm: false,
      skippedReason: "guard",
      promise: Promise.resolve(),
    };
  }
  let targetRouterId = "";
  if (options?.routerConversationId !== undefined) {
    targetRouterId = options.routerConversationId.trim();
  } else {
    const saved = readSavedRouterTabTarget(trimmedAccount, options?.storage);
    if (saved.isLocalDraft) {
      return {
        started: false,
        alreadyWarm: false,
        skippedReason: "local_draft",
        promise: Promise.resolve(),
      };
    }
    targetRouterId = saved.activeTabId && !saved.isLikelyMain ? saved.activeTabId : "";
  }
  const slot = ensureHomeSubpageSlot(dokod);
  return startSubpagePrewarmSlot(slot, {
    key: targetRouterId,
    accountId: trimmedAccount,
    read: (signal) =>
      slot.original(signal, undefined, undefined, targetRouterId || undefined),
    options,
  });
}

/** Returns true if a valid, unclaimed Assistant Home prewarm is ready. */
export function hasValidSubpageAssistantHomePrefetch(
  dokod: DokodClient,
  accountId: string,
  now?: () => number,
): boolean {
  const slot = subpagePrewarmRegistries.get(dokod)?.home;
  return Boolean(slot && isEntryValidForAccount(slot.active, accountId.trim(), undefined, now));
}

/**
 * Speculatively prefetches the read-only Drive root folder listing without
 * constructing the Drive DI scope or waking any sandbox.
 */
export function prefetchSubpageDriveRoot(
  dokod: DokodClient,
  accountId: string,
  options?: SubpagePrewarmOptions,
): SubpagePrewarmResult {
  const trimmedAccount = accountId.trim();
  if (
    !trimmedAccount ||
    options?.signal?.aborted ||
    getBootPrefetchConfirmedAccountId() !== trimmedAccount
  ) {
    return {
      started: false,
      alreadyWarm: false,
      skippedReason: "guard",
      promise: Promise.resolve(),
    };
  }
  const slot = ensureDriveRootSubpageSlot(dokod);
  return startSubpagePrewarmSlot(slot, {
    key: "root",
    accountId: trimmedAccount,
    read: (signal) => slot.original("root", "", signal, DRIVE_DEFAULT_SORT),
    options,
  });
}

/** Returns true if a valid, unclaimed Drive root prewarm is ready. */
export function hasValidSubpageDriveRootPrefetch(
  dokod: DokodClient,
  accountId: string,
  now?: () => number,
): boolean {
  const slot = subpagePrewarmRegistries.get(dokod)?.assets;
  return Boolean(slot && isEntryValidForAccount(slot.active, accountId.trim(), "root", now));
}

/**
 * Speculatively prefetches the read-only Automations list without constructing
 * the Automations DI scope, starting run polling, or waking any sandbox.
 */
export function prefetchSubpageAutomationsList(
  dokod: DokodClient,
  accountId: string,
  options?: SubpagePrewarmOptions,
): SubpagePrewarmResult {
  const trimmedAccount = accountId.trim();
  if (
    !trimmedAccount ||
    options?.signal?.aborted ||
    getBootPrefetchConfirmedAccountId() !== trimmedAccount
  ) {
    return {
      started: false,
      alreadyWarm: false,
      skippedReason: "guard",
      promise: Promise.resolve(),
    };
  }
  const slot = ensureAutomationsListSubpageSlot(dokod);
  const runsSlot =
    typeof dokod.automation.runs === "function"
      ? ensureAutomationRunsSubpageSlot(dokod)
      : null;
  const githubCatalogSlot =
    typeof dokod.automation.github?.catalog === "function"
      ? ensureAutomationGitHubCatalogSubpageSlot(dokod)
      : null;
  const githubReposSlot =
    typeof dokod.automation.github?.repositories === "function"
      ? ensureAutomationGitHubReposSubpageSlot(dokod)
      : null;

  if (githubCatalogSlot) {
    startSubpagePrewarmSlot(githubCatalogSlot, {
      key: "catalog",
      accountId: trimmedAccount,
      read: (signal) =>
        githubCatalogSlot.original(signal).then((catalog) => {
          if (
            catalog.available &&
            githubReposSlot &&
            !options?.signal?.aborted &&
            getBootPrefetchConfirmedAccountId() === trimmedAccount
          ) {
            startSubpagePrewarmSlot(githubReposSlot, {
              key: "repos",
              accountId: trimmedAccount,
              read: (repoSignal) => githubReposSlot.original(repoSignal),
              options,
            });
          }
          return catalog;
        }),
      options,
    });
  }

  return startSubpagePrewarmSlot(slot, {
    key: "all",
    accountId: trimmedAccount,
    read: (signal) =>
      slot.original(AUTOMATION_PAGE_SIZE, "", signal, undefined).then((page) => {
        if (
          runsSlot &&
          page.automations.length > 0 &&
          !options?.signal?.aborted &&
          getBootPrefetchConfirmedAccountId() === trimmedAccount
        ) {
          const remembered = readRememberedAutomationId(options?.storage);
          const target = selectDefaultAutomation(
            page.automations,
            DEFAULT_AUTOMATION_FILTER,
            remembered,
          );
          if (target) {
            startSubpagePrewarmSlot(runsSlot, {
              key: target.id,
              accountId: trimmedAccount,
              read: (runSignal) =>
                runsSlot.original(target.id, AUTOMATION_RUNS_INITIAL_PAGE_SIZE, "", runSignal),
              options,
            });
          }
        }
        return page;
      }),
    options,
  });
}

/** Returns true if a valid, unclaimed Automations list prewarm is ready. */
export function hasValidSubpageAutomationsListPrefetch(
  dokod: DokodClient,
  accountId: string,
  now?: () => number,
): boolean {
  const slot = subpagePrewarmRegistries.get(dokod)?.automations;
  return Boolean(slot && isEntryValidForAccount(slot.active, accountId.trim(), "all", now));
}

/**
 * Cancels and clears one or all unclaimed subpage prewarms bound to `dokod`
 * (called on unmount, account retirement, or realtime invalidation).
 */
export function invalidateSubpagePrewarm(
  dokod: DokodClient,
  target?: SubpagePrewarmSlotKey,
): void {
  const registry = subpagePrewarmRegistries.get(dokod);
  if (!registry) return;
  const keys: readonly (keyof SubpagePrewarmRegistry)[] =
    target === "automations"
      ? ["automations", "automationRuns", "automationGitHubCatalog", "automationGitHubRepos"]
      : target
        ? [target]
        : [
            "home",
            "assets",
            "automations",
            "automationRuns",
            "automationGitHubCatalog",
            "automationGitHubRepos",
          ];
  for (const key of keys) {
    const slot = registry[key];
    if (slot?.active) {
      slot.active.cancel();
      slot.active = null;
    }
  }
}

/** Listen for writes even before the first visit creates the Drive page scope. */
export function watchDrivePrewarm(
  dokod: DokodClient,
  catalog: Pick<IDriveItemSummaryCatalog, "onItemSaved">,
  uploads: Pick<IDriveUploads, "onCommitted">,
  lifetime: AbortSignal,
): void {
  if (lifetime.aborted) return;
  const invalidate = () => invalidateSubpagePrewarm(dokod, "assets");
  const stopSaved = catalog.onItemSaved(invalidate);
  const stopCommitted = uploads.onCommitted(invalidate);
  lifetime.addEventListener("abort", () => {
    stopSaved();
    stopCommitted();
  }, { once: true });
}
