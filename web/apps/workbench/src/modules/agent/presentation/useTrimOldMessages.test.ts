import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ThreadService, TrimGuard } from "../contract.ts";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n")) {
      return { url: "data:text/javascript,export function t(key){return key;}", shortCircuit: true };
    }
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { useTrimOldMessages } = await import("./useTrimOldMessages.ts");

const message = (ordinal: number) => ({ id: `m${ordinal}`, ordinal, runId: `run${ordinal}`, role: "assistant", kind: "text" });

function mount(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { window } = new JSDOM(
    "<div id='root'></div><div id='pane'><div id='viewport'><div><p data-index='3' data-chat-message='m4'>Early</p><p data-index='4'>Work</p><p data-index='5' data-chat-message='m6'><i data-chat-attachment='channel-reply:r'>Reply</i>Late</p></div></div></div><p id='elsewhere'>x</p>",
    { pretendToBeVisual: true },
  );
  const previous = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement };
  Object.assign(globalThis, {
    window, document: window.document, HTMLElement: window.HTMLElement,
  });
  window.setTimeout = ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms)) as never;
  window.clearTimeout = ((id: never) => globalThis.clearTimeout(id)) as never;
  const viewport = window.document.getElementById("viewport")!;
  const row = viewport.querySelector<HTMLElement>("[data-chat-message='m6']")!;
  const reply = row.querySelector<HTMLElement>("[data-chat-attachment]")!;
  let rowTop = -2_000;
  let replyBottom = -100;
  Object.defineProperty(viewport, "clientHeight", { value: 600 });
  viewport.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  row.getBoundingClientRect = () => ({ top: rowTop }) as DOMRect;
  reply.getBoundingClientRect = () => ({ bottom: replyBottom }) as DOMRect;

  const messages = Array.from({ length: 10 }, (_, index) => message(index + 1));
  const live = {
    mode: "following", isAtLiveBottom: true, isChasing: false, isSmoothJumping: false, isTopAnchored: false,
    isUserInteracting: false, hasLaterRows: false, scrolledPastScreen: false,
  };
  const input = {
    visible: true, settled: true, drawnMessages: messages as readonly ReturnType<typeof message>[],
    renderedMessages: messages, attachments: [] as { id: string; anchorRunId: string | null; anchorOrdinal?: number }[],
    channelReplies: [] as { runId: string }[],
    workDispatches: [] as { sourceRunId: string; lastRun?: { sourceRunId?: string } }[],
    unseenChoices: [] as { id: string; index: number; slot: -1 | 0 | 1 }[],
  };
  let guard: TrimGuard | null = null;
  let trims = 0;
  const service = {
    store: {
      messages: [...messages],
      runs: [...messages.map(({ runId, ordinal }) => ({ run: { id: runId, order: String(ordinal) } })),
        { run: { id: "stopped-early", order: "4" } }, { run: { id: "stopped", order: "11" } }],
    },
    trimDue: true,
    guardTrim: (next: TrimGuard) => {
      guard = next;
      return () => { guard = null; };
    },
    trimOldMessages: async () => { trims += 1; },
  };
  const root = createRoot(window.document.getElementById("root")!);
  function View() {
    useTrimOldMessages({
      ...input, service: service as unknown as ThreadService, viewportRef: { current: viewport },
      getLiveScrollState: () => live,
    } as unknown as Parameters<typeof useTrimOldMessages>[0]);
    return null;
  }
  const render = () => flushSync(() => root.render(createElement(View)));
  render();
  t.after(async () => {
    flushSync(() => root.unmount());
    assert.equal(guard, null, "a closed view has no say");
    t.mock.timers.reset();
    await new Promise((resolve) => setTimeout(resolve, 10));
    Object.assign(globalThis, previous);
  });
  return {
    window, viewport, row, input, live, service, render,
    tick: (ms: number) => t.mock.timers.tick(ms),
    guard: {
      isIdle: () => guard!() !== null,
      mayDropBefore: (first: never) => guard!()!(first),
    },
    get trims() { return trims; },
    placeRow: (top: number) => { rowTop = top; },
    placeReply: (bottom: number) => { replyBottom = bottom; },
  };
}

it("trims only after the conversation stayed untouched, and only when enough arrived", (t) => {
  const view = mount(t);
  view.tick(1_000);
  view.input.drawnMessages = [...view.input.drawnMessages];
  view.render();
  view.tick(1_000);
  assert.equal(view.trims, 0, "a new message starts the wait again");
  view.tick(300);
  assert.equal(view.trims, 1);
  view.service.trimDue = false;
  view.input.drawnMessages = [...view.input.drawnMessages];
  view.render();
  view.tick(5_000);
  assert.equal(view.trims, 1);
});

it("does not trim while unsettled or hidden", (t) => {
  const view = mount(t);
  view.input.settled = false;
  view.render();
  view.tick(5_000);
  assert.equal(view.guard.isIdle(), false);
  view.input.settled = true;
  view.input.visible = false;
  view.render();
  view.tick(5_000);
  assert.equal(view.guard.isIdle(), false);
  assert.equal(view.trims, 0);
});

it("is busy while the reader is away from the end, scrolling, or selecting text", (t) => {
  const view = mount(t);
  assert.equal(view.guard.isIdle(), true);
  view.live.isAtLiveBottom = false;
  assert.equal(view.guard.isIdle(), false);
  view.live.isAtLiveBottom = true;
  for (const key of ["isChasing", "isSmoothJumping", "isTopAnchored", "isUserInteracting", "hasLaterRows", "scrolledPastScreen"] as const) {
    view.live[key] = true;
    assert.equal(view.guard.isIdle(), false, key);
    view.live[key] = false;
  }
  const selection = view.window.getSelection()!;
  selection.selectAllChildren(view.row);
  assert.equal(view.guard.isIdle(), false);
  selection.selectAllChildren(view.window.document.getElementById("elsewhere")!);
  assert.equal(view.guard.isIdle(), true, "a selection elsewhere does not matter");
  selection.selectAllChildren(view.window.document.body);
  assert.equal(view.guard.isIdle(), false, "selecting the whole page covers the messages");
  selection.removeAllRanges();
  view.viewport.parentElement!.setAttribute("inert", "");
  assert.equal(view.guard.isIdle(), false);
});

it("is busy until the latest messages are drawn", (t) => {
  const view = mount(t);
  view.service.store.messages = [...view.service.store.messages, message(11)];
  assert.equal(view.guard.isIdle(), false);
});

it("keeps suggested next steps nobody has seen", (t) => {
  const view = mount(t);
  const cut = message(5) as never;
  assert.equal(view.guard.mayDropBefore(cut), true);
  for (const [entry, may] of [
    [{ id: "a", index: 3, slot: 0 }, false],
    [{ id: "a", index: 4, slot: -1 }, false],
    [{ id: "a", index: 4, slot: 0 }, true],
    [{ id: "a", index: 8, slot: 0 }, true],
  ] as const) {
    view.input.unseenChoices = [entry];
    view.render();
    assert.equal(view.guard.mayDropBefore(cut), may, JSON.stringify(entry));
  }
});

it("keeps rows on screen or just above it", (t) => {
  const view = mount(t);
  const cut = message(5) as never;
  view.placeRow(-599);
  assert.equal(view.guard.mayDropBefore(cut), false);
  view.placeRow(-600);
  assert.equal(view.guard.mayDropBefore(cut), true);
  assert.equal(view.guard.mayDropBefore(message(99) as never), false);
  assert.equal(view.guard.mayDropBefore(message(7) as never), false, "nothing kept is drawn");
  view.placeRow(100);
  assert.equal(view.guard.mayDropBefore(message(2) as never), true, "rows not drawn take no space");
});

it("keeps an early reply or card on screen that shares a row with a message that stays", (t) => {
  const view = mount(t);
  const cut = message(5) as never;
  for (const [anchor, may] of [
    [{ anchorRunId: null, anchorOrdinal: 4 }, false],
    [{ anchorRunId: "run4" }, false],
    [{ anchorRunId: "run5", anchorOrdinal: 5 }, true],
    [{ anchorRunId: null }, true],
  ] as const) {
    view.input.attachments = [{ id: "channel-reply:r", ...anchor }];
    view.render();
    view.placeReply(-100);
    assert.equal(view.guard.mayDropBefore(cut), may, JSON.stringify(anchor));
    view.placeReply(-600);
    assert.equal(view.guard.mayDropBefore(cut), true, "far above the reader");
  }
});

it("keeps everything while the first row is close, whatever is drawn in it", (t) => {
  const view = mount(t);
  view.viewport.querySelector("[data-index='3']")!.remove();
  view.viewport.querySelector("[data-index='4']")!.remove();
  view.placeRow(-599);
  assert.equal(view.guard.mayDropBefore(message(5) as never), true, "earlier rows are not drawn");
  view.row.dataset.index = "0";
  assert.equal(view.guard.mayDropBefore(message(5) as never), false);
  view.placeRow(-600);
  assert.equal(view.guard.mayDropBefore(message(5) as never), true);
});

it("goes by where the message is, not its row, when entries above it make the row tall", (t) => {
  const view = mount(t);
  const row = view.window.document.createElement("div");
  row.dataset.index = "0";
  row.getBoundingClientRect = () => ({ top: -2_000 }) as DOMRect;
  delete view.row.dataset.index;
  view.viewport.replaceChildren(row);
  row.append(view.window.document.createElement("button"), view.row);
  view.placeRow(100);
  assert.equal(view.guard.mayDropBefore(message(5) as never), false);
  view.placeRow(-600);
  assert.equal(view.guard.mayDropBefore(message(5) as never), true);
});

it("counts a reply published to a channel as the round's reply", (t) => {
  const view = mount(t);
  view.input.workDispatches = [{ sourceRunId: "run4", lastRun: { sourceRunId: "stopped" } }];
  view.input.channelReplies = [{ runId: "stopped" }];
  view.render();
  assert.equal(view.guard.mayDropBefore(message(5) as never), true);
});

it("waits when a task's entry would move to a round without a reply", (t) => {
  const view = mount(t);
  const cut = message(5) as never;
  for (const [sourceRunId, last, may] of [
    ["run4", "stopped", false],
    ["run4", "run8", true],
    ["run4", "run3", true],
    ["run6", "stopped", true],
    ["run4", "stopped-early", true],
    ["run4", "in-another-conversation", true],
    ["run4", undefined, true],
  ] as const) {
    view.input.workDispatches = [{ sourceRunId, lastRun: { sourceRunId: last } }];
    view.render();
    assert.equal(view.guard.mayDropBefore(cut), may, `${sourceRunId} -> ${last}`);
  }
});
