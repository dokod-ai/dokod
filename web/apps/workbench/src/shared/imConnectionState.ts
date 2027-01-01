import { proxy } from "valtio/vanilla";

export interface ImChannelBindingLike {
  readonly bindingStatus?: string;
  readonly lastError?: string;
  readonly listenerConnected?: boolean;
}

const IM_BINDING_CACHE_PREFIX = "dokod.ux.imBound.v1:";

function isBoundImChannel(binding: ImChannelBindingLike): boolean {
  return binding.bindingStatus !== "pending" && binding.bindingStatus !== "expired";
}

/**
 * True when at least one IM channel binding exists on the account (including
 * temporarily disconnected or reconnecting active bindings). Used to suppress
 * unbound-IM discovery prompts so transient disconnects never re-trigger them.
 */
export function hasBoundImChannel(
  bindings: readonly ImChannelBindingLike[] | null | undefined,
): boolean {
  if (!bindings || bindings.length === 0) return false;
  return bindings.some(isBoundImChannel);
}

/**
 * Canonical check matching `AssistantChannelsPage`:
 * true when at least one IM channel binding is actively connected without error.
 */
export function hasConnectedImChannel(
  bindings: readonly ImChannelBindingLike[] | null | undefined,
): boolean {
  if (!bindings || bindings.length === 0) return false;
  return bindings.some(
    (binding) =>
      isBoundImChannel(binding) &&
      !binding.lastError &&
      Boolean(binding.listenerConnected),
  );
}

/**
 * Account-scoped reactive bridge so sibling surfaces
 * can read IM binding status without coupling directly to AssistantScope DI
 * or issuing blocking first-screen requests.
 */
export const imConnectionStore = proxy({
  accountId: "",
  known: false,
  hasBoundIm: false,
  /** True only after an authoritative server sync (not localStorage cache hydration). */
  authoritative: false,
});

function cacheStorageKey(accountId: string): string {
  return `${IM_BINDING_CACHE_PREFIX}${accountId}`;
}

function readCachedImBound(accountId: string): boolean | null {
  if (!accountId || typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(cacheStorageKey(accountId));
    if (raw === "1") return true;
    if (raw === "0") return false;
    return null;
  } catch {
    return null;
  }
}

function writeCachedImBound(accountId: string, bound: boolean): void {
  if (!accountId || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(cacheStorageKey(accountId), bound ? "1" : "0");
  } catch {
    // Ignore restricted/private-mode storage failures.
  }
}

/**
 * Sets the active account scope for IM connection state.
 * Clears previous account state immediately and hydrates from the new account's
 * cached snapshot if available (never triggering network requests).
 */
export function setImConnectionAccount(accountId: string): void {
  const normalized = accountId.trim();
  if (imConnectionStore.accountId === normalized && normalized !== "") {
    return;
  }
  imConnectionStore.accountId = normalized;
  imConnectionStore.authoritative = false;
  if (!normalized) {
    imConnectionStore.known = false;
    imConnectionStore.hasBoundIm = false;
    return;
  }
  const cached = readCachedImBound(normalized);
  if (cached !== null) {
    imConnectionStore.known = true;
    imConnectionStore.hasBoundIm = cached;
  } else {
    imConnectionStore.known = false;
    imConnectionStore.hasBoundIm = false;
  }
}

export function resetImConnectionState(): void {
  imConnectionStore.accountId = "";
  imConnectionStore.known = false;
  imConnectionStore.hasBoundIm = false;
  imConnectionStore.authoritative = false;
}

export function syncImConnectionState(
  bindings: readonly ImChannelBindingLike[] | null | undefined,
  known: boolean,
  accountId?: string,
): void {
  const targetAccountId = accountId?.trim() ?? imConnectionStore.accountId;
  if (accountId !== undefined && targetAccountId !== imConnectionStore.accountId) {
    // Ignore stale writes from a previous account when another account is already active.
    if (imConnectionStore.accountId && targetAccountId && targetAccountId !== imConnectionStore.accountId) {
      return;
    }
    imConnectionStore.accountId = targetAccountId;
  }
  const nextBound = known && hasBoundImChannel(bindings);
  if (imConnectionStore.known !== known) {
    imConnectionStore.known = known;
  }
  if (imConnectionStore.hasBoundIm !== nextBound) {
    imConnectionStore.hasBoundIm = nextBound;
  }
  if (imConnectionStore.authoritative !== known) {
    imConnectionStore.authoritative = known;
  }
  if (known && targetAccountId) {
    writeCachedImBound(targetAccountId, nextBound);
  }
}
