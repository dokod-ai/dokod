import {
  DokodServerError,
  MAX_GITHUB_PULL_REQUEST_STATUS_BATCH,
  type GitHubConnection,
  type GitHubConnectionClient,
  type GitHubPullRequestRef,
  type TaskPullRequest,
} from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import {
  pullRequestStatusGlyph,
  pullRequestStatusKey,
  type PullRequestStatusGlyph,
} from "../../../shared/chat/MarkdownPullRequestContext";
import { taskPullRequestGlyph } from "../domain/taskPullRequests";

export type PullRequestConnectionStatus = "unknown" | GitHubConnection["status"];

interface CacheMeta {
  readonly glyph?: PullRequestStatusGlyph;
  readonly expiresAt: number;
}

const OPEN_CACHE_TTL_MS = 2 * 60 * 1000;
const INACCESSIBLE_CACHE_TTL_MS = 2 * 60 * 1000;
const CLOSED_CACHE_TTL_MS = 15 * 60 * 1000;
const RATE_LIMIT_COOLDOWN_MS = 2 * 60 * 1000;
const TRANSIENT_ERROR_COOLDOWN_MS = 30 * 1000;
const BATCH_DEBOUNCE_MS = 60;
const MAX_CACHED_STATUSES = 500;
const MAX_DEFERRED_REFS = MAX_GITHUB_PULL_REQUEST_STATUS_BATCH;

function cacheTtlForGlyph(glyph: PullRequestStatusGlyph): number {
  if (glyph === "merged") return Number.POSITIVE_INFINITY;
  if (glyph === "closed") return CLOSED_CACHE_TTL_MS;
  return OPEN_CACHE_TTL_MS;
}

/**
 * Resolves lightweight GitHub pull request status glyphs and titles for inline
 * chat PR chips. Reuses Inbox/PR-drawer facts first (0 requests), batches only visible
 * cache misses in short windows, and degrades silently on unauthenticated,
 * inaccessible, or rate-limited responses.
 */
export class PullRequestStatusService {
  declare readonly _serviceBrand: undefined;
  readonly store = proxy({
    glyphs: {} as Record<string, PullRequestStatusGlyph | undefined>,
    titles: {} as Record<string, string | undefined>,
  });

  private readonly lifetime = new AbortController();
  private readonly meta = new Map<string, CacheMeta>();
  private readonly pending = new Map<string, GitHubPullRequestRef>();
  private readonly deferredWhileUnknown = new Map<string, GitHubPullRequestRef>();
  private readonly inflight = new Set<string>();
  private connectionStatus: PullRequestConnectionStatus = "unknown";
  private reauthBlocked = false;
  private cooldownUntil = 0;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly client: Pick<GitHubConnectionClient, "pullRequestStatuses">) {}

  setConnectionStatus(status: PullRequestConnectionStatus): void {
    if (this.lifetime.signal.aborted || this.connectionStatus === status) return;
    this.connectionStatus = status;
    if (status === "connected") {
      this.reauthBlocked = false;
      if (this.deferredWhileUnknown.size > 0) {
        const now = Date.now();
        for (const [key, ref] of this.deferredWhileUnknown) {
          if (!this.isFresh(key, now) && !this.inflight.has(key)) {
            this.pending.set(key, ref);
          }
        }
        this.deferredWhileUnknown.clear();
        if (this.pending.size > 0) this.scheduleFlush();
      }
      return;
    }
    if (status === "disconnected" || status === "reauth_required") {
      this.reauthBlocked = true;
      this.deferredWhileUnknown.clear();
      this.pending.clear();
      this.clearFlushTimer();
    }
  }

  recordTaskPullRequests(pullRequests: readonly TaskPullRequest[]): void {
    if (this.lifetime.signal.aborted || pullRequests.length === 0) return;
    const now = Date.now();
    for (const pr of pullRequests) {
      const repository = pr.repository.trim();
      if (!repository || !Number.isInteger(pr.number) || pr.number < 1) continue;
      const key = pullRequestStatusKey(repository, pr.number);
      const glyph = taskPullRequestGlyph(pr);
      if (this.store.glyphs[key] === "merged" && glyph !== "merged") continue;
      this.writeCache(key, glyph, now + cacheTtlForGlyph(glyph), pr.title);
      this.pending.delete(key);
      this.deferredWhileUnknown.delete(key);
    }
  }

  recordPullRequest(
    pr: {
      readonly repository: string;
      readonly number: number;
      readonly title?: string;
      readonly state: string;
      readonly merged?: boolean;
      readonly draft?: boolean;
    },
    options?: { readonly authoritative?: boolean },
  ): void {
    if (this.lifetime.signal.aborted) return;
    const repository = pr.repository.trim();
    if (!repository || !Number.isInteger(pr.number) || pr.number < 1) return;
    const key = pullRequestStatusKey(repository, pr.number);
    const glyph = pullRequestStatusGlyph(pr);
    const current = this.store.glyphs[key];
    // Avoid downgrading a known merged PR with an older cached Inbox list snapshot.
    if (!options?.authoritative && current === "merged" && glyph !== "merged") {
      return;
    }
    this.writeCache(key, glyph, Date.now() + cacheTtlForGlyph(glyph), pr.title);
    this.pending.delete(key);
    this.deferredWhileUnknown.delete(key);
  }

  observe(repository: string, number: number): void {
    if (this.lifetime.signal.aborted) return;
    const trimmed = repository.trim();
    if (!trimmed || !Number.isInteger(number) || number < 1 || number > 2147483647) return;
    const key = pullRequestStatusKey(trimmed, number);
    const now = Date.now();
    if (this.isFresh(key, now) || this.inflight.has(key) || this.pending.has(key)) return;
    if (this.reauthBlocked || this.connectionStatus === "disconnected" || this.connectionStatus === "reauth_required") {
      return;
    }
    if (now < this.cooldownUntil) return;
    if (this.connectionStatus === "unknown") {
      if (!this.deferredWhileUnknown.has(key) && this.deferredWhileUnknown.size < MAX_DEFERRED_REFS) {
        this.deferredWhileUnknown.set(key, { repository: trimmed, number });
      }
      return;
    }
    this.pending.set(key, { repository: trimmed, number });
    this.scheduleFlush();
  }

  private isFresh(key: string, now: number): boolean {
    const entry = this.meta.get(key);
    return entry !== undefined && now < entry.expiresAt;
  }

  private writeCache(
    key: string,
    glyph: PullRequestStatusGlyph | undefined,
    expiresAt: number,
    title?: string,
  ): void {
    this.meta.delete(key);
    this.meta.set(key, { glyph, expiresAt });
    if (glyph !== undefined) {
      if (this.store.glyphs[key] !== glyph) {
        this.store.glyphs[key] = glyph;
      }
    }
    if (title && this.store.titles[key] !== title) this.store.titles[key] = title;
    while (this.meta.size > MAX_CACHED_STATUSES) {
      const oldest = this.meta.keys().next().value;
      if (oldest === undefined) break;
      this.meta.delete(oldest);
      delete this.store.glyphs[oldest];
      delete this.store.titles[oldest];
    }
  }

  private scheduleFlush(): void {
    if (this.flushTimer !== undefined || this.lifetime.signal.aborted) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      void this.flush();
    }, BATCH_DEBOUNCE_MS);
  }

  private clearFlushTimer(): void {
    if (this.flushTimer !== undefined) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
  }

  private async flush(): Promise<void> {
    if (this.lifetime.signal.aborted || this.pending.size === 0) return;
    const now = Date.now();
    if (this.reauthBlocked || this.connectionStatus !== "connected" || now < this.cooldownUntil) {
      this.pending.clear();
      return;
    }

    const batchEntries: Array<[string, GitHubPullRequestRef]> = [];
    for (const [key, ref] of this.pending) {
      if (batchEntries.length >= MAX_GITHUB_PULL_REQUEST_STATUS_BATCH) break;
      this.pending.delete(key);
      if (this.isFresh(key, now) || this.inflight.has(key)) continue;
      batchEntries.push([key, ref]);
      this.inflight.add(key);
    }
    if (this.pending.size > 0) {
      this.scheduleFlush();
    }
    if (batchEntries.length === 0) return;

    const refs = batchEntries.map(([, ref]) => ref);
    try {
      const statuses = await this.client.pullRequestStatuses(refs, this.lifetime.signal);
      if (this.lifetime.signal.aborted) return;
      const settledAt = Date.now();
      const resolvedKeys = new Set<string>();
      for (const status of statuses) {
        const key = pullRequestStatusKey(status.repository, status.number);
        resolvedKeys.add(key);
        const glyph = pullRequestStatusGlyph(status);
        this.writeCache(key, glyph, settledAt + cacheTtlForGlyph(glyph), status.title);
      }
      for (const [key] of batchEntries) {
        if (!resolvedKeys.has(key)) {
          this.writeCache(key, undefined, settledAt + INACCESSIBLE_CACHE_TTL_MS);
        }
      }
    } catch (error) {
      if (this.lifetime.signal.aborted) return;
      const failedAt = Date.now();
      if (error instanceof DokodServerError) {
        if (error.reason === "GITHUB_REAUTH_REQUIRED") {
          this.reauthBlocked = true;
          this.pending.clear();
          this.clearFlushTimer();
          return;
        }
        if (error.reason === "GITHUB_RATE_LIMITED" || error.reason === "RESOURCE_EXHAUSTED") {
          this.cooldownUntil = Math.max(this.cooldownUntil, failedAt + RATE_LIMIT_COOLDOWN_MS);
          this.pending.clear();
          this.clearFlushTimer();
          return;
        }
      }
      this.cooldownUntil = Math.max(this.cooldownUntil, failedAt + TRANSIENT_ERROR_COOLDOWN_MS);
    } finally {
      for (const [key] of batchEntries) {
        this.inflight.delete(key);
      }
    }
  }

  dispose(): void {
    this.lifetime.abort();
    this.clearFlushTimer();
    this.pending.clear();
    this.deferredWhileUnknown.clear();
    this.inflight.clear();
    this.meta.clear();
  }
}
