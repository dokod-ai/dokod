import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { beforeEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DokodClientError, DokodRequestError, DokodServerError } from "@dokod/sdk";

const I18N_STUB_URL =
  "data:text/javascript,export function formatLocaleNumber(n){return String(n);} export function t(key){return key;} export function formatLocaleDateTime(v){return String(v ?? '');} export function getDokodLocale(){return 'en';}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toast = { error(){}, success(){} };";
const LOCAL_CACHE_STUB_URL =
  "data:text/javascript,export async function readLocalReadCache(){return null;} export function writeLocalReadCache(){} export function getLocalReadCacheAccount(){return 'acct';} export function getLocalReadCacheClearGeneration(){return 0;} export function isLocalReadCacheAccountCurrentForPersist(){return true;} export function onLocalReadCacheCleared(){return () => {};}";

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

const stored = new Map<string, string>();
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    },
  }),
});

const { ThreadService } = await import("./threadService.ts");

type Accept = (text: string) => Promise<unknown>;

/** The main conversation, as a page that was just loaded shows it. */
async function openMain(options: { accept?: Accept; upload?: (file: File) => Promise<string>; readOnlyReason?: string; port?: object } = {}) {
  const thread = { id: "th-main", title: "Main", status: "open", origin: "router", readOnlyReason: options.readOnlyReason };
  const page = { thread, changeCursor: "1", runs: [], interactions: [], messages: [], hasMore: false, nextHistoryCursor: "" };
  const service = new ThreadService(
    {
      thread: async () => thread,
      snapshot: async () => page,
      queuedInputs: async () => ({ queuedInputs: [] }),
      changes: async () => ({ changes: [], afterCursor: "1", throughCursor: "1", hasMore: false }),
      uploadFile: async (file: File) => (options.upload ? options.upload(file) : `res-${file.name}`),
      routerInputs: {
        acceptInput: async (_id: string, inputId: string, content: readonly { readonly text?: string }[]) => {
          const text = content.find((part) => part.text)?.text ?? "";
          await options.accept?.(text);
          return { inputId, version: "1", text, state: "queued", content };
        },
      },
      ...options.port,
    } as never,
    thread as never,
    "client",
    () => undefined,
    () => undefined,
  );
  service.configureRouterConversation("rc-main");
  await service.refresh();
  return service;
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 10));
const names = (service: { store: { attachments: readonly { name: string; status: string }[] } }) =>
  service.store.attachments.map((item) => `${item.name} ${item.status}`);

describe("ThreadService drafts of Matters", () => {
  beforeEach(() => {
    // Writes what the last test left waiting, so none of it lands in this one.
    globalThis.window.dispatchEvent(new Event("pagehide"));
    stored.clear();
  });

  it("keeps the main draft and each Matter's draft apart, also over a reload", async () => {
    let service = await openMain();
    service.changeText("main draft", true);
    service.focusMatter("mat_a");
    assert.equal(service.store.text, "");
    service.insertMessageQuote({ messageId: "m-1", role: "assistant", text: "quoted line", scope: "excerpt" });
    const matterText = `${service.takeComposerInsert()}about a`;
    service.changeText(matterText, true);
    service.focusMatter("mat_b");
    service.changeText("sent in b", true);
    await service.send("queue");
    service.focusMatter("");
    assert.equal(service.store.text, "main draft");
    service.focusMatter("mat_b");
    assert.equal(service.store.text, "");
    service.dispose();

    service = await openMain();
    assert.equal(service.store.text, "main draft");
    service.focusMatter("mat_a");
    assert.equal(service.store.text, matterText);
    assert.deepEqual(Object.values(service.store.draftMessageQuotes).map((quote) => quote.text), ["quoted line"]);
    service.changeText("", true);
    service.dispose();

    service = await openMain();
    service.focusMatter("mat_a");
    assert.equal(service.store.text, "");
    service.dispose();
  });

  it("returns a refused message to the draft it was sent from", async (t) => {
    const refused = Promise.withResolvers<never>();
    const service = await openMain({ accept: () => refused.promise });
    t.after(() => service.dispose());
    service.changeText("main draft", true);
    service.focusMatter("mat_a");
    service.changeText("for a", true);
    const send = service.send("queue");
    service.focusMatter("");
    service.changeText("main draft, longer", true);
    refused.reject(new DokodRequestError("rejected", { status: 400, uncertain: false }));
    await send;
    assert.equal(service.store.text, "main draft, longer");
    service.focusMatter("mat_a");
    assert.equal(service.store.text, "for a");
  });

  it("returns a message to the open draft when its Matter no longer exists", async (t) => {
    const refused = Promise.withResolvers<never>();
    const service = await openMain({ accept: () => refused.promise });
    t.after(() => service.dispose());
    service.focusMatter("mat_gone");
    service.changeText("for the gone one", true);
    const send = service.send("queue");
    service.focusMatter("");
    refused.reject(new DokodServerError("no such matter", 200, "NOT_FOUND"));
    await send;
    assert.equal(service.store.text, "for the gone one");
  });

  it("finishes an upload of a draft that is set aside, and leaves it out of other sends", async (t) => {
    const upload = Promise.withResolvers<string>();
    const service = await openMain({ upload: () => upload.promise });
    t.after(() => service.dispose());
    service.focusMatter("mat_a");
    service.addFiles([new File(["a"], "a.txt")]);
    await settle();
    service.focusMatter("");
    assert.deepEqual(names(service), []);
    service.changeText("from main", true);
    await service.send("queue");
    upload.resolve("res-a");
    await settle();
    service.focusMatter("mat_a");
    assert.deepEqual(names(service), ["a.txt ready"]);
  });

  it("adds the draft of a merged Matter to the one it went into", async (t) => {
    const service = await openMain();
    t.after(() => service.dispose());
    service.focusMatter("mat_b");
    service.changeText("about b", true);
    service.focusMatter("mat_a");
    service.changeText("about a", true);
    service.moveMatterDraft("mat_a", "mat_b");
    assert.equal(service.store.text, "about b\nabout a");
    service.focusMatter("mat_a");
    assert.equal(service.store.text, "");
    service.focusMatter("");
    service.moveMatterDraft("mat_b", "");
    assert.equal(service.store.text, "about b\nabout a");
  });

  it("adds the draft of a merged Matter that was not opened since the reload", async (t) => {
    let service = await openMain();
    service.focusMatter("mat_a");
    service.changeText("about a", true);
    service.focusMatter("mat_b");
    service.changeText("about b", true);
    service.dispose();

    service = await openMain();
    t.after(() => service.dispose());
    service.moveMatterDraft("mat_a", "mat_b");
    service.focusMatter("mat_b");
    assert.equal(service.store.text, "about b\nabout a");
    service.focusMatter("mat_a");
    assert.equal(service.store.text, "");
  });
});

describe("ThreadService draft of a Thread that takes no input", () => {
  beforeEach(() => {
    globalThis.window.dispatchEvent(new Event("pagehide"));
    stored.clear();
  });

  it("hides the draft while the status refuses input, and shows it again after", async () => {
    let service = await openMain();
    service.changeText("unsent", true);
    service.noteThreadStatus("deleted");
    assert.equal(service.store.text, "");
    service.changeText("typed into a composer that is off", true);
    assert.equal(service.store.text, "");
    service.noteThreadStatus("open");
    assert.equal(service.store.text, "unsent");
    service.noteThreadStatus("deleted");
    service.dispose();

    service = await openMain();
    assert.equal(service.store.text, "unsent");
    service.dispose();
  });

  it("keeps the saved draft through a page that opens the Thread read-only", async () => {
    let service = await openMain();
    service.changeText("unsent", true);
    service.dispose();

    service = await openMain({ readOnlyReason: "archived_router" });
    assert.equal(service.store.text, "");
    service.focusMatter("mat_a");
    service.focusMatter("");
    assert.equal(service.store.text, "");
    service.dispose();

    service = await openMain();
    assert.equal(service.store.text, "unsent");
    service.dispose();
  });
});

describe("ThreadService draft of a message taken back from the queue", () => {
  beforeEach(() => {
    globalThis.window.dispatchEvent(new Event("pagehide"));
    stored.clear();
  });

  const refused = new DokodServerError("changed meanwhile", 200, "ABORTED");
  const timedOut = new DokodClientError("timed out", 0, "REQUEST_TIMEOUT", true);
  const outcomes = [
    { outcome: "is confirmed", state: "canceled" },
    { outcome: "is refused", error: refused, state: "queued" },
    { outcome: "takes effect but times out", error: timedOut, state: "canceled" },
    { outcome: "times out without effect", error: timedOut, state: "queued" },
    { outcome: "times out and the message has started", error: timedOut, state: "admitted" },
  ];
  const composers = [
    { composer: "an empty composer", typed: "" },
    { composer: "a draft", typed: "unsent" },
    { composer: "a draft the user then leaves for another Matter", typed: "unsent", leaves: true },
  ];
  for (const { outcome, error, state } of outcomes) {
    for (const { composer, typed, leaves } of composers) {
      it(`keeps the text in one place when taking it back into ${composer} ${outcome}`, async (t) => {
        const answer = Promise.withResolvers<void>();
        const message = {
          inputId: "in-1", threadId: "th-main", version: "1", state: "queued", acceptedOrder: "1", acceptedAtUnixMs: "1",
          content: [{ type: "text", text: "queued text" }, { type: "file", attachmentId: "att-1", name: "a.txt" }],
        };
        const port = {
          queuedInputs: async () => ({ queuedInputs: message.state === "queued" ? [message] : [] }),
          queuedInput: async () => message,
          cancelQueuedInput: async () => {
            await answer.promise;
            message.state = state;
            if (error) throw error;
            return message;
          },
        };
        const joined = typed ? `${typed}\nqueued text` : "queued text";
        const takenBack = state === "canceled";
        const assertOnePlace = () => {
          assert.equal(service.store.text, takenBack ? joined : typed);
          assert.deepEqual(service.store.queuedInputs.map((item) => item.text), state === "queued" ? ["queued text"] : []);
        };

        let service = await openMain({ port });
        t.after(() => service.dispose());
        service.changeText("main draft", true);
        service.focusMatter("mat_a");
        service.changeText(typed, true);
        const edit = service.editQueuedInput("in-1");
        assert.equal(service.store.text, joined);
        assert.equal(service.store.queuedInputs.length, 0);
        if (leaves) service.focusMatter("");
        answer.resolve();
        await edit;
        service.focusMatter("mat_a");
        assertOnePlace();
        assert.deepEqual(names(service), takenBack ? ["a.txt ready"] : []);
        globalThis.window.dispatchEvent(new Event("pagehide"));
        service.dispose();

        service = await openMain({ port });
        assert.equal(service.store.text, "main draft");
        service.focusMatter("mat_a");
        assertOnePlace();
      });
    }
  }
});
