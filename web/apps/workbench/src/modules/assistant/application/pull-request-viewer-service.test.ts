import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const toastCalls: Array<{ readonly kind: "success" | "error"; readonly message: string }> = [];
(globalThis as Record<string, unknown>).__PR_VIEWER_TOASTS__ = toastCalls;

const I18N_STUB_URL =
  "data:text/javascript,export function t(key, params){return params ? `${key}:${JSON.stringify(params)}` : key;} export function formatLocaleDateTime(v){return String(v ?? '');}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = Object.assign(() => '1', { error(msg) { globalThis.__PR_VIEWER_TOASTS__.push({ kind: 'error', message: String(msg) }); }, success(msg) { globalThis.__PR_VIEWER_TOASTS__.push({ kind: 'success', message: String(msg) }); }, dismiss() {}, getToasts() { return []; } });";
const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export async function readLocalReadCache(){return null;} export function writeLocalReadCache(){} export function onLocalReadCacheCleared(){return () => {};}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/localReadCache")) {
      return { url: LOCAL_CACHE_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const { DokodRequestError } = await import("@dokod/sdk");
const { PullRequestViewerService } = await import("./pull-request-viewer-service.ts");
const { InboxService } = await import("./inbox-service.ts");
const { PullRequestStatusService } = await import("./pull-request-status-service.ts");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks() {
  return new Promise((resolve) => setImmediate(resolve));
}

describe("PullRequestViewerService", () => {
  const ref = { repository: "acme/project", number: 17, title: "Original change" };
  const revert = {
    repository: "acme/project",
    number: 18,
    title: "Revert original change",
    url: "https://github.com/acme/project/pull/18",
  };
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const detail = (
    merged: boolean,
    overrides: Record<string, unknown> = {},
  ) => ({
    pullRequest: {
      ...ref,
      state: merged ? "closed" : "open",
      merged,
      draft: false,
      updatedAt: "2026-12-28T10:00:00Z",
    },
    body: "## PR Description",
    headSha: sha,
    mergeable: "mergeable",
    mergeStateStatus: "clean",
    reviewDecision: "",
    checks: [{ name: "Agent CI", status: "passed" }],
    activity: [
      {
        id: "c1",
        kind: "comment",
        authorLogin: "alice",
        body: "LGTM",
        occurredAt: "2026-12-28T10:00:00Z",
      },
    ],
    commits: [
      {
        sha,
        messageHeadline: "feat: change",
        authorLogin: "alice",
        authorName: "Alice",
        committedAt: "2026-12-28T09:00:00Z",
      },
    ],
    viewerCanMerge: !merged,
    viewerCanClose: !merged,
    viewerCanRevert: merged,
    allowedMergeMethods: ["squash"],
    autoMergeAllowed: true,
    ...overrides,
  });

  it("uses pullRequestRefKey as the sole cache key across Inbox and Chat entrypoints and marks read", async () => {
    const getCalls: Array<{ repository: string; number: number; refresh: boolean }> = [];
    const fileCalls: Array<{ repository: string; number: number; page: number }> = [];
    const markedRead: string[] = [];

    const service = new PullRequestViewerService(
      {
        getPullRequestByRef: async (repository, number, _signal, refresh = false) => {
          getCalls.push({ repository, number, refresh });
          return {
            ...detail(false),
            item: {
              id: "inbox-pr-17",
              state: "active",
              unread: true,
              facts: { pullRequest: detail(false).pullRequest },
              updatedAt: "2026-12-28T10:00:00Z",
              occurredAt: "2026-12-28T10:00:00Z",
              displayAt: "2026-12-28T10:00:00Z",
              createdAt: "2026-12-28T10:00:00Z",
            },
          } as never;
        },
        listPullRequestFilesByRef: async (repository, number, page) => {
          fileCalls.push({ repository, number, page });
          return {
            files: [{ path: "src/app.ts", status: "modified", additions: 2, deletions: 1 }],
            hasMore: false,
          };
        },
      } as never,
      { markInboxItemRead: (id) => markedRead.push(id) },
    );

    try {
      // Open from Inbox with mixed-case repository + sourceInboxItemId.
      service.open("Acme/Project", 17, "summary", { sourceInboxItemId: "inbox-pr-17" });
      assert.equal(service.store.active?.key, "acme/project#17");
      assert.equal(service.store.active?.sourceInboxItemId, "inbox-pr-17");
      assert.deepEqual(markedRead, ["inbox-pr-17"]);
      await flushMicrotasks();

      // Load files under canonical `${refKey}:${headSha}` key.
      await service.loadPullRequestFiles("acme/project#17", sha, "open");
      assert.equal(fileCalls.length, 1);
      assert.equal(service.store.files[`acme/project#17:${sha}`]?.status, "ready");

      // Re-open the same PR from Chat (no sourceInboxItemId): hits the SAME detail & files cache.
      service.open("acme/project", 17, "files", { fromLink: true });
      assert.equal(service.store.active?.key, "acme/project#17");
      assert.equal(service.store.active?.sourceInboxItemId, undefined);
      // Stale-while-revalidate: previous detail is immediately available while refreshing!
      assert.equal(service.store.detail?.status, "loading");
      assert.equal(service.store.detail?.detail?.headSha, sha);
      await flushMicrotasks();
      assert.equal(getCalls.length, 2);
      assert.equal(getCalls[0]?.refresh, false);
      assert.equal(getCalls[1]?.refresh, true);

      // Loading files again on "open" hits the existing cache under `${refKey}:${headSha}`.
      await service.loadPullRequestFiles("acme/project#17", sha, "open");
      assert.equal(fileCalls.length, 1);
    } finally {
      service.dispose();
    }
  });

  it("closes an open PR once and replaces its detail with the returned state", async () => {
    const pending = deferred<ReturnType<typeof detail>>();
    let calls = 0;
    const service = new PullRequestViewerService({
      getPullRequestByRef: async () => detail(false),
      closePullRequestByRef: (repository: string, number: number) => {
        assert.equal(repository, ref.repository);
        assert.equal(number, ref.number);
        calls++;
        return pending.promise;
      },
    } as never);
    try {
      service.open(ref.repository, ref.number);
      await flushMicrotasks();
      const key = service.store.active!.key;
      const submitting = service.closePullRequest(key);
      await service.closePullRequest(key);
      assert.equal(calls, 1);
      pending.resolve({
        ...detail(false),
        viewerCanClose: false,
        pullRequest: { ...detail(false).pullRequest, state: "closed", merged: false },
      });
      await submitting;
      assert.equal(service.store.detail?.detail?.pullRequest.state, "closed");
      assert.equal(service.store.active?.key, key);
    } finally {
      service.dispose();
    }
  });

  it("reconciles closePullRequest via getPullRequestByRef when write fails with uncertain error", async () => {
    toastCalls.length = 0;
    let reads = 0;
    const service = new PullRequestViewerService({
      getPullRequestByRef: async () => {
        reads += 1;
        return reads === 1
          ? detail(false)
          : {
              ...detail(false),
              viewerCanClose: false,
              pullRequest: { ...detail(false).pullRequest, state: "closed", merged: false },
            };
      },
      closePullRequestByRef: async () => {
        throw new DokodRequestError("REQUEST_TIMEOUT", "timeout", true);
      },
    } as never);
    try {
      service.open(ref.repository, ref.number);
      await flushMicrotasks();
      await service.closePullRequest(service.store.active!.key);
      assert.equal(reads, 2);
      assert.equal(service.store.detail?.detail?.pullRequest.state, "closed");
      assert.equal(toastCalls.at(-1)?.kind, "success");
    } finally {
      service.dispose();
    }
  });

  it("opens the returned revert PR only on explicit navigation", async () => {
    const reads: number[] = [];
    const service = new PullRequestViewerService({
      getPullRequestByRef: async (_repository: string, number: number) => {
        reads.push(number);
        return detail(number === ref.number);
      },
      revertPullRequestByRef: async (repository: string, number: number) => {
        assert.equal(repository, ref.repository);
        assert.equal(number, ref.number);
        return revert;
      },
    } as never);
    try {
      service.open(ref.repository, ref.number);
      await flushMicrotasks();
      const key = service.store.active!.key;
      await service.revertPullRequest(key);
      assert.equal(service.store.active?.number, ref.number);
      assert.deepEqual(reads, [ref.number]);
      service.openRevertPullRequest(key);
      assert.equal(service.store.active?.number, revert.number);
      assert.deepEqual(reads, [ref.number, revert.number]);
    } finally {
      service.dispose();
    }
  });

  it("keeps the current revert link when another PR finishes in the background", async () => {
    const background = deferred<typeof revert>();
    const currentNumber = 24;
    const service = new PullRequestViewerService({
      getPullRequestByRef: async (_repository: string, number: number) => ({
        ...detail(true),
        pullRequest: { ...detail(true).pullRequest, number },
      }),
      revertPullRequestByRef: async (_repository: string, number: number) =>
        number === ref.number ? background.promise : { ...revert, number: 25 },
    } as never);
    try {
      service.open(ref.repository, ref.number);
      await flushMicrotasks();
      const prior = service.revertPullRequest(service.store.active!.key);
      service.open(ref.repository, currentNumber);
      await flushMicrotasks();
      const currentKey = service.store.active!.key;
      await service.revertPullRequest(currentKey);
      background.resolve(revert);
      await prior;
      service.openRevertPullRequest(currentKey);
      assert.equal(service.store.active?.number, 25);
    } finally {
      service.dispose();
    }
  });

  it("offers a new revert after the created revert PR is closed", async () => {
    let reverts = 0;
    const service = new PullRequestViewerService({
      getPullRequestByRef: async (_repository: string, number: number) => ({
        ...detail(number === ref.number),
        pullRequest: { ...detail(number === ref.number).pullRequest, number },
      }),
      revertPullRequestByRef: async () => ({ ...revert, number: revert.number + reverts++ }),
      closePullRequestByRef: async (_repository: string, number: number) => ({
        ...detail(false),
        viewerCanClose: false,
        pullRequest: { ...detail(false).pullRequest, number, state: "closed", merged: false },
      }),
    } as never);
    try {
      service.open(ref.repository, ref.number);
      await flushMicrotasks();
      const key = service.store.active!.key;
      await service.revertPullRequest(key);
      await service.revertPullRequest(key);
      assert.equal(reverts, 1);
      service.openRevertPullRequest(key);
      await flushMicrotasks();
      await service.closePullRequest(service.store.active!.key);
      service.open(ref.repository, ref.number);
      await flushMicrotasks();
      await service.revertPullRequest(key);
      assert.equal(reverts, 2);
      assert.equal(service.store.createdReverts[key]?.number, 19);
    } finally {
      service.dispose();
    }
  });

  it("preserves drawer display fields when merge returns a lightweight same-head response", async () => {
    const fullDetail = detail(false);
    const lightweightMerged = {
      ...fullDetail,
      pullRequest: { ...fullDetail.pullRequest, state: "closed", merged: true },
      body: "",
      checks: [],
      activity: [],
      commits: [],
      viewerCanClose: false,
      viewerCanRevert: true,
    };
    const service = new PullRequestViewerService({
      getPullRequestByRef: async () => fullDetail,
      mergePullRequestByRef: async () => lightweightMerged,
    } as never);
    try {
      service.open(ref.repository, ref.number);
      await flushMicrotasks();
      const key = service.store.active!.key;
      await service.mergePullRequest(key, { method: "squash", expectedHeadSha: sha });
      const updated = service.store.detail?.detail;
      assert.equal(updated?.pullRequest.merged, true);
      assert.equal(updated?.viewerCanRevert, true);
      assert.equal(updated?.body, "## PR Description");
      assert.equal(updated?.checks.length, 1);
      assert.equal(updated?.activity.length, 1);
      assert.equal(updated?.commits.length, 1);
    } finally {
      service.dispose();
    }
  });

  it("reconciles merge and disableAutoMerge on uncertain network errors via getPullRequestByRef", async () => {
    toastCalls.length = 0;
    let reads = 0;
    const service = new PullRequestViewerService({
      getPullRequestByRef: async () => {
        reads += 1;
        if (reads === 1) return detail(false);
        if (reads === 2) {
          return detail(false, {
            autoMergeRequest: { mergeMethod: "squash" },
          });
        }
        return detail(false, { autoMergeRequest: undefined });
      },
      mergePullRequestByRef: async () => {
        throw new DokodRequestError("REQUEST_TIMEOUT", "timeout", true);
      },
      disablePullRequestAutoMergeByRef: async () => {
        throw new DokodRequestError("NETWORK_UNCONFIRMED", "network", true);
      },
    } as never);

    try {
      service.open(ref.repository, ref.number);
      await flushMicrotasks();
      const key = service.store.active!.key;

      // Uncertain auto-merge enable -> re-read sees autoMergeRequest active -> success toast.
      await service.mergePullRequest(key, {
        method: "squash",
        expectedHeadSha: sha,
        autoMerge: true,
      });
      assert.equal(reads, 2);
      assert.equal(service.store.detail?.detail?.autoMergeRequest?.mergeMethod, "squash");
      assert.equal(toastCalls.at(-1)?.kind, "success");

      // Uncertain disable auto-merge -> re-read sees autoMergeRequest cleared -> success toast.
      await service.disablePullRequestAutoMerge(key);
      assert.equal(reads, 3);
      assert.equal(service.store.detail?.detail?.autoMergeRequest, undefined);
      assert.equal(toastCalls.at(-1)?.kind, "success");
    } finally {
      service.dispose();
    }
  });

  it("reconciles an open Chat/Task PR drawer when Inbox observes a newer update or removes the PR from active list", async () => {
    let prReads = 0;
    let listCalls = 0;
    const observedByAccount: Array<{ repository: string; number: number; state: string; merged?: boolean }> = [];

    const initialDetail = detail(false, {
      pullRequest: {
        ...ref,
        state: "open",
        merged: false,
        draft: false,
        updatedAt: "2026-12-28T10:00:00Z",
      },
    });
    const updatedDetail = detail(false, {
      pullRequest: {
        ...ref,
        state: "open",
        merged: false,
        draft: false,
        title: "Updated title",
        updatedAt: "2026-12-28T10:05:00Z",
      },
    });
    const mergedDetail = detail(true, {
      pullRequest: {
        ...ref,
        state: "closed",
        merged: true,
        draft: false,
        title: "Updated title",
        updatedAt: "2026-12-28T10:10:00Z",
      },
    });

    const inboxItemAt = (updatedAt: string, title = ref.title) => ({
      id: "item-pr-17",
      section: "primary",
      originKind: "connector",
      originRef: "github-pr",
      state: "active",
      pinned: false,
      unread: false,
      folded: false,
      level: "actionable",
      occurredAt: updatedAt,
      displayAt: updatedAt,
      createdAt: "2026-12-28T09:00:00Z",
      updatedAt,
      facts: {
        pullRequest: {
          ...ref,
          title,
          state: "open",
          merged: false,
          draft: false,
          updatedAt,
        },
      },
    });

    const mockClient = {
      list: async () => {
        listCalls += 1;
        if (listCalls === 1) {
          // Older/equal timestamp than loaded detail -> must NOT trigger PR refresh.
          return { items: [inboxItemAt("2026-12-28T10:00:00Z")], connectors: [], nextCursor: "" };
        }
        if (listCalls === 2) {
          // Newer timestamp observed in Inbox list -> MUST refresh PR drawer even though opened from Chat!
          return { items: [inboxItemAt("2026-12-28T10:05:00Z", "Updated title")], connectors: [], nextCursor: "" };
        }
        // PR disappeared from active Inbox list (e.g. merged & auto-archived) -> MUST refresh PR drawer!
        return { items: [], connectors: [], nextCursor: "" };
      },
      getPullRequestByRef: async (_repo: string, _num: number, _signal: AbortSignal, refresh = false) => {
        prReads += 1;
        if (prReads === 1) {
          assert.equal(refresh, false);
          return initialDetail;
        }
        assert.equal(refresh, true);
        if (prReads === 2) return updatedDetail;
        return mergedDetail;
      },
    };

    const statuses = new PullRequestStatusService({ pullRequestStatuses: async () => [] } as never);
    const viewer = new PullRequestViewerService(mockClient as never, {
      markInboxItemRead: (id) => void inbox.markRead(id),
    });
    const inbox = new InboxService(mockClient as never, viewer);

    // Wire identical to documentComposition.ts + Workbench.tsx
    inbox.onPullRequestObserved((pr, options) => {
      statuses.recordPullRequest(pr, options);
      viewer.reconcilePullRequestDetail(pr);
    });
    inbox.onPullRequestsRemovedFromList((refKeys) => {
      viewer.reconcileRemovedPullRequests(refKeys);
    });
    viewer.onPullRequestObserved((pr, options) => {
      statuses.recordPullRequest(pr, options);
      if (options?.item) inbox.applyPullRequestItem(options.item);
      if (options?.authoritative) {
        observedByAccount.push({
          repository: pr.repository,
          number: pr.number,
          state: pr.state,
          merged: pr.merged,
        });
      }
    });

    try {
      // Open PR from Chat/Task (no sourceInboxItemId, inbox.store.selectedId is null!).
      viewer.open(ref.repository, ref.number, "summary", { fromLink: true });
      await flushMicrotasks();
      assert.equal(prReads, 1);
      assert.equal(inbox.store.selectedId, null);
      assert.equal(statuses.store.glyphs["acme/project#17"], "open");
      assert.equal(observedByAccount.length, 1);

      // List load #1: same updatedAt -> should NOT trigger redundant PR refresh.
      await inbox.load();
      await flushMicrotasks();
      assert.equal(prReads, 1);

      // List load #2: newer updatedAt -> MUST reconcile & refresh open Chat PR drawer!
      await inbox.reloadSilent();
      await flushMicrotasks();
      assert.equal(prReads, 2);
      assert.equal(viewer.store.detail?.detail?.pullRequest.title, "Updated title");
      assert.equal(observedByAccount.length, 2);

      // List load #3: PR disappears from active list -> MUST refresh and pick up merged state!
      await inbox.reloadSilent();
      await flushMicrotasks();
      assert.equal(prReads, 3);
      assert.equal(viewer.store.detail?.detail?.pullRequest.merged, true);
      assert.equal(statuses.store.glyphs["acme/project#17"], "merged");
      assert.equal(observedByAccount.at(-1)?.merged, true);
    } finally {
      viewer.dispose();
      inbox.dispose();
      statuses.dispose();
    }
  });
});
