import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { MatterConversationReply, MatterSummary, Thread } from "@dokod/sdk";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";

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
  computeActiveMattersCount,
  hasUnreadFailure,
  matterLocationToLocateTarget,
  matterShownTitle,
  resolveMatterFailureTakeover,
  resolveMatterLatestMessage,
  resolveMatterRowStatus,
  limitMatterPeekTasks,
  selectMatterPeekTasks,
  selectMatterPrimaryTask,
  selectMatterSeenTasks,
  withKnownFailure,
  withMilestoneFailure,
} = await import("./matterPeek.ts");

describe("computeActiveMattersCount", () => {
  it("counts all pages, excludes Needs you, and never undercounts visible rows", () => {
    const active = [{ id: "first" }, { id: "second" }];
    assert.equal(computeActiveMattersCount({ active, activeTotalCount: 4 }), 4);
    assert.equal(computeActiveMattersCount({ active, activeTotalCount: 0 }), 2);
    assert.equal(computeActiveMattersCount({ active, activeTotalCount: 4, excludedNeedsYouCount: 1 }), 3);
    assert.equal(computeActiveMattersCount({
      active, activeTotalCount: 2, excludedNeedsYouCount: 1, visibleActiveCount: 2,
    }), 2);
  });
});

type Segment = MatterConversationReply["segments"][number];

function message(id: string, role: "user" | "assistant", text: string, runId = "run_1") {
  return {
    id,
    runId,
    role,
    kind: "text",
    textBody: { text },
    semantics: { userVisibleAssistantResponse: role === "assistant", memorySync: false },
  } as never;
}

function segment(
  messages: Segment["messages"],
  context: { readonly replies?: readonly object[]; readonly suppressedNativeReplyRunIds?: readonly string[] } = {},
): Segment {
  return {
    routerConversationId: "rc_main",
    isCurrentMain: true,
    messages,
    runs: [],
    interactions: [],
    context: { replies: [], ...context } as never,
  };
}

function task(id: string, state: string, at: string, canMarkDone = false): Thread {
  return {
    id,
    status: "open",
    createdAt: at,
    currentRunState: state === "working" ? "running" : "completed",
    progress: { state, lastActivityAt: at, canMarkDone, runId: `run_${id}` },
  } as never;
}

describe("matter rows and hover cards", () => {
  it("puts what needs the owner before what is running, and that before a new result", () => {
    const all = { hasWaitingInput: true, hasRunningTask: true, hasUnreadDone: true };
    assert.equal(resolveMatterRowStatus(all), "waiting");
    assert.equal(resolveMatterRowStatus({ ...all, hasWaitingInput: false }), "running");
    assert.equal(
      resolveMatterRowStatus({ hasWaitingInput: false, hasRunningTask: false, hasUnreadDone: true }),
      "unread-done",
    );
    assert.equal(
      resolveMatterRowStatus({ hasWaitingInput: false, hasRunningTask: false, hasUnreadDone: false }),
      null,
    );
  });

  it("shows a failure nobody looked at yet over running work, but not over a question", () => {
    const running = { hasWaitingInput: false, hasRunningTask: true, hasUnreadDone: true };
    assert.equal(resolveMatterRowStatus(running, true), "failed");
    assert.equal(resolveMatterRowStatus({ ...running, hasWaitingInput: true }, true), "waiting");
  });

  it("lets one Task speak for the card: a question, a wait, an unseen failure, running work, the newest", () => {
    const failed = { ...task("failed", "finished", "2026-12-30T08:00:00Z", true), currentRunState: "failed" } as Thread;
    const asks = task("asks", "finished", "2026-12-30T06:00:00Z");
    const waits = task("waits", "waiting", "2026-12-30T07:00:00Z");
    const runs = task("runs", "working", "2026-12-30T09:00:00Z");
    const newest = task("newest", "finished", "2026-12-30T10:00:00Z");
    const none = new Set<string>();
    const primary = (tasks: readonly Thread[], asking: ReadonlySet<string> = none) =>
      selectMatterPrimaryTask(tasks, asking)?.id;
    assert.equal(primary([newest, runs, failed, waits, asks], new Set(["asks"])), "asks");
    assert.equal(primary([newest, runs, failed, waits, asks]), "waits");
    assert.equal(primary([newest, runs, failed]), "failed");
    assert.equal(primary([newest, runs]), "runs");
    assert.equal(primary([asks, newest]), "newest");
    assert.equal(primary([]), undefined);
  });

  it("marks every unread success it is given, leaving failures and active Tasks alone", () => {
    const done = [1, 2, 3, 4].map((n) => task(`done_${n}`, "finished", `2026-12-30T1${9 - n}:00:00Z`, true));
    const failed = { ...task("failed", "finished", "2026-12-30T20:00:00Z", true), currentRunState: "failed" } as Thread;
    assert.deepEqual(
      selectMatterSeenTasks([
        ...done,
        failed,
        task("running", "working", "2026-12-30T21:00:00Z"),
        task("already_seen", "finished", "2026-12-30T12:00:00Z"),
      ]).map((item) => item.id),
      ["done_1", "done_2", "done_3", "done_4"],
    );
  });

  it("keeps the order of an open card once a hover has marked its Tasks", () => {
    const done = (unread: readonly number[]) =>
      [1, 2, 3, 4].map((n) => task(`done_${n}`, "finished", `2026-12-30T1${9 - n}:00:00Z`, unread.includes(n)));
    const ids = (tasks: readonly Thread[], held?: ReadonlySet<string>) =>
      selectMatterPeekTasks(tasks, held).map(({ thread }) => thread.id);
    const held = new Set(["done_1", "done_2", "done_3", "done_4"]);
    assert.deepEqual(ids(done([1, 2, 3, 4])), ["done_1", "done_2", "done_3", "done_4"]);
    assert.deepEqual(ids(done([4]), held), ["done_1", "done_2", "done_3", "done_4"]);
    assert.deepEqual(ids(done([4])), ["done_4", "done_1", "done_2", "done_3"]);
  });

  it("takes a failure from the step that holds the latest Run, so a hover leaves it unread", () => {
    const ended = { ...task("t_1", "finished", "2026-12-30T10:00:00Z", true), currentRunState: "" } as Thread;
    const step = (status: "failed" | "complete", taskRunIds: readonly string[]) => [{ status, taskRunIds }];
    const seen = (milestones: ReturnType<typeof step>) =>
      selectMatterSeenTasks([withMilestoneFailure(ended, milestones)]).length;
    assert.equal(seen(step("failed", ["run_0", "run_t_1"])), 0);
    assert.equal(seen(step("failed", ["run_0"])), 1);
    assert.equal(seen(step("complete", ["run_t_1"])), 1);
  });

  it("counts a failure until it was looked at, and takes it over only for the same Run", () => {
    const at = "2026-12-30T10:00:00Z";
    const failed = { ...task("t_1", "finished", at, true), currentRunState: "failed" } as Thread;
    assert.equal(hasUnreadFailure([task("t_2", "finished", at, true)]), false);
    assert.equal(hasUnreadFailure([failed]), true);
    assert.equal(
      hasUnreadFailure([{ ...failed, progress: { ...failed.progress!, canMarkDone: false } }]),
      false,
    );

    const carried = { ...task("t_1", "finished", at, true), currentRunState: "" } as Thread;
    assert.equal(withKnownFailure(carried, failed).currentRunState, "failed");
    assert.equal(withKnownFailure(carried, undefined), carried);
    const laterRun = { ...carried, progress: { ...carried.progress!, runId: "run_later" } };
    assert.equal(withKnownFailure(laterRun, failed), laterRun);
  });

  it("names the Task that took over the newest failure only once every unseen failure was taken over", () => {
    const failed = (id: string, at: string, errorClass?: string, canMarkDone = true) =>
      ({
        ...task(id, "finished", at, canMarkDone),
        currentRunState: "failed",
        ...(errorClass ? { preview: { currentRun: { runId: `run_${id}`, failure: { errorClass } } } } : {}),
      }) as Thread;
    const takeover = (taskThreadId: string, successorThreadId: string) =>
      ({ taskThreadId, taskRunId: `run_${taskThreadId}`, successorThreadId, successorTitle: `Title of ${successorThreadId}` });
    const older = failed("older", "2026-12-30T08:00:00Z", "FAILURE_CLASS_COMPUTER_QUOTA");
    const newer = failed("newer", "2026-12-30T09:00:00Z", "FAILURE_CLASS_USAGE_LIMIT");
    const both = [takeover("older", "first"), takeover("newer", "second")];

    assert.deepEqual(resolveMatterFailureTakeover([older, newer], both), {
      successorThreadId: "second",
      successorTitle: "Title of second",
      reason: "usageLimit",
    });
    assert.equal(resolveMatterFailureTakeover([older, newer], both.slice(1)), undefined);
    assert.equal(resolveMatterFailureTakeover([older, newer], []), undefined);
    const rerun = { ...newer, progress: { ...newer.progress!, runId: "run_again" } };
    assert.equal(resolveMatterFailureTakeover([older, rerun], both), undefined, "a later Run failed");

    const seen = failed("seen", "2026-12-30T10:00:00Z", undefined, false);
    const done = task("done", "finished", "2026-12-30T11:00:00Z", true);
    assert.equal(resolveMatterFailureTakeover([older, seen, done], both)?.reason, "computerQuota");
    assert.equal(resolveMatterFailureTakeover([done], [takeover("done", "second")]), undefined);
    assert.equal(
      resolveMatterFailureTakeover([failed("newer", "2026-12-30T09:00:00Z")], both)?.reason,
      "other",
    );
    const listed = {
      ...failed("newer", "2026-12-30T09:00:00Z"),
      activity: { latestRun: { runId: "run_newer", errorClass: "FAILURE_CLASS_BALANCE_INSUFFICIENT" } },
    } as Thread;
    assert.equal(resolveMatterFailureTakeover([listed], both)?.reason, "balance");
  });

  it("finds the newest reply, and the owner's message while no reply came yet", () => {
    assert.deepEqual(
      resolveMatterLatestMessage({
        segments: [segment([message("m_1", "user", "写周报"), message("m_2", "assistant", "写好了")])],
      }),
      {
        text: "写好了",
        fromAssistant: true,
        target: { routerConversationId: "rc_main", runId: "run_1", messageId: "m_2" },
      },
    );
    assert.equal(
      resolveMatterLatestMessage({ segments: [segment([message("m_1", "user", "写周报")])] })?.target.messageId,
      "m_1",
    );
    assert.equal(resolveMatterLatestMessage({ segments: [segment([])] }), null);
  });

  it("takes the reply the assistant sent over the native text it replaces", () => {
    const latest = resolveMatterLatestMessage({
      segments: [
        segment([message("m_1", "user", "写周报"), message("m_2", "assistant", "内部文字")], {
          replies: [{ id: "r_1", runId: "run_1", text: "发给你的回复" }],
          suppressedNativeReplyRunIds: ["run_1"],
        }),
      ],
    });
    assert.equal(latest?.text, "发给你的回复");
    assert.equal(latest?.target.replyId, "r_1");
  });

  it("maps backend MatterMessageLocation to conversation jump targets", () => {
    assert.equal(matterLocationToLocateTarget(null), null);
    assert.equal(matterLocationToLocateTarget({ routerConversationId: "rc_main" }), null);
    assert.deepEqual(
      matterLocationToLocateTarget({
        routerConversationId: "rc_main",
        messageId: "msg_1",
        routerRunId: "run_1",
      }),
      { routerConversationId: "rc_main", messageId: "msg_1", runId: "run_1" },
    );
    assert.deepEqual(
      matterLocationToLocateTarget({
        routerConversationId: "rc_main",
        replyId: "q_1",
        replyKind: "question",
        routerRunId: "run_2",
      }),
      {
        routerConversationId: "rc_main",
        replyId: "q_1",
        attachmentId: "question:q_1",
        runId: "run_2",
      },
    );
  });

  it("names every Task, those to act on first", () => {
    const shown = selectMatterPeekTasks([
      task("old", "done", "2026-12-01T00:00:00Z"),
      task("new", "done", "2026-12-20T00:00:00Z"),
      task("unread", "finished", "2026-12-02T00:00:00Z", true),
      task("running", "working", "2026-12-03T00:00:00Z"),
      task("waiting", "waiting", "2026-12-01T00:00:00Z"),
    ]);
    assert.deepEqual(
      shown.map((item) => item.thread.id),
      ["waiting", "running", "unread", "new", "old"],
    );
  });

  it("shows five Tasks at most and three per computer, those to act on first", () => {
    const on = (computerId: string, item: Thread) => ({ ...item, workspaceComputerId: computerId }) as Thread;
    const done = (id: string, hour: number) => task(id, "finished", `2026-12-30T${hour}:00:00Z`, true);
    const failed = { ...task("failed", "finished", "2026-12-30T01:00:00Z", true), currentRunState: "failed" } as Thread;
    const ids = (tasks: readonly Thread[], asking: readonly string[] = []) =>
      limitMatterPeekTasks(selectMatterPeekTasks(tasks), new Set(asking), (id) => id === "a" || id === "b").map(
        ({ thread }) => thread.id,
      );
    const onA = [20, 19, 18, 17].map((hour) => on("a", done(`a_${hour}`, hour)));
    assert.deepEqual(ids(onA), ["a_20", "a_19", "a_18"]);
    assert.deepEqual(ids([...onA, on("a", failed)]), ["a_20", "a_19", "failed"]);
    assert.deepEqual(ids([...onA, on("a", failed)], ["a_17"]), ["a_20", "a_17", "failed"]);
    const gone = [16, 15, 14, 13].map((hour) => on(`gone_${hour}`, done(`gone_${hour}`, hour)));
    assert.deepEqual(ids(gone), ["gone_16", "gone_15", "gone_14"]);
    assert.deepEqual(ids([...onA, ...gone, on("b", done("b_12", 12))]), ["a_20", "a_19", "a_18", "gone_16", "gone_15"]);
  });
});

describe("matterShownTitle", () => {
  const task = (id: string, currentRunState: string, lastActivityAt: string) =>
    ({
      id,
      title: id,
      status: "open",
      currentRunState,
      createdAt: "2026-01-01T00:00:00Z",
      progress: { lastActivityAt },
    }) as unknown as Thread;
  const matter = (title: string, ...previewTasks: Thread[]) =>
    ({ id: "m", title, taskThreadIds: previewTasks.map(({ id }) => id), previewTasks }) as unknown as MatterSummary;
  const ended = task("collect", "succeeded", "2026-01-01T00:01:00Z");
  const running = task("write", "running", "2026-01-01T00:02:00Z");

  it("is the running Task's title, unless the owner wrote one", () => {
    const loaded = { threadsById: {}, detailById: {} };
    assert.equal(matterShownTitle(matter("collect", ended, running), loaded), "write");
    assert.equal(matterShownTitle(matter("My report", ended, running), loaded), "My report");
    assert.equal(matterShownTitle(matter("collect", ended), loaded), "collect");
  });

  it("follows the newer of an earlier read detail and the list", () => {
    const now = task("write", "succeeded", "2026-01-01T00:03:00Z");
    const detailById = { m: { tasks: [ended, running] } };
    assert.equal(matterShownTitle(matter("collect", ended, now), { threadsById: {}, detailById }), "collect");
    const before = task("write", "succeeded", "2026-01-01T00:01:30Z");
    assert.equal(matterShownTitle(matter("collect", ended, before), { threadsById: {}, detailById }), "write");
  });
});
