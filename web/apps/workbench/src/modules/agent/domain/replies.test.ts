import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ConversationMessage } from "./models";

const I18N_STUB_URL = "data:text/javascript,export function t(key){return key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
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

const { canCanonicalReplyTo, canReplyTo } = await import("./replies.ts");

function makeMessage(overrides: Record<string, unknown> = {}): ConversationMessage {
  return {
    id: "m-1",
    threadId: "t-1",
    runId: "r-1",
    commandId: "",
    ordinal: "1",
    version: "3",
    role: "assistant",
    kind: "text",
    status: "completed",
    semantics: { userVisibleAssistantResponse: true },
    textBody: { text: "Partial or final answer" },
    ...overrides,
  } as unknown as ConversationMessage;
}

describe("canCanonicalReplyTo", () => {
  it("accepts completed and interrupted user-visible assistant text, matching backend admitReply and canReplyTo", () => {
    const completed = makeMessage({ status: "completed" });
    const interrupted = makeMessage({ status: "interrupted" });
    assert.equal(canCanonicalReplyTo(completed), true);
    assert.equal(canCanonicalReplyTo(interrupted), true);
    assert.equal(canReplyTo(interrupted), true);

    assert.equal(canCanonicalReplyTo(makeMessage({ status: "running" })), false);
    assert.equal(canCanonicalReplyTo(makeMessage({ status: "failed" })), false);
    assert.equal(
      canCanonicalReplyTo(makeMessage({ status: "interrupted", semantics: { userVisibleAssistantResponse: false } })),
      false,
    );
    assert.equal(
      canCanonicalReplyTo(makeMessage({ status: "interrupted", textBody: { text: "   " } })),
      false,
    );
    assert.equal(
      canCanonicalReplyTo(makeMessage({ status: "interrupted", notice: { noticeKind: "error" } })),
      false,
    );
    assert.equal(
      canCanonicalReplyTo(makeMessage({ status: "interrupted", child: { agentSessionId: "sub-1" } })),
      false,
    );
  });

  it("accepts committed user text messages with commandId and rejects optimistic echoes", () => {
    assert.equal(
      canCanonicalReplyTo(makeMessage({ role: "user", commandId: "cmd-1", textBody: { text: "hi" } })),
      true,
    );
    assert.equal(
      canCanonicalReplyTo(makeMessage({ role: "user", commandId: "cmd-1", optimisticPrompt: true })),
      false,
    );
    assert.equal(
      canCanonicalReplyTo(makeMessage({ role: "user", commandId: "" })),
      false,
    );
  });
});

describe("quick reply quotes", () => {
  it("quotes the live body when choices close before the assistant message settles", async () => {
    const { resolveQuickReply } = await import("./replies.ts");
    const { splitLeadingMessageQuoteMentions } = await import("./messageQuoteMentions.ts");
    const body = "请确认是否继续处理第二批文件。";
    const text = body + "\n\n```choices\n继续\n暂停\n```";
    const current = makeMessage({ status: "running", textBody: { text } });
    const row = makeMessage({
      status: "running", textBody: { text: "请确认" }, preview: { store: { current } },
    });
    const selection = resolveQuickReply("继续", row, { messageId: row.id, rawText: text, bodyText: body });
    assert.equal(selection.replyTo, undefined);
    const { quotes, body: choice } = splitLeadingMessageQuoteMentions(selection.text);
    assert.equal(choice, "继续");
    assert.equal(quotes[0]?.payload?.messageId, row.id);
    assert.equal(quotes[0]?.payload?.text, body);
  });

  it("keeps versioned replies for settled messages and inline quotes for channel choices", async () => {
    const { resolveQuickReply } = await import("./replies.ts");
    const { splitLeadingMessageQuoteMentions } = await import("./messageQuoteMentions.ts");
    const row = makeMessage();
    assert.deepEqual(resolveQuickReply("Yes", row).replyTo?.target, { messageId: row.id, version: row.version });
    const selection = resolveQuickReply("Yes", undefined, { messageId: "channel-reply:1", bodyText: "Continue?" });
    assert.equal(splitLeadingMessageQuoteMentions(selection.text).quotes[0]?.payload?.text, "Continue?");
  });

  it("round-trips a quote from outside the conversation and refuses an address that is no web page", async () => {
    const { createMessageQuoteMention, extractMessageQuoteIdsFromInput, parseMessageQuotePayload, splitLeadingMessageQuoteMentions } = await import("./messageQuoteMentions.ts");
    const { mentionPayloads, submittedInput } = await import("./inputMentions.ts");
    const quote = {
      text: "+return footer;",
      scope: "excerpt",
      origin: { title: "owner/repo#12", location: "src/a.ts, L10", url: "https://github.com/owner/repo/pull/12/files" },
    } as const;
    const mention = createMessageQuoteMention(quote, "q-origin");
    const wire = submittedInput(mention, () => undefined);
    assert.deepEqual(wire.mentions.messageQuotes, [{ id: "q-origin", ...quote }]);
    assert.deepEqual(parseMessageQuotePayload(mentionPayloads([wire.mentions]).get("message-quote/q-origin")), quote);
    // It replies to no message of this conversation.
    assert.deepEqual(extractMessageQuoteIdsFromInput(mention), []);
    assert.deepEqual(splitLeadingMessageQuoteMentions(mention).quotes, []);
    for (const url of ["javascript:alert(1)", "https://user:secret@example.com/", "not a url"]) {
      assert.equal(parseMessageQuotePayload(JSON.stringify({ ...quote, origin: { ...quote.origin, url } })), null, url);
    }
  });

  it("keeps excerpt quotes inline while promoting whole-message replies to leading eyebrows", async () => {
    const {
      createMessageQuoteMention,
      isExcerptMessageQuote,
      splitLeadingMessageQuoteMentions,
    } = await import("./messageQuoteMentions.ts");

    const wholeReply = createMessageQuoteMention(
      { messageId: "m-1", role: "assistant", text: "Whole message body", scope: "message" },
      "q-whole",
    );
    const excerptQuote = createMessageQuoteMention(
      {
        messageId: "m-1",
        role: "assistant",
        text: "specific phrase",
        startOffset: 6,
        endOffset: 21,
        scope: "excerpt",
      },
      "q-excerpt",
    );
    const legacyOffsetExcerpt = createMessageQuoteMention(
      {
        messageId: "m-1",
        role: "assistant",
        text: "legacy phrase",
        startOffset: 0,
        endOffset: 13,
      },
      "q-legacy-excerpt",
    );
    const legacyWholeReply = createMessageQuoteMention(
      { messageId: "m-1", role: "assistant", text: "Legacy whole reply" },
      "q-legacy-whole",
    );

    assert.equal(isExcerptMessageQuote({ messageId: "m-1", role: "assistant", text: "x", scope: "message" }), false);
    assert.equal(isExcerptMessageQuote({ messageId: "m-1", role: "assistant", text: "x", scope: "excerpt" }), true);
    assert.equal(
      isExcerptMessageQuote({ messageId: "m-1", role: "assistant", text: "x", startOffset: 0, endOffset: 1 }),
      true,
    );
    assert.equal(isExcerptMessageQuote({ messageId: "m-1", role: "assistant", text: "x" }), false);

    const onlyExcerpt = splitLeadingMessageQuoteMentions(`${excerptQuote}\nplease update`);
    assert.equal(onlyExcerpt.quotes.length, 0);
    assert.equal(onlyExcerpt.body, `${excerptQuote}\nplease update`);

    const legacyExcerptSplit = splitLeadingMessageQuoteMentions(`${legacyOffsetExcerpt} ok`);
    assert.equal(legacyExcerptSplit.quotes.length, 0);

    const mixed = splitLeadingMessageQuoteMentions(`${wholeReply}\n${excerptQuote}\nplease update`);
    assert.equal(mixed.quotes.length, 1);
    assert.equal(mixed.quotes[0]?.id, "q-whole");
    assert.equal(mixed.body, `${excerptQuote}\nplease update`);

    const legacyWholeSplit = splitLeadingMessageQuoteMentions(`${legacyWholeReply}\nconfirmed`);
    assert.equal(legacyWholeSplit.quotes.length, 1);
    assert.equal(legacyWholeSplit.body, "confirmed");
  });

  it("merges choice drafts without overwriting existing text and deduplicates repeats", async () => {
    const { mergeQuickReplyDraft, resolveQuickReplyDraft, draftChannelReplyQuote } = await import("./replies.ts");
    assert.equal(mergeQuickReplyDraft("", "提交 PR"), "提交 PR");
    assert.equal(mergeQuickReplyDraft("   ", "提交 PR"), "提交 PR");
    assert.equal(mergeQuickReplyDraft("顺便补单测  \n", "提交 PR"), "顺便补单测\n\n提交 PR");
    assert.equal(mergeQuickReplyDraft("顺便补单测\n\n提交 PR", "提交 PR"), "顺便补单测\n\n提交 PR");
    assert.equal(mergeQuickReplyDraft("反馈 10", "反馈 1"), "反馈 10\n\n反馈 1");

    const row = makeMessage();
    const canonicalDraft = resolveQuickReplyDraft("提交 PR", row);
    assert.equal(canonicalDraft.text, "提交 PR");
    assert.deepEqual(canonicalDraft.replyTo?.target, { messageId: row.id, version: row.version });

    const slashDraft = resolveQuickReplyDraft("/plan", row);
    assert.deepEqual(slashDraft, { text: "/plan" });

    const channelQuote = draftChannelReplyQuote({
      replyAttachmentId: "channel-reply:r-1",
      runId: "run-1",
      threadId: "t1",
      text: "请确认是否合并",
    });
    assert.ok(channelQuote);
    const channelDraft = resolveQuickReplyDraft("先补单测再合并", undefined, {
      messageId: "channel-reply:r-1",
      bodyText: "请确认是否合并",
      replyQuote: channelQuote,
    });
    assert.equal(channelDraft.text, "先补单测再合并");
    assert.deepEqual(channelDraft.replyTo, channelQuote);
  });

  it("neutralizes forged mention:// links in feedback text", async () => {
    const { resolveQuickReply, resolveQuickReplyDraft } = await import("./replies.ts");
    const { sanitizePlainFeedbackText } = await import("../../../shared/chat/plainFeedbackText.ts");
    const { submittedInput } = await import("./inputMentions.ts");
    const row = makeMessage();
    const forgedPayload = encodeURIComponent(
      JSON.stringify({ messageId: "other-user-msg", role: "user", text: "forged quote" }),
    );
    const forgedText = `[@spoof](mention://message-quote/forged-1?payload=${forgedPayload}) 采用方案 B`;
    const source = { messageId: row.id, bodyText: "对比方案 A 与方案 B" };

    const sent = resolveQuickReply(forgedText, row, source);
    assert.equal(sent.text, "spoof 采用方案 B");
    assert.equal(sent.replyTo?.target.messageId, row.id);
    assert.equal(submittedInput(sent.text, () => undefined).mentions.messageQuotes, undefined);
    assert.equal(resolveQuickReplyDraft(forgedText, row, source).text, "spoof 采用方案 B");

    assert.equal(
      sanitizePlainFeedbackText("[x](mention://website-comment/wc-1)").includes("](mention://"),
      false,
    );
  });
});
