import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function getDokodLocale(){return 'en';}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n" || specifier === "../../i18n") {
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

const { directLocateMessageId, revealTaskConversationTarget } = await import("./taskConversationTarget.ts");

describe("revealTaskConversationTarget", () => {
  it("resolves off-window channel-reply and request-card anchors directly via locateMessage", async () => {
    const locateCalls: string[] = [];
    const thread = {
      store: {
        thread: { id: "router-main", origin: "router" },
        conversationRuns: [],
        messages: [],
        hasMore: true,
      },
      locateMessage: async (id: string) => {
        locateCalls.push(id);
        return true;
      },
      revealMessage: () => {},
    };
    const replyAnchor = {
      routerConversationId: "router-main",
      replyId: "rep-old",
      attachmentId: "channel-reply:rep-old",
      runId: "run-old",
    };
    assert.equal(directLocateMessageId(replyAnchor), "channel-reply:rep-old");
    assert.equal(
      await revealTaskConversationTarget({
        thread: thread as never,
        anchor: replyAnchor,
        replies: [],
        locateAttachment: () => false,
        signal: new AbortController().signal,
      }),
      true,
    );
    const cardAnchor = {
      routerConversationId: "router-main",
      attachmentId: "request-card:environment_variable:req-1",
    };
    assert.equal(directLocateMessageId(cardAnchor), "request-card:environment_variable:req-1");
    assert.equal(
      await revealTaskConversationTarget({
        thread: thread as never,
        anchor: cardAnchor,
        replies: [],
        locateAttachment: () => false,
        signal: new AbortController().signal,
      }),
      true,
    );
    assert.deepEqual(locateCalls, ["channel-reply:rep-old", "request-card:environment_variable:req-1"]);
  });

  it("prefers explicit question attachmentId over replyId when locating an owner_decision card", async () => {
    const locatedAttachments: string[] = [];
    const thread = {
      store: {
        thread: { id: "router-main", origin: "router" },
        conversationRuns: [{ run: { id: "run-1", state: "completed" } }],
        messages: [
          { id: "msg-ref-1", runId: "run-1", role: "user", kind: "text", text: "Check deploy" },
        ],
        hasMore: false,
      },
      locateMessage: () => false,
      revealMessage: async () => false,
    };

    const ok = await revealTaskConversationTarget({
      thread: thread as never,
      anchor: {
        routerConversationId: "router-main",
        runId: "run-1",
        messageId: "msg-ref-1",
        replyId: "rep-ask-1",
        attachmentId: "question:rep-ask-1",
      },
      replies: [
        {
          id: "rep-ask-1",
          routerConversationId: "router-main",
          runId: "run-1",
          channel: "web",
          kind: "question",
          text: "Deploy to prod?",
          question: {
            id: "q-1",
            kind: "owner_decision",
            decisionState: "pending",
            prompt: "Deploy to prod?",
            pending: true,
            options: [],
          },
        } as never,
      ],
      locateAttachment: (id) => {
        locatedAttachments.push(id);
        return id === "question:rep-ask-1";
      },
      signal: new AbortController().signal,
    });

    assert.equal(ok, true);
    assert.deepEqual(locatedAttachments, ["question:rep-ask-1"]);
  });

  it("handles question and request-card targets passed via messageId and waits for in-window mount", async () => {
    const locateCalls: string[] = [];
    let mountChecks = 0;
    const thread = {
      store: {
        thread: { id: "router-main", origin: "router" },
        conversationRuns: [],
        messages: [
          {
            id: "ref-q-1",
            runId: "run-q-1",
            kind: "reference",
            reference: { refKind: "router_reply", refId: "q-1" },
          },
        ],
        hasMore: false,
      },
      locateMessage: async (id: string) => {
        locateCalls.push(id);
        return true;
      },
      revealMessage: () => {},
    };

    // In-window reference whose attachment mounts asynchronously on the 2nd check.
    const questionHit = await revealTaskConversationTarget({
      thread: thread as never,
      anchor: { routerConversationId: "router-main", messageId: "question:q-1" },
      replies: [],
      locateAttachment: (id) => {
        mountChecks += 1;
        return id === "question:q-1" && mountChecks >= 2;
      },
      signal: new AbortController().signal,
    });
    assert.equal(questionHit, true);
    assert.equal(locateCalls.length, 0);

    // Off-window request-card passed via messageId uses locateMessage instead of text-only lookup.
    const cardHit = await revealTaskConversationTarget({
      thread: thread as never,
      anchor: { routerConversationId: "router-main", messageId: "request-card:connector:c-1" },
      replies: [],
      locateAttachment: () => false,
      signal: new AbortController().signal,
    });
    assert.equal(cardHit, true);
    assert.deepEqual(locateCalls, ["request-card:connector:c-1"]);
  });

  it("falls back to Run text lookup when skipDirectLocate is set for legacy pre-reference replies", async () => {
    const revealed: string[] = [];
    const thread = {
      store: {
        thread: { id: "router-main", origin: "router" },
        conversationRuns: [{ run: { id: "run-legacy", state: "completed" } }],
        messages: [
          {
            id: "msg-legacy",
            threadId: "router-main",
            runId: "run-legacy",
            role: "assistant",
            kind: "text",
            ordinal: "1",
            textBody: { text: "Legacy reply" },
            semantics: { userVisibleAssistantResponse: true },
          },
        ],
        hasMore: false,
      },
      locateMessage: async () => {
        throw new Error("should not call locateMessage when skipDirectLocate is true");
      },
      revealMessage: (id: string) => {
        revealed.push(id);
      },
    };
    const anchor = {
      routerConversationId: "router-main",
      replyId: "rep-legacy",
      runId: "run-legacy",
    };
    assert.equal(
      revealTaskConversationTarget({
        thread: thread as never,
        anchor,
        replies: [],
        locateAttachment: () => false,
        skipDirectLocate: true,
        signal: new AbortController().signal,
      }),
      true,
    );
    assert.deepEqual(revealed, ["msg-legacy"]);

    // attachmentOnly never falls back to a text message.
    assert.equal(
      revealTaskConversationTarget({
        thread: thread as never,
        anchor: { ...anchor, attachmentOnly: true },
        replies: [],
        locateAttachment: () => false,
        skipDirectLocate: true,
        signal: new AbortController().signal,
      }),
      false,
    );
  });

  it("locates real hex reference message IDs both in-window and after locateMessage", async () => {
    const hexRefId = "0123456789abcdef0123456789abcdef";
    const revealed: string[] = [];
    const located: string[] = [];
    const refMsg = {
      id: hexRefId,
      threadId: "router-archived",
      runId: "run-im",
      role: "system",
      kind: "reference",
      ordinal: "2",
      reference: { refKind: "router_reply", refId: "rep-im-1" },
    };
    const inWindowThread = {
      store: {
        thread: { id: "router-archived", origin: "router" },
        conversationRuns: [{ run: { id: "run-im", state: "completed" } }],
        messages: [refMsg],
        hasMore: false,
      },
      locateMessage: async () => {
        throw new Error("should not call locateMessage when reference is already in window");
      },
      revealMessage: (id: string) => {
        revealed.push(id);
      },
    };
    assert.equal(
      revealTaskConversationTarget({
        thread: inWindowThread as never,
        anchor: { routerConversationId: "router-archived", messageId: hexRefId, runId: "run-im" },
        replies: [],
        suppressedNativeReplyRunIds: ["run-im"],
        signal: new AbortController().signal,
      }),
      true,
    );
    assert.deepEqual(revealed, [hexRefId]);

    const offWindowThread = {
      store: {
        thread: { id: "router-archived", origin: "router" },
        conversationRuns: [] as unknown[],
        messages: [] as unknown[],
        hasMore: true,
      },
      locateMessage: async (id: string) => {
        located.push(id);
        offWindowThread.store.messages = [refMsg];
        return true;
      },
      revealMessage: () => {},
    };
    assert.equal(
      await revealTaskConversationTarget({
        thread: offWindowThread as never,
        anchor: { routerConversationId: "router-archived", messageId: hexRefId, runId: "run-im" },
        replies: [],
        suppressedNativeReplyRunIds: ["run-im"],
        signal: new AbortController().signal,
      }),
      true,
    );
    assert.deepEqual(located, [hexRefId]);

    // guest_conversation references are not rendered in the archived drawer, so locate must not report a false hit.
    const guestHexId = "fedcba9876543210fedcba9876543210";
    const guestThread = {
      store: {
        thread: { id: "router-archived", origin: "router" },
        conversationRuns: [],
        messages: [{ id: guestHexId, runId: "", role: "system", kind: "reference", ordinal: "3", reference: { refKind: "guest_conversation", refId: "guest-1" } }],
        hasMore: false,
      },
      locateMessage: async () => true,
      revealMessage: () => {},
    };
    assert.equal(
      revealTaskConversationTarget({
        thread: guestThread as never,
        anchor: { routerConversationId: "router-archived", messageId: guestHexId },
        replies: [],
        signal: new AbortController().signal,
      }),
      false,
    );
  });
});
