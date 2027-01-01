/**
 * Partition & ephemeral slot pool policy for dokod's local browser.
 *
 * Three strict storage domains share Electron's single Chromium instance:
 *   1. `persist:dokod-desktop`       — Workbench window (NEVER attachable via CDP).
 *   2. `persist:dokod-browser`       — Primary persistent user/agent profile.
 *   3. `dokod-browser-ephemeral-slot-<n>` — In-memory ephemeral slots, one per private space.
 *
 * Chromium's underlying StoragePartition is never freed once created for a
 * partition name, so ephemeral contexts MUST reuse the slots of closed ones, scrubbed
 * of storage/caches/connections, instead of minting random UUID names.
 */

export const WORKBENCH_PARTITION = "persist:dokod-desktop";
export const BROWSER_DEFAULT_PARTITION = "persist:dokod-browser";
export const EPHEMERAL_PARTITION_PREFIX = "dokod-browser-ephemeral-slot-";
const EPHEMERAL_PARTITION = new RegExp(`^${EPHEMERAL_PARTITION_PREFIX}\\d+$`);

export function isEphemeralPartition(partition: string): boolean {
  return EPHEMERAL_PARTITION.test(partition);
}

/**
 * Only explicitly approved browser partitions may host local browser tabs or
 * ever be exposed through CdpRelay. The workbench partition is unconditionally
 * rejected.
 */
export function isAllowedBrowserPartition(partition: string): boolean {
  return partition === BROWSER_DEFAULT_PARTITION || isEphemeralPartition(partition);
}

export interface ScrubbableSession {
  clearStorageData(): Promise<void>;
  clearCache(): Promise<void>;
  clearAuthCache(): Promise<void>;
  clearHostResolverCache(): Promise<void>;
  closeAllConnections(): Promise<void>;
}

/**
 * Scrubs all in-memory state from a released ephemeral slot before it can be
 * reassigned to another context.
 */
export async function scrubEphemeralSession(target: ScrubbableSession): Promise<void> {
  await target.closeAllConnections();
  await Promise.all([
    target.clearStorageData(),
    target.clearCache(),
    target.clearAuthCache(),
    target.clearHostResolverCache(),
  ]);
}

/**
 * Slot allocator for in-memory ephemeral partitions. There is no limit: a new slot is
 * made only when every other one is held or still scrubbing, so no new context can ever
 * observe leftover data from a prior run.
 */
export class EphemeralSlotPool {
  private readonly byContext = new Map<string, string>();
  private readonly free: string[] = [];
  private count = 0;

  acquire(contextId: string): string {
    const existing = this.byContext.get(contextId);
    if (existing) return existing;
    const slot = this.free.pop() ?? `${EPHEMERAL_PARTITION_PREFIX}${this.count++}`;
    this.byContext.set(contextId, slot);
    return slot;
  }

  async release(
    contextId: string,
    scrub: (partition: string) => Promise<void>,
  ): Promise<void> {
    const slot = this.byContext.get(contextId);
    if (!slot) return;
    this.byContext.delete(contextId);
    await scrub(slot); // A slot that could not be scrubbed is never used again.
    this.free.push(slot);
  }
}
