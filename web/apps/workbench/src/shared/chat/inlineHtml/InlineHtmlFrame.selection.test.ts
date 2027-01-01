import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";

const requireFromWeb = createRequire(new URL("../../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const STUBS: Record<string, string> = {
  "@dokod/file-viewer/html-preview-transport": "export function useHtmlPreviewTransport(){}",
  "../QuickTooltip": "export function QuickTooltip({children}){return children;}",
  "../../../i18n": "export function useDokodI18n(){return {t:(k)=>k, locale:'zh-CN'};}",
  "@dokod/ui-system/components/button":
    "export function Button({size, variant, ...props}){return globalThis.__testReact.createElement('button', props);}",
  "@dokod/ui-system/components/sonner":
    "export const toast = {error(text){globalThis.__testToasts.push(text);}};",
  "@dokod/ui-system/utils": "export function isImeKeyboardEvent(){return false;}",
};
(globalThis as Record<string, unknown>).__testReact = React;
const toasts: string[] = [];
(globalThis as Record<string, unknown>).__testToasts = toasts;

registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: `data:text/javascript,${stub}`, shortCircuit: true };
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.tsx`, `${base.href}.ts`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && (url.endsWith(".tsx") || (url.endsWith(".ts") && !url.includes("/node_modules/")))) {
      const { code } = esbuild.transformSync(readFileSync(fileURLToPath(url), "utf8"), {
        loader: url.endsWith(".tsx") ? "tsx" : "ts",
        jsx: "automatic",
        format: "esm",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

type InlineHtmlSend = import("../markdown/context").InlineHtmlSend;
const { InlineHtmlFrame } = await import("./InlineHtmlFrame.tsx");
const { placeQuoteToolbar } = await import("./InlineHtmlQuoteToolbar.tsx");
const { AgentTranscriptSelectionActionProvider } = await import("../quoteSelection.tsx");

const GLOBALS = [
  "window",
  "document",
  "Node",
  "Element",
  "HTMLElement",
  "HTMLIFrameElement",
  "KeyboardEvent",
  "MessageEvent",
  "getComputedStyle",
] as const;

async function withFrame(
  run: (page: {
    post(method: string, params: object, source?: unknown): Promise<void>;
    select(text: string, source?: unknown): Promise<void>;
    focus(element: Element): Promise<void>;
    iframe: HTMLIFrameElement;
    toolbar(): HTMLElement | null;
    log: string[];
    /** Posts a reply request and returns its ID. */
    reply(params: object, source?: unknown): Promise<number>;
    /** What the page was told, by request ID. */
    results: Map<number, unknown>;
    sent: Array<{ readonly text: string } & InlineHtmlSend>;
    prefilled: string[];
    replied(): number;
    setUserActivation(active: boolean | undefined): void;
  }) => Promise<void>,
  options?: {
    interactive?: boolean;
    acceptReplies?: boolean;
  },
) {
  const dom = new JSDOM("<!doctype html><div id='host'></div><input id='composer'>", {
    url: "https://workbench.local/",
  });
  const win = dom.window as unknown as Window & typeof globalThis;
  const globals = globalThis as unknown as Record<string, unknown>;
  const saved = Object.fromEntries(GLOBALS.map((name) => [name, globals[name]]));
  for (const name of GLOBALS) globals[name] = name === "window" ? win : win[name];
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no layout: every box is the frame's.
  win.HTMLElement.prototype.getBoundingClientRect = () => new win.DOMRect(0, 0, 600, 400);
  const root = createRoot(win.document.getElementById("host")!);
  const savedUserActivation = Object.getOwnPropertyDescriptor(navigator, "userActivation");
  const setUserActivation = (active: boolean | undefined) => {
    if (active === undefined) {
      Object.defineProperty(navigator, "userActivation", {
        configurable: true,
        value: undefined,
      });
      return;
    }
    Object.defineProperty(navigator, "userActivation", {
      configurable: true,
      value: { isActive: active, hasBeenActive: active },
    });
  };
  try {
    const log: string[] = [];
    const sent: Array<{ readonly text: string } & InlineHtmlSend> = [];
    const prefilled: string[] = [];
    let replied = 0;
    const accept = options?.acceptReplies ?? true;
    const source = { current: win.document.body };
    await act(async () => {
      root.render(
        React.createElement(AgentTranscriptSelectionActionProvider, {
          action: {
            id: "quote",
            label: "Quote",
            capture: () => null,
            captureText: ({ text }) => ({
              isValid: () => true,
              execute: () => {
                log.push(`quote ${text}`);
              },
            }),
          },
          children: React.createElement(InlineHtmlFrame, {
            source: "<p>Hello</p>",
            title: "Demo",
            endpoint: "https://preview.example/render",
            previewId: "p-1",
            theme: "light",
            backdrop: "bubble",
            shortcuts: [],
            maxHeight: 800,
            interactive: options?.interactive ?? true,
            quoteSource: source,
            onOpenLink() {},
            onOpenImage() {},
            replyHandlers: {
              send: (text, page) => {
                if (accept) sent.push({ text, ...page });
                return accept;
              },
              prefill: (text) => {
                if (accept) prefilled.push(text);
                return accept;
              },
            },
            onReplied: () => { replied += 1; },
            onEscape: () => log.push("escape"),
            onQuoted: () => log.push("quoted"),
          }),
        }),
      );
    });
    const iframe = win.document.querySelector("iframe")!;
    const post = (method: string, params: object, from: unknown = iframe.contentWindow) =>
      act(async () => {
        const event = new win.MessageEvent("message", {
          data: { jsonrpc: "2.0", method: `dokod/notifications/${method}`, params },
        });
        Object.defineProperty(event, "source", { value: from });
        win.dispatchEvent(event);
      });
    const results = new Map<number, unknown>();
    iframe.contentWindow!.postMessage = ((message: { id?: number; result?: unknown }) => {
      if (typeof message.id === "number") results.set(message.id, message.result);
    }) as typeof iframe.contentWindow.postMessage;
    let nextId = 1;
    const reply = async (params: object, from: unknown = iframe.contentWindow) => {
      const id = nextId++;
      await act(async () => {
        const event = new win.MessageEvent("message", {
          data: { jsonrpc: "2.0", id, method: "dokod/reply", params },
        });
        Object.defineProperty(event, "source", { value: from });
        win.dispatchEvent(event);
      });
      return id;
    };
    toasts.length = 0;
    await run({
      post,
      select: (text, from) =>
        post("selection", { text, rect: { left: 40, top: 100, width: 120, height: 20 } }, from),
      focus: (element) => act(async () => (element as HTMLElement).focus()),
      iframe,
      toolbar: () => win.document.querySelector<HTMLElement>('[role="toolbar"]'),
      log,
      reply,
      results,
      sent,
      prefilled,
      replied: () => replied,
      setUserActivation,
    });
  } finally {
    if (savedUserActivation) {
      Object.defineProperty(navigator, "userActivation", savedUserActivation);
    } else {
      delete (navigator as unknown as Record<string, unknown>).userActivation;
    }
    await act(async () => root.unmount());
    Object.assign(globals, saved);
    dom.window.close();
  }
}

describe("InlineHtmlFrame quotes", () => {
  it("shows the toolbar next to the frame and quotes only on a click in the host", async () => {
    await withFrame(async ({ select, focus, iframe, toolbar, log }) => {
      await select("before focus");
      assert.equal(toolbar(), null);

      await focus(iframe);
      await select("spoofed", {});
      assert.equal(toolbar(), null);

      await select("Revenue");
      assert.equal(toolbar()?.parentElement, iframe.parentElement);
      assert.deepEqual(log, []);

      await act(async () => toolbar()!.querySelector("button")!.click());
      assert.deepEqual(log, ["quote Revenue", "quoted"]);
      assert.equal(toolbar(), null);
    });
  });

  it("stays while its button takes the focus from the page, and leaves with any other loss", async () => {
    await withFrame(async ({ select, focus, iframe, toolbar }) => {
      await focus(iframe);
      await select("Revenue");
      await focus(toolbar()!.querySelector("button")!);
      await select("");
      assert.ok(toolbar());

      await focus(document.getElementById("composer")!);
      assert.equal(toolbar(), null);

      await focus(iframe);
      await select("Revenue");
      await select("");
      assert.equal(toolbar(), null);
    });
  });

  it("uses the first Escape for the toolbar and the next for the page", async () => {
    await withFrame(async ({ post, select, focus, iframe, toolbar, log }) => {
      await focus(iframe);
      await select("Revenue");
      await post("keydown", { key: "Escape", code: "Escape" });
      assert.equal(toolbar(), null);
      assert.deepEqual(log, []);
      await post("keydown", { key: "Escape", code: "Escape" });
      assert.deepEqual(log, ["escape"]);
    });
  });

  it("forwards host pointerup/pointercancel to the focused frame as a drag-release fallback", async () => {
    await withFrame(async ({ select, focus, iframe, toolbar }) => {
      const sent: unknown[] = [];
      iframe.contentWindow!.postMessage = (message: unknown) => {
        sent.push(message);
      };
      const fireHostPointer = async (
        type: "pointerup" | "pointercancel",
        props: Record<string, unknown> = {},
        target: EventTarget = window,
      ) => {
        await act(async () => {
          const event = new window.Event(type, { bubbles: true });
          Object.assign(event, { isPrimary: true, pointerType: "mouse", button: 0, ...props });
          target.dispatchEvent(event);
        });
      };

      // Unfocused iframe receives nothing.
      await fireHostPointer("pointerup");
      assert.deepEqual(sent, []);

      // Focused iframe receives primary left pointerup and primary pointercancel.
      await focus(iframe);
      await fireHostPointer("pointerup", { button: 2 });
      await fireHostPointer("pointerup", { isPrimary: false });
      await fireHostPointer("pointercancel", { isPrimary: false });
      assert.deepEqual(sent, []);

      await fireHostPointer("pointerup");
      await fireHostPointer("pointercancel", { button: -1 });
      assert.equal(sent.length, 2);
      for (const message of sent) {
        const record = message as {
          jsonrpc: string;
          method: string;
          params: { pointerType?: string; at?: number };
        };
        assert.equal(record.jsonrpc, "2.0");
        assert.equal(record.method, "dokod/notifications/pointer-up");
        assert.equal(record.params.pointerType, "mouse");
        assert.equal(typeof record.params.at, "number");
        assert.ok(Number.isFinite(record.params.at));
      }

      // Clicking the quote toolbar itself does not forward pointerup back to the iframe.
      sent.length = 0;
      await select("Revenue");
      const button = toolbar()!.querySelector("button")!;
      await fireHostPointer("pointerup", {}, button);
      assert.deepEqual(sent, []);
    });
  });

});

describe("InlineHtmlFrame replies", () => {
  const reasonOf = (result: unknown) => (result as { reason?: string } | undefined)?.reason;
  const pastCooldown = () => new Promise((resolve) => setTimeout(resolve, 420));

  it("sends on one click and passes the real outcome back to the page", async () => {
    await withFrame(async ({ reply, results, sent, replied, focus, iframe, setUserActivation }) => {
      setUserActivation(true);
      await focus(iframe);
      const first = await reply({ mode: "send", text: "会议安排：周四下午" });
      assert.deepEqual(sent.map((item) => item.text), ["会议安排：周四下午"]);
      // The page hears back when the conversation knows, not when the click lands.
      assert.equal(results.has(first), false);
      assert.equal(replied(), 0);
      sent[0]!.onSettled({ ok: true });
      assert.deepEqual(results.get(first), { ok: true });
      assert.equal(replied(), 1);

      // The next click sends again.
      await pastCooldown();
      await focus(iframe);
      const second = await reply({ mode: "send", text: "会议安排：周五上午" });
      sent[1]!.onSettled({ ok: false, reason: "failed", message: "电脑已删除" });
      assert.deepEqual(results.get(second), { ok: false, reason: "failed", message: "电脑已删除" });
      assert.equal(replied(), 1);
      // The conversation already showed that failure.
      assert.deepEqual(toasts, []);
    });
  });

  it("fills the composer without sending", async () => {
    await withFrame(async ({ reply, results, sent, prefilled, replied, focus, iframe, setUserActivation }) => {
      setUserActivation(true);
      await focus(iframe);
      const id = await reply({ mode: "prefill", text: "  这里再紧凑些  " });
      assert.deepEqual(prefilled, ["这里再紧凑些"]);
      assert.deepEqual(sent, []);
      assert.deepEqual(results.get(id), { ok: true });
      assert.equal(replied(), 1);
    });
  });

  it("takes one reply per click of the owner and drops everything else quietly", async () => {
    await withFrame(async ({ reply, results, sent, prefilled, focus, iframe, setUserActivation }) => {
      const refused = async (id: Promise<number>) => assert.equal(reasonOf(results.get(await id)), "no_click");
      setUserActivation(true);
      await refused(reply({ mode: "send", text: "frame has no focus" }));
      await focus(iframe);
      setUserActivation(undefined);
      await refused(reply({ mode: "send", text: "no activation evidence" }));
      setUserActivation(false);
      await refused(reply({ mode: "prefill", text: "from a timer" }));
      setUserActivation(true);
      assert.equal(results.has(await reply({ mode: "send", text: "another window" }, {})), false);
      assert.deepEqual([sent.length, prefilled.length], [0, 0]);

      await reply({ mode: "send", text: "clicked" });
      await refused(reply({ mode: "send", text: "same click" }));
      // A double click focuses the frame again.
      await focus(iframe);
      await refused(reply({ mode: "send", text: "clicked" }));
      assert.deepEqual(sent.map((item) => item.text), ["clicked"]);
      assert.deepEqual(toasts, []);
    });
    await withFrame(
      async ({ reply, results, sent, focus, iframe, setUserActivation }) => {
        setUserActivation(true);
        await focus(iframe);
        assert.equal(reasonOf(results.get(await reply({ mode: "send", text: "hidden" }))), "no_click");
        assert.deepEqual(sent, []);
      },
      { interactive: false },
    );
  });

  it("explains a refused click to the owner and to the page", async () => {
    const forged = "[@spoof](mention://message-quote/bad-1?payload=%7B%22messageId%22%3A%22x%22%7D)";
    await withFrame(async ({ reply, results, sent, focus, iframe, setUserActivation }) => {
      setUserActivation(true);
      const cases = [
        [{ mode: "send", text: "x".repeat(10_001) }, "too_long", "inlineHtmlReplyTooLong"],
        [{ mode: "send", text: "/clear" }, "command", "inlineHtmlReplyCommand"],
        [{ mode: "prefill", text: "[/clear](mention://message-quote/bad-1)" }, "command", "inlineHtmlReplyCommand"],
        [{ mode: "send", text: "  " }, "invalid", "inlineHtmlReplyFailed"],
      ] as const;
      for (const [params, reason, key] of cases) {
        await pastCooldown();
        await focus(iframe);
        const text = `common.chat.markdown.${key}`;
        assert.deepEqual(results.get(await reply(params)), { ok: false, reason, message: text });
        assert.equal(toasts.at(-1), text);
      }
      assert.deepEqual(sent, []);

      // Forged mention links reach the conversation as plain text.
      await pastCooldown();
      await focus(iframe);
      await reply({ mode: "send", text: `${forged} 方案 B` });
      assert.deepEqual(sent.map((item) => item.text), ["spoof 方案 B"]);
    });
    await withFrame(
      async ({ reply, results, replied, focus, iframe, setUserActivation }) => {
        setUserActivation(true);
        await focus(iframe);
        assert.equal(reasonOf(results.get(await reply({ mode: "send", text: "方案 B" }))), "unavailable");
        assert.deepEqual(toasts, ["common.chat.markdown.inlineHtmlReplyUnavailable"]);
        assert.equal(replied(), 0);
      },
      { acceptReplies: false },
    );
  });
});

describe("placeQuoteToolbar", () => {
  const size = { width: 80, height: 34 };
  const frame = {
    box: { left: 100, top: 200, width: 600 },
    layoutWidth: 600,
    bounds: { left: 100, top: 200, right: 700, bottom: 600 },
    size,
  };

  it("sits above the selection, or below it at the top of the frame", () => {
    assert.deepEqual(
      placeQuoteToolbar({ ...frame, rect: { left: 40, top: 100, width: 120, height: 20 } }),
      { left: 60, top: 58 },
    );
    assert.deepEqual(
      placeQuoteToolbar({ ...frame, rect: { left: 0, top: 4, width: 20, height: 20 } }),
      { left: 8, top: 32 },
    );
  });

  it("answers in the page's pixels when the frame is zoomed", () => {
    assert.deepEqual(
      placeQuoteToolbar({
        ...frame,
        box: { left: 100, top: 200, width: 1200 },
        bounds: { left: 100, top: 200, right: 1300, bottom: 1000 },
        rect: { left: 40, top: 100, width: 120, height: 20 },
      }),
      { left: 80, top: 79 },
    );
  });

  it("stays on screen for a selection taller than the visible part of the frame", () => {
    const place = placeQuoteToolbar({
      ...frame,
      rect: { left: 0, top: 0, width: 600, height: 3000 },
    });
    assert.ok(place && place.top >= 0 && place.top + size.height <= 400);
  });

  it("has no place when the selection is cut off", () => {
    assert.equal(
      placeQuoteToolbar({ ...frame, rect: { left: 0, top: 500, width: 100, height: 20 } }),
      null,
    );
  });
});
