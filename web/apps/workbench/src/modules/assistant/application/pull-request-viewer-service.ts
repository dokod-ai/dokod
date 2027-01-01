import {
  DokodRequestError,
  DokodServerError,
  type InboxClient,
  type InboxItem,
  type InboxPullRequest,
  type InboxPullRequestDetail,
  type InboxPullRequestFile,
  type InboxPullRequestMergeInput,
  type InboxRevertPullRequestReply,
  type TaskPullRequest,
} from "@dokod/sdk";
import { proxy } from "valtio/vanilla";
import { toast } from "@dokod/ui-system/components/sonner";
import { t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import type {
  OpenPullRequestOptions,
  PullRequestLinkTab,
  QuoteOriginLocate,
} from "../../../shared/chat/MarkdownPullRequestContext";
import { applyObservedPullRequestToList } from "../../agent/contract";
import {
  pullRequestMergeConflicting,
  pullRequestMergeMethods,
  pullRequestRefKey,
} from "../domain/inbox";

export type PullRequestViewerClient = Pick<
  InboxClient,
  | "getPullRequestByRef"
  | "closePullRequestByRef"
  | "revertPullRequestByRef"
  | "mergePullRequestByRef"
  | "disablePullRequestAutoMergeByRef"
  | "listPullRequestFilesByRef"
>;

export interface PullRequestObservedOptions {
  readonly item?: InboxItem;
  readonly authoritative?: boolean;
}

export type PullRequestObserver = (
  pr: InboxPullRequest,
  options?: PullRequestObservedOptions,
) => void;

export interface OpenPullRequestViewerOptions extends OpenPullRequestOptions {
  /** The Inbox item the pull request is opened from; the Inbox treats that item as open. */
  readonly sourceInboxItemId?: string;
}

export interface OpenPullRequest {
  readonly key: string;
  readonly repository: string;
  readonly number: number;
  readonly initialTab: PullRequestLinkTab;
  readonly sourceInboxItemId?: string;
  readonly fromLink?: boolean;
  readonly locate?: QuoteOriginLocate;
  readonly locateRevision?: number;
}

export type PullRequestDetailState = { readonly key: string } & (
  | { readonly status: "ready"; readonly detail: InboxPullRequestDetail }
  | { readonly status: "loading"; readonly manual?: boolean; readonly detail?: InboxPullRequestDetail }
  | { readonly status: "error"; readonly detail?: InboxPullRequestDetail; readonly reason?: string }
);

export interface PullRequestFilesState {
  readonly files: readonly InboxPullRequestFile[];
  readonly nextPage: number | null;
  readonly status: "loading" | "ready" | "error";
}

export interface PullRequestViewerCallbacks {
  readonly markInboxItemRead?: (itemId: string) => void;
}

const MAX_CACHED_PULL_REQUESTS = 8;

function normalizePullRequestCollection(
  collection: readonly TaskPullRequest[] | undefined,
  activeKey: string,
): TaskPullRequest[] {
  if (!collection?.length) return [];
  const seen = new Set<string>();
  const normalized: TaskPullRequest[] = [];
  for (const pr of collection) {
    const repository = pr.repository.trim();
    if (!repository || !Number.isInteger(pr.number) || pr.number <= 0) continue;
    const key = pullRequestRefKey(repository, pr.number);
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push({ ...pr, repository });
  }
  return seen.has(activeKey) ? normalized : [];
}

function parseTimestampMs(raw: string | undefined): number {
  if (!raw) return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatError(error: unknown, fallback: string): string {
  if (error instanceof DokodServerError && error.reason === "UNAUTHENTICATED") {
    return t("assistant.errors.unauthenticatedRefresh");
  }
  return errorMessage(error, fallback);
}

function formatPullRequestMergeError(
  error: unknown,
  reason: string,
  fallbackKey = "mergeFailed",
): string {
  const copy = "assistant.inbox.pullRequestDetail";
  switch (reason) {
    case "ABORTED": return t(`${copy}.mergeHeadChanged`);
    case "GITHUB_REAUTH_REQUIRED": return t(`${copy}.mergeReconnect`);
    case "PERMISSION_DENIED": return t(`${copy}.mergePermissionDenied`);
    case "GITHUB_PR_MERGE_CONFLICT": return t(`${copy}.mergeConflictError`);
    case "GITHUB_PR_CHECKS_PENDING": return t(`${copy}.mergeChecksPendingError`);
    case "GITHUB_PR_CHECKS_FAILED": return t(`${copy}.mergeChecksFailedError`);
    case "GITHUB_PR_REVIEW_REQUIRED": return t(`${copy}.mergeReviewRequiredError`);
    case "GITHUB_PR_BRANCH_BEHIND": return t(`${copy}.mergeBranchBehindError`);
    case "GITHUB_PR_AUTO_MERGE_DISABLED": return t(`${copy}.mergeAutoMergeDisabledError`);
    case "FAILED_PRECONDITION": return t(`${copy}.${fallbackKey}`);
    default: return formatError(error, t(`${copy}.${fallbackKey}`));
  }
}

function preserveLightweightPullRequestDisplay(
  previous: InboxPullRequestDetail,
  latest: InboxPullRequestDetail,
): InboxPullRequestDetail {
  if (
    !latest.headSha ||
    latest.headSha !== previous.headSha ||
    (latest.commits?.length ?? 0) > 0 ||
    (previous.commits?.length ?? 0) === 0
  ) {
    return latest;
  }
  return {
    ...latest,
    body: latest.body || previous.body,
    checks: (latest.checks?.length ?? 0) > 0 ? latest.checks : previous.checks,
    activity: (latest.activity?.length ?? 0) > 0 ? latest.activity : previous.activity,
    commits: previous.commits,
  };
}

function formatPullRequestWriteError(
  error: unknown,
  fallback: "closeFailed" | "revertFailed",
): string {
  const copy = "assistant.inbox.pullRequestDetail";
  const reason = error instanceof DokodServerError ? error.reason : "";
  switch (reason) {
    case "GITHUB_REAUTH_REQUIRED": return t(`${copy}.prActionReconnect`);
    case "PERMISSION_DENIED":
    case "GITHUB_REPOSITORY_INACCESSIBLE": return t(`${copy}.prActionPermissionDenied`);
    case "GITHUB_ORG_OAUTH_RESTRICTED": return t("common.githubErrors.orgOauthRestricted");
    case "GITHUB_RATE_LIMITED": return t(`${copy}.errorRateLimited`);
    case "GITHUB_PR_REVERT_CONFLICT": return t(`${copy}.revertConflict`);
    case "FAILED_PRECONDITION": return t(`${copy}.${fallback}`);
    default: return formatError(error, t(`${copy}.${fallback}`));
  }
}

function isUncertainWriteError(error: unknown, reason: string): boolean {
  return reason === "UNAVAILABLE" || (error instanceof DokodRequestError && error.uncertain);
}

/**
 * Account-scoped Pull Request drawer viewer service.
 *
 * Unifies PR detail caching, diff file pagination, and write mutations under a
 * single canonical primary key `pullRequestRefKey(repository, number)`. All 6
 * backend operations call `*ByRef`. Optional `sourceInboxItemId` names the Inbox
 * item a pull request was opened from.
 */
export class PullRequestViewerService {
  declare readonly _serviceBrand: undefined;

  readonly store = proxy({
    active: null as OpenPullRequest | null,
    collection: [] as TaskPullRequest[],
    detail: null as PullRequestDetailState | null,
    files: {} as Partial<Record<string, PullRequestFilesState>>,
    writingRefs: [] as string[],
    createdReverts: {} as Partial<Record<string, InboxRevertPullRequestReply>>,
  });

  private readonly lifetime = new AbortController();
  private readonly detailCache = new Map<string, InboxPullRequestDetail>();
  private readonly observers = new Set<PullRequestObserver>();
  private request: { key: string; controller: AbortController } | undefined;
  private locateSeq = 0;

  constructor(
    private readonly client: PullRequestViewerClient,
    private readonly callbacks?: PullRequestViewerCallbacks,
  ) {}

  open(
    repository: string,
    number: number,
    initialTab: PullRequestLinkTab = "summary",
    options?: OpenPullRequestViewerOptions,
  ): void {
    const trimmedRepo = repository.trim();
    if (
      this.lifetime.signal.aborted ||
      !trimmedRepo ||
      !Number.isInteger(number) ||
      number <= 0
    ) {
      return;
    }
    const key = pullRequestRefKey(trimmedRepo, number);
    const sourceInboxItemId = options?.sourceInboxItemId?.trim() || undefined;
    const locate = options?.locate?.text.trim() ? options.locate : undefined;
    const locateRevision = locate ? ++this.locateSeq : undefined;

    this.store.active = {
      key,
      repository: trimmedRepo,
      number,
      initialTab,
      ...(sourceInboxItemId ? { sourceInboxItemId } : {}),
      fromLink: options?.fromLink,
      ...(locate ? { locate, locateRevision } : {}),
    };
    this.store.collection = normalizePullRequestCollection(options?.collection, key);

    if (sourceInboxItemId) {
      this.callbacks?.markInboxItemRead?.(sourceInboxItemId);
    }

    void this.loadDetail(key, false);
  }

  close(): void {
    this.cancelRead();
    this.store.active = null;
    if (this.store.collection.length > 0) this.store.collection = [];
    this.store.detail = null;
  }

  refresh(key: string, manual = false): void {
    if (
      this.lifetime.signal.aborted ||
      this.store.active?.key !== key ||
      this.request ||
      this.isWriting(key)
    ) {
      return;
    }
    void this.loadDetail(key, true, manual);
  }

  reconcilePullRequestDetail(pr: InboxPullRequest): void {
    if (this.lifetime.signal.aborted) return;
    const key = pullRequestRefKey(pr.repository, pr.number);
    const previous = this.store.detail;
    if (
      this.request ||
      this.isWriting(key) ||
      this.store.active?.key !== key ||
      previous?.key !== key ||
      !previous.detail
    ) {
      return;
    }
    const currentTs = parseTimestampMs(pr.updatedAt);
    const loadedTs = Math.max(
      parseTimestampMs(previous.detail.item?.facts.pullRequest?.updatedAt),
      parseTimestampMs(previous.detail.pullRequest.updatedAt),
    );
    if (currentTs > 0 && loadedTs > 0 && currentTs > loadedTs) {
      void this.loadDetail(key, true);
    }
  }

  reconcileRemovedPullRequests(removedRefKeys: ReadonlySet<string>): void {
    const target = this.store.active;
    if (target && removedRefKeys.has(target.key)) {
      this.refresh(target.key);
    }
  }

  onPullRequestObserved(observer: PullRequestObserver): () => void {
    this.observers.add(observer);
    return () => {
      this.observers.delete(observer);
    };
  }

  async closePullRequest(key: string): Promise<void> {
    const ready = this.readyWriteTarget(key);
    if (!ready) return;
    const { target, detail, signal } = ready;
    if (!detail.viewerCanClose || detail.pullRequest.state !== "open") return;

    const { repository, number } = target;
    this.beginWrite(key);
    const copy = "assistant.inbox.pullRequestDetail";
    try {
      const latest = await this.client.closePullRequestByRef(repository, number, signal);
      if (signal.aborted) return;
      this.cancelRead(key);
      this.applyDetail(key, preserveLightweightPullRequestDisplay(detail, latest));
      toast.success(t(`${copy}.closeSuccess`));
    } catch (error) {
      if (signal.aborted) return;
      const latest = await this.rereadAfterWriteFailure(key, repository, number, signal);
      if (signal.aborted) return;
      if (latest?.pullRequest.state === "closed" && !latest.pullRequest.merged) {
        toast.success(t(`${copy}.closeSuccess`));
      } else {
        toast.error(
          latest?.pullRequest.merged
            ? t(`${copy}.closeAlreadyMerged`)
            : formatPullRequestWriteError(error, "closeFailed"),
        );
      }
    } finally {
      this.endWrite(key);
    }
  }

  async revertPullRequest(key: string): Promise<void> {
    const ready = this.readyWriteTarget(key);
    if (!ready) return;
    const { target, detail, signal } = ready;
    if (!detail.pullRequest.merged || !detail.viewerCanRevert || this.store.createdReverts[key]) {
      return;
    }

    this.beginWrite(key);
    try {
      const pullRequest = await this.client.revertPullRequestByRef(
        target.repository,
        target.number,
        signal,
      );
      if (signal.aborted) return;
      this.store.createdReverts[key] = pullRequest;
      const refs = Object.keys(this.store.createdReverts);
      if (refs.length > MAX_CACHED_PULL_REQUESTS) {
        delete this.store.createdReverts[refs[0]!];
      }
      toast.success(
        t("assistant.inbox.pullRequestDetail.revertSuccess", { number: pullRequest.number }),
      );
    } catch (error) {
      if (!signal.aborted) {
        toast.error(formatPullRequestWriteError(error, "revertFailed"));
      }
    } finally {
      this.endWrite(key);
    }
  }

  openRevertPullRequest(key: string): void {
    if (this.store.active?.key !== key || this.store.detail?.key !== key || !this.store.detail.detail) {
      return;
    }
    const result = this.store.createdReverts[key];
    if (result) this.open(result.repository, result.number);
  }

  async mergePullRequest(key: string, input: InboxPullRequestMergeInput): Promise<void> {
    const ready = this.readyWriteTarget(key);
    if (!ready) return;
    const { target, detail, signal } = ready;
    if (
      detail.headSha !== input.expectedHeadSha ||
      !pullRequestMergeMethods(detail.pullRequest, detail).includes(input.method) ||
      pullRequestMergeConflicting(detail) ||
      (input.autoMerge && !detail.autoMergeAllowed)
    ) {
      return;
    }

    const { repository, number } = target;
    this.beginWrite(key);
    try {
      const latest = await this.client.mergePullRequestByRef(repository, number, input, signal);
      if (signal.aborted) return;
      this.cancelRead(key);
      this.applyDetail(key, preserveLightweightPullRequestDisplay(detail, latest));
      if (latest.pullRequest.merged) {
        toast.success(t("assistant.inbox.pullRequestDetail.mergeSuccess"));
      } else if (latest.autoMergeRequest) {
        toast.success(t("assistant.inbox.pullRequestDetail.autoMergeEnabledToast"));
      }
    } catch (error) {
      if (signal.aborted) return;
      const reason = error instanceof DokodServerError ? error.reason : "";
      const uncertain = isUncertainWriteError(error, reason);
      if (!uncertain) toast.error(formatPullRequestMergeError(error, reason));
      const latest = await this.rereadAfterWriteFailure(key, repository, number, signal);
      if (signal.aborted || !uncertain) return;
      if (latest?.pullRequest.merged) {
        toast.success(t("assistant.inbox.pullRequestDetail.mergeSuccess"));
      } else if (input.autoMerge && latest?.autoMergeRequest) {
        toast.success(t("assistant.inbox.pullRequestDetail.autoMergeEnabledToast"));
      } else {
        toast.error(formatPullRequestMergeError(error, reason));
      }
    } finally {
      this.endWrite(key);
    }
  }

  async disablePullRequestAutoMerge(key: string): Promise<void> {
    const ready = this.readyWriteTarget(key);
    if (!ready) return;
    const { target, detail, signal } = ready;
    if (!detail.autoMergeRequest || !detail.viewerCanMerge) return;

    const { repository, number } = target;
    this.beginWrite(key);
    try {
      const latest = await this.client.disablePullRequestAutoMergeByRef(
        repository,
        number,
        signal,
      );
      if (signal.aborted) return;
      this.cancelRead(key);
      this.applyDetail(key, preserveLightweightPullRequestDisplay(detail, latest));
      toast.success(t("assistant.inbox.pullRequestDetail.autoMergeDisabledToast"));
    } catch (error) {
      if (signal.aborted) return;
      const reason = error instanceof DokodServerError ? error.reason : "";
      const uncertain = isUncertainWriteError(error, reason);
      if (!uncertain) {
        toast.error(formatPullRequestMergeError(error, reason, "autoMergeDisableFailed"));
      }
      const latest = await this.rereadAfterWriteFailure(key, repository, number, signal);
      if (signal.aborted || !uncertain) return;
      if (latest && !latest.autoMergeRequest) {
        toast.success(t("assistant.inbox.pullRequestDetail.autoMergeDisabledToast"));
      } else {
        toast.error(formatPullRequestMergeError(error, reason, "autoMergeDisableFailed"));
      }
    } finally {
      this.endWrite(key);
    }
  }

  async loadPullRequestFiles(
    requestKey: string,
    headSha: string,
    mode: "open" | "more",
  ): Promise<void> {
    const { signal } = this.lifetime;
    const target = this.store.active;
    const detail = this.store.detail;
    if (
      signal.aborted ||
      target?.key !== requestKey ||
      detail?.key !== requestKey ||
      detail.detail?.headSha !== headSha
    ) {
      return;
    }
    const key = `${requestKey}:${headSha}`;
    const previous = this.store.files[key];
    if (
      previous &&
      (mode === "open" || previous.status === "loading" || previous.nextPage === null)
    ) {
      return;
    }
    const page = previous?.nextPage ?? 1;
    const files = previous?.files ?? [];
    this.store.files[key] = { files, nextPage: page, status: "loading" };
    const keys = Object.keys(this.store.files);
    if (keys.length > MAX_CACHED_PULL_REQUESTS) {
      const oldest = keys.find(
        (entry) => entry !== key && this.store.files[entry]?.status !== "loading",
      );
      if (oldest) delete this.store.files[oldest];
    }
    try {
      const latest = await this.client.listPullRequestFilesByRef(
        target.repository,
        target.number,
        page,
        signal,
      );
      if (signal.aborted) return;
      const byPath = new Map([...files, ...latest.files].map((file) => [file.path, file]));
      this.store.files[key] = {
        files: [...byPath.values()],
        nextPage: latest.hasMore ? page + 1 : null,
        status: "ready",
      };
    } catch {
      if (!signal.aborted) {
        this.store.files[key] = { files, nextPage: page, status: "error" };
      }
    }
  }

  private readyWriteTarget(key: string): {
    readonly target: OpenPullRequest;
    readonly detail: InboxPullRequestDetail;
    readonly signal: AbortSignal;
  } | null {
    const { signal } = this.lifetime;
    const target = this.store.active;
    const current = this.store.detail;
    if (
      signal.aborted ||
      target?.key !== key ||
      current?.key !== key ||
      current.status !== "ready" ||
      this.isWriting(key)
    ) {
      return null;
    }
    return { target, detail: current.detail, signal };
  }

  private async rereadAfterWriteFailure(
    key: string,
    repository: string,
    number: number,
    signal: AbortSignal,
  ): Promise<InboxPullRequestDetail | undefined> {
    const latest = await this.client
      .getPullRequestByRef(repository, number, signal, true)
      .catch(() => undefined);
    if (signal.aborted) return undefined;
    if (latest) {
      this.cancelRead(key);
      this.applyDetail(key, latest);
    }
    return latest;
  }

  private cancelRead(key?: string): void {
    if (!this.request || (key !== undefined && this.request.key !== key)) return;
    this.request.controller.abort();
    this.request = undefined;
  }

  private async loadDetail(key: string, refresh: boolean, manual = false): Promise<void> {
    const target = this.store.active;
    if (this.lifetime.signal.aborted || target?.key !== key) return;
    this.cancelRead();
    const controller = new AbortController();
    this.request = { key, controller };
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal]);
    const detail = this.detailCache.get(key);
    this.store.detail = { key, status: "loading", detail, manual };
    try {
      const latest = await this.client.getPullRequestByRef(
        target.repository,
        target.number,
        signal,
        refresh || Boolean(detail),
      );
      if (!signal.aborted) {
        this.applyDetail(key, latest);
        if (this.store.active?.key === key && latest.item?.unread) {
          this.callbacks?.markInboxItemRead?.(latest.item.id);
        }
      }
    } catch (error) {
      if (!signal.aborted && this.store.active?.key === key) {
        const reason = error instanceof DokodServerError ? error.reason : undefined;
        this.store.detail = { key, status: "error", detail, reason };
      }
    } finally {
      if (this.request?.controller === controller) this.request = undefined;
    }
  }

  private applyDetail(key: string, detail: InboxPullRequestDetail): void {
    this.detailCache.delete(key);
    this.detailCache.set(key, detail);
    if (this.detailCache.size > MAX_CACHED_PULL_REQUESTS) {
      const oldest = this.detailCache.keys().next();
      if (!oldest.done) this.detailCache.delete(oldest.value);
    }
    this.syncCollection(detail.pullRequest);
    this.forgetClosedRevert(detail.pullRequest);
    if (this.store.active?.key === key) {
      this.store.detail = { key, status: "ready", detail };
    }
    this.notifyObserved(detail.pullRequest, { item: detail.item, authoritative: true });
  }

  private notifyObserved(pr: InboxPullRequest, options?: PullRequestObservedOptions): void {
    for (const observer of [...this.observers]) {
      observer(pr, options);
    }
  }

  /** A revert PR closed without merging undoes nothing, so its original PR can be reverted again. */
  private forgetClosedRevert(pr: InboxPullRequest): void {
    if (pr.state !== "closed" || pr.merged) return;
    const closed = pullRequestRefKey(pr.repository, pr.number);
    for (const [original, revert] of Object.entries(this.store.createdReverts)) {
      if (revert && pullRequestRefKey(revert.repository, revert.number) === closed) {
        delete this.store.createdReverts[original];
      }
    }
  }

  private syncCollection(observed: InboxPullRequest): void {
    const nextCollection = applyObservedPullRequestToList(this.store.collection, observed);
    if (nextCollection) {
      this.store.collection = nextCollection;
    }
  }

  private isWriting(key: string): boolean {
    return this.store.writingRefs.includes(key);
  }

  private beginWrite(key: string): void {
    this.store.writingRefs.push(key);
  }

  private endWrite(key: string): void {
    if (!this.lifetime.signal.aborted) {
      this.store.writingRefs = this.store.writingRefs.filter((current) => current !== key);
    }
  }

  dispose(): void {
    this.cancelRead();
    this.detailCache.clear();
    this.observers.clear();
    this.lifetime.abort();
  }
}
