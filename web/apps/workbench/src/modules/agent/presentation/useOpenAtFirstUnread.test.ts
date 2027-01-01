import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { DokodTranscriptMessage } from "../../../shared/chat/conversation.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "./failure" && context.parentURL?.endsWith("/conversation.ts")) {
      return { url: "data:text/javascript,export function runFailureMessage() {}", shortCircuit: true };
    }
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { useOpenAtFirstUnread } = await import("./useOpenAtFirstUnread.ts");
const { setLocalReadCacheAccount } = await import("../../../shared/localReadCache.ts");
const { threadReadHighWaterStore } = await import("../../../shared/chat/threadReadPosition.ts");

const reply = (ordinal: number, runId?: string) =>
  ({ id: `r${ordinal}`, role: "assistant", kind: "text", ordinal, runId, displayText: `Reply ${ordinal}` }) as DokodTranscriptMessage;

type Input = Parameters<typeof useOpenAtFirstUnread>[0];

/** A conversation read through reply 1. */
function mountConversation(t: TestContext) {
  const { window } = new JSDOM("<div id='root'></div>");
  const document = window.document;
  const previous = { window: globalThis.window, document: globalThis.document };
  Object.assign(globalThis, { window, document });
  let hidden = false;
  Object.defineProperty(document, "hidden", { get: () => hidden });
  setLocalReadCacheAccount("account");
  threadReadHighWaterStore.resetMemory();
  threadReadHighWaterStore.seedIfMissing("thread", 1);

  const root = createRoot(document.getElementById("root")!);
  t.after(async () => {
    flushSync(() => root.unmount());
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    window.close();
    setLocalReadCacheAccount("");
    Object.assign(globalThis, previous);
  });

  const opened: Array<[string, boolean]> = [];
  const calls = { older: 0 };
  let handle!: ReturnType<typeof useOpenAtFirstUnread>;
  let input: Input = {
    threadId: "thread",
    visible: true,
    ready: true,
    caughtUp: true,
    locating: false,
    historyFocused: false,
    messages: [reply(1)],
    hasMoreOlder: false,
    loadingOlder: false,
    loadOlder: async () => {
      calls.older += 1;
      await Promise.resolve();
    },
    isAtBottom: () => true,
    onOpen: (messageId, move) => opened.push([messageId, move]),
  };
  function Conversation(props: Input) {
    handle = useOpenAtFirstUnread(props);
    return null;
  }
  const render = (next: Partial<Input> = {}) => {
    input = { ...input, ...next };
    flushSync(() => root.render(createElement(Conversation, input)));
  };
  return {
    opened,
    calls,
    render,
    keepPlace: () => handle.keepPlace(),
    cancel: () => handle.cancel(),
    settle: async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      flushSync(() => {});
    },
    hide(next: boolean) {
      hidden = next;
      flushSync(() => document.dispatchEvent(new window.Event("visibilitychange")));
    },
  };
}

it("opens at the first unread reply, once, even before catch-up when already loaded", (t) => {
  const view = mountConversation(t);
  view.render({ caughtUp: false, messages: [reply(1), reply(2), reply(3)] });
  view.render({ caughtUp: true, messages: [reply(1), reply(2), reply(3), reply(4)] });
  assert.deepEqual(view.opened, [["r2", true]]);
});

it("does not move for replies that arrive after it opened with nothing unread", (t) => {
  const view = mountConversation(t);
  view.render();
  view.render({ messages: [reply(1), reply(2)] });
  assert.deepEqual(view.opened, []);
});

it("waits for the transcript to catch up before deciding that nothing is unread", (t) => {
  const view = mountConversation(t);
  view.render({ caughtUp: false });
  view.render({ caughtUp: true, messages: [reply(1), reply(2)] });
  assert.deepEqual(view.opened, [["r2", true]]);
});

it("reads older messages first when the first unread reply is not loaded yet", async (t) => {
  const view = mountConversation(t);
  view.render({
    messages: [reply(9)],
    hasMoreOlder: true,
    loadOlder: async () => {
      view.calls.older += 1;
      await Promise.resolve();
      view.render({ messages: [reply(1), reply(2), reply(9)] });
    },
  });
  assert.deepEqual(view.opened, []);
  await view.settle();
  assert.equal(view.calls.older, 1);
  assert.deepEqual(view.opened, [["r2", true]]);
});

it("reads older messages when the projected page is empty but raw history has earlier unreads", async (t) => {
  const view = mountConversation(t);
  view.render({
    messages: [],
    rawMessages: [reply(9)],
    hasMoreOlder: true,
    loadOlder: async () => {
      view.calls.older += 1;
      await Promise.resolve();
      view.render({
        messages: [reply(2)],
        rawMessages: [reply(1), reply(2), reply(9)],
        hasMoreOlder: false,
      });
    },
  });
  await view.settle();
  assert.equal(view.calls.older, 1);
  assert.deepEqual(view.opened, [["r2", true]]);
});

it("settles for the earliest loaded unread reply after two reads", async (t) => {
  const view = mountConversation(t);
  view.render({ messages: [reply(9)], hasMoreOlder: true });
  await view.settle();
  await view.settle();
  assert.equal(view.calls.older, 2);
  assert.deepEqual(view.opened, [["r9", true]]);
});

it("stops retrying older reads immediately when loadOlder reports failure", async (t) => {
  const view = mountConversation(t);
  view.render({
    messages: [reply(9)],
    hasMoreOlder: true,
    loadOlder: async () => {
      view.calls.older += 1;
      await Promise.resolve();
      return false;
    },
  });
  await view.settle();
  assert.equal(view.calls.older, 1);
  assert.deepEqual(view.opened, [["r9", true]]);
});

it("marks the reply without moving once the reader has scrolled", (t) => {
  const view = mountConversation(t);
  view.render({ caughtUp: false });
  view.keepPlace();
  view.render({ caughtUp: true, messages: [reply(1), reply(2)] });
  assert.deepEqual(view.opened, [["r2", false]]);
});

it("marks the reply without moving when the reader asked for a message", (t) => {
  const view = mountConversation(t);
  view.render({ locating: true, messages: [reply(1), reply(2)] });
  assert.deepEqual(view.opened, [["r2", false]]);
});

it("forgets the opening when a message is sent", (t) => {
  const view = mountConversation(t);
  view.render({ caughtUp: false });
  view.cancel();
  view.render({ caughtUp: true, messages: [reply(1), reply(2)] });
  assert.deepEqual(view.opened, []);
});

it("opens again when the conversation comes back on screen", (t) => {
  const view = mountConversation(t);
  view.render();
  view.render({ visible: false });
  view.render({ messages: [reply(1), reply(2)] });
  view.render({ visible: true });
  assert.deepEqual(view.opened, [["r2", true]]);
});

it("captures bottom state when hiding so arrivals while hidden still open at first unread on return", (t) => {
  const view = mountConversation(t);
  let atBottom = true;
  view.render({ isAtBottom: () => atBottom });
  view.hide(true);
  // New replies arrived while hidden and grew the transcript past the bottom.
  atBottom = false;
  view.render({ messages: [reply(1), reply(2)] });
  view.hide(false);
  assert.deepEqual(view.opened, [["r2", true]]);
});

it("keeps the reading position on return to the browser tab when away from bottom before hiding", (t) => {
  const view = mountConversation(t);
  let atBottom = false;
  view.render({ isAtBottom: () => atBottom });
  view.hide(true);
  atBottom = true;
  view.render({ messages: [reply(1), reply(2)] });
  view.hide(false);
  assert.deepEqual(view.opened, [["r2", false]]);
});

it("pauses opening commits while the tab is hidden and finishes once the tab returns", async (t) => {
  const view = mountConversation(t);
  let finishOlder!: () => void;
  view.render({
    messages: [reply(9)],
    hasMoreOlder: true,
    loadOlder: () => {
      view.calls.older += 1;
      return new Promise<void>((resolve) => {
        finishOlder = () => {
          view.render({ messages: [reply(1), reply(2), reply(9)], hasMoreOlder: false });
          resolve();
        };
      });
    },
  });
  view.hide(true);
  finishOlder();
  await view.settle();
  assert.deepEqual(view.opened, []);
  view.hide(false);
  assert.deepEqual(view.opened, [["r2", true]]);
});
