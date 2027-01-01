import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { it, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { createElement, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { ConversationMessage } from "../domain/models.ts";
import type { JumpRequest } from "./useConversationJump.ts";

const stubs: Record<string, string> = {
  "../../../shared/useShortcuts":
    "const s = { action: (e) => e.key === 'f' && e.metaKey ? 'findInConversation' : undefined }; export const useShortcuts = () => s;",
  "../../../i18n": "export const t = (key) => key; export const useDokodI18n = () => ({ t }); export const formatLocaleDateTime = () => '';",
  "../i18n": "export const t = (key) => key;",
  "@dokod/ui-system/components/sonner": "export const toast = {};",
  // The bar needs JSX, so the test draws the find itself once its code has "loaded".
  "./conversationFindLazy": "export const preloadConversationFindBar = async () => {};",
  "../../../shared/chat/useUnreadAssistantReplyShimmer": "export const readChatDockRect = () => null;",
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in stubs) return { url: `data:text/javascript,${encodeURIComponent(stubs[specifier]!)}`, shortCircuit: true };
    if (specifier === "./failure") return { url: "data:text/javascript,export function runFailureMessage() {}", shortCircuit: true };
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const url = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { useConversationFind } = await import("./useConversationFind.ts");
const { useConversationFindShortcut } = await import("./useConversationFindShortcut.ts");
const { ConversationFindService } = await import("../application/conversationFindService.ts");

const loaded = ["m8", "m9"].map((id, i) => ({
  id, ordinal: String(i + 8), version: String(i + 8), runId: id, role: "assistant", kind: "text", textBody: { text: "" },
})) as unknown as ConversationMessage[];

/** A conversation that draws m8 and m9; older matches are on other pages. */
function mount(t: TestContext, options: {
  matches: string[];
  endOnScreen?: boolean;
  deferLand?: boolean;
  deferSearch?: boolean;
}) {
  const { window } = new JSDOM(`
    <div id="root"></div>
    <div class="chat-pane"><textarea></textarea><div id="viewport">
      <div data-chat-message="m8"><div class="chat-markdown">a marker</div></div>
      <div data-chat-message="m9"><div class="chat-markdown">marker, <b>mar</b>ker</div></div>
    </div><div id="bar"></div></div>`, { pretendToBeVisual: true });
  const names = ["window", "document", "CSS", "Element", "HTMLElement", "MutationObserver"] as const;
  const previous = Object.fromEntries(names.map((name) => [name, (globalThis as Record<string, unknown>)[name]]));
  Object.assign(globalThis, {
    window, document: window.document, CSS: { escape: (value: string) => value }, Element: window.Element,
    HTMLElement: window.HTMLElement, MutationObserver: window.MutationObserver,
  });
  let find!: InstanceType<typeof ConversationFindService>;
  const pendingSearches: Array<{ query: string; resolve: () => void }> = [];
  const startFind = async () => new ConversationFindService(
    {
      findInConversation: (_threadId, query, signal) => {
        const result = {
          matches: options.matches.map((messageId) => ({ messageId, ordinal: Number(messageId.slice(1)) })),
          truncated: false,
          indexedThroughVersion: 100,
        };
        if (!options.deferSearch) return Promise.resolve(result);
        return new Promise((resolve) => {
          pendingSearches.push({
            query,
            resolve: () => { if (!signal.aborted) resolve(result); },
          });
        });
      },
    },
    () => ({ threadId: "t", live: loaded }),
  );
  const jumps: Array<{ to: string; place: string; oneWay: boolean }> = [];
  const pendingLands: Array<() => void> = [];
  let cancelCount = 0;
  let wayBack: object | null = null;
  const jump = {
    destination: (id: string) => (loaded.some((message) => message.id === id) ? { kind: "message" as const, id } : null),
    cancel: () => { cancelCount += 1; },
    to: (request: JumpRequest) => {
      const row = window.document.querySelector<HTMLElement>(`[data-chat-message="${request.targetId}"]`);
      const place = row ? request.locate!(row) : null;
      const before = place && "startContainer" in place ? window.document.createRange() : null;
      if (before && place && "startContainer" in place) {
        before.setStart(row!, 0);
        before.setEnd(place.startContainer, place.startOffset);
      }
      jumps.push({ to: request.targetId, place: before ? `after "${before}"` : "", oneWay: Boolean(request.oneWay) });
      if (!request.oneWay && !options.endOnScreen) wayBack ??= {};
      const finish = () => { if (row) request.onLanded?.(row); };
      if (options.deferLand) pendingLands.push(finish);
      else finish();
    },
  };
  let view!: ReturnType<typeof useConversationFind>;
  const service = { startFind } as never;
  const viewportRef = { current: window.document.getElementById("viewport") };
  function Bar({ inputRef, onClose }: { inputRef: RefObject<HTMLInputElement | null>; onClose: () => void }) {
    view = useConversationFind({
      find, onClose, inputRef, viewportRef, transcriptRef: { current: { loadedMessages: loaded } as never }, jump,
      jumpBack: { peek: () => wayBack as never }, isEndOnScreen: () => Boolean(options.endOnScreen),
    });
    // React does not own the input: loaded before the test has a page, it takes jsdom for an old browser.
    return createElement("div", {
      role: "search",
      dangerouslySetInnerHTML: { __html: "<input>" },
      ref: (bar: HTMLElement | null) => { inputRef.current = bar?.querySelector("input") ?? null; },
    });
  }
  function Harness({ visible }: { visible: boolean }) {
    const finding = useConversationFindShortcut({ service, visible, viewportRef });
    if (finding.find) find = finding.find as typeof find;
    return finding.find ? createPortal(createElement(Bar, { inputRef: finding.inputRef, onClose: finding.close }), window.document.getElementById("bar")!) : null;
  }
  const root = createRoot(window.document.getElementById("root")!);
  const show = (visible: boolean) => flushSync(() => root.render(createElement(Harness, { visible })));
  show(true);
  const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
  t.after(async () => {
    flushSync(() => root.unmount());
    await settle();
    window.close();
    Object.assign(globalThis, previous);
  });
  // The find loads its code when it is first opened, which takes a busy machine longer than settle waits.
  const opened = async () => {
    for (let waited = 0; window.document.activeElement?.tagName !== "INPUT"; waited += 5) {
      assert.ok(waited < 5_000, "the find did not open");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  };
  const press = () => {
    const event = new window.KeyboardEvent("keydown", { key: "f", metaKey: true, bubbles: true, cancelable: true });
    (window.document.activeElement ?? window.document.body).dispatchEvent(event);
    return event.defaultPrevented;
  };
  return {
    window, jumps, pendingLands, pendingSearches, press, opened, settle, show,
    get cancelCount() { return cancelCount; },
    get find() { return find; },
    get open() { return window.document.querySelector("input") !== null; },
    get view() { return view; },
    async look() {
      await opened();
      view.type("marker");
      await find.search();
      await settle();
    },
  };
}

it("walks up through the places in a message, then to the message above, leaving one way back", async (t) => {
  const page = mount(t, { matches: ["m2", "m8", "m9"] });
  assert.equal(page.press(), true);
  await page.look();
  page.view.step("older");
  page.view.step("older");
  page.view.step("newer");
  assert.deepEqual(page.jumps, [
    { to: "m9", place: 'after "marker, "', oneWay: false },
    { to: "m9", place: 'after ""', oneWay: true },
    { to: "m8", place: 'after "a "', oneWay: true },
    { to: "m9", place: 'after ""', oneWay: true },
  ]);
});

it("leaves the page the reader is on only when they press Enter", async (t) => {
  const page = mount(t, { matches: ["m1", "m2"], endOnScreen: true });
  page.press();
  await page.look();
  assert.deepEqual(page.jumps, []);
  assert.deepEqual([page.view.current, page.view.total], [2, 2]);
  page.view.step("older");
  assert.deepEqual(page.jumps, [{ to: "m2", place: "", oneWay: true }], "from the end, the down button is the way back");
  page.view.step("older");
  assert.equal(page.jumps[1]!.to, "m1");
});

it("goes to the match when Enter came before the answer, and drops that intent if the query changes", async (t) => {
  const page = mount(t, { matches: ["m1"], deferSearch: true });
  page.press();
  await page.opened();
  page.view.type("first");
  page.view.step("older");
  page.pendingSearches[0]!.resolve();
  await page.settle();
  assert.deepEqual(page.jumps.map((jump) => jump.to), ["m1"]);

  page.view.type("second");
  page.view.step("older");
  page.view.type("third");
  void page.find.search();
  for (const pending of page.pendingSearches.slice(1)) pending.resolve();
  await page.settle();
  assert.deepEqual(page.jumps.map((jump) => jump.to), ["m1"], "changing the query clears the earlier Enter intent so typing never jumps off-page");
});

it("cancels an in-flight off-page jump on close and ignores late landing callbacks", async (t) => {
  const page = mount(t, { matches: ["m1", "m2"], deferLand: true });
  page.press();
  await page.look();
  page.view.step("older");
  assert.equal(page.jumps.length, 1);
  assert.equal(page.cancelCount, 0);
  page.view.close();
  assert.equal(page.cancelCount, 1, "closing cancels the jump this find started");
  for (const finish of page.pendingLands) finish();
  await page.settle();
  assert.equal(page.open, false);
});

it("gives the browser its own find on a second press, and the keyboard back on close", async (t) => {
  const page = mount(t, { matches: [] });
  const composer = page.window.document.querySelector("textarea")!;
  composer.focus();
  assert.equal(page.press(), true);
  await page.opened();
  assert.equal(page.press(), false);
  page.view.close();
  await page.settle();
  assert.equal(page.open, false);
  assert.equal(page.window.document.activeElement, composer);
});

it("ends when the reader leaves, even if its code arrives afterwards", async (t) => {
  const page = mount(t, { matches: ["m9"] });
  page.press();
  page.show(false);
  await page.settle();
  assert.equal(page.open, false);
  page.show(true);
  page.press();
  await page.look();
  page.show(false);
  assert.equal(page.open, false);
});
