import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import { JSDOM } from "jsdom";
import { INLINE_HTML_MAX_SELECTION_TEXT } from "../../../../../../packages/html-preview/src/inline-html-bridge.ts";
import type { ConversationQuotePayload } from "../domain/messageQuoteMentions";

const I18N_STUB_URL =
  "data:text/javascript,export function formatLocaleNumber(n){return String(n);} export function t(key){return key;}";
const ICONS_STUB_URL =
  "data:text/javascript,export function QuoteIcon(){return null;} export function InboxLinedIcon(){return null;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/icons/system-icons") {
      return { url: ICONS_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}.tsx`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx")) {
      const raw = readFileSync(fileURLToPath(url), "utf8");
      const { code } = esbuild.transformSync(raw, {
        loader: "tsx",
        jsx: "automatic",
        format: "esm",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { MESSAGE_QUOTE_MAX_TEXT, captureMessageQuoteSelection, restoreMessageQuoteRange } =
  await import("../domain/messageQuoteMentions.ts");
const { createMessageQuoteSelectionAction } = await import("./messageQuoteSelectionAction.tsx");

function withDom(html: string, run: (doc: Document) => void) {
  const dom = new JSDOM(html);
  const prevNode = globalThis.Node;
  globalThis.Node = dom.window.Node;
  try {
    run(dom.window.document);
  } finally {
    globalThis.Node = prevNode;
    dom.window.close();
  }
}

describe("captureMessageQuoteSelection", () => {
  it("captures triple-click selections whose endContainer overshoots to offset 0 of a following sibling or message", () => {
    withDom(
      `<div id="list">
        <div class="chat-row" data-chat-message="m-1">
          <div data-agent-quote-selectable="true" data-agent-quote-source-message="m-1" data-agent-quote-role="assistant">
            <p id="p1">First paragraph line.</p>
          </div>
          <footer id="f1" data-agent-annotation-exclude="true">12:00</footer>
        </div>
        <div class="chat-row" data-chat-message="m-2">
          <div data-agent-quote-selectable="true" data-agent-quote-source-message="m-2" data-agent-quote-role="assistant">
            <p id="p2">Second message line.</p>
          </div>
        </div>
      </div>`,
      (doc) => {
        const row1 = doc.querySelector<HTMLElement>('[data-chat-message="m-1"]')!;
        const p1Text = doc.getElementById("p1")!.firstChild!;
        const p2Text = doc.getElementById("p2")!.firstChild!;
        const footer = doc.getElementById("f1")!;

        const toFooter = doc.createRange();
        toFooter.setStart(p1Text, 0);
        toFooter.setEnd(footer, 0);
        const capturedFooter = captureMessageQuoteSelection(row1, toFooter);
        assert.ok(capturedFooter);
        assert.equal(capturedFooter.messageId, "m-1");
        assert.equal(capturedFooter.captured.text, "First paragraph line.");

        const toNextMessageZero = doc.createRange();
        toNextMessageZero.setStart(p1Text, 0);
        toNextMessageZero.setEnd(p2Text, 0);
        const capturedNextZero = captureMessageQuoteSelection(row1, toNextMessageZero);
        assert.ok(capturedNextZero);
        assert.equal(capturedNextZero.messageId, "m-1");
        assert.equal(capturedNextZero.captured.text, "First paragraph line.");

        const crossMessageDrag = doc.createRange();
        crossMessageDrag.setStart(p1Text, 0);
        crossMessageDrag.setEnd(p2Text, 6);
        assert.equal(captureMessageQuoteSelection(row1, crossMessageDrag), null);
      },
    );
  });

  it("rejects elements without data-agent-quote-selectable and inserts excerpt quotes directly via execute()", () => {
    withDom(
      `<div id="list">
        <div class="chat-row" data-chat-message="question:rep-q1">
          <div class="dokod-question-card__content">
            <p id="q-p">Approve rollout to production?</p>
          </div>
        </div>
        <div class="chat-row" data-chat-message="m-3"><div data-agent-quote-selectable="true" data-agent-quote-source-message="m-3" data-agent-quote-role="assistant"><p id="m3-p">Rate limit is 100/min by default.</p></div></div>
      </div>`,
      (doc) => {
        const questionRow = doc.querySelector<HTMLElement>('[data-chat-message="question:rep-q1"]')!;
        const questionRange = doc.createRange();
        questionRange.selectNodeContents(doc.getElementById("q-p")!);
        assert.equal(captureMessageQuoteSelection(questionRow, questionRange), null);

        const inserted: unknown[] = [];
        const action = createMessageQuoteSelectionAction({
          onInsertQuote(payload) {
            inserted.push(payload);
            return true;
          },
        });
        const msgRow = doc.querySelector<HTMLElement>('[data-chat-message="m-3"]')!;
        const textNode = doc.getElementById("m3-p")!.firstChild!;
        const range = doc.createRange();
        range.setStart(textNode, 0);
        range.setEnd(textNode, 21);
        const cmd = action.capture({ row: msgRow, range });
        assert.ok(cmd);
        assert.equal(typeof cmd.execute, "function");
        assert.equal(cmd.execute?.(), true);
        assert.deepEqual(inserted, [
          {
            messageId: "m-3",
            role: "assistant",
            text: "Rate limit is 100/min",
            startOffset: 0,
            endOffset: 21,
            suffix: " by default.",
            scope: "excerpt",
          },
        ]);
      },
    );
  });

  it("captures selections inside question card prompt, selectable option rows, and expanded receipts while skipping excluded badges", () => {
    withDom(
      `<div id="list">
        <div class="chat-row" data-chat-message="question:rep-q1">
          <div data-agent-quote-selectable="true" data-agent-quote-source-message="question:rep-q1" data-agent-quote-role="assistant">
            <p id="q-prompt">先发服务端 auth-service v2.14 还是等 PR #814？</p>
            <div role="button" tabindex="0" data-agent-quote-option="true">
              <span id="opt-label">先发服务端</span>
              <span data-agent-annotation-exclude="true">推荐</span>
              <span id="opt-desc">老版本 Web 走降级路径兼容</span>
            </div>
            <div inert><p>折叠的细节</p></div>
          </div>
        </div>
        <div class="chat-row" data-chat-message="question:rep-q2">
          <div data-agent-quote-selectable="true" data-agent-quote-source-message="question:rep-q2" data-agent-quote-role="assistant">
            <p id="r-prompt">是否保留双协议兼容？</p>
            <div id="r-picked">已选：先发服务端</div>
          </div>
        </div>
      </div>`,
      (doc) => {
        const qRow = doc.querySelector<HTMLElement>('[data-chat-message="question:rep-q1"]')!;
        const optDesc = doc.getElementById("opt-desc")!.firstChild!;
        const optRange = doc.createRange();
        optRange.setStart(optDesc, 0);
        optRange.setEnd(optDesc, 11);
        const capturedOpt = captureMessageQuoteSelection(qRow, optRange);
        assert.ok(capturedOpt, "option row with data-agent-quote-option='true' must be selectable");
        assert.equal(capturedOpt.messageId, "question:rep-q1");
        assert.equal(capturedOpt.role, "assistant");
        assert.equal(capturedOpt.captured.text, "老版本 Web 走降级");

        const optFullRange = doc.createRange();
        optFullRange.selectNodeContents(doc.querySelector('[data-agent-quote-option="true"]')!);
        const capturedOptFull = captureMessageQuoteSelection(qRow, optFullRange);
        assert.ok(capturedOptFull);
        assert.ok(!capturedOptFull.captured.text.includes("推荐"), "excluded recommended badge must not leak into quote text");

        const wholeCard = doc.createRange();
        wholeCard.selectNodeContents(doc.querySelector('[data-agent-quote-source-message="question:rep-q1"]')!);
        const capturedCard = captureMessageQuoteSelection(qRow, wholeCard);
        assert.ok(capturedCard);
        assert.ok(!capturedCard.captured.text.includes("折叠的细节"), "content that is not expanded cannot be quoted");

        const rRow = doc.querySelector<HTMLElement>('[data-chat-message="question:rep-q2"]')!;
        const rRange = doc.createRange();
        rRange.selectNodeContents(doc.getElementById("r-picked")!);
        const capturedReceipt = captureMessageQuoteSelection(rRow, rRange);
        assert.ok(capturedReceipt, "expanded receipt detail must be selectable");
        assert.equal(capturedReceipt.messageId, "question:rep-q2");
        assert.equal(capturedReceipt.captured.text, "已选：先发服务端");
      },
    );
  });

  it("quotes text from an embedded page and jumps back to the message, not to the same words in it", () => {
    withDom(
      `<div data-agent-quote-selectable="true" data-agent-quote-source-message="m-html" data-agent-quote-role="assistant">
        <p>Revenue grew this year.</p>
        <span id="embed"></span>
      </div>
      <div data-agent-quote-source-message="m-truncated" data-agent-quote-role="assistant">
        <span id="truncated-embed"></span>
      </div>`,
      (doc) => {
        const inserted: ConversationQuotePayload[] = [];
        const action = createMessageQuoteSelectionAction({
          onInsertQuote(payload) {
            inserted.push(payload);
            return true;
          },
        });
        const embed = doc.getElementById("embed")!;
        action.captureText({ sourceElement: embed, text: "Revenue" })?.execute?.();
        assert.deepEqual(inserted, [
          { messageId: "m-html", role: "assistant", text: "Revenue", scope: "excerpt" },
        ]);
        const message = doc.querySelector<HTMLElement>('[data-agent-quote-source-message="m-html"]')!;
        assert.equal(restoreMessageQuoteRange(message, inserted[0]!), null);

        assert.equal(
          action.captureText({ sourceElement: doc.getElementById("truncated-embed")!, text: "Revenue" }),
          null,
        );
      },
    );
  });

  it("refuses text over the quote limit, which the page can still report as too long", () => {
    assert.equal(INLINE_HTML_MAX_SELECTION_TEXT, MESSAGE_QUOTE_MAX_TEXT);
    withDom(
      `<div data-agent-quote-selectable="true" data-agent-quote-source-message="m-html" data-agent-quote-role="assistant"></div>`,
      (doc) => {
        const action = createMessageQuoteSelectionAction({ onInsertQuote: () => true });
        const command = action.captureText({
          sourceElement: doc.querySelector<HTMLElement>("div")!,
          text: "x".repeat(MESSAGE_QUOTE_MAX_TEXT + 1),
        });
        assert.equal(command?.disabled, true);
        assert.equal(command?.execute, undefined);
        assert.equal(command?.label, "agent.conversation.quoteSelection.tooLongLabel");
      },
    );
  });

  it("supports save-to-inbox alongside quote and keeps save-to-inbox available on read-only threads", () => {
    withDom(
      `<div data-agent-quote-selectable="true" data-agent-quote-source-message="m-1" data-agent-quote-role="assistant">
        <p id="p1">Important conclusion here.</p>
      </div>`,
      (doc) => {
        const saved: ConversationQuotePayload[] = [];
        const p = doc.getElementById("p1")!;
        const textNode = p.firstChild as Text;
        const range = doc.createRange();
        range.setStart(textNode, 0);
        range.setEnd(textNode, 20);
        const row = p.parentElement!;

        const readOnlyAction = createMessageQuoteSelectionAction({
          onSaveExcerpt(payload) {
            saved.push(payload);
            return true;
          },
        });
        const cmd = readOnlyAction.capture({ row, range });
        assert.ok(cmd);
        assert.equal(cmd.hidePrimary, true);
        assert.equal(cmd.secondaryActions?.length, 1);
        cmd.secondaryActions?.[0]?.execute?.();
        assert.equal(saved.length, 1);
        assert.equal(saved[0]?.messageId, "m-1");
        assert.equal(saved[0]?.text, "Important conclusion");

        const gatedAction = createMessageQuoteSelectionAction({
          onInsertQuote: () => true,
          onSaveExcerpt: () => true,
          canSaveMessage: () => false,
        });
        const gatedCmd = gatedAction.capture({ row, range });
        assert.ok(gatedCmd);
        assert.equal(gatedCmd.hidePrimary, undefined);
        assert.equal(gatedCmd.secondaryActions, undefined);

        const gatedReadOnlyAction = createMessageQuoteSelectionAction({
          onSaveExcerpt: () => true,
          canSaveMessage: () => false,
        });
        assert.equal(gatedReadOnlyAction.capture({ row, range }), null);
      },
    );
  });
});
