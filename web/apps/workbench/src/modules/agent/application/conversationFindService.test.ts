import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it, type TestContext } from "node:test";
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
const { ConversationFindService } = await import("./conversationFindService.ts");

interface Call { threadId: string; query: string; signal: AbortSignal; answer(value: object): void; fail(): void }

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls: Call[] = [];
  const live: object[] = [];
  const find = new ConversationFindService(
    { findInConversation: (threadId, query, signal) => new Promise((resolve, reject) => {
      calls.push({ threadId, query, signal, answer: resolve as never, fail: () => reject(new Error("offline")) });
    }) },
    () => ({ threadId: "t1", live: live as never }),
  );
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const reply = async (index: number, ids: string[], truncated = false, indexedThroughVersion = 10) => {
    calls[index]!.answer({
      matches: ids.map((messageId, i) => ({ messageId, ordinal: i + 1 })),
      truncated,
      indexedThroughVersion,
    });
    await settle();
  };
  return { find, calls, live, reply, settle, pause: () => t.mock.timers.tick(150) };
}
const ids = (find: InstanceType<typeof ConversationFindService>) => find.store.matches.map((match) => match.messageId);

it("asks once typing pauses, and only the last text counts", async (t) => {
  const { find, calls, reply, pause } = setup(t);
  find.type("de");
  find.type("dep");
  assert.equal(calls.length, 0);
  pause();
  assert.deepEqual(calls.map(({ threadId, query }) => [threadId, query]), [["t1", "dep"]]);
  find.type("deploy");
  assert.equal(calls[0]!.signal.aborted, true);
  pause();
  await reply(1, ["m1", "m2"], true);
  await reply(0, ["stale"]);
  assert.deepEqual(ids(find), ["m1", "m2"]);
  assert.equal(find.store.truncated, true);
  assert.equal(find.store.answers, 1);
  find.type("deploy ");
  pause();
  assert.equal(calls.length, 2, "a trailing space is the same text");
});

it("clamps queries by Unicode code points, not UTF-16 code units", async (t) => {
  const { find } = setup(t);
  const emoji = "🚀".repeat(130);
  find.type(emoji);
  assert.equal(Array.from(find.store.query).length, 128);
});

it("drops an answer on its way when it closes", async (t) => {
  const { find, calls, reply, pause } = setup(t);
  find.type("x");
  pause();
  find.close();
  assert.equal(calls[0]!.signal.aborted, true);
  await reply(0, ["m1"]);
  assert.deepEqual([find.store.answers, ids(find)], [0, []]);
});
