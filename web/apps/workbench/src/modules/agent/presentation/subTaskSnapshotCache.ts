import type { AgentWorkbenchService, ConversationMessage, RunResult, SubTask } from "../contract";
import { isSaveDataEnabled } from "../../../shared/fileContentPreloadCache";

const MAX_CACHED_SUBTASK_SNAPSHOTS = 10;
const SUBTASK_PREFETCH_TTL_MS = 30_000;

export interface SubTaskPanelSnapshot {
  readonly subTask: SubTask;
  readonly messages: ConversationMessage[];
  readonly runs: RunResult[];
  readonly olderCursor: string;
  readonly hasOlder: boolean;
  readonly savedAt?: number;
}

const subTaskSnapshotCache = new Map<string, SubTaskPanelSnapshot>();
const inflightSubTaskPrefetches = new Map<string, Promise<void>>();

export function subTaskSnapshotKey(rootThreadId: string, childId: string): string {
  return `${rootThreadId}:${childId}`;
}

export function readSubTaskSnapshot(cacheKey: string): SubTaskPanelSnapshot | null {
  const hit = subTaskSnapshotCache.get(cacheKey);
  if (!hit) return null;
  subTaskSnapshotCache.delete(cacheKey);
  subTaskSnapshotCache.set(cacheKey, hit);
  return hit;
}

export function writeSubTaskSnapshot(cacheKey: string, snapshot: SubTaskPanelSnapshot): void {
  subTaskSnapshotCache.delete(cacheKey);
  subTaskSnapshotCache.set(cacheKey, {
    ...snapshot,
    savedAt: snapshot.savedAt ?? Date.now(),
  });
  while (subTaskSnapshotCache.size > MAX_CACHED_SUBTASK_SNAPSHOTS) {
    const oldest = subTaskSnapshotCache.keys().next().value;
    if (oldest === undefined) break;
    subTaskSnapshotCache.delete(oldest);
  }
}

export function prefetchSubTaskSnapshot(
  workbench: Pick<AgentWorkbenchService, "subTask">,
  rootThreadId: string,
  childId: string,
): void {
  if (!rootThreadId || !childId || isSaveDataEnabled()) return;
  const cacheKey = subTaskSnapshotKey(rootThreadId, childId);
  const existing = subTaskSnapshotCache.get(cacheKey);
  if (
    existing?.savedAt !== undefined &&
    Date.now() - existing.savedAt < SUBTASK_PREFETCH_TTL_MS &&
    (existing.messages.length > 0 || existing.runs.length > 0 || existing.subTask.state !== "running")
  ) {
    return;
  }
  if (inflightSubTaskPrefetches.has(cacheKey)) return;
  const controller = new AbortController();
  const request = workbench
    .subTask(rootThreadId, childId, controller.signal, {
      includeConversation: true,
      pageSize: 50,
    })
    .then((next) => {
      const messages = next.conversation?.messages ?? [];
      const runs = next.conversation?.runs ?? [];
      writeSubTaskSnapshot(cacheKey, {
        subTask: next,
        messages,
        runs,
        olderCursor: next.conversation?.nextHistoryCursor ?? "",
        hasOlder: Boolean(next.conversation?.hasMore && next.conversation?.nextHistoryCursor),
        savedAt: Date.now(),
      });
    })
    .catch(() => undefined)
    .finally(() => {
      if (inflightSubTaskPrefetches.get(cacheKey) === request) {
        inflightSubTaskPrefetches.delete(cacheKey);
      }
    });
  inflightSubTaskPrefetches.set(cacheKey, request);
}
