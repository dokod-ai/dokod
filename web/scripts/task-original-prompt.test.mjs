import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

const { build } = createRequire(new URL("../package.json", import.meta.url))("esbuild");
const { outputFiles: [module] } = await build({
  stdin: {
    contents: `export * from "./modules/assistant/application/taskOriginalPrompt";
      export { TaskOriginalPromptCache } from "./modules/assistant/application/taskOriginalPromptCache";
      export * from "./shared/chat/taskPromptHistory";
      export { buildHomeTaskPeekData } from "./modules/assistant/domain/homeTaskPeek";
      export { resolveChannelReplyOrigin } from "./modules/agent/domain/taskContext";`,
    resolveDir: fileURLToPath(new URL("../apps/workbench/src/", import.meta.url)),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
});
const { TaskOriginalPromptCache, readTaskOriginalPrompt, taskPromptQuery, taskPeekPromptWindow, taskPromptWindow, buildHomeTaskPeekData, resolveChannelReplyOrigin } = await import(`data:text/javascript;base64,${Buffer.from(module.contents).toString("base64")}`);

function fixture() {
  const reads = [];
  const cache = new TaskOriginalPromptCache((query, signal) => {
    const pending = Promise.withResolvers();
    reads.push({ query, signal, ...pending });
    return pending.promise;
  });
  return { cache, reads };
}

const query = { threadId: "worker", runId: "turn-1", inputId: "opening", firstInputId: "opening", firstRunId: "turn-1", handoffKey: "dispatch" };
const resultFor = text => ({ rounds: text ? [{ runId: query.runId, inputId: query.inputId, text }] : [] });

for (const text of ["Owner question", ""]) {
  test(`hover shares the visible row's read and retains its ${text ? "quote" : "confirmed absence"}`, async () => {
    const { cache, reads } = fixture();
    const leaveList = cache.prefetch(query);
    const result = new Promise(resolve => cache.observe({ ...query }, resolve));
    leaveList();
    assert.equal(reads.length, 1);
    assert.equal(reads[0].signal.aborted, false);
    reads[0].resolve(resultFor(text));
    assert.deepEqual(await result, resultFor(text).rounds);
    assert.deepEqual(cache.peek(query), resultFor(text).rounds);
    cache.prefetch(query);
    assert.deepEqual(await new Promise(resolve => cache.observe(query, resolve)), resultFor(text).rounds);
    assert.equal(reads.length, 1);
  });
}

test("two background slots, immediate hover, canceled queued rows and independent owners", async () => {
  const { cache, reads } = fixture();
  const tasks = ["a", "b", "c", "d", "e"].map(threadId => ({ threadId }));
  const stops = tasks.map(task => cache.prefetch(task));
  assert.deepEqual(reads.map(r => r.query.threadId), ["a", "b"]);
  stops[2]();
  const close = cache.observe(tasks[3], () => assert.fail("closed hover received a result"));
  assert.deepEqual(reads.map(r => r.query.threadId), ["a", "b", "d"]);
  reads[0].resolve(resultFor("A"));
  await setImmediate();
  close();
  assert.equal(reads[2].signal.aborted, false);
  reads[2].resolve(resultFor("D"));
  await setImmediate();
  assert.deepEqual(reads.map(r => r.query.threadId), ["a", "b", "d", "e"]);
  cache.dispose();
  assert.equal(reads[1].signal.aborted, true);
  assert.equal(reads[3].signal.aborted, true);
  assert.equal(cache.peek(tasks[0]), undefined);
});

test("leaving a hover detaches its consumer and a failed shared read can retry", async () => {
  const { cache, reads } = fixture();
  const cancelPrefetch = cache.prefetch(query);
  const closeHover = cache.observe(query, () => assert.fail("closed hover received a result"));
  cancelPrefetch();
  closeHover();
  assert.equal(reads[0].signal.aborted, false);

  const failed = new Promise(resolve => cache.observe(query, resolve));
  assert.equal(reads.length, 1);
  reads[0].reject(new Error("temporarily offline"));
  assert.equal(await failed, null);
  assert.equal(cache.peek(query), undefined);

  const retry = new Promise(resolve => cache.observe(query, resolve));
  assert.equal(reads.length, 2);
  reads[1].resolve(resultFor("retried"));
  assert.deepEqual(await retry, resultFor("retried").rounds);
});

test("new opening input or handoff cannot reuse an earlier negative result", async () => {
  const { cache, reads } = fixture();
  const result = new Promise(resolve => cache.observe(query, resolve));
  reads[0].resolve(resultFor(""));
  await result;
  for (const changed of [{ ...query, inputId: "another" }, { ...query, handoffKey: "updated" }]) {
    assert.equal(cache.peek(changed), undefined);
    cache.prefetch(changed);
  }
  assert.equal(reads.length, 3);
  cache.dispose();
});

test("disposing the account drops queued work and blocks late publication", async () => {
  const { cache, reads } = fixture();
  const published = [];
  cache.observe(query, text => published.push(text));
  for (const threadId of ["visible-1", "visible-2", "queued"]) cache.prefetch({ threadId });
  cache.dispose();
  for (const read of reads) {
    assert.equal(read.signal.aborted, true);
    read.resolve(resultFor("obsolete"));
  }
  await setImmediate();
  assert.equal(reads.length, 3);
  assert.deepEqual(published, []);
  assert.equal(cache.peek(query), undefined);
});

test("prefetch reads one direct history page, hover resumes it without repeating the handoff or first page", async () => {
  let handoffs = 0;
  const cursors = [];
  const api = {
    async taskHandoff() { handoffs++; },
    async taskDialogue(threadId, cursor) {
      cursors.push(cursor);
      if (cursor !== "oldest") {
        return { messages: [], hasMore: true, nextHistoryCursor: cursor ? "oldest" : "older" };
      }
      return { messages: [{
        threadId, runId: query.runId, role: "user", input: { inputId: query.inputId, text: "First question", inputOrigin: "im" },
      }] };
    },
  };
  const cache = new TaskOriginalPromptCache((query, signal, previous) =>
    readTaskOriginalPrompt(api, query, signal, previous));
  cache.prefetch(query);
  await setImmediate();
  cache.prefetch(query);
  assert.deepEqual(cursors, [undefined]);
  assert.equal(cache.peek(query), undefined);
  const observe = () => new Promise(resolve => cache.observe(query, resolve));
  assert.deepEqual(await Promise.all([observe(), observe()]), [resultFor("First question").rounds, resultFor("First question").rounds]);
  assert.equal(handoffs, 1);
  assert.deepEqual(cursors, [undefined, "older", "oldest"]);
  assert.deepEqual(cache.peek(query), resultFor("First question").rounds);
});

test("reads every confirmed question and pairs its own reply across history pages and same-turn steering", async () => {
  const input = (id, runId) => ({
    role: "user", threadId: "worker", runId, input: { inputId: id, inputOrigin: "assistant", text: "Worker instructions" },
  });
  const reply = (text, runId) => ({
    role: "assistant", threadId: "worker", runId, kind: "text", semantics: { userVisibleAssistantResponse: true }, textBody: { text },
  });
  const unanswered = input("ambiguous", "t4");
  const pages = [
    [reply("second answer", "t2"), input("c", "t2"), reply("steer answer", "t2"), input("d", "t3"), unanswered],
    [input("a", "t1"), reply("first answer", "t1"), input("b", "t2")],
  ];
  const texts = { a: "first", b: "second", c: "steer", d: "third" };
  const api = {
    async taskHandoff() { return { firstRunPromptExcerpt: "first" }; },
    async taskDialogue(_, cursor) { return { messages: pages[cursor ? 1 : 0], hasMore: !cursor, nextHistoryCursor: "older" }; },
    async originalPrompts(_, ids) { return Object.fromEntries(ids.filter(id => id in texts).map(id => [id, { text: texts[id] }])); },
  };
  const target = { threadId: "worker", firstInputId: "a", firstRunId: "t1", inputId: "ambiguous", runId: "t4" };
  const cache = new TaskOriginalPromptCache((query, signal, previous) => readTaskOriginalPrompt(api, query, signal, previous));
  const rounds = await new Promise(resolve => cache.observe(target, resolve));
  assert.deepEqual(rounds.map(r => [r.text, r.reply]), [
    ["first", "first answer"], ["second", "second answer"], ["steer", "steer answer"], ["third", undefined], ["", undefined],
  ]);
  assert.equal(taskPeekPromptWindow(rounds, "t4").text, "third");
  assert.equal(taskPeekPromptWindow(rounds, "t4").earlier.length, 3);
  const old = taskPromptWindow(rounds, "t2", { excerpt: "second", truncated: false });
  assert.equal(old.current.text, "second");
  assert.deepEqual(old.earlier.map(r => r.text), ["first"]);
});

test("a report with a different, ambiguous or missing source cannot select a future same-turn question", () => {
  const options = ["看日志和指标", "看日志"].map((text, i) => ({ runId: "run", inputId: String(i), text }));
  assert.equal(taskPromptWindow(options, "run", { excerpt: "看日志", truncated: false }).current.text, "看日志");
  for (const excerpt of ["看日志", "", "其他问题"]) {
    assert.equal(taskPromptWindow(options, "run", { excerpt, truncated: true }).current, undefined);
  }
  assert.equal(taskPromptWindow(options.slice(0, 1), "run", { excerpt: "其他问题", truncated: false }).current, undefined);
});

test("preview revision follows the answering turn, attributed input and direct steering", () => {
  const thread = { progress: { runId: "callback", lastActivityAt: "a" }, preview: {
    currentRun: { runId: "callback", input: { runId: "human", inputId: "opening" } },
  } };
  const before = taskPromptQuery("s", thread);
  assert.equal(before.runId, "human");
  assert.equal(before.resultRunId, "callback");
  assert.equal(before.inputId, "opening");
  const next = taskPromptQuery("s", { ...thread, progress: { ...thread.progress, lastActivityAt: "b" } });
  assert.notDeepEqual(next, before);
});

test("an automation report with no user origin retains its automation header", () => {
  const automation = { automationId: "automation", title: "Daily report" };
  const originContext = { timeline: { indexByKey: new Map() }, userMessagesByRunId: new Map(),
    runLinksByRunId: new Map(), automationOriginByRunId: new Map([["router", automation]]) };
  const resolved = resolveChannelReplyOrigin({ replyId: "reply", runId: "router",
    links: [{ relation: "report", taskThreadId: "worker", taskRunId: "run" }], originContext });
  assert.deepEqual(resolved.originPrompts, []);
  assert.deepEqual(resolved.originAutomation, automation);
});

test("a verified latest handoff excerpt remains visible before the Worker input reaches dialogue", async () => {
  const api = {
    async taskHandoff() { return { lastRun: { runId: "latest", userPromptExcerpt: "Latest question" } }; },
    async taskDialogue() { return { messages: [] }; },
  };
  const read = runId => readTaskOriginalPrompt(api, { threadId: "worker", runId }, new AbortController().signal);
  assert.deepEqual((await read("latest")).rounds.map(round => round.text), ["Latest question"]);
  assert.deepEqual((await read("older")).rounds, []);
});

test("the peek promotes the latest confirmed input even when the current Turn has no dialogue yet", () => {
  const rounds = ["old", "opening", "", "  "].map((text, i) => ({
    text, runId: i === 0 ? "older" : "active", inputId: String(i),
  }));
  for (const runId of ["newer", "active", undefined]) {
    const peek = taskPeekPromptWindow(rounds, runId);
    assert.equal(peek.text, "opening");
    assert.deepEqual(peek.earlier.map(r => r.text), ["old"]);
  }
  assert.deepEqual(taskPeekPromptWindow(rounds, "active", "opening…").earlier.map(r => r.text), ["old"]);
  assert.equal(taskPeekPromptWindow(rounds, "active", "another steer").text, "another steer");
  assert.deepEqual(taskPeekPromptWindow(rounds.slice(2), "active"), { text: undefined, round: undefined, earlier: [] });
});

test("pending steer receipts resolve by Worker input ID without displaying their body or stealing an earlier reply", async () => {
  const receipt = (inputId, runId) => ({ inputId, threadId: "worker", runId, kind: "steer_run", state: "pending",
    content: [{ type: "text", text: "Worker instructions" }] });
  const ids = [];
  const api = {
    async taskHandoff() { return {}; },
    async taskDialogue(_, cursor) {
      if (cursor) return { messages: [], runs: [] };
      return { hasMore: true, nextHistoryCursor: "older", messages: [
        { role: "assistant", threadId: "worker", runId: "active", kind: "text",
          semantics: { userVisibleAssistantResponse: true }, textBody: { text: "Opening answer" } },
      ], runs: [{ run: { id: "active", threadId: "worker" },
        guidance: [receipt("s1", "active"), receipt("s2", "active"), receipt("unrelated", "other")] }] };
    },
    async originalPrompts(_, inputIds) {
      ids.push(...inputIds);
      return { start: { text: "Opening" }, s1: { text: "Latest confirmed" } };
    },
  };
  const q = { threadId: "worker", runId: "active", inputId: "start" };
  const signal = new AbortController().signal;
  const first = await readTaskOriginalPrompt(api, q, signal);
  const { rounds } = await readTaskOriginalPrompt(api, q, signal, first.history);
  assert.deepEqual(new Set(ids), new Set(["start", "s1", "s2"]));
  assert.deepEqual(rounds.map(r => [r.text, r.reply]), [["Opening", "Opening answer"], ["Latest confirmed", undefined], ["", undefined]]);
  assert.equal(taskPeekPromptWindow(rounds, "active").text, "Latest confirmed");
});

test("a newer handoff revises the same-turn cache and can supply a steer excerpt before its input appears", async () => {
  const lastRun = { runId: "t", sourceRunId: "r", userPromptExcerpt: "New request" };
  const handoff = { updatedAt: "1", lastRun };
  assert.notDeepEqual(taskPromptQuery("w", undefined, handoff), taskPromptQuery("w", undefined, { ...handoff, updatedAt: "2" }));
  const api = {
    async taskHandoff() { return handoff; },
    async taskDialogue() { return { messages: [] }; },
    async originalPrompts() { return { opening: { text: "Original request" } }; },
  };
  const { rounds } = await readTaskOriginalPrompt(api, { threadId: "w", runId: "t", inputId: "opening" }, new AbortController().signal);
  const peek = taskPeekPromptWindow(rounds, "t");
  assert.equal(peek.text, "New request");
  assert.deepEqual(peek.earlier.map(round => round.text), ["Original request"]);
});

test("a pending steer on a callback Turn takes precedence over its previous human opening input", async () => {
  const api = {
    async taskHandoff() { return {}; },
    async taskDialogue() {
      return { messages: [], runs: [{ run: { id: "callback", threadId: "worker" },
        guidance: [{ kind: "steer_run", inputId: "new", runId: "callback", threadId: "worker" }] }] };
    },
    async originalPrompts(_, ids) {
      assert.deepEqual(new Set(ids), new Set(["opening", "new"]));
      return { opening: { text: "Opening" }, new: { text: "New guidance" } };
    },
  };
  const query = { threadId: "worker", inputId: "opening", runId: "human", resultRunId: "callback" };
  const { rounds } = await readTaskOriginalPrompt(api, query, new AbortController().signal);
  const peek = taskPeekPromptWindow(rounds, query.resultRunId);
  assert.equal(peek.text, "New guidance");
  assert.deepEqual(peek.earlier.map(r => r.text), ["Opening"]);
});

test("the latest handoff excerpt can precede a second steer, while a later direct owner message remains primary", async () => {
  const q = { threadId: "worker", inputId: "open", runId: "t" };
  const messages = ["open", "s1"].map(inputId => ({ threadId: "worker", runId: "t", role: "user",
    input: { inputOrigin: "assistant", inputId, text: "Internal instructions" } }));
  const api = {
    async taskHandoff() { return { lastRun: { runId: "t", userPromptExcerpt: "Second steer" } }; },
    async taskDialogue() { return { messages }; },
    async originalPrompts() { return { open: { text: "Opening" }, s1: { text: "First steer" } }; },
  };
  const read = async () => taskPeekPromptWindow((await readTaskOriginalPrompt(api, q, new AbortController().signal)).rounds, "t");
  assert.equal((await read()).text, "Second steer");
  assert.deepEqual((await read()).earlier.map(r => r.text), ["Opening", "First steer"]);
  messages.push({ threadId: "worker", runId: "t", role: "user",
    input: { inputOrigin: "im", inputId: "im-message", text: "Sent directly to the Worker" } });
  assert.equal((await read()).text, "Sent directly to the Worker");
});

test("a callback which refers to the opening input cannot present that opening as its own new excerpt", () => {
  const opening = { runId: "human", inputId: "open" };
  const peek = buildHomeTaskPeekData({
    thread: { id: "worker", progress: { runId: "callback" }, preview: {
      firstRunInput: opening, currentRun: { runId: "callback", input: opening },
    } },
    handoffs: [{ taskThreadId: "worker", firstRunPromptExcerpt: "Opening", sourceRunId: "r",
      lastRun: { runId: "human", sourceRunId: "r" } }],
    status: "running", inboxItems: [],
  });
  const questions = [ { ...opening, text: "Opening" }, { runId: "human", inputId: "steer", text: "Follow-up" } ];
  assert.equal(peek.originalPrompt, undefined);
  assert.equal(taskPeekPromptWindow(questions, peek.promptQuery.resultRunId, peek.originalPrompt).text, "Follow-up");
});

test("worktree cwd-handoff continuation reuses the opening round without duplicating the prompt or showing +1, and replaces the temporary reply", async () => {
  const prompt = "排查任务速览卡重复展示用户问题的原因并修复";
  const opening = { runId: "turn-1", inputId: "in-1" };
  const thread = {
    id: "worker",
    progress: { runId: "turn-2" },
    preview: {
      userRunCount: 1,
      firstRunInput: opening,
      currentRun: { runId: "turn-2", input: opening },
    },
  };
  const handoff = {
    taskThreadId: "worker",
    sourceRunId: "router-t1",
    firstRunPromptExcerpt: prompt,
    lastRun: { runId: "turn-2", sourceRunId: "router-t1", userPromptExcerpt: prompt },
  };
  const messages = [
    { role: "user", threadId: "worker", runId: "turn-1", input: { inputId: "in-1", inputOrigin: "assistant", text: "Worker instructions" } },
    { role: "assistant", threadId: "worker", runId: "turn-1", kind: "text", semantics: { userVisibleAssistantResponse: true }, textBody: { text: "已创建独立 worktree，正在切换目录继续。" } },
  ];
  const api = {
    async taskHandoff() { return handoff; },
    async taskDialogue() { return { messages }; },
    async originalPrompts() { return { "in-1": { text: prompt } }; },
  };
  const peek = buildHomeTaskPeekData({ thread, status: "running", handoffs: [handoff], inboxItems: [] });
  assert.equal(peek.promptQuery.runId, "turn-1");
  assert.equal(peek.promptQuery.resultRunId, "turn-2");
  assert.equal(peek.originalPrompt, prompt);

  // While Turn 2 is running with no dialogue messages of its own yet.
  const running = await readTaskOriginalPrompt(api, peek.promptQuery, new AbortController().signal);
  assert.equal(running.rounds.length, 1);
  assert.deepEqual(running.rounds[0].continuationRunIds, ["turn-2"]);
  assert.equal(running.rounds[0].reply, "已创建独立 worktree，正在切换目录继续。");
  const runningPeek = taskPeekPromptWindow(running.rounds, peek.promptQuery.resultRunId, peek.originalPrompt);
  assert.equal(runningPeek.text, prompt);
  assert.deepEqual(runningPeek.earlier, []);
  const traceRunning = taskPromptWindow(running.rounds, "turn-2", { excerpt: prompt, truncated: false });
  assert.equal(traceRunning.current?.inputId, "in-1");
  assert.deepEqual(traceRunning.earlier, []);

  // Even when preview is still stale (runId === resultRunId === "turn-2"), same-source continuation does not duplicate.
  const staleQuery = { threadId: "worker", runId: "turn-2", resultRunId: "turn-2", firstInputId: "in-1", firstRunId: "turn-1", runCount: 1 };
  const stale = await readTaskOriginalPrompt(api, staleQuery, new AbortController().signal);
  assert.equal(stale.rounds.length, 1);
  const stalePeek = taskPeekPromptWindow(stale.rounds, "turn-2", prompt);
  assert.equal(stalePeek.text, prompt);
  assert.deepEqual(stalePeek.earlier, []);

  // Once Turn 2 replies, its answer replaces Turn 1's temporary worktree dispatch reply.
  messages.push({
    role: "assistant", threadId: "worker", runId: "turn-2", kind: "text",
    semantics: { userVisibleAssistantResponse: true }, textBody: { text: "修复已落地并通过全部验证。" },
  });
  const completed = await readTaskOriginalPrompt(api, peek.promptQuery, new AbortController().signal);
  assert.equal(completed.rounds.length, 1);
  assert.equal(completed.rounds[0].reply, "修复已落地并通过全部验证。");
  const completedPeek = taskPeekPromptWindow(completed.rounds, "turn-2", prompt);
  assert.equal(completedPeek.text, prompt);
  assert.deepEqual(completedPeek.earlier, []);
  assert.equal(taskPromptWindow(completed.rounds, "turn-2", { excerpt: prompt, truncated: false }).current?.reply, "修复已落地并通过全部验证。");
});

test("multi-round and same-text follow-ups after a continuation still show +1 with the final continuation reply", async () => {
  const messages = [
    { role: "user", threadId: "worker", runId: "turn-1", input: { inputId: "in-1", inputOrigin: "assistant", text: "Instructions 1" } },
    { role: "assistant", threadId: "worker", runId: "turn-1", kind: "text", semantics: { userVisibleAssistantResponse: true }, textBody: { text: "先切到独立 worktree。" } },
    { role: "assistant", threadId: "worker", runId: "turn-2", kind: "text", semantics: { userVisibleAssistantResponse: true }, textBody: { text: "第一轮最终答复。" } },
  ];
  let handoff = {
    taskThreadId: "worker",
    sourceRunId: "router-t1",
    firstRunPromptExcerpt: "继续",
    lastRun: { runId: "turn-3", sourceRunId: "router-t2", userPromptExcerpt: "继续" },
  };
  const texts = { "in-1": "继续", "in-2": "继续" };
  const api = {
    async taskHandoff() { return handoff; },
    async taskDialogue() { return { messages }; },
    async originalPrompts(_, ids) { return Object.fromEntries(ids.filter(id => id in texts).map(id => [id, { text: texts[id] }])); },
  };

  // Same-text second round dispatched before its dialogue input arrives.
  const pendingFollowUp = await readTaskOriginalPrompt(
    api,
    { threadId: "worker", runId: "turn-3", resultRunId: "turn-3", firstInputId: "in-1", firstRunId: "turn-1" },
    new AbortController().signal,
  );
  const pendingPeek = taskPeekPromptWindow(pendingFollowUp.rounds, "turn-3", "继续");
  assert.equal(pendingPeek.text, "继续");
  assert.deepEqual(pendingPeek.earlier.map(r => [r.text, r.reply]), [["继续", "第一轮最终答复。"]]);

  // Once the second round's input and reply appear, +1 persists and report anchors stay exact.
  messages.push(
    { role: "user", threadId: "worker", runId: "turn-3", input: { inputId: "in-2", inputOrigin: "assistant", text: "Instructions 2" } },
    { role: "assistant", threadId: "worker", runId: "turn-3", kind: "text", semantics: { userVisibleAssistantResponse: true }, textBody: { text: "第二轮最终答复。" } },
  );
  const settled = await readTaskOriginalPrompt(
    api,
    { threadId: "worker", runId: "turn-3", resultRunId: "turn-3", inputId: "in-2", firstInputId: "in-1", firstRunId: "turn-1", runCount: 2 },
    new AbortController().signal,
  );
  const settledPeek = taskPeekPromptWindow(settled.rounds, "turn-3", "继续");
  assert.equal(settledPeek.text, "继续");
  assert.deepEqual(settledPeek.earlier.map(r => [r.text, r.reply]), [["继续", "第一轮最终答复。"]]);
  const round1Trace = taskPromptWindow(settled.rounds, "turn-2", { excerpt: "继续", truncated: false });
  assert.equal(round1Trace.current?.inputId, "in-1");
  assert.deepEqual(round1Trace.earlier, []);
  const round2Trace = taskPromptWindow(settled.rounds, "turn-3", { excerpt: "继续", truncated: false });
  assert.equal(round2Trace.current?.inputId, "in-2");
  assert.deepEqual(round2Trace.earlier.map(r => r.inputId), ["in-1"]);
});

test("real steers on a continuation Turn (ahead-of-dialogue, pending receipt, and direct message) still show +1", async () => {
  const baseMessages = [
    { role: "user", threadId: "worker", runId: "turn-1", input: { inputId: "in-1", inputOrigin: "assistant", text: "Instructions" } },
    { role: "assistant", threadId: "worker", runId: "turn-1", kind: "text", semantics: { userVisibleAssistantResponse: true }, textBody: { text: "正在切换 worktree。" } },
    { role: "system", threadId: "worker", runId: "turn-2", kind: "notice", notice: { noticeKind: "continuation", continuation: { kind: "cwd_change" } } },
  ];
  const query = { threadId: "worker", runId: "turn-1", resultRunId: "turn-2", inputId: "in-1", firstInputId: "in-1", firstRunId: "turn-1", runCount: 1 };

  // 1. Router steer whose excerpt arrives ahead of its dialogue input.
  const aheadApi = {
    async taskHandoff() { return { sourceRunId: "router-t1", firstRunPromptExcerpt: "修复 bug", lastRun: { runId: "turn-2", sourceRunId: "router-t2", userPromptExcerpt: "顺便补回归测试" } }; },
    async taskDialogue() { return { messages: baseMessages }; },
    async originalPrompts() { return { "in-1": { text: "修复 bug" } }; },
  };
  const ahead = await readTaskOriginalPrompt(aheadApi, query, new AbortController().signal);
  const aheadPeek = taskPeekPromptWindow(ahead.rounds, "turn-2", "顺便补回归测试");
  assert.equal(aheadPeek.text, "顺便补回归测试");
  assert.deepEqual(aheadPeek.earlier.map(r => r.text), ["修复 bug"]);

  // 2. Pending steer receipt on continuation Turn 2 shows +1 even when handoff still holds the opening excerpt.
  const pendingReceiptApi = {
    async taskHandoff() { return { sourceRunId: "router-t1", firstRunPromptExcerpt: "修复 bug", lastRun: { runId: "turn-2", sourceRunId: "router-t1", userPromptExcerpt: "修复 bug" } }; },
    async taskDialogue() {
      return {
        messages: baseMessages,
        runs: [{
          run: { id: "turn-2", threadId: "worker" },
          guidance: [{ kind: "steer_run", inputId: "steer-pending", runId: "turn-2", threadId: "worker" }],
        }],
      };
    },
    async originalPrompts() { return { "in-1": { text: "修复 bug" }, "steer-pending": { text: "顺便核对 TraceBar" } }; },
  };
  const pendingReceipt = await readTaskOriginalPrompt(pendingReceiptApi, query, new AbortController().signal);
  const pendingReceiptPeek = taskPeekPromptWindow(pendingReceipt.rounds, "turn-2", "修复 bug");
  assert.equal(pendingReceiptPeek.text, "顺便核对 TraceBar");
  assert.deepEqual(pendingReceiptPeek.earlier.map(r => r.text), ["修复 bug"]);

  // 3. Direct owner steer on continuation Turn 2 takes precedence over stale handoff excerpt.
  const directMessages = [
    ...baseMessages,
    { role: "user", threadId: "worker", runId: "turn-2", input: { inputId: "im-steer", inputOrigin: "im", text: "不要 push 远程" } },
    { role: "assistant", threadId: "worker", runId: "turn-2", kind: "text", semantics: { userVisibleAssistantResponse: true }, textBody: { text: "好的，仅保留本地提交。" } },
  ];
  const directApi = {
    async taskHandoff() { return { sourceRunId: "router-t1", firstRunPromptExcerpt: "修复 bug", lastRun: { runId: "turn-2", sourceRunId: "router-t1", userPromptExcerpt: "修复 bug" } }; },
    async taskDialogue() { return { messages: directMessages }; },
    async originalPrompts() { return { "in-1": { text: "修复 bug" } }; },
  };
  const direct = await readTaskOriginalPrompt(directApi, query, new AbortController().signal);
  const directPeek = taskPeekPromptWindow(direct.rounds, "turn-2", "修复 bug");
  assert.equal(directPeek.text, "不要 push 远程");
  assert.deepEqual(directPeek.earlier.map(r => r.text), ["修复 bug"]);
  assert.equal(direct.rounds.at(-1)?.reply, "好的，仅保留本地提交。");
});
