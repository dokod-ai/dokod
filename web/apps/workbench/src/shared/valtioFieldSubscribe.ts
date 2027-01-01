import { snapshot, subscribe } from "valtio/vanilla";

export interface ThreadMessageLike {
  readonly id: string;
  readonly role?: string;
  readonly runId?: string;
  readonly status?: string;
  readonly input?: unknown;
  readonly textBody?: unknown;
  readonly bodyTruncated?: boolean;
}

/**
 * Returns true if any message was added, removed, reordered, or changed its
 * `id` or `runId`. Pure streaming text deltas on an existing message keep the
 * same length, `id`, and `runId`, so this returns false in O(N) pointer checks.
 */
export function hasThreadMessageRunIdChange(
  prev: readonly ThreadMessageLike[],
  next: readonly ThreadMessageLike[],
): boolean {
  if (prev === next) return false;
  if (prev.length !== next.length) return true;
  for (let i = 0; i < next.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (a === b) continue;
    if (!a || !b || a.id !== b.id || a.runId !== b.runId) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if a thread's message list changed in any way that matters to
 * structural consumers (backlinks, last-screen preview persistence) rather than
 * a pure streaming assistant text delta.
 */
export function hasThreadMessageMetaChange(
  prev: readonly ThreadMessageLike[],
  next: readonly ThreadMessageLike[],
  options?: {
    readonly checkUserInput?: boolean;
    readonly checkBodyTruncated?: boolean;
  },
): boolean {
  if (prev === next) return false;
  if (prev.length !== next.length) return true;
  const checkUserInput = options?.checkUserInput ?? false;
  const checkBodyTruncated = options?.checkBodyTruncated ?? false;
  for (let i = 0; i < next.length; i += 1) {
    const a = prev[i];
    const b = next[i];
    if (a === b) continue;
    if (
      !a ||
      !b ||
      a.id !== b.id ||
      a.role !== b.role ||
      a.runId !== b.runId ||
      a.status !== b.status
    ) {
      return true;
    }
    if (checkBodyTruncated && a.bodyTruncated !== b.bodyTruncated) {
      return true;
    }
    if (
      checkUserInput &&
      b.role === "user" &&
      (a.input !== b.input || a.textBody !== b.textBody)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Subscribes to top-level field changes on a Valtio proxy by comparing
 * structural-sharing `snapshot(store)` field references instead of reading
 * `ops` (which defaults to `[]` in Valtio 2.3.2 without `unstable_enableOp`).
 */
export function subscribeStoreFields<T extends object, const K extends keyof T>(
  store: T,
  fields: readonly K[],
  onChanged: (changed: ReadonlySet<K>, next: T, prev: T) => void,
): () => void {
  let prev = snapshot(store) as T;
  return subscribe(store, () => {
    const next = snapshot(store) as T;
    let changed: Set<K> | null = null;
    for (let index = 0; index < fields.length; index += 1) {
      const field = fields[index]!;
      if (!Object.is(next[field], prev[field])) {
        changed ??= new Set<K>();
        changed.add(field);
      }
    }
    const prevSnapshot = prev;
    prev = next;
    if (changed) {
      onChanged(changed, next, prevSnapshot);
    }
  });
}
