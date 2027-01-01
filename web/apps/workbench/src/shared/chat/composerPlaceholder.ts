import { useCallback, useEffect, useRef, useState } from "react";
import {
  scopedUxStorageKey,
  useUxGuidanceAccount,
} from "../uxDiscoveryGuidance.ts";

export const COMPOSER_TURNS_STORAGE_KEY = "dokod.ux.composerTurns";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readComposerTurnCount(
  storage: StorageLike | null = defaultStorage(),
  accountId?: string,
): number {
  if (!storage) return 0;
  const storageKey = scopedUxStorageKey(COMPOSER_TURNS_STORAGE_KEY, accountId);
  if (!storageKey) return 0;
  try {
    const rawTurns = storage.getItem(storageKey);
    const parsedTurns = rawTurns ? Number.parseInt(rawTurns, 10) : 0;
    return Number.isFinite(parsedTurns) && parsedTurns > 0 ? parsedTurns : 0;
  } catch {
    return 0;
  }
}

export function recordComposerTurnSent(
  storage: StorageLike | null = defaultStorage(),
  accountId?: string,
): number {
  const storageKey = scopedUxStorageKey(COMPOSER_TURNS_STORAGE_KEY, accountId);
  if (!storageKey) return 0;
  const nextTurns = readComposerTurnCount(storage, accountId) + 1;
  if (storage) {
    try {
      storage.setItem(storageKey, String(nextTurns));
    } catch {
      // Ignore restricted storage errors.
    }
  }
  return nextTurns;
}

export function initialPlaceholderIndex(turns: number, poolSize: number): number {
  if (poolSize <= 1) return 0;
  const safeTurns = Number.isFinite(turns) && turns > 0 ? Math.floor(turns) : 0;
  return safeTurns % poolSize;
}

/**
 * Pure interaction-driven boundary transition for composer placeholder selection.
 * Invoked only on tab/session switch or post-send draft clear (never on a timer),
 * and always locked while the composer is focused or holds a non-empty draft.
 */
export function advancePlaceholderIndex(input: {
  readonly currentIndex: number;
  readonly poolSize: number;
  readonly reason: "scope-change" | "send-clear";
  readonly focused: boolean;
  readonly hasDraft: boolean;
}): number {
  if (input.poolSize <= 1) return 0;
  if (input.focused || input.hasDraft) return input.currentIndex;
  return (input.currentIndex + 1) % input.poolSize;
}

export function resolveComposerPlaceholder(input: {
  readonly pool: readonly string[];
  readonly index: number;
}): string {
  if (input.pool.length === 0) return "";
  const safeIndex =
    ((input.index % input.pool.length) + input.pool.length) % input.pool.length;
  return input.pool[safeIndex] ?? "";
}

export interface UseComposerPlaceholderOptions {
  readonly pool: readonly string[];
  readonly scopeKey: string;
  /** Optional explicit account ID; defaults to the active UX guidance account scope. */
  readonly accountId?: string;
  /** Lazy getter so callers (e.g. AssistantConversation, ThreadComposer) never subscribe to `store.text` per keystroke. */
  readonly hasDraft: () => boolean;
}

/**
 * Zero-timer composer placeholder hook:
 * - Mount / first open: starts deterministically from current turn count (stays static while idle).
 * - Interaction boundaries: advances only on tab/session switch (`scopeKey`) or post-send draft clear (`notifySent`), never on a timer.
 * - Fixed single-entry pools (e.g. side chat) always return their fixed placeholder.
 */
export function useComposerPlaceholder({
  pool,
  scopeKey,
  accountId,
  hasDraft,
}: UseComposerPlaceholderOptions) {
  const effectiveAccountId = useUxGuidanceAccount(accountId);
  const [index, setIndex] = useState<number>(() =>
    initialPlaceholderIndex(
      readComposerTurnCount(undefined, effectiveAccountId),
      pool.length,
    ),
  );
  const focusedRef = useRef(false);
  const hasDraftRef = useRef(hasDraft);
  hasDraftRef.current = hasDraft;
  const prevAccountIdRef = useRef(effectiveAccountId);
  const prevScopeKeyRef = useRef(scopeKey);
  const poolLengthRef = useRef(pool.length);
  poolLengthRef.current = pool.length;

  useEffect(() => {
    if (prevAccountIdRef.current === effectiveAccountId) return;
    prevAccountIdRef.current = effectiveAccountId;
    setIndex(
      initialPlaceholderIndex(
        readComposerTurnCount(undefined, effectiveAccountId),
        poolLengthRef.current,
      ),
    );
  }, [effectiveAccountId]);

  // Boundary 1: Tab or session switch (only when unfocused and draft is empty).
  useEffect(() => {
    if (prevScopeKeyRef.current === scopeKey) return;
    prevScopeKeyRef.current = scopeKey;
    setIndex((current) =>
      advancePlaceholderIndex({
        currentIndex: current,
        poolSize: poolLengthRef.current,
        reason: "scope-change",
        focused: focusedRef.current,
        hasDraft: hasDraftRef.current(),
      }),
    );
  }, [scopeKey]);

  const onFocusedChange = useCallback((nextFocused: boolean) => {
    focusedRef.current = nextFocused;
  }, []);

  // Boundary 2: Accepted send cleared the draft (never flips under an active focused caret).
  const notifySent = useCallback(() => {
    recordComposerTurnSent(undefined, effectiveAccountId);
    setIndex((current) =>
      advancePlaceholderIndex({
        currentIndex: current,
        poolSize: poolLengthRef.current,
        reason: "send-clear",
        focused: focusedRef.current,
        hasDraft: hasDraftRef.current(),
      }),
    );
  }, [effectiveAccountId]);

  const placeholder = resolveComposerPlaceholder({
    pool,
    index,
  });

  return {
    placeholder,
    onFocusedChange,
    notifySent,
  };
}
