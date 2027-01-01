import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { MatterConversationReply } from "@dokod/sdk";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) return { url: I18N_STUB_URL, shortCircuit: true };
    if (/^\.\.?\//u.test(specifier) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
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

const { resolveMatterTaskPrompt } = await import("./matterTaskPrompt");

const owner = (id: string, runId: string, text: string, inputId = id) => ({
  id, runId, role: "user", kind: "text", status: "completed", displayText: text, input: { inputId },
});
const conversation = (messages: unknown[], runLinks: unknown[] = [], handoffs: unknown[] = []) =>
  ({ matterId: "m", nextCursor: "", segments: [{ messages, context: { runLinks, handoffs } }] }) as unknown as MatterConversationReply;
const handoff = (sourceRunId: string, first: string, last?: { runId: string; sourceRunId: string; text?: string }) => ({
  taskThreadId: "task", sourceRunId, firstRunPromptExcerpt: first,
  lastRun: last ? { runId: last.runId, sourceRunId: last.sourceRunId, userPromptExcerpt: last.text } : null,
});
const report = (taskRunId: string, originRunId: string, originMessageId: string, originPromptExcerpt: string) => ({
  relation: "report", taskThreadId: "task", taskRunId, routerRunId: `report-${taskRunId}`, originRunId, originMessageId, originPromptExcerpt,
});
const dispatch = (taskRunId: string, routerRunId: string, createdAt: string) => ({
  relation: "dispatch", taskThreadId: "task", taskRunId, routerRunId, createdAt,
});
const resolve = (reply: MatterConversationReply, extra: Partial<Parameters<typeof resolveMatterTaskPrompt>[0]> = {}) =>
  resolveMatterTaskPrompt({ conversation: reply, taskThreadId: "task", runId: "run", works: [], ...extra });

describe("resolveMatterTaskPrompt", () => {
  it("picks the message a Task came from when one reply took several", () => {
    const reply = conversation(
      [owner("a", "r1", "定位到对应位置"), owner("b", "r1", "你是什么模型")],
      [],
      [handoff("r1", "定位到对应位置", { runId: "run", sourceRunId: "r1", text: "定位到对应位置" })],
    );
    assert.equal(resolve(reply).text, "定位到对应位置");
  });

  it("shows nothing when several messages fit and none is named", () => {
    const reply = conversation(
      [owner("a", "r1", "第一句"), owner("b", "r1", "第二句")],
      [dispatch("run", "r1", "2027-01-01T00:00:00Z")],
    );
    assert.equal(resolve(reply).text, "");
  });

  it("never shows the instructions of an automation", () => {
    const work = handoff("r1", "每天只派一个任务", { runId: "run", sourceRunId: "r1", text: "每天只派一个任务" });
    assert.equal(resolve(conversation([], [report("run", "r1", "automation-run-1", "每天只派一个任务")]), { works: [work] as never }).text, "");
    assert.equal(resolve(conversation([owner("a", "r1", "每天只派一个任务", "automation-run-1")], [], [work])).text, "");
    assert.equal(resolve(conversation([]), { works: [work] as never }).text, "");
  });

  it("follows the latest request and marks it as a follow-up", () => {
    const reply = conversation(
      [owner("a", "r1", "先做这个"), owner("b", "r2", "再改一下")],
      [],
      [handoff("r1", "先做这个", { runId: "", sourceRunId: "r2", text: "再改一下" })],
    );
    assert.deepEqual(resolve(reply), { text: "再改一下", isFollowup: true });
  });

  it("finds the request behind a Run that carried on by itself through its step", () => {
    const reply = conversation(
      [owner("a", "r1", "撤掉它")],
      [dispatch("earlier", "r1", "2027-01-01T00:00:00Z")],
      [handoff("r0", "", { runId: "run", sourceRunId: "r0" })],
    );
    assert.equal(resolve(reply).text, "");
    assert.equal(resolve(reply, { milestones: [{ taskThreadId: "task", taskRunIds: ["earlier", "run"] }] }).text, "撤掉它");
  });

  it("lengthens a clipped excerpt with the full text already in memory", () => {
    const reply = conversation([], [report("run", "r1", "a", "很长的一…")]);
    const rounds = [{ inputId: "i", runId: "run", text: "很长的一句话" }];
    assert.equal(resolve(reply, { rounds }).text, "很长的一句话");
    assert.equal(resolve(reply, { rounds: [{ inputId: "i", runId: "run", text: "别的话" }] }).text, "很长的一…");
  });

  it("takes only a named current request from a conversation that can lack the rest", () => {
    const named = conversation([owner("a", "r1", "改一下")], [], [handoff("r1", "改一下", { runId: "run", sourceRunId: "r1", text: "改一下" })]);
    assert.equal(resolve(named, { partial: true }).text, "改一下");
    assert.equal(resolve(conversation([], [report("run", "r1", "a", "改一下")]), { partial: true }).text, "");
    const single = conversation([owner("a", "r1", "改一下")], [dispatch("run", "r1", "2027-01-01T00:00:00Z")]);
    assert.equal(resolve(single).text, "改一下");
    assert.equal(resolve(single, { partial: true }).text, "");
    const openingOnly = conversation([owner("a", "r1", "改一下")], [], [handoff("r1", "改一下", { runId: "other", sourceRunId: "r2" })]);
    assert.equal(resolve(openingOnly).text, "改一下");
    assert.equal(resolve(openingOnly, { partial: true }).text, "");
  });
});
