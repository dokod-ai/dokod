import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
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

const {
  buildHomeTaskPeekData,
  createHomeTaskPeekIndex,
} = await import("./homeTaskPeek.ts");
const { isSamePeekData } = await import("./homeTaskPeekEquality.ts");

type Thread = Parameters<typeof buildHomeTaskPeekData>[0]["thread"];
type AgentHandoff = NonNullable<Parameters<typeof buildHomeTaskPeekData>[0]["handoffs"]>[number];
type InboxItem = NonNullable<Parameters<typeof buildHomeTaskPeekData>[0]["inboxItems"]>[number];

function makeThread(overrides: Partial<Thread> & { id: string }): Thread {
  return {
    title: "Task title",
    status: "idle",
    agentKey: "codex",
    agentComputerId: "computer-1",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-10T00:00:00Z",
    ...overrides,
  } as Thread;
}

function makeHandoff(overrides: Partial<AgentHandoff> & { handoffId: string; taskThreadId: string }): AgentHandoff {
  return {
    routerConversationId: "router-1",
    sourceRunId: "r-run-1",
    title: "Initial title",
    updatedAt: "2026-12-10T01:00:00Z",
    ...overrides,
  } as AgentHandoff;
}

function makeInbox(overrides: Partial<InboxItem> & { id: string }): InboxItem {
  return {
    state: "active",
    originKind: "agent",
    originRef: "agent",
    level: "normal",
    displayAt: "2026-12-10T01:00:00Z",
    occurredAt: "2026-12-10T01:00:00Z",
    updatedAt: "2026-12-10T01:00:00Z",
    facts: {},
    ...overrides,
  } as InboxItem;
}

describe("createHomeTaskPeekIndex equivalence", () => {
  it("produces mathematically identical peek data and keeps git-diff free of guessed PR links", () => {
    // Source 1 (routerViews) and Source 2 (handoffsState) with overlapping handoffIds & equal updatedAt ties
    const source1: AgentHandoff[] = [
      makeHandoff({
        handoffId: "h-dup",
        taskThreadId: "w-1",
        initialTitle: "Stale initial title",
        updatedAt: "2026-12-10T02:00:00Z",
      }),
      makeHandoff({
        handoffId: "h-tie-a",
        taskThreadId: "w-1",
        initialTitle: "Tie A",
        updatedAt: "2026-12-10T03:00:00Z",
        lastRun: {
          runId: "t-1",
          sourceRunId: "rt-1",
          report: {
            routerConversationId: "router-1",
            routerRunId: "rt-1",
            excerpt: "Report from tie A",
            content: [{ type: "file", attachmentId: "att-1", name: "report.md" }],
          },
        } as AgentHandoff["lastRun"],
      }),
      makeHandoff({
        handoffId: "h-w2",
        taskThreadId: "w-2",
        updatedAt: "2026-12-10T02:00:00Z",
        lastRun: {
          runId: "t-2",
          sourceRunId: "rt-2",
          report: {
            routerConversationId: "router-1",
            routerRunId: "rt-2",
            excerpt: "Opened https://github.com/acme/repo/pull/42 for review",
            content: [],
          },
        } as AgentHandoff["lastRun"],
      }),
    ];

    const source2: AgentHandoff[] = [
      // Overwrites h-dup while keeping its Map insertion slot before h-tie-a
      makeHandoff({
        handoffId: "h-dup",
        taskThreadId: "w-1",
        initialTitle: "Fresh overwritten title",
        updatedAt: "2026-12-10T03:00:00Z",
        lastRun: {
          runId: "t-1",
          sourceRunId: "rt-1",
          report: {
            routerConversationId: "router-1",
            routerRunId: "rt-1",
            excerpt: "Report from overwritten h-dup",
            content: [{ type: "file", attachmentId: "att-dup", name: "fresh.md" }],
          },
        } as AgentHandoff["lastRun"],
      }),
      makeHandoff({
        handoffId: "h-tie-b",
        taskThreadId: "w-1",
        initialTitle: "Tie B",
        updatedAt: "2026-12-10T03:00:00Z",
      }),
    ];

    const inboxItems: InboxItem[] = [
      makeInbox({
        id: "inb-archived",
        state: "archived",
        originThreadId: "w-1",
        originRunId: "t-1",
        facts: { agentPost: { title: "Old", summary: "Archived summary", assets: [] } },
      }),
      makeInbox({
        id: "inb-wrong-run",
        state: "active",
        originThreadId: "w-1",
        originRunId: "t-old",
        facts: { agentPost: { title: "Older run", summary: "Fallback run summary", assets: [] } },
      }),
      makeInbox({
        id: "inb-match",
        state: "active",
        originThreadId: "w-1",
        originRunId: "t-1",
        facts: {
          agentPost: {
            title: "Current run",
            summary: "Matched active inbox summary",
            assets: [{ id: "a1", type: "drive_item", driveItemId: "drv-1", name: "Spec.md" }],
          },
        },
      }),
      makeInbox({
        id: "inb-pr-branch",
        state: "active",
        originThreadId: "w-other",
        facts: {
          pullRequest: {
            repository: "acme/repo",
            number: 101,
            title: "Branch PR",
            state: "open",
            headBranch: "feat/indexed-peek",
            updatedAt: "2026-12-10T04:00:00Z",
          },
        },
      }),
      makeInbox({
        id: "inb-pr-group",
        state: "active",
        facts: {},
        group: {
          groupKey: "g1",
          memberCount: 1,
          memberOrigins: ["github-pr"],
          newestMemberAt: "2026-12-10T05:00:00Z",
          members: [
            makeInbox({
              id: "inb-pr-42",
              state: "active",
              facts: {
                pullRequest: {
                  repository: "Acme/Repo",
                  number: 42,
                  title: "PR 42 in group",
                  state: "open",
                  headBranch: "other-branch",
                  updatedAt: "2026-12-10T05:00:00Z",
                },
              },
            }),
          ],
        },
      }),
    ];

    // Linear baseline deduplication matching original HomeTasksPanel logic
    const linearMap = new Map<string, AgentHandoff>();
    for (const h of [...source1, ...source2]) {
      if (h.handoffId) linearMap.set(h.handoffId, h);
    }
    const linearHandoffs = [...linearMap.values()];

    const index = createHomeTaskPeekIndex({
      handoffSources: [source1, source2],
      inboxItems,
    });

    const threads: Array<{ thread: Thread; status: "done" | "running" | "waiting" | "failed" }> = [
      {
        thread: makeThread({
          id: "w-1",
          title: "Current Title",
          progress: { runId: "t-1" } as Thread["progress"],
        }),
        status: "done",
      },
      {
        thread: makeThread({
          id: "w-2",
          title: "PR Link Fallback Task",
          progress: { runId: "t-2" } as Thread["progress"],
          gitSummary: {
            branch: "no-direct-branch-match",
            branchFiles: 3,
            branchAdditions: 40,
            branchDeletions: 10,
          },
        }),
        status: "done",
      },
      {
        thread: makeThread({
          id: "w-3",
          title: "Branch Match Task",
          gitSummary: {
            branch: "feat/indexed-peek",
            branchFiles: 2,
            branchAdditions: 15,
            branchDeletions: 5,
          },
        }),
        status: "running",
      },
      {
        thread: makeThread({ id: "w-empty", title: "Empty Task" }),
        status: "waiting",
      },
    ];

    for (const { thread, status } of threads) {
      const expectedPeek = buildHomeTaskPeekData({
        thread,
        status,
        handoffs: linearHandoffs,
        inboxItems,
      });
      const actualPeek = buildHomeTaskPeekData({
        thread,
        status,
        index,
      });
      assert.deepEqual(actualPeek, expectedPeek, `peek mismatch for ${thread.id}`);
    }

    // Verify tie-breaking kept overwritten h-dup before h-tie-a (same updatedAt)
    const w1Peek = buildHomeTaskPeekData({ thread: threads[0]!.thread, status: "done", index });
    assert.equal(w1Peek.initialTitle, "Fresh overwritten title");
    assert.equal(w1Peek.summary, "Report from overwritten h-dup");

    // Without explicit thread.pullRequests, neither report PR URLs nor matching inbox headBranch
    // attach a guessed PR to git-diff artifacts.
    const w2Peek = buildHomeTaskPeekData({ thread: threads[1]!.thread, status: "done", index });
    assert.deepEqual(w2Peek.pullRequests, []);
    assert.deepEqual(w2Peek.primaryArtifact, {
      kind: "git-diff",
      label: "no-direct-branch-match",
      additions: 40,
      deletions: 10,
      files: 3,
    });

    const w3Peek = buildHomeTaskPeekData({ thread: threads[2]!.thread, status: "running", index });
    assert.deepEqual(w3Peek.pullRequests, []);
    assert.deepEqual(w3Peek.primaryArtifact, {
      kind: "git-diff",
      label: "feat/indexed-peek",
      additions: 15,
      deletions: 5,
      files: 2,
    });
  });

  it("projects earlier-run files and active web previews alongside PRs, keeping current-run items first", () => {
    const thread = makeThread({
      id: "w-deliverables",
      title: "Push branch and open PR",
      progress: {
        section: "done",
        state: "finished",
        runId: "run-3",
        lastActivityAt: "2026-12-18T12:00:00Z",
      },
      preview: {
        userRunCount: 2,
        currentRun: {
          runId: "run-3",
          reply: { messageId: "m-3", excerpt: "PR #2796 is up" },
        },
        files: [
          {
            attachmentId: "att-old-html",
            name: "prototype.html",
            mimeType: "text/html",
            screenshotId: "att-html-shot",
            runId: "run-1",
          },
          {
            attachmentId: "att-new-img",
            name: "final.png",
            mimeType: "image/png",
            runId: "run-3",
          },
        ],
        webPreviews: [
          {
            url: "https://t-p-1.aneway.ai/demo",
            title: "Prototype Demo",
            screenshotId: "att-web-shot",
            runId: "run-2",
          },
          {
            url: "https://t-p-2.aneway.ai/live",
            runId: "run-3",
          },
        ],
      },
      pullRequests: [
        {
          repository: "acme/repo",
          number: 2796,
          url: "https://github.com/acme/repo/pull/2796",
          title: "fix(inline-html): float inline action",
          state: "TASK_PULL_REQUEST_STATE_OPEN",
          linkedAt: "2026-12-18T12:00:00Z",
        },
      ],
    });

    const peek = buildHomeTaskPeekData({ thread, status: "done" });
    assert.equal(peek.pullRequests.length, 1);
    assert.deepEqual(
      peek.deliverables.map((d) => ({ kind: d.kind, key: d.key, label: d.label })),
      [
        { kind: "image", key: "att:att-new-img", label: "final.png" },
        { kind: "web-preview", key: "web:https://t-p-2.aneway.ai/live", label: "t-p-2.aneway.ai" },
        { kind: "attachment", key: "att:att-old-html", label: "prototype.html" },
        { kind: "web-preview", key: "web:https://t-p-1.aneway.ai/demo", label: "Prototype Demo" },
      ],
    );
    assert.equal(
      peek.deliverables[3]?.kind === "web-preview" ? peek.deliverables[3].screenshotId : undefined,
      "att-web-shot",
    );
  });

  it("ignores ownerNote inbox items from the same thread so agentPost deliverables and summary are preserved", () => {
    const thread = makeThread({ id: "t-note-vs-post" });
    const ownerNote = makeInbox({
      id: "note-1",
      originKind: "user",
      originRef: "task",
      originThreadId: "t-note-vs-post",
      facts: {
        ownerNote: {
          title: "Saved snippet",
          quote: {
            messageId: "m-1",
            role: "assistant",
            scope: "message",
            text: "Quoted message text",
          },
        },
      },
    });
    const agentPost = makeInbox({
      id: "post-1",
      originKind: "agent",
      originRef: "task",
      originThreadId: "t-note-vs-post",
      facts: {
        agentPost: {
          title: "Deliverable post",
          summary: "Published summary from agent post",
          assets: [
            {
              id: "asset-1",
              type: "external_link",
              url: "https://example.com/report",
              label: "Final Report",
            },
          ],
        },
      },
    });
    const inboxItems = [ownerNote, agentPost];
    const index = createHomeTaskPeekIndex({ handoffSources: [], inboxItems });
    const indexed = buildHomeTaskPeekData({ thread, status: "done", index });
    const direct = buildHomeTaskPeekData({ thread, status: "done", inboxItems });
    assert.deepEqual(indexed, direct);
    assert.equal(indexed.summary, "Published summary from agent post");
    assert.equal(indexed.deliverables.length, 1);
    assert.equal(indexed.deliverables[0]?.label, "Final Report");
  });

  it("exposes progress.waitingSummary on waiting tasks instead of falling back to ordinary reply text", () => {
    const thread = makeThread({
      id: "t-wait",
      progress: {
        section: "needs_me",
        state: "waiting",
        runId: "run-2",
        lastActivityAt: "2026-12-18T12:00:00Z",
        waitingSummary: "Fill in requested environment variables: QA_V5_218",
      },
      preview: {
        userRunCount: 2,
        currentRun: {
          runId: "run-2",
          reply: { messageId: "m-2", excerpt: "Ordinary assistant reply" },
        },
      },
    });

    const waitingPeek = buildHomeTaskPeekData({ thread, status: "waiting" });
    assert.equal(waitingPeek.summary, "Fill in requested environment variables: QA_V5_218");

    const donePeek = buildHomeTaskPeekData({ thread, status: "done" });
    assert.equal(donePeek.summary, "Ordinary assistant reply");
  });

  it("gives a failed task the class of its failure and never the recorded text", () => {
    const failed = (currentRun: object) =>
      buildHomeTaskPeekData({
        thread: makeThread({
          id: "t-failed",
          progress: { state: "failed", runId: "run-1" } as Thread["progress"],
          preview: { userRunCount: 1, currentRun: { runId: "run-1", ...currentRun } } as Thread["preview"],
        }),
        status: "failed",
        handoffs: [
          makeHandoff({
            handoffId: "h-1",
            taskThreadId: "t-failed",
            topic: { failureReason: "topic_coordinates_unconfirmed" } as AgentHandoff["topic"],
          }),
        ],
      });
    const reply = { messageId: "m-1", excerpt: "Checked two of three sites" };

    const known = failed({ reply, failure: { errorClass: "FAILURE_CLASS_COMPUTER_MEMORY", message: "signal: killed" } });
    assert.equal(known.failureClass, "FAILURE_CLASS_COMPUTER_MEMORY");
    assert.equal(known.summary, "Checked two of three sites");

    const unclassified = failed({ failure: { message: "rpc error: code = Unknown" } });
    assert.equal(unclassified.failureClass, "FAILURE_CLASS_UNKNOWN");
    assert.equal(unclassified.summary, "");

    const unrecorded = failed({ reply });
    assert.equal(unrecorded.failureClass, undefined);
    assert.equal(unrecorded.summary, "Checked two of three sites");

    assert.equal(isSamePeekData(known, { ...known }), true);
    assert.equal(isSamePeekData(known, { ...known, failureClass: "FAILURE_CLASS_USAGE_LIMIT" }), false);
  });
});
