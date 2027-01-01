import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { StrictMode, createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ConversationMessage } from "../domain/models.ts";
import type { JumpBackPoint } from "../domain/jumpBackState.ts";

const toasts: string[] = [];
const reveals: Array<{ id: string; signal: AbortSignal; options: Record<string, unknown> }> = [];
let finishReveal: (() => void) | null = null;
let revealGate: Promise<void> | null = null;
const holdReveals = () => {
  revealGate = new Promise((resolve) => {
    finishReveal = resolve;
  });
};
Object.assign(globalThis, {
  __jumpTest: {
    toast: (text: string) => toasts.push(text),
    reveal: async (_thread: string, id: string, signal: AbortSignal, _locate: unknown, options: Record<string, unknown>) => {
      reveals.push({ id, signal, options });
      await revealGate;
      return signal.aborted ? null : document.querySelector(`[data-chat-message="${id}"]`);
    },
  },
});

const stubs: Record<string, string> = {
  "@dokod/ui-system/components/sonner": "export const toast = { error: (text) => __jumpTest.toast(text) };",
  "@dokod/ui-system/motion": "export const prefersReducedMotion = () => false;",
  "../../../i18n": "export const useDokodI18n = () => ({ t: (key) => key });",
  "../../../shared/errors": "export const errorMessage = (error, fallback) => fallback;",
  "../../../shared/chat/transcriptNavigation":
    "const navigation = { revealMessage: __jumpTest.reveal }; export const useAgentTranscriptNavigation = () => navigation;",
  "../../../shared/chat/useUnreadAssistantReplyShimmer": "export const readChatDockRect = () => null;",
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in stubs && context.parentURL?.endsWith("/useConversationJump.ts")) {
      return { url: `data:text/javascript,${encodeURIComponent(stubs[specifier]!)}`, shortCircuit: true };
    }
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

const { useConversationJump } = await import("./useConversationJump.ts");
type Input = Parameters<typeof useConversationJump>[0];

const message = (id: string) => ({ id, role: "assistant", kind: "text" }) as ConversationMessage;
const LIVE = ["m8", "m9"];

/** A conversation whose live page draws m8 and m9; every other page has to be loaded. */
function mountConversation(
  t: TestContext,
  options: {
    strict?: boolean;
    ensureTargetReady?: (targetId: string, signal: AbortSignal) => Promise<void>;
  } = {},
) {
  const { window } = new JSDOM("<div id='root'></div><div id='viewport'></div>", { pretendToBeVisual: true });
  const previous = { window: globalThis.window, document: globalThis.document, CSS: globalThis.CSS };
  Object.assign(globalThis, { window, document: window.document, CSS: { escape: (value: string) => value } });
  toasts.length = 0;
  reveals.length = 0;
  revealGate = null;
  const viewport = window.document.getElementById("viewport")!;
  const root = createRoot(window.document.getElementById("root")!);
  t.after(async () => {
    flushSync(() => root.unmount());
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    window.close();
    Object.assign(globalThis, previous);
  });

  const log: string[] = [];
  const attachmentReveals: Array<{ id: string; options: Record<string, unknown> | undefined }> = [];
  const attachments = new Set<string>();
  const points: JumpBackPoint[] = [];
  let drawnAt = "";
  let rowTop = 0;
  let shortRestores = 0;
  let unalignedRestores = false;
  const store: Record<string, unknown> & { messages: ConversationMessage[] } = {
    thread: { id: "thread" },
    messages: LIVE.map(message),
    historyFocus: undefined,
    locatingMessage: false,
    matchTerms: [],
    scrollTarget: undefined,
    revealedMessageId: undefined,
    commandError: "",
  };
  let respond: ((ids: string[] | null) => void) | null = null;
  let revision = 0;
  const show = (ids: string[], focus?: string) => {
    store.messages = ids.map(message);
    store.historyFocus = focus;
    render();
  };
  const service = {
    store,
    cancelLocate() {
      store.locatingMessage = false;
      render();
    },
    clearRevealedMessage() {
      store.revealedMessageId = undefined;
      render();
    },
    async loadMessageContext(id: string, terms: readonly string[] = [], intent?: AbortSignal) {
      log.push(`load ${id}`);
      store.locatingMessage = true;
      render();
      const ids = await new Promise<string[] | null>((resolve) => {
        respond = resolve;
      });
      if (intent?.aborted) return "superseded" as const;
      store.locatingMessage = false;
      if (!ids) {
        render();
        return "missing" as const;
      }
      store.matchTerms = [...terms];
      store.revealedMessageId = id;
      show(ids, id);
      return "located" as const;
    },
    async locateMessage(id: string, terms: readonly string[] = [], intent?: AbortSignal) {
      store.commandError = "";
      const outcome = await this.loadMessageContext(id, terms, intent);
      if (outcome === "missing") {
        store.commandError = "failed";
        render();
        return false;
      }
      return outcome === "located";
    },
    async returnToLatest() {
      log.push("return to latest");
      store.revealedMessageId = undefined;
      show(LIVE);
      return true;
    },
    returnToConversation() {
      log.push("return to conversation");
      store.revealedMessageId = undefined;
      show(LIVE);
    },
  };
  const capturedLocates: Array<{ readonly id?: string; readonly locate?: unknown }> = [];
  const jumpBack = {
    available: false,
    capture: (id?: string, locate?: unknown) => {
      capturedLocates.push({ id, locate });
      log.push(`note place before ${id ?? "a page"}`);
    },
    land: () => log.push("landed"),
    discard: () => log.push("forget place"),
    peek: () => points.at(-1) ?? null,
    consume: (point: JumpBackPoint) => {
      points.splice(points.indexOf(point), 1);
    },
    clear: () => {},
  };
  const transcriptRef = { current: null as never };
  let handle!: ReturnType<typeof useConversationJump>;
  let visible = true;
  const drawn = () => store.messages.map((item) => item.id);

  function Conversation() {
    viewport.innerHTML = drawn().map((id) => `<div data-chat-message="${id}"></div>`).join("");
    for (const row of viewport.children) row.getBoundingClientRect = () => new window.DOMRect(0, rowTop, 0, 0);
    Object.assign(transcriptRef, {
      current: {
        loadedMessages: store.messages,
        hasMessage: (id: string) => drawn().includes(id),
        expand: () => false,
        hydrate: async () => false,
      },
    });
    handle = useConversationJump({
      service: service as unknown as Input["service"],
      visible,
      state: {
        threadId: "thread",
        ready: true,
        locating: store.locatingMessage as boolean,
        historyFocus: store.historyFocus as string | undefined,
        matchTerms: store.matchTerms as readonly string[],
        scrollTarget: store.scrollTarget as Input["state"]["scrollTarget"],
      },
      jumpBack,
      transcriptRef,
      attachmentsRef: {
        current: {
          has: (id) => attachments.has(id),
          reveal: async (id, signal, _locate, revealOptions) => {
            log.push(`reveal ${id}`);
            attachmentReveals.push({ id, options: revealOptions as Record<string, unknown> | undefined });
            return signal.aborted ? null : viewport;
          },
        },
      },
      scrollRestoreRef: {
        current: {
          restorePosition: ({ anchorMessageId, anchorOffset }: { anchorMessageId: string; anchorOffset: number }) => {
            const hasAnchorInRows = drawn().includes(anchorMessageId);
            if (hasAnchorInRows && !unalignedRestores) {
              drawnAt = anchorMessageId;
              rowTop = shortRestores > 0 ? anchorOffset + 100 : anchorOffset;
              shortRestores -= 1;
            }
            return {
              hasAnchorInRows,
              anchorAligned: hasAnchorInRows && !unalignedRestores,
              needsRenderPass: hasAnchorInRows && unalignedRestores,
            };
          },
          snapToLiveTail: () => {
            attachments.add("ask");
            return true;
          },
        } as unknown as Input["scrollRestoreRef"]["current"],
      },
      viewportRef: { current: viewport },
      detach: () => {},
      syncProgrammaticScroll: () => {},
      onDepart: () => {},
      ...(options.ensureTargetReady ? { ensureTargetReady: options.ensureTargetReady } : {}),
    });
    return null;
  }
  function render() {
    const conversation = createElement(Conversation, { key: "conversation" });
    flushSync(() => root.render(options.strict ? createElement(StrictMode, null, conversation) : conversation));
  }
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 60));
  return {
    log,
    attachmentReveals,
    capturedLocates,
    points,
    attachments,
    store,
    service,
    render,
    settle,
    get jump() {
      return handle;
    },
    restoredAt: () => drawnAt,
    restoredTop: () => rowTop,
    /** The rows below the place are drawn late, so the first restores stop short of it. */
    stopShort(times: number) {
      shortRestores = times;
    },
    /** Simulates `hasAnchorInRows: true` before the row has actually mounted/aligned. */
    setUnalignedRestores(next: boolean) {
      unalignedRestores = next;
    },
    respond: async (ids: string[] | null) => {
      respond!(ids);
      await settle();
    },
    ask(id: string) {
      store.scrollTarget = { messageId: id, revision: ++revision };
      render();
    },
    setVisible(next: boolean) {
      visible = next;
      render();
    },
    revealed: () => reveals.filter((reveal) => !reveal.signal.aborted).map((reveal) => reveal.id),
  };
}

it("glides to a target on the page and notes where the reader was", async (t) => {
  const view = mountConversation(t);
  view.render();
  let landed = 0;
  view.jump.to({ targetId: "m8", onLanded: () => (landed += 1) });
  await view.settle();
  assert.deepEqual(view.revealed(), ["m8"]);
  assert.equal(reveals[0]!.options.behavior, "smooth");
  assert.deepEqual(view.log, ["note place before m8", "landed"]);
  assert.equal(landed, 1);
  assert.deepEqual(toasts, []);
});

it("loads the page around an earlier target and lands there once", async (t) => {
  const view = mountConversation(t);
  view.render();
  view.jump.to({ targetId: "m2" });
  await view.settle();
  await view.respond(["m1", "m2", "m3"]);
  assert.deepEqual(view.revealed(), ["m2"]);
  assert.equal(reveals[0]!.options.behavior, "instant");
  assert.deepEqual(view.log, ["note place before m2", "load m2", "landed"]);
});

it("says so when the target cannot be found, and leaves no way back", async (t) => {
  const view = mountConversation(t);
  view.render();
  view.jump.to({ targetId: "m2" });
  await view.settle();
  await view.respond(null);
  assert.deepEqual(toasts, ["agent.conversation.locateMessageFailed"]);
  assert.equal(view.log.at(-1), "forget place");

  view.jump.to({ targetId: "guest-conversation:gone" });
  await view.settle();
  assert.equal(toasts.length, 2, "a drawn-only attachment has no page to load");
  assert.equal(view.log.filter((line) => line.startsWith("load")).length, 1);
});

it("loads off-page channel-reply targets and awaits ensureTargetReady before landing", async (t) => {
  let resolveReplies: (() => void) | null = null;
  let readyCalls = 0;
  const view = mountConversation(t, {
    ensureTargetReady: async (targetId, signal) => {
      readyCalls += 1;
      assert.equal(targetId, "channel-reply:r1");
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(new Error("aborted"));
        signal.addEventListener("abort", onAbort, { once: true });
        resolveReplies = () => {
          signal.removeEventListener("abort", onAbort);
          view.attachments.add("channel-reply:r1");
          resolve();
        };
      });
    },
  });
  view.render();
  view.jump.to({ targetId: "channel-reply:r1" });
  await view.settle();
  assert.deepEqual(view.log, ["note place before channel-reply:r1", "load channel-reply:r1"]);
  await view.respond(["ref-r1"]);
  assert.equal(readyCalls, 1, "waits for router replies before polling DOM");
  assert.deepEqual(toasts, []);
  resolveReplies!();
  await view.settle();
  assert.deepEqual(view.attachmentReveals, [{ id: "channel-reply:r1", options: { behavior: "instant" } }]);
  assert.deepEqual(toasts, []);
});

it("lets the newest jump win over one still loading", async (t) => {
  const view = mountConversation(t);
  view.render();
  view.jump.to({ targetId: "m2" });
  await view.settle();
  view.jump.to({ targetId: "m9" });
  await view.respond(["m1", "m2", "m3"]);
  assert.deepEqual(view.revealed(), ["m9"]);
  assert.equal(view.store.historyFocus, undefined);
  assert.deepEqual(toasts, []);
});

it("ends a jump on cancel and when the conversation leaves the screen", async (t) => {
  const view = mountConversation(t);
  view.render();
  for (const stop of [() => view.jump.cancel(), () => view.setVisible(false)]) {
    let landed = 0;
    holdReveals();
    view.jump.to({ targetId: "m8", onLanded: () => (landed += 1) });
    await view.settle();
    stop();
    finishReveal!();
    await view.settle();
    assert.equal(landed, 0);
    assert.equal(reveals.at(-1)!.signal.aborted, true);
  }
  assert.deepEqual(toasts, []);
});

it("does not report a target the reader scrolled away from on the way", async (t) => {
  const view = mountConversation(t);
  view.render();
  holdReveals();
  view.jump.to({ targetId: "m8" });
  await view.settle();
  const viewport = document.getElementById("viewport")!;
  viewport.dispatchEvent(new window.Event("wheel"));
  viewport.innerHTML = "";
  finishReveal!();
  await view.settle();
  assert.deepEqual(toasts, []);
});

it("leaves an earlier page before going to an unread reply", async (t) => {
  const view = mountConversation(t);
  view.store.messages = [message("m1"), message("m2")];
  view.store.historyFocus = "m2";
  view.render();
  await view.settle();
  reveals.length = 0;
  view.jump.to({ targetId: "m9", offPage: "live-then-load", oneWay: true });
  await view.settle();
  assert.deepEqual(view.revealed(), ["m9"]);
  assert.equal(view.log.includes("load m9"), false);
});

it("brings the live end on screen for an open question", async (t) => {
  const view = mountConversation(t);
  view.render();
  view.jump.to({ targetId: "ask", offPage: "live" });
  await view.settle();
  assert.equal(view.log.includes("reveal ask"), true);
});

it("lands once where the thread service was asked to go, also when mounted twice", async (t) => {
  for (const strict of [false, true]) {
    await t.test(strict ? "strict mode" : "normal", async (t) => {
      const view = mountConversation(t, { strict });
      view.ask("m8");
      await view.settle();
      assert.deepEqual(view.revealed(), ["m8"]);
      view.store.matchTerms = ["other"];
      view.render();
      await view.settle();
      assert.deepEqual(view.revealed(), ["m8"], "an unrelated change does not replay it");
      view.ask("m9");
      await view.settle();
      assert.deepEqual(view.revealed(), ["m8", "m9"]);
    });
  }
});

it("lands on a page another part of the app asked for, noting the place before the swap", async (t) => {
  const view = mountConversation(t);
  view.render();
  void view.service.locateMessage("m2", ["term"]);
  await view.settle();
  assert.deepEqual(view.log, ["load m2", "note place before a page"]);
  await view.respond(["m1", "m2"]);
  assert.deepEqual(view.revealed(), ["m2"]);
  assert.equal(view.log.at(-1), "landed");
});

it("does not replay a page when a later load from it fails", async (t) => {
  const view = mountConversation(t);
  view.store.messages = [message("m1"), message("m2")];
  view.store.historyFocus = "m2";
  view.render();
  await view.settle();
  view.jump.to({ targetId: "m5" });
  await view.settle();
  await view.respond(null);
  assert.deepEqual(view.revealed(), ["m2"]);
  assert.equal(toasts.length, 1);
});

it("returns to the noted place, through the live conversation or its own page", async (t) => {
  const view = mountConversation(t);
  const from = (messageId: string, historyFocus?: string): JumpBackPoint => ({
    messageId,
    offset: 10,
    expanded: false,
    ...(historyFocus ? { historyFocus } : {}),
  });
  view.store.messages = [message("m1"), message("m2")];
  view.store.historyFocus = "m2";
  view.render();
  await view.settle();

  view.points.push(from("m4", "m5"), from("m9"));
  view.jump.back();
  await view.settle();
  assert.equal(view.restoredAt(), "m9");
  assert.equal(view.points.length, 1);

  view.jump.back();
  await view.settle();
  await view.respond(null);
  assert.equal(view.points.length, 1, "kept, so the reader can try again");
  assert.equal(toasts.length, 1);

  view.jump.back();
  await view.settle();
  await view.respond(["m4", "m5"]);
  assert.equal(view.restoredAt(), "m4");
  assert.equal(view.points.length, 0);
});

it("keeps restoring the noted place until the rows below it are drawn", async (t) => {
  const view = mountConversation(t);
  view.render();
  view.points.push({ messageId: "m8", offset: 10, expanded: false });
  view.stopShort(2);
  view.jump.back();
  await new Promise<void>((resolve) => setTimeout(resolve, 200));
  assert.equal(view.restoredTop(), 10);
});

it("cancels an in-flight off-page load when the reader scrolls the view", async (t) => {
  const view = mountConversation(t);
  view.render();
  view.jump.to({ targetId: "m2" });
  await view.settle();
  view.jump.onUserScroll();
  await view.respond(["m1", "m2", "m3"]);
  assert.deepEqual(view.revealed(), []);
  assert.equal(view.store.historyFocus, undefined);
  assert.equal(view.log.at(-1), "forget place");
  assert.deepEqual(toasts, []);
});

it("replays an external arrival interrupted by hiding or received while hidden, but not after landing", async (t) => {
  const view = mountConversation(t);
  view.render();
  holdReveals();
  view.ask("m8");
  await view.settle();
  view.setVisible(false);
  finishReveal!();
  await view.settle();
  assert.deepEqual(view.revealed(), []);

  revealGate = null;
  view.setVisible(true);
  await view.settle();
  assert.deepEqual(view.revealed(), ["m8"]);

  // Once landed, hiding and showing again must not replay the settled arrival.
  view.setVisible(false);
  view.setVisible(true);
  await view.settle();
  assert.deepEqual(view.revealed(), ["m8"]);

  // An arrival received while hidden waits until the pane is shown.
  view.setVisible(false);
  view.ask("m9");
  view.render();
  await view.settle();
  assert.deepEqual(view.revealed(), ["m8"]);
  assert.equal(view.jump.isArrivalPending, true);
  view.setVisible(true);
  await view.settle();
  assert.deepEqual(view.revealed(), ["m8", "m9"]);
  view.render();
  assert.equal(view.jump.isArrivalPending, false);
});

it("yields and notes the departure when an external locate starts during post-load reveal", async (t) => {
  const view = mountConversation(t);
  view.render();
  holdReveals();
  view.jump.to({ targetId: "m2" });
  await view.settle();
  await view.respond(["m1", "m2", "m3"]);
  // Internal jump is now inside revealMessage for m2; an external locate for m5 starts.
  void view.service.locateMessage("m5", ["term"]);
  await view.settle();
  finishReveal!();
  revealGate = null;
  await view.respond(["m4", "m5"]);
  assert.equal(view.log.includes("note place before a page"), true);
  assert.deepEqual(view.revealed(), ["m5"]);
});

it("keeps the return point for retry when interrupted before the anchor aligns", async (t) => {
  const view = mountConversation(t);
  view.render();
  view.setUnalignedRestores(true);
  view.points.push({ messageId: "m8", offset: 10, expanded: false });
  view.jump.back();
  await new Promise<void>((resolve) => setTimeout(resolve, 20));
  view.jump.onUserScroll();
  await view.settle();
  assert.equal(view.points.length, 1, "not consumed before alignment");

  view.setUnalignedRestores(false);
  view.jump.back();
  await view.settle();
  assert.equal(view.points.length, 0);
});

it("forwards instant behavior to attachment reveal after an off-page jump", async (t) => {
  const view = mountConversation(t);
  view.render();
  const locate = (row: HTMLElement) => row;
  view.jump.to({ targetId: "ask", offPage: "live", locate });
  await view.settle();
  assert.deepEqual(view.attachmentReveals, [{ id: "ask", options: { behavior: "instant" } }]);
  assert.deepEqual(view.capturedLocates, [{ id: "ask", locate }]);
});

it("reports missing jumps once without writing commandError and surfaces missing external arrivals", async (t) => {
  const view = mountConversation(t);
  view.render();
  view.jump.to({ targetId: "m-missing" });
  await view.settle();
  await view.respond(null);
  assert.deepEqual(toasts, ["agent.conversation.locateMessageFailed"]);
  assert.equal(view.store.commandError, "", "jump engine uses loadMessageContext so ThreadComposer does not double-toast");

  toasts.length = 0;
  view.ask("m-undrawn");
  await new Promise<void>((resolve) => setTimeout(resolve, 450));
  assert.deepEqual(toasts, ["agent.conversation.locateMessageFailed"]);
});

it("clears revealedMessageId on back unless returning to the revealed message itself", async (t) => {
  const view = mountConversation(t);
  view.store.revealedMessageId = "m8";
  view.render();

  view.points.push({ messageId: "m8", offset: 10, expanded: false });
  view.jump.back();
  await view.settle();
  assert.equal(view.store.revealedMessageId, "m8", "keeps revealedMessageId when returning to it");

  view.points.push({ messageId: "m9", offset: 10, expanded: false });
  view.jump.back();
  await view.settle();
  assert.equal(view.store.revealedMessageId, undefined, "clears revealedMessageId when returning elsewhere");
});
