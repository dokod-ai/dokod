import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) return { url: "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(){return '';}", shortCircuit: true };
    if (specifier === "./failure") return { url: "data:text/javascript,export function runFailureMessage() {}", shortCircuit: true };
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { closestMatch, nextMatch, textContains, withLiveMatches } = await import("./conversationFind.ts");
import type { ConversationMessage } from "./models.ts";
import type { PublishedReply } from "./publishedReplies.ts";

const message = (id: string, ordinal: number, runId: string, text = "", extra: object = {}) => ({
  id, ordinal: String(ordinal), version: String(ordinal * 10), runId, role: "assistant", kind: "text",
  textBody: { text }, ...extra,
}) as unknown as ConversationMessage;
const match = (messageId: string, ordinal = 0) => ({ messageId, ordinal });
const ids = (matches: readonly { messageId: string }[]) => matches.map((item) => item.messageId);

it("finds text the way it reads once rendered, as written, and with Unicode case folding", () => {
  assert.equal(textContains("先看**未读**回复", "未读回复"), true);
  assert.equal(textContains("Run `make verify` first", "MAKE VERIFY FIRST"), true);
  assert.equal(textContains("2 ** 8", "2 ** 8"), true);
  assert.equal(textContains("Greek ΟΣ token", "ος"), true);
  assert.equal(textContains("anything", ""), false);
});

it("adds only unindexed visible messages past the server watermark, excluding commentary", () => {
  const live = [
    message("old", 1, "r1", "marker", { version: "10" }),
    message("asked", 2, "r2", "marker", { role: "user", version: "20" }),
    message("commentary", 3, "r2", "marker", { version: "25", semantics: { userVisibleAssistantResponse: false } }),
    message("tool", 4, "r2", "marker", { kind: "tool_call", version: "30" }),
    message("thought", 5, "r2", "marker", { kind: "reasoning", version: "35" }),
    message("child", 6, "r2", "marker", { child: { agentSessionId: "s" }, version: "40" }),
    message("reply", 7, "r2", "a **mar**ker", { version: "50" }),
    message("other", 8, "r2", "nothing", { version: "60" }),
  ];
  const options = { query: "marker", indexedThroughVersion: 15 };
  assert.deepEqual(
    ids(withLiveMatches([match("older", 0)], live, options)),
    ["older", "asked", "reply"],
    "indexed messages left out by the server and commentary stay out",
  );
  assert.deepEqual(
    ids(withLiveMatches([match("older", 0), match("reply", 7)], live, options)),
    ["older", "asked", "reply"],
    "each message once, in ordinal order",
  );
});

it("includes unindexed Router published replies and excludes question cards and suppressed native text", () => {
  const live = [
    message("ref-reply", 10, "r2", "", {
      kind: "reference",
      version: "200",
      reference: { refKind: "router_reply", refId: "rep-1" },
    }),
    message("ref-question", 11, "r2", "", {
      kind: "reference",
      version: "201",
      reference: { refKind: "router_reply", refId: "rep-q" },
    }),
    message("native-closing", 12, "r2", "marker closing", { version: "202" }),
  ];
  const publishedReplies: PublishedReply[] = [
    { id: "rep-1", routerConversationId: "c", runId: "r2", kind: "reply", origin: "explicit_reply", text: "a **mar**ker reply", createdAt: "" },
    { id: "rep-q", routerConversationId: "c", runId: "r2", kind: "question", origin: "question", text: "marker question?", createdAt: "", question: { pending: true } },
  ];
  const merged = withLiveMatches([], live, {
    query: "marker",
    indexedThroughVersion: 100,
    publishedReplies,
    suppressedNativeReplyRunIds: ["r2"],
  });
  assert.deepEqual(merged, [{ messageId: "ref-reply", ordinal: 10 }]);
});

it("starts at the closest match at or above the reader by ordinal, then below", () => {
  const loaded = [message("m5", 5, "r"), message("m6", 6, "r"), message("m7", 7, "r"), message("m8", 8, "r")];
  const matches = [match("m2", 2), match("m6", 6), match("m8", 8)];
  assert.equal(closestMatch(matches, loaded, "m7")?.messageId, "m6");
  assert.equal(closestMatch(matches, loaded, "m6")?.messageId, "m6");
  assert.equal(closestMatch(matches, loaded, "m5")?.messageId, "m2", "an unloaded match is placed by its ordinal");
  assert.equal(closestMatch(matches.slice(2), loaded, "m5")?.messageId, "m8", "nothing above: the closest below");
  assert.equal(closestMatch(matches, loaded, undefined)?.messageId, "m8");
  assert.equal(closestMatch([], loaded, "m5"), undefined);
});

it("goes round at both ends", () => {
  const matches = [match("a", 1), match("b", 2), match("c", 3)];
  assert.equal(nextMatch(matches, "b", "older")?.messageId, "a");
  assert.equal(nextMatch(matches, "a", "older")?.messageId, "c");
  assert.equal(nextMatch(matches, "c", "newer")?.messageId, "a");
  assert.equal(nextMatch([], "a", "newer"), undefined);
});
