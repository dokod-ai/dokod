import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { RouterRunTaskLink } from "@dokod/sdk";
import type { DokodTranscriptMessage, TranscriptRun } from "../../../shared/chat/conversation";
import type { AssistantMessageTrace, AssistantTaskLink, ConversationTaskTrace } from "./taskHandoffChain";

const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) return { url: "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(){return '';}", shortCircuit: true };
    if (specifier.startsWith(".") && !specifier.endsWith(".ts") && context.parentURL) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        return { url: candidate.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  filterVisibleTaskLinks,
  groupCompletionReports,
  groupRelatedThreads,
  groupTaskDispatches,
  indexRunTaskLinks,
  isDialogueVisibleMessage,
  projectAnchoringRunIds,
  projectMessageActivities,
  projectRunActivities,
  projectTaskAgentKeys,
  projectTaskFooterTimeline,
  projectTaskModels,
  projectVisibleTaskConversation,
  resolveSupersededTaskIds,
  reuseStringListMap,
  reuseStringMap,
} = await import("./threadTaskTraceProjection.ts");
const { isLaterTaskFooter } = await import("./taskHandoffChain.ts");
const { anchorConversationDispatches, buildConversationTaskTrace } = await import("./taskContext.ts");
hooks.deregister();

function message(id: string, runId: string, overrides: Partial<DokodTranscriptMessage> = {}): DokodTranscriptMessage {
  return {
    id,
    runId,
    threadId: "router",
    commandId: "",
    ordinal: "1",
    version: "1",
    role: "assistant",
    kind: "text",
    status: "completed",
    textBody: { text: id },
    ...overrides,
  };
}

function run(id: string, state = "completed"): { run: TranscriptRun } {
  return { run: { id, threadId: "router", order: 1, state } };
}

function runLink(
  routerRunId: string,
  taskThreadId: string,
  relation: RouterRunTaskLink["relation"],
  taskRunId = "",
): RouterRunTaskLink {
  return { routerConversationId: "router", routerRunId, taskThreadId, relation, taskRunId, handoffId: "" };
}

function taskLink(threadId: string, dispatched = false): AssistantTaskLink {
  return { threadId, title: threadId, tone: "blue", dispatched };
}

function makeTrace(entries: readonly [DokodTranscriptMessage, AssistantMessageTrace][]): ConversationTaskTrace {
  const userMessagesByRunId = new Map();
  const taskIdsByMessageId = new Map<string, string[]>();
  const messageIdsByTaskId = new Map<string, string[]>();
  for (const [row, trace] of entries) {
    const ids = trace.taskLinks.map((link) => link.threadId);
    taskIdsByMessageId.set(row.id, ids);
    for (const id of ids) {
      const rows = messageIdsByTaskId.get(id) ?? [];
      rows.push(row.id);
      messageIdsByTaskId.set(id, rows);
    }
  }
  return {
    originContext: {
      timeline: { indexByKey: new Map(entries.map(([row], index) => [`msg:${row.id}`, index])) },
      userMessagesByRunId,
      automationOriginByRunId: new Map(),
      messagesById: new Map(entries.map(([row]) => [row.id, row])),
      channelRepliesByAttachmentId: new Map(),
    },
    claimedReportRuns: new Set(),
    byMessageId: new Map(entries.map(([row, trace]) => [row.id, trace])),
    taskIdsByMessageId,
    messageIdsByTaskId,
    userMessagesByRunId,
  };
}

test("dialogue keeps visible replies, errors, and active runs", () => {
  const visible = message("reply", "reported");
  const error = message("error", "reported", { notice: { severity: "error" } });
  const hidden = [
    { child: { agentSessionId: "child" } },
    { kind: "reasoning" },
    { notice: { noticeKind: "compaction", severity: "error" } },
    { notice: { severity: "info" } },
    { semantics: { memorySync: true } },
    { semantics: { userVisibleAssistantResponse: false } },
    { textBody: { text: "  " } },
  ].map((overrides, index) => message(`hidden-${index}`, "hidden", overrides));
  assert.deepEqual([visible, ...hidden, error].filter(isDialogueVisibleMessage), [visible, error]);

  const messages = [visible, ...hidden, error];
  const runs = [run("hidden"), run("reported"), run("queued", "pending"), run("stopping", "cancel_requested")];
  const conversation = { messages, runs };
  const dialogue = projectVisibleTaskConversation(conversation, true);
  assert.deepEqual(dialogue.visibleMessages, [visible, error]);
  assert.deepEqual(dialogue.visibleRuns, runs.slice(1));
  assert.deepEqual(dialogue.runningRunIds, new Set(["queued", "stopping"]));
  const full = projectVisibleTaskConversation(conversation, false);
  assert.strictEqual(full.visibleMessages, messages);
  assert.strictEqual(full.visibleRuns, runs);

  // Temporarily revealed commentary passes dialogue visibility, while memorySync/blank/reasoning stay hidden.
  const revealedCommentary = { ...message("rev-commentary", "hidden", { semantics: { userVisibleAssistantResponse: false } }), revealed: true };
  const revealedMemorySync = { ...message("rev-mem", "hidden", { semantics: { memorySync: true } }), revealed: true };
  assert.deepEqual(
    [revealedCommentary, revealedMemorySync].filter(isDialogueVisibleMessage),
    [revealedCommentary],
  );
});

test("a reply keeps its quote bar and Task row while its finished Run waits for recorded messages", () => {
  const reply = message("reply", "report-run");
  const report = {
    ...runLink("report-run", "reported-task", "report", "task-run"),
    originInputId: "input", originMessageId: "earlier-prompt", originPromptExcerpt: "Too long, it overflows",
  };
  const dispatch = { ...runLink("report-run", "next-task", "dispatch"), dispatchKind: "start" };
  let anchoring: ReadonlySet<string> = new Set();
  const show = (state: string, links: readonly RouterRunTaskLink[]) => {
    const { visibleMessages, runningRunIds } =
      projectVisibleTaskConversation({ messages: [reply], runs: [run("report-run", state)] }, true);
    const { runLinksByRunId, runDispatchThreads, runReportThreads } = indexRunTaskLinks(links, "router");
    anchoring = projectAnchoringRunIds(runningRunIds, runLinksByRunId, anchoring);
    const anchors = {
      visibleMessages, currentThreadId: "router", runLinksByRunId, runningRunIds: anchoring,
      dispatchThreadsByRun: new Map([...runDispatchThreads].map(([id, tasks]) => [id, new Set(tasks)])),
    };
    const trace = buildConversationTaskTrace({
      ...anchors,
      relatedThreadsByRun: groupRelatedThreads("router", [], runReportThreads),
      threadTitlesById: new Map(),
      dispatchedThreadsByMessageId: anchorConversationDispatches(anchors).byMessageId,
    }).byMessageId.get("reply");
    return {
      quote: trace?.originPrompts.map((prompt) => prompt.excerpt),
      tasks: trace?.taskLinks.map((link) => link.threadId),
    };
  };
  const recorded = (link: RouterRunTaskLink) => ({ ...link, messageId: "reply" });

  for (const links of [[report], [report, dispatch]]) {
    anchoring = new Set();
    const running = show("running", links);
    assert.deepEqual(running.quote, ["Too long, it overflows"]);
    assert.equal(running.tasks?.length, links.length);
    assert.deepEqual(show("completed", links), running);
    assert.deepEqual(show("completed", links.map(recorded)), running);
    assert.equal(anchoring.size, 0);
  }

  // An explicit reply records only its report before the Run ends.
  anchoring = new Set();
  const running = show("running", [recorded(report), dispatch]);
  assert.deepEqual(show("completed", [recorded(report), dispatch]), running);

  // A Run that had already ended when it was loaded is never guessed at.
  anchoring = new Set();
  assert.deepEqual(show("completed", [report, dispatch]), { quote: [], tasks: [] });
});

test("equal maps keep identity and the order of task links matters", () => {
  const names = new Map([["task", "name"]]);
  assert.strictEqual(reuseStringMap(names, new Map(names)), names);
  const changed = new Map([["task", "updated"]]);
  assert.strictEqual(reuseStringMap(names, changed), changed);
  const links = new Map([["run", ["one", "two"]]]);
  assert.strictEqual(reuseStringListMap(links, new Map([["run", ["one", "two"]]])), links);
  const reordered = new Map([["run", ["two", "one"]]]);
  assert.strictEqual(reuseStringListMap(links, reordered), reordered);
});

test("dispatches follow visible anchors and explicit report runs override snapshots", () => {
  const links = [
    runLink("original", "task-a", "dispatch"),
    runLink("original", "task-a", "dispatch"),
    runLink("hidden", "outside", "dispatch"),
    runLink("report", "task-a", "report"),
    runLink("report", "task-a", "report", "task-run"),
    runLink("report", "task-a", "report", "newest-task-run"),
    runLink("report", "task-b", "question"),
    runLink("report", "router", "report"),
  ];
  const indexes = indexRunTaskLinks(links, "router");
  assert.deepEqual(indexes.runReportThreads.get("report"), ["task-a", "task-b"]);
  assert.deepEqual(indexes.runCompletionReportBindings.get("report"), [
    { taskThreadId: "task-a", taskRunId: "task-run" },
  ]);
  assert.deepEqual(indexes.questionRunIds, new Set(["report"]));
  const reindexed = indexRunTaskLinks(links.map((item) => ({ ...item })), "router", indexes);
  assert.strictEqual(reindexed.runDispatchThreads, indexes.runDispatchThreads);
  assert.strictEqual(reindexed.runReportThreads, indexes.runReportThreads);
  assert.strictEqual(reindexed.runCompletionReportBindings, indexes.runCompletionReportBindings);
  assert.strictEqual(reindexed.questionRunIds, indexes.questionRunIds);

  const workDispatches = [
    {
      sourceRunId: "original",
      taskThreadId: "task-a",
      title: "A",
      lastRun: { sourceRunId: "latest", runId: "snapshot", reportRouterRunId: "report" },
    },
    { sourceRunId: "hidden", taskThreadId: "task-b", title: "B", lastRun: { sourceRunId: "latest" } },
  ];
  const dispatches = groupTaskDispatches(
    [run("original"), run("latest")],
    [message("first-visible", "latest"), message("second-visible", "original")],
    indexes.runDispatchThreads,
    workDispatches,
  );
  assert.deepEqual(dispatches.dispatchThreadsByRun, new Map([
    ["latest", new Set(["task-a", "task-b"])],
    ["original", new Set(["task-a"])],
  ]));
  assert.deepEqual(dispatches.dispatchEntries.map((entry) => [entry.taskThreadId, entry.anchorRunId]), [
    ["task-b", "latest"], ["task-a", "original"],
  ]);

  const related = groupRelatedThreads("router", [{ runId: "report", threadId: "router" }], indexes.runReportThreads);
  assert.deepEqual(related.get("report"), new Set(["task-a", "task-b"]));
  const reports = groupCompletionReports("router", workDispatches, indexes.runCompletionReportBindings, indexes.runLinksByRunId);
  assert.deepEqual(reports.reportOnlyThreadsByRun.get("report"), new Set(["task-a"]));
  assert.equal(reports.reportTaskRunIdByRouterRun.get("report")?.get("task-a"), "newest-task-run");
});

test("waiting follows the latest report, dispatch-only and superseded bubbles stay idle", () => {
  const early = message("early", "run-early");
  const latest = message("latest", "run-latest");
  const dispatch = message("dispatch", "run-dispatch");
  const reportLinks = [taskLink("task")];
  const taskTrace = makeTrace([
    [early, { originPrompts: [], taskLinks: reportLinks }],
    [latest, { originPrompts: [], taskLinks: reportLinks }],
    [dispatch, { originPrompts: [], taskLinks: [taskLink("task", true)] }],
  ]);
  const input = {
    runActivities: { "run-dispatch": "orchestrating" } as const,
    pendingRequestRunIds: new Set(["run-dispatch", "request"]),
    taskTrace,
    taskStatusById: new Map([["task", "waiting"]] as const),
    tasks: new Map(),
    workDispatches: [],
    runLinkedThreads: [],
    visibleMessages: [early, latest, dispatch],
  };
  const result = projectRunActivities(input);
  assert.deepEqual(result.effectiveRunActivities, {
    "run-dispatch": "orchestrating",
    "run-latest": "waiting",
    request: "waiting",
  });
  assert.deepEqual(result.runningTaskIds, new Set(["task"]));
  const repeated = projectRunActivities({ ...input, previous: result });
  assert.strictEqual(repeated.effectiveRunActivities, result.effectiveRunActivities);
  assert.strictEqual(repeated.runningTaskIds, result.runningTaskIds);

  const messageInput = {
    ...input,
    ...result,
    dialogueOnly: true,
    suppressedTaskHeaderKeys: new Set<string>(),
    hasLaterTaskFooter: (id: string, owner: string) => id === "task" && owner === "msg:early",
  };
  const activities = projectMessageActivities(messageInput);
  assert.deepEqual(activities, { early: "idle", latest: "waiting", dispatch: "idle" });
  assert.strictEqual(projectMessageActivities({ ...messageInput, previous: activities }), activities);
});

test("footer ownership follows the visible timeline", () => {
  const first = message("first", "one");
  const early = message("early", "two");
  const second = message("second", "three");
  const latest = message("latest", "four");
  const downstream = taskLink("down");
  const dispatched = taskLink("down", true);
  const taskTrace = makeTrace([
    [first, { originPrompts: [], taskLinks: [dispatched] }],
    [early, { originPrompts: [], taskLinks: [downstream] }],
    [second, { originPrompts: [], taskLinks: [dispatched] }],
    [latest, { originPrompts: [], taskLinks: [downstream] }],
  ]);
  const messages = [first, early, second, latest];
  const timeline = projectTaskFooterTimeline({
    dialogueOnly: true,
    taskTrace,
    visibleMessages: messages,
    allMessages: messages,
    runReportThreads: new Map(),
    channelReplies: [],
    dispatchThreadsByRun: new Map(),
    dispatchedThreadsByChannelReplyId: new Map(),
    threadIdByHandoffId: new Map(),
    runLinksByRunId: new Map(),
    currentThreadId: "router",
    relatedThreadsByRun: new Map(),
    reportTaskRunIdByRouterRun: new Map(),
    threadTitlesById: new Map(),
    reportOnlyThreadsByRun: new Map(),
    taskStatusById: new Map(),
    pendingRequestRunIds: new Set(),
    previousReplyGroups: new Map(),
  });
  const hasLaterFooter = (id: string, owner: string) => isLaterTaskFooter(
    taskTrace.originContext.timeline, owner, timeline.latestTaskFooterOwnerByThreadId.get(id)?.key,
  );
  assert.deepEqual(resolveSupersededTaskIds([downstream], "msg:early", hasLaterFooter), new Set(["down"]));
  assert.equal(resolveSupersededTaskIds([downstream], "msg:latest", hasLaterFooter), undefined);
  assert.deepEqual(filterVisibleTaskLinks([downstream, dispatched], "msg:early", timeline.suppressedTaskHeaderKeys), []);
  const latestLinks = [downstream];
  assert.strictEqual(filterVisibleTaskLinks(latestLinks, "msg:latest", timeline.suppressedTaskHeaderKeys), latestLinks);

  // The reply that dispatched it can go to the latest report too.
  assert.deepEqual(resolveSupersededTaskIds([dispatched], "msg:second", hasLaterFooter), new Set(["down"]));
});

test("a channel reply that reports one task and dispatches another shows both", () => {
  const project = (kind: string) => projectTaskFooterTimeline({
    dialogueOnly: true,
    taskTrace: makeTrace([]),
    visibleMessages: [],
    allMessages: [],
    runReportThreads: new Map([["run-1", ["done"]]]),
    channelReplies: [{ id: "rep-1", routerConversationId: "router", runId: "run-1", kind, origin: "connector", text: "", createdAt: "" } as never],
    dispatchThreadsByRun: new Map([["run-1", new Set(["next"])]]),
    dispatchedThreadsByChannelReplyId: new Map([["rep-1", new Set(["next"])]]),
    threadIdByHandoffId: new Map(),
    runLinksByRunId: new Map([["run-1", [
      { relation: "report", taskThreadId: "done" },
      { relation: "dispatch", taskThreadId: "next" },
    ] as never]]),
    currentThreadId: "router",
    relatedThreadsByRun: new Map([["run-1", new Set(["done"])]]),
    reportTaskRunIdByRouterRun: new Map([["run-1", new Map([["done", "done-run"]])]]),
    threadTitlesById: new Map(),
    reportOnlyThreadsByRun: new Map([["run-1", new Set(["done"])]]),
    taskStatusById: new Map(),
    pendingRequestRunIds: new Set(),
    previousReplyGroups: new Map(),
  }).channelReplyTaskLinks.get("rep-1")?.map((link) => [link.threadId, Boolean(link.dispatched), link.reportTaskRunId]);

  assert.deepEqual(project("reply"), [["next", true, undefined], ["done", false, "done-run"]]);
  assert.deepEqual(project("question"), [["next", true, undefined]]);
});

test("replyGroupById indexes inline router_reply reference ids for reports but not questions", () => {
  const replyRef = message("ref-rep-1", "run-1", {
    role: "system",
    kind: "reference",
    textBody: undefined,
    reference: { refKind: "router_reply", refId: "rep-1" },
  });
  const questionRef = message("ref-q-1", "run-2", {
    role: "system",
    kind: "reference",
    textBody: undefined,
    reference: { refKind: "router_reply", refId: "q-1" },
  });
  const taskTrace: ConversationTaskTrace = {
    originContext: {
      timeline: {
        indexByKey: new Map([
          ["reply:rep-1", 0],
          ["reply:q-1", 1],
        ]),
      },
      userMessagesByRunId: new Map(),
      automationOriginByRunId: new Map(),
      messagesById: new Map(),
      channelRepliesByAttachmentId: new Map(),
    },
    claimedReportRuns: new Set(),
    byMessageId: new Map(),
    taskIdsByMessageId: new Map(),
    messageIdsByTaskId: new Map(),
    userMessagesByRunId: new Map(),
  };
  const timeline = projectTaskFooterTimeline({
    dialogueOnly: true,
    taskTrace,
    visibleMessages: [replyRef, questionRef],
    allMessages: [replyRef, questionRef],
    runReportThreads: new Map(),
    channelReplies: [
      {
        id: "rep-1",
        runId: "run-1",
        kind: "reply",
        text: "Task progress update",
        channel: "feishu",
        createdAt: "2026-04-01T12:00:00.000Z",
        taskThreadId: "task-1",
      },
      {
        id: "q-1",
        runId: "run-2",
        kind: "question",
        text: "Proceed?",
        channel: "feishu",
        createdAt: "2026-04-01T12:01:00.000Z",
        taskThreadId: "task-1",
      },
    ],
    dispatchThreadsByRun: new Map(),
    dispatchedThreadsByChannelReplyId: new Map(),
    threadIdByHandoffId: new Map(),
    runLinksByRunId: new Map(),
    currentThreadId: "router",
    relatedThreadsByRun: new Map(),
    reportTaskRunIdByRouterRun: new Map(),
    threadTitlesById: new Map([["task-1", "Task 1"]]),
    reportOnlyThreadsByRun: new Map(),
    taskStatusById: new Map(),
    pendingRequestRunIds: new Set(),
    previousReplyGroups: new Map(),
  });
  assert.equal(timeline.replyGroupById.get("channel-reply:rep-1"), "task-1");
  assert.equal(timeline.replyGroupById.get("ref-rep-1"), "task-1");
  assert.equal(timeline.replyGroupById.get("ref-q-1"), undefined);
});

test("Task Agents come from the directory, and from the handoff once the directory no longer holds the Task", () => {
  const handoffAgents = {
    "task-1": { agentKey: "codex", modelLabel: "Handoff model" },
    "task-2": { agentKey: "grok", modelLabel: "Other model" },
  };
  const held = new Map([
    ["task-1", { id: "task-1", agentKey: "claude-code", modelLabel: "Directory model" }],
  ]) as unknown as Parameters<typeof projectTaskAgentKeys>[0];
  assert.deepEqual(Object.fromEntries(projectTaskAgentKeys(held, handoffAgents)), { "task-1": "claude-code", "task-2": "grok" });
  assert.deepEqual(Object.fromEntries(projectTaskModels(held, handoffAgents)), { "task-1": "Directory model", "task-2": "Other model" });

  assert.equal(projectTaskAgentKeys(new Map(), handoffAgents).get("task-1"), "codex");
  assert.equal(projectTaskModels(new Map(), handoffAgents).get("task-1"), "Handoff model");
});
