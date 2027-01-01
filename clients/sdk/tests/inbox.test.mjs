import assert from "node:assert/strict";
import { test } from "node:test";
import { createDokodClient, DokodRequestError } from "@dokod/sdk";

const signal = () => new AbortController().signal;

const sampleItem = {
  id: "fd_1",
  originKind: "agent",
  originRef: "agent",
  facts: {
    agentPost: {
      title: "Weekly report",
      summary: "All tests green.",
      statusBadge: "Done",
      badgeTone: "success",
      priority: "attention",
      assets: [
        { id: "as_1", type: "resource", name: "report.pdf", resourceId: "res_1", mimeType: "application/pdf", sizeBytes: "2048" },
      ],
    },
  },
  pinned: true,
  level: "work_impact",
  folded: false,
  state: "active",
  occurredAt: "2026-11-24T10:00:00Z",
  displayAt: "2026-11-24T10:00:00Z",
  createdAt: "2026-11-24T10:00:00Z",
  updatedAt: "2026-11-24T10:00:00Z",
};

test("loads one pull request's details and can request fresh data", async () => {
  const calls = [];
  const item = {
    id: "pr 1", state: "archived",
    facts: { pullRequest: { repository: "acme/project", number: 17, state: "closed", merged: true } },
  };
  const pullRequest = item.facts.pullRequest;
  const detail = {
    item,
    pullRequest,
    body: "## Summary\n\nUpdates **Inbox**.",
    mergeable: "conflicting",
    reviewDecision: "approved",
    headSha: "a".repeat(40),
    viewerCanMerge: true,
    viewerCanClose: false,
    viewerCanRevert: true,
    allowedMergeMethods: ["merge", "squash"],
    mergeStateStatus: "dirty",
    checks: [{ name: "lint", status: "failed", url: "https://example.com/jobs/42" }],
    activity: [
      { id: "comment-1", kind: "comment", authorLogin: "bob", body: "Could you add a test?", occurredAt: "2026-12-08T10:00:00Z" },
      { id: "review-1", kind: "review", authorLogin: "bob", reviewState: "approved", occurredAt: "2026-12-08T10:20:00Z" },
    ],
    commits: [
      {
        sha: "b".repeat(40),
        messageHeadline: "Add inbox commit timeline",
        authorLogin: "alice",
        authorName: "Alice",
        committedAt: "2026-12-08T09:30:00Z",
        url: `https://github.com/acme/project/pull/17/commits/${"b".repeat(40)}`,
      },
      {
        sha: "c".repeat(40),
        messageHeadline: "",
        committedAt: "2026-12-08T09:45:00Z",
      },
    ],
  };
  const { inbox } = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      calls.push([init.method ?? "GET", url]);
      return Response.json({
        code: "OK",
        errmsg: "",
        data: calls.length === 1
          ? {
              ...detail,
              commits: [
                detail.commits[0],
                { sha: "c".repeat(40), committedAt: "2026-12-08T09:45:00Z" },
              ],
            }
          : { item, pullRequest },
      });
    },
  });
  assert.deepEqual(await inbox.getPullRequest("pr 1", signal()), { ...detail, autoMergeAllowed: false, item: { ...item, unread: false } });
  assert.deepEqual(await inbox.getPullRequest("pr 1", signal(), true), {
    item: { ...item, unread: false }, pullRequest, body: "", mergeable: "unknown", reviewDecision: "", checks: [], activity: [], commits: [],
    headSha: "", viewerCanMerge: false, viewerCanClose: false, viewerCanRevert: false, allowedMergeMethods: [], mergeStateStatus: "", autoMergeAllowed: false,
  });
  assert.deepEqual(calls, [
    ["GET", "https://dokod.example/v1/inbox/items/pr%201/pull-request"],
    ["GET", "https://dokod.example/v1/inbox/items/pr%201/pull-request?refresh=true"],
  ]);
});

test("merges the displayed PR head and reads changed files one page at a time", async () => {
  const calls = [];
  const item = {
    id: "pr 1", state: "archived",
    facts: { pullRequest: { repository: "acme/project", number: 17, state: "closed", merged: true } },
  };
  const file = { path: "assets/logo.png", status: "added", binaryOrOmitted: true };
  const { inbox } = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      calls.push([init.method, url, init.body && JSON.parse(init.body)]);
      return Response.json({
        code: "OK", errmsg: "",
        data: init.method === "POST" ? { item, pullRequest: item.facts.pullRequest } : { files: [file], hasMore: true },
      });
    },
  });
  const input = { method: "squash", expectedHeadSha: "a".repeat(40) };
  assert.deepEqual((await inbox.mergePullRequest("pr 1", input, signal())).item, { ...item, unread: false });
  assert.deepEqual(await inbox.listPullRequestFiles("pr 1", 2, signal()), {
    files: [{ ...file, additions: 0, deletions: 0 }], hasMore: true,
  });
  assert.deepEqual(calls, [
    ["POST", "https://dokod.example/v1/inbox/items/pr%201/pull-request/merge", input],
    ["GET", "https://dokod.example/v1/inbox/items/pr%201/pull-request/files?page=2", undefined],
  ]);
});

test("reads and merges a PR outside Inbox using its GitHub reference", async () => {
  const calls = [];
  const pullRequest = { repository: "acme/project", number: 17, state: "open" };
  const input = { method: "squash", expectedHeadSha: "a".repeat(40) };
  const { inbox } = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      calls.push([init.method, url, init.body && JSON.parse(init.body)]);
      const data = url.includes("/files")
        ? { files: [{ path: "README.md", status: "modified", additions: 2 }] }
        : { pullRequest: init.method === "POST" ? { ...pullRequest, state: "closed", merged: true } : pullRequest };
      return Response.json({ code: "OK", errmsg: "", data });
    },
  });
  const detail = await inbox.getPullRequestByRef("acme/project", 17, signal());
  assert.deepEqual(detail.pullRequest, pullRequest);
  assert.equal(detail.item, undefined);
  await inbox.getPullRequestByRef("acme/project", 17, signal(), true);
  assert.deepEqual(await inbox.listPullRequestFilesByRef("acme/project", 17, 2, signal()), {
    files: [{ path: "README.md", status: "modified", additions: 2, deletions: 0 }], hasMore: false,
  });
  const merged = await inbox.mergePullRequestByRef("acme/project", 17, input, signal());
  assert.equal(merged.pullRequest.merged, true);
  assert.equal(merged.item, undefined);
  assert.deepEqual(calls, [
    ["GET", "https://dokod.example/v1/inbox/pull-requests/17?repository=acme%2Fproject", undefined],
    ["GET", "https://dokod.example/v1/inbox/pull-requests/17?repository=acme%2Fproject&refresh=true", undefined],
    ["GET", "https://dokod.example/v1/inbox/pull-requests/17/files?repository=acme%2Fproject&page=2", undefined],
    ["POST", "https://dokod.example/v1/inbox/pull-requests/17/merge", { repository: "acme/project", ...input }],
  ]);
});

test("enables and disables PR auto-merge by inbox item and by ref", async () => {
  const calls = [];
  const pullRequest = { repository: "acme/project", number: 17, state: "open" };
  const autoMergeRequest = { mergeMethod: "squash", enabledAt: "2026-12-10T12:00:00Z", enabledBy: "alice" };
  const input = { method: "squash", expectedHeadSha: "a".repeat(40), autoMerge: true };
  const { inbox } = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      calls.push([init.method, url, init.body && JSON.parse(init.body)]);
      const enabling = url.endsWith("/merge");
      return Response.json({
        code: "OK", errmsg: "",
        data: {
          pullRequest,
          autoMergeAllowed: true,
          ...(enabling ? { autoMergeRequest } : {}),
        },
      });
    },
  });
  const enabled = await inbox.mergePullRequest("pr 1", input, signal());
  assert.equal(enabled.autoMergeAllowed, true);
  assert.deepEqual(enabled.autoMergeRequest, autoMergeRequest);

  const disabled = await inbox.disablePullRequestAutoMerge("pr 1", signal());
  assert.equal(disabled.autoMergeAllowed, true);
  assert.equal(disabled.autoMergeRequest, undefined);

  const enabledByRef = await inbox.mergePullRequestByRef("acme/project", 17, input, signal());
  assert.deepEqual(enabledByRef.autoMergeRequest, autoMergeRequest);

  const disabledByRef = await inbox.disablePullRequestAutoMergeByRef("acme/project", 17, signal());
  assert.equal(disabledByRef.autoMergeRequest, undefined);

  assert.deepEqual(calls, [
    ["POST", "https://dokod.example/v1/inbox/items/pr%201/pull-request/merge", input],
    ["POST", "https://dokod.example/v1/inbox/items/pr%201/pull-request/auto-merge/disable", {}],
    ["POST", "https://dokod.example/v1/inbox/pull-requests/17/merge", { repository: "acme/project", ...input }],
    ["POST", "https://dokod.example/v1/inbox/pull-requests/17/auto-merge/disable", { repository: "acme/project" }],
  ]);
});

test("inbox exposes versioned unread state, including group members", async () => {
  const group = {
    ...sampleItem,
    unread: true,
    group: { groupKey: "group", memberCount: 2, memberOrigins: ["gmail"], members: [
      { ...sampleItem, id: "head" },
      { ...sampleItem, id: "member", unread: true },
    ] },
  };
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async url => Response.json({
      code: "OK", errmsg: "", data: url.endsWith("/fd_1") ? group : { items: [group, sampleItem] },
    }),
  });
  const list = await client.inbox.list({}, signal());
  assert.deepEqual(list.items.map(item => item.unread), [true, false]);
  const detail = await client.inbox.get("fd_1", signal());
  assert.equal(detail.unread, true);
  assert.deepEqual(detail.group.members.map(item => item.unread), [false, true]);
});

test("inbox client sends single batch requests and defaults omitted counts to zero", async () => {
  const calls = [];
  const client = createDokodClient({
    baseUrl: "https://dokod.example",
    fetch: async (url, init) => {
      calls.push([init.method, new URL(url).pathname, JSON.parse(init.body)]);
      return Response.json({ code: "OK", errmsg: "", data: url.endsWith("/read") ? { markedCount: 2 } : {} });
    },
  });
  assert.deepEqual(await client.inbox.markRead({ itemIds: ["item"], groupKeys: ["group"] }, signal()), { markedCount: 2 });
  assert.deepEqual(
    await client.inbox.archiveBatch({ itemIds: ["item"], groupKeys: ["group"] }, signal()),
    { archivedCount: 0 },
  );
  assert.deepEqual(calls, [
    ["POST", "/v1/inbox/items/read", { itemIds: ["item"], groupKeys: ["group"] }],
    ["POST", "/v1/inbox/items/archive", { itemIds: ["item"], groupKeys: ["group"] }],
  ]);
});

