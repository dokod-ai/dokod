import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DokodRequestError } from "@dokod/sdk";

const I18N_STUB_URL =
  "data:text/javascript,export function formatLocaleNumber(n){return String(n);} export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error(){}, success(){} };";
const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export async function readLocalReadCache(){return null;} export function writeLocalReadCache(){} export function getLocalReadCacheAccount(){return '';} export function getLocalReadCacheClearGeneration(){return 0;} export function isLocalReadCacheAccountCurrentForPersist(){return true;} export function onLocalReadCacheCleared(){return () => {};}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/localReadCache")) {
      return { url: LOCAL_CACHE_STUB_URL, shortCircuit: true };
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

const { ThreadService } = await import("./threadService.ts");
const { countMessageQuoteMentions } = await import("../domain/messageQuoteMentions.ts");

interface AcceptInputCall {
  readonly inputId: string;
  readonly content?: readonly { readonly type: string; readonly text?: string }[];
  readonly mentions?: { readonly messageQuotes?: readonly Record<string, unknown>[] };
  readonly questionAnswer?: { readonly replyId: string; readonly optionId?: string };
}

function createService(
  onAcceptInput: (req: AcceptInputCall) => Promise<unknown>,
  origin: "task" | "router" = "task",
) {
  const thread = { id: "th-inline", title: "Inline Quotes", status: "open", origin };
  const page = {
    thread,
    changeCursor: "1",
    runs: [],
    interactions: [],
    messages: [],
    hasMore: false,
    nextHistoryCursor: "",
  };
  const service = new ThreadService(
    {
      thread: async () => thread,
      snapshot: async () => page,
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
      acceptInput: async (
        _threadId: string,
        inputId: string,
        content: readonly { readonly type: string; readonly text?: string }[],
        _signal: AbortSignal,
        _replyTo: unknown,
        _deliveryMode: unknown,
        mentions?: { readonly messageQuotes?: readonly Record<string, unknown>[] },
      ) => onAcceptInput({ inputId, content, mentions }),
      routerInputs: {
        acceptInput: async (
          _routerId: string,
          inputId: string,
          content: readonly { readonly type: string; readonly text?: string }[],
          _signal: AbortSignal,
          _replyTo: unknown,
          _deliveryMode: unknown,
          mentions?: { readonly messageQuotes?: readonly Record<string, unknown>[] },
          questionAnswer?: { readonly replyId: string; readonly optionId?: string },
        ) => onAcceptInput({ inputId, content, mentions, questionAnswer }),
      },
    } as never,
    thread as never,
    "client",
    () => undefined,
    () => undefined,
  );
  if (origin === "router") service.configureRouterConversation("rc-main");
  return service;
}

describe("ThreadService inline message quotes", () => {
  it("inserts bare placeholders with sidecar payloads, prunes removed quotes, and sends structured mentions", async () => {
    const submitted: AcceptInputCall[] = [];
    const service = createService(async (req) => {
      submitted.push(req);
      return {
        inputId: req.inputId,
        version: "1",
        text: req.content?.[0]?.text ?? "",
        state: "queued",
        content: req.content ?? [],
        messageQuotes: req.mentions?.messageQuotes ?? [],
      };
    });
    try {
      await service.refresh();
      const focusBefore = service.store.composerFocusRevision;

      assert.equal(
        service.insertMessageQuote({
          messageId: "m-1",
          role: "assistant",
          text: "rate limit is 100/min",
          startOffset: 0,
          endOffset: 21,
          scope: "excerpt",
        }),
        true,
      );
      // Should not bump composerFocusRevision (which forces focus to end of doc).
      assert.equal(service.store.composerFocusRevision, focusBefore);

      const inserted1 = service.takeComposerInsert();
      assert.ok(inserted1);
      assert.ok(!inserted1.includes("?payload="), "bare placeholder must not embed JSON payload in URL");
      const [id1] = Object.keys(service.store.draftMessageQuotes);
      assert.ok(id1);
      assert.ok(inserted1.includes(`mention://message-quote/${id1}`));

      // Simulate editor applying the insert and adding user text.
      service.changeText(`${inserted1}raise to 500/min`, true);
      assert.equal(Object.keys(service.store.draftMessageQuotes).length, 1);

      // Insert a second quote then delete it from the editor text -> sidecar should prune it.
      assert.equal(
        service.insertMessageQuote({
          messageId: "m-2",
          role: "assistant",
          text: "temporary quote",
          scope: "excerpt",
        }),
        true,
      );
      const inserted2 = service.takeComposerInsert();
      assert.ok(inserted2);
      service.changeText(`${inserted1}raise to 500/min ${inserted2}`, true);
      assert.equal(Object.keys(service.store.draftMessageQuotes).length, 2);

      service.changeText(`${inserted1}raise to 500/min`, true);
      assert.deepEqual(Object.keys(service.store.draftMessageQuotes), [id1]);

      await service.send("queue");
      assert.deepEqual(service.store.draftMessageQuotes, {});
      assert.equal(submitted.length, 1);
      assert.equal(submitted[0]?.content?.[0]?.text, `${inserted1}raise to 500/min`);
      assert.deepEqual(submitted[0]?.mentions?.messageQuotes, [
        {
          id: id1,
          messageId: "m-1",
          role: "assistant",
          text: "rate limit is 100/min",
          startOffset: 0,
          endOffset: 21,
          scope: "excerpt",
        },
      ]);
    } finally {
      service.dispose();
    }
  });

  it("enforces the 32-quote cap deterministically without counting code spans and reports commandError", async () => {
    const service = createService(async () => ({}));
    try {
      await service.refresh();
      // Code span mentioning the URI must not count toward the 32-quote cap.
      service.changeText("See `[fake](mention://message-quote/code-only)` in docs.", true);
      assert.equal(countMessageQuoteMentions(service.store.text), 0);

      for (let i = 0; i < 32; i += 1) {
        assert.equal(
          service.insertMessageQuote({
            messageId: "m-1",
            role: "assistant",
            text: `snippet ${i}`,
            scope: "excerpt",
          }),
          true,
        );
      }
      const revBefore = service.store.commandErrorRevision ?? 0;
      assert.equal(
        service.insertMessageQuote({
          messageId: "m-1",
          role: "assistant",
          text: "overflow",
          scope: "excerpt",
        }),
        false,
      );
      assert.equal(service.store.commandError, "agent.errors.maxQuotesExceeded");
      assert.ok((service.store.commandErrorRevision ?? 0) > revBefore);
    } finally {
      service.dispose();
    }
  });

  it("restores draft text and sidecar quote payloads when submission is rejected", async () => {
    const service = createService(async () => {
      throw new DokodRequestError("rejected", { status: 400, uncertain: false });
    });
    try {
      await service.refresh();
      service.insertMessageQuote({
        messageId: "m-9",
        role: "assistant",
        text: "original clause",
        startOffset: 4,
        endOffset: 19,
        scope: "excerpt",
      });
      const inserted = service.takeComposerInsert()!;
      const [id] = Object.keys(service.store.draftMessageQuotes);
      assert.ok(id);
      service.changeText(`${inserted}rewrite this`, true);

      await service.send("queue");
      assert.equal(service.store.text, `${inserted}rewrite this`);
      assert.equal(service.store.draftMessageQuotes[id]?.text, "original clause");
    } finally {
      service.dispose();
    }
  });

  it("does not echo a duplicate user bubble or queued card for explicit questionAnswer submissions", async () => {
    const submitted: AcceptInputCall[] = [];
    const gate = Promise.withResolvers<unknown>();
    const service = createService(async (req) => {
      submitted.push(req);
      return gate.promise;
    }, "router");
    try {
      await service.refresh();
      const sendPromise = service.sendTextPreservingDraft("Ship staging first", "queue", {
        questionAnswer: { replyId: "rep-1" },
      });
      assert.ok(sendPromise);
      assert.equal(service.store.messages.length, 0);
      assert.equal(service.store.queuedInputs.length, 0);

      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(submitted.length, 1);
      gate.resolve({
        inputId: submitted[0]!.inputId,
        version: "1",
        text: "Ship staging first",
        state: "queued",
        content: [{ type: "text", text: "Ship staging first" }],
      });
      await sendPromise;
      assert.equal(service.store.messages.length, 0);
      assert.equal(service.store.queuedInputs.length, 0);
      assert.deepEqual(submitted[0]?.questionAnswer, { replyId: "rep-1" });
    } finally {
      service.dispose();
    }
  });

  it("supports custom chip labels on insertMessageQuote while preserving full payload text in draftMessageQuotes", async () => {
    const service = createService(async () => ({}), "router");
    try {
      await service.refresh();
      const insertedOk = service.insertMessageQuote(
        {
          messageId: "question:rep-42",
          role: "assistant",
          text: "是否先单独发布服务端 auth-service v2.14？\n已选：先发服务端",
          scope: "excerpt",
        },
        { label: "已选「先发服务端」" },
      );
      assert.equal(insertedOk, true);
      const inserted = service.takeComposerInsert();
      assert.ok(inserted);
      const [id] = Object.keys(service.store.draftMessageQuotes);
      assert.ok(id);
      assert.ok(
        inserted.includes(`[@已选「先发服务端」](mention://message-quote/${id})`),
        `expected custom label in placeholder, got: ${inserted}`,
      );
      assert.equal(
        service.store.draftMessageQuotes[id]?.text,
        "是否先单独发布服务端 auth-service v2.14？\n已选：先发服务端",
      );
    } finally {
      service.dispose();
    }
  });
});
