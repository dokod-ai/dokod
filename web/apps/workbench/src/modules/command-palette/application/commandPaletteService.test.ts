import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../assistant/contract" && context.parentURL?.startsWith("file:")) {
      const pr = new URL("../../assistant/domain/taskPullRequests.ts", context.parentURL);
      return { url: pathToFileURL(fileURLToPath(pr)).href, shortCircuit: true };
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

const { CommandPalette } = await import("./commandPaletteService.ts");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeThread(id: string, title: string) {
  return {
    id,
    title,
    status: "active",
    agentKey: "codex",
    agentComputerId: "computer-1",
    createdAt: "2026-12-12T10:00:00Z",
    updatedAt: "2026-12-12T10:00:00Z",
  };
}

function makePreviewSnapshot(threadId: string) {
  return {
    thread: makeThread(threadId, `Thread ${threadId}`),
    messages: [],
    runs: [],
    changeCursor: "1",
  };
}

function createPalette(options?: {
  now?: () => number;
  threads?: ReturnType<typeof makeThread>[];
  onSearchThreads?: (
    text: string,
    signal: AbortSignal,
    cursor?: string,
    status?: "open" | "closed",
  ) => Promise<{ hits: unknown[]; truncated: boolean; nextCursor?: string }>;
  onSearchOutputs?: (
    text: string,
    signal: AbortSignal,
    cursor?: string,
  ) => Promise<{ items: unknown[]; nextCursor?: string }>;
  onSearchSources?: (
    query: string,
    signal: AbortSignal,
    cursor?: string,
  ) => Promise<{ items: unknown[]; total: number; nextCursor?: string }>;
  onPreview?: (threadId: string) => Promise<ReturnType<typeof makePreviewSnapshot>>;
}) {
  const recent = options?.threads ?? [makeThread("t-1", "Alpha task"), makeThread("t-2", "Beta task")];
  const workbench = {
    store: { threadsById: Object.fromEntries(recent.map((item) => [item.id, item])) },
    peekThread: (id: string) => recent.find((item) => item.id === id),
    view: { store: { showRouterThreads: false } },
    openById: async () => undefined,
  };
  let previewCalls = 0;
  let outputsCalls = 0;
  const api = {
    threads: async (
      text: string,
      _includeRouter: boolean,
      status: "open" | "closed",
      signal: AbortSignal,
      cursor?: string,
    ) => {
      if (options?.onSearchThreads) return options.onSearchThreads(text, signal, cursor, status);
      if (text === "") {
        return {
          hits: recent.map(item => ({
            threadId: item.id,
            title: item.title,
            threadOrigin: item.origin,
            matchKind: "title" as const,
            createdAtMs: Date.parse(item.createdAt) || 0,
          })),
          truncated: false,
        };
      }
      return { hits: [], truncated: false };
    },
    outputs: async (text: string, signal: AbortSignal, cursor?: string) => {
      outputsCalls += 1;
      return options?.onSearchOutputs ? options.onSearchOutputs(text, signal, cursor) : { items: [] };
    },
    sources: async (query: string, signal: AbortSignal, cursor?: string) =>
      options?.onSearchSources ? options.onSearchSources(query, signal, cursor) : { items: [], total: 0 },
    preview: async (target: { readonly threadId: string; readonly threadOrigin?: string; readonly messageId?: string }) => {
      previewCalls += 1;
      const snapshot = options?.onPreview
        ? await options.onPreview(target.threadId)
        : makePreviewSnapshot(target.threadId);
      return { kind: "thread" as const, snapshot };
    },
  };
  const navigation = {
    openFile: () => undefined,
    openSurface: () => undefined,
  };
  const palette = new CommandPalette(
    workbench as never,
    api as never,
    navigation as never,
    options?.now,
  );
  return { palette, getPreviewCalls: () => previewCalls, getOutputsCalls: () => outputsCalls };
}

describe("CommandPalette groups", () => {
});

describe("CommandPalette loading & previewCache", () => {
  it("does not set loading=true synchronously before the debounce window fires", async () => {
    const searchGate = deferred<{ hits: []; truncated: boolean }>();
    const { palette } = createPalette({
      onSearchThreads: () => searchGate.promise,
    });
    palette.open();

    palette.setQuery("alpha");
    assert.equal(palette.store.loading, false, "loading must stay false during debounce");

    palette.flushSearch();
    assert.equal(palette.store.loading, true, "loading turns true once the request actually fires");

    searchGate.resolve({ hits: [], truncated: false });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(palette.store.loading, false);
    palette.dispose();
  });

  it("reports pending results on the Archived and Sources tabs until the new query answers", async () => {
    const { palette } = createPalette();
    palette.open("archived");
    await new Promise((r) => setTimeout(r, 10));
    for (const tab of ["archived", "sources"] as const) {
      palette.setActiveTab(tab);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(palette.resultsPending(), false);
      palette.setQuery(`${tab} query`);
      assert.equal(palette.resultsPending(), true, "typed, not sent");
      palette.flushSearch();
      assert.equal(palette.resultsPending(), true, "sent, not answered");
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(palette.resultsPending(), false);
    }
    palette.dispose();
  });

  it("keeps the preview through typing and reads only the first new result", async () => {
    const first = deferred<ReturnType<typeof makePreviewSnapshot>>();
    const hits = (...ids: string[]) => ({ hits: ids.map(id => ({ threadId: id, title: id, threadOrigin: "task", createdAtMs: 0 })), truncated: false });
    const read: string[] = [];
    const { palette } = createPalette({
      onSearchThreads: async text => text === "beta" ? hits("t-2", "t-1") : hits("t-1", "t-2"),
      onPreview: async id => {
        read.push(id);
        return id === "t-1" ? first.promise : makePreviewSnapshot(id);
      },
    });
    palette.open();
    await new Promise((r) => setTimeout(r, 10));
    const shown = () => palette.store.preview.phase === "idle" ? "" : `${palette.store.preview.phase} ${palette.store.preview.key}`;
    assert.equal(shown(), "loading thread:t-1");

    palette.setQuery("alpha");
    palette.flushSearch();
    await new Promise((r) => setTimeout(r, 10));
    first.resolve(makePreviewSnapshot("t-1"));
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(shown(), "ready thread:t-1", "typing must not drop a preview that is still loading");

    palette.setQuery("beta");
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(shown(), "ready thread:t-1", "the earlier preview stays until the search answers");
    palette.flushSearch();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(palette.store.selected, "thread:t-2", "the first new result is selected even when the earlier one is still listed");
    assert.equal(shown(), "ready thread:t-2");
    assert.deepEqual(read, ["t-1", "t-2"]);
    palette.dispose();
  });

  it("retains previewCache across close/reopen within TTL and expires after TTL", async () => {
    let clock = 1_000;
    const { palette, getPreviewCalls } = createPalette({
      now: () => clock,
    });

    palette.open();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(getPreviewCalls(), 1);
    assert.equal(palette.store.preview.phase, "ready");

    palette.close();
    assert.equal(palette.store.preview.phase, "idle");

    // Reopen within 60s TTL -> instant cache hit, no second preview request.
    clock += 10_000;
    palette.open();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(getPreviewCalls(), 1);
    assert.equal(palette.store.preview.phase, "ready");

    // Reopen after 60s TTL -> cache expired, fetches fresh preview.
    palette.close();
    clock += 65_000;
    palette.open();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(getPreviewCalls(), 2);
    palette.dispose();
  });

  it("evicts oldest preview entries beyond the 24-entry LRU cap", async () => {
    let clock = 1_000;
    const threads = Array.from({ length: 26 }, (_, i) => makeThread(`t-${i}`, `Task ${i}`));
    const { palette, getPreviewCalls } = createPalette({
      now: () => clock,
      threads,
    });

    palette.open();
    await new Promise((r) => setTimeout(r, 10));
    // Initially selects t-0 (1 call). Select t-1 through t-24 (24 more calls -> 25 total; t-0 evicted).
    for (let i = 1; i <= 24; i += 1) {
      clock += 10;
      palette.select(`thread:t-${i}`, "keyboard");
      await new Promise((r) => setTimeout(r, 5));
    }
    assert.equal(getPreviewCalls(), 25);

    // t-24 should still be cached (no new call).
    palette.select("thread:t-23", "keyboard");
    assert.equal(getPreviewCalls(), 25);

    // t-0 was evicted, so selecting it triggers a fresh fetch.
    palette.select("thread:t-0", "keyboard");
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(getPreviewCalls(), 26);
    palette.dispose();
  });

  it("offers the voice language action only where voice input can run", () => {
    let opened = 0;
    const build = (navigation: object) => new CommandPalette(
      {
        store: { threads: [] },
        view: { store: { showRouterThreads: false } },
        openById: async () => undefined,
      } as never,
      {
        threads: async () => ({ hits: [], truncated: false }),
        outputs: async () => ({ items: [] }),
        sources: async () => ({ items: [], total: 0 }),
        preview: async (threadId: string) => makePreviewSnapshot(threadId),
      } as never,
      { openFile: () => undefined, openSurface: () => undefined, ...navigation } as never,
    );
    const offered = (palette: InstanceType<typeof CommandPalette>) => palette.store.groups
      .some(group => group.items.some(item => item.key === "action:settingsVoice"));

    const unsupported = build({});
    unsupported.open();
    assert.equal(offered(unsupported), false);
    unsupported.setQuery("语音");
    assert.equal(offered(unsupported), false);
    unsupported.dispose();

    const supported = build({ openVoiceInputLanguages: () => { opened += 1; } });
    supported.open();
    assert.equal(offered(supported), true);
    supported.setQuery("语音");
    assert.equal(offered(supported), true);
    supported.activate("action:settingsVoice");
    assert.equal(opened, 1);
    supported.dispose();
  });

  it("always searches Assistant router conversations regardless of showRouterThreads and groups them separately", async () => {
    let observedIncludeRouter: boolean | null = null;
    let openedRouter: { threadId: string; messageId?: string; terms?: readonly string[] } | null = null;
    const recent = [makeThread("task-1", "Deploy fix")];
    const workbench = {
      store: { threadsById: Object.fromEntries(recent.map((item) => [item.id, item])) },
      peekThread: (id: string) => recent.find((item) => item.id === id),
      view: { store: { showRouterThreads: false } },
      openById: async () => undefined,
    };
    const api = {
      threads: async (_query: string, includeRouter: boolean) => {
        observedIncludeRouter = includeRouter;
        return {
          hits: [
            {
              threadId: "router-main-1",
              title: "主对话",
              threadOrigin: "router",
              matchKind: "body" as const,
              createdAtMs: 2_000,
              bodyMatch: {
                messageId: "msg-42",
                runId: "run-1",
                authorRole: "assistant",
                atMs: 2_000,
                snippet: "…deployment checklist updated…",
              },
            },
            {
              threadId: "task-1",
              title: "Deploy fix",
              threadOrigin: "task",
              matchKind: "title" as const,
              createdAtMs: 1_000,
            },
          ],
          truncated: false,
        };
      },
      outputs: async () => {
        outputsCalls += 1;
        return { items: [] };
      },
      sources: async () => ({ items: [], total: 0 }),
      preview: async (threadId: string) => makePreviewSnapshot(threadId),
    };
    let outputsCalls = 0;
    const navigation = {
      openFile: () => undefined,
      openSurface: () => undefined,
      listAssistantThreads: () => [
        { threadId: "router-main-1", title: "主对话", createdAtMs: 2_000 },
      ],
      openRouterThread: (
        threadId: string,
        options?: { readonly messageId?: string; readonly terms?: readonly string[] },
      ) => {
        openedRouter = { threadId, messageId: options?.messageId, terms: options?.terms };
        return true;
      },
    };
    const palette = new CommandPalette(workbench as never, api as never, navigation as never);
    palette.open();
    palette.setQuery("deploy");
    palette.flushSearch();
    await new Promise((r) => setTimeout(r, 15));

    assert.equal(observedIncludeRouter, true);
    assert.equal(outputsCalls, 0, "searching on tasks tab must never call outputs API");
    const groupIds = palette.store.groups.map((g) => g.id);
    assert.ok(groupIds.includes("assistantThreads"));
    assert.ok(groupIds.includes("threads"));

    palette.activate("thread:router-main-1");
    assert.deepEqual(openedRouter, {
      threadId: "router-main-1",
      messageId: "msg-42",
      terms: ["deploy"],
    });
    palette.dispose();
  });

  it("preserves runId/authorRole for Router body hits without conversationMessageId and awaits async openRouterThread without falling back to Tasks drawer", async () => {
    let openedRouter:
      | {
          threadId: string;
          messageId?: string;
          runId?: string;
          authorRole?: string;
          terms?: readonly string[];
        }
      | null = null;
    let fallbackDrawerCalls = 0;
    const workbench = {
      store: { threadsById: {} },
      peekThread: () => undefined,
      openById: async () => {
        fallbackDrawerCalls += 1;
      },
    };
    const api = {
      threads: async () => ({
        hits: [
          {
            threadId: "router-side-99",
            title: "Side chat outside first page",
            threadOrigin: "router",
            matchKind: "body" as const,
            createdAtMs: 5_000,
            bodyMatch: {
              runId: "run-router-7",
              authorRole: "user",
              atMs: 5_000,
              snippet: "…quarterly budget numbers…",
            },
          },
        ],
        truncated: false,
      }),
      outputs: async () => ({ items: [] }),
      sources: async () => ({ items: [], total: 0 }),
      preview: async (threadId: string) => makePreviewSnapshot(threadId),
    };
    const navigation = {
      openFile: () => undefined,
      openSurface: () => undefined,
      listAssistantThreads: () => [],
      openRouterThread: async (
        threadId: string,
        options?: {
          readonly messageId?: string;
          readonly runId?: string;
          readonly authorRole?: string;
          readonly terms?: readonly string[];
        },
      ) => {
        await new Promise((r) => setTimeout(r, 10));
        openedRouter = {
          threadId,
          messageId: options?.messageId,
          runId: options?.runId,
          authorRole: options?.authorRole,
          terms: options?.terms,
        };
        return true;
      },
    };
    const palette = new CommandPalette(workbench as never, api as never, navigation as never);
    palette.open();
    palette.setQuery("budget");
    palette.flushSearch();
    await new Promise((r) => setTimeout(r, 15));

    palette.activate("thread:router-side-99");
    await new Promise((r) => setTimeout(r, 25));

    assert.equal(fallbackDrawerCalls, 0);
    assert.deepEqual(openedRouter, {
      threadId: "router-side-99",
      messageId: undefined,
      runId: "run-router-7",
      authorRole: "user",
      terms: ["budget"],
    });
    palette.dispose();
  });

  it("keeps selection and preview synchronized across tabs, never fetches thread previews on outputs/sources, and defers server search on local tabs (I1/I3)", async () => {
    const searchGate = deferred<{
      hits: Array<{
        threadId: string;
        title: string;
        threadOrigin: string;
        matchKind: "title";
        createdAtMs: number;
      }>;
      truncated: boolean;
    }>();
    let searchCalls = 0;
    const { palette, getPreviewCalls } = createPalette({
      onSearchThreads: (text: string) => {
        if (!text) {
          return Promise.resolve({
            hits: [
              {
                threadId: "t-1",
                title: "Alpha task",
                threadOrigin: "task",
                matchKind: "title" as const,
                createdAtMs: 1_000,
              },
            ],
            truncated: false,
          });
        }
        searchCalls += 1;
        return searchGate.promise as never;
      },
    });
    try {
      palette.open();
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(getPreviewCalls(), 1);

      // Start a search on Tasks tab, then switch to Outputs before the response lands.
      palette.setQuery("alpha");
      palette.flushSearch();
      assert.equal(searchCalls, 1);

      palette.setActiveTab("outputs");
      palette.syncVisibleSelection(["output:pr:acme/repo#2620"]);
      assert.equal(palette.store.selected, "output:pr:acme/repo#2620");
      assert.equal(palette.store.preview.phase, "idle");

      // Async response resolves while Outputs tab is active: must NOT clobber selected or fetch hidden thread preview.
      searchGate.resolve({
        hits: [
          {
            threadId: "t-server-9",
            title: "Alpha Server Task",
            threadOrigin: "task",
            matchKind: "title",
            createdAtMs: 5_000,
          },
        ],
        truncated: false,
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.selected, "output:pr:acme/repo#2620");
      assert.equal(palette.store.preview.phase, "idle");
      assert.equal(getPreviewCalls(), 1, "hidden thread preview must not be fetched on Outputs tab");

      // Typing a new query while on Sources tab must NOT fire server thread search.
      palette.setActiveTab("sources");
      palette.setQuery("macbook");
      palette.flushSearch();
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(searchCalls, 1, "local-only Sources tab must not fire server thread search");
      assert.equal(getPreviewCalls(), 1);

      // Switching back to Tasks tab resumes the deferred query cleanly.
      palette.setActiveTab("tasks");
      assert.equal(searchCalls, 2);
    } finally {
      palette.dispose();
    }
  });

  it("re-fetches remote results when query changes on a local tab and returns to the original query (B2)", async () => {
    const queriedTexts: string[] = [];
    const { palette } = createPalette({
      onSearchThreads: async (text: string) => {
        if (!text) return { hits: [], truncated: false };
        queriedTexts.push(text);
        if (text === "alpha") {
          return {
            hits: [
              {
                threadId: "t-remote-alpha",
                title: "Remote Alpha Result",
                threadOrigin: "task",
                matchKind: "title" as const,
                createdAtMs: 9_000,
              },
            ],
            truncated: false,
          };
        }
        return { hits: [], truncated: false };
      },
    });
    try {
      palette.open();
      palette.setActiveTab("tasks");
      palette.setQuery("alpha");
      palette.flushSearch();
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(queriedTexts, ["alpha"]);
      assert.ok(
        palette.store.groups.some((g) => g.items.some((i) => i.key === "thread:t-remote-alpha")),
        "initial remote search for alpha should populate tasks",
      );

      // Switch to local tab, change query to zzz (clearing local threads), then restore alpha.
      palette.setActiveTab("outputs");
      palette.setQuery("zzz");
      palette.setQuery("alpha");
      assert.deepEqual(queriedTexts, ["alpha"], "local tab must not trigger remote search");

      // Returning to tasks must re-run remote search for alpha so results do not vanish.
      palette.setActiveTab("tasks");
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(queriedTexts, ["alpha", "alpha"]);
      assert.ok(
        palette.store.groups.some((g) => g.items.some((i) => i.key === "thread:t-remote-alpha")),
        "returning to tasks with restored query must re-populate remote results",
      );
    } finally {
      palette.dispose();
    }
  });

  it("never prefetches or calls api.outputs while on tasks tab, and cancels previous tab requests and timers on tab switch", async () => {
    const threadCalls: Array<{ text: string; signal: AbortSignal }> = [];
    const outputCalls: Array<{ text: string; signal: AbortSignal }> = [];
    let threadGate = deferred<{ hits: unknown[]; truncated: boolean }>();
    let outputGate = deferred<{ items: unknown[] }>();
    const { palette } = createPalette({
      onSearchThreads: (text, signal) => {
        if (!text) return Promise.resolve({ hits: [], truncated: false });
        threadCalls.push({ text, signal });
        return threadGate.promise;
      },
      onSearchOutputs: (text, signal) => {
        outputCalls.push({ text, signal });
        return outputGate.promise;
      },
    });
    try {
      // 1. Opening on tasks tab and typing empty/single/multi-char queries must call api.outputs 0 times.
      palette.open();
      assert.equal(palette.store.activeTab, "tasks");
      assert.equal(outputCalls.length, 0);
      assert.equal(palette.store.outputsLoaded, false);

      palette.setQuery("a");
      palette.flushSearch();
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(outputCalls.length, 0, "1-char query on tasks must not call api.outputs");

      threadGate = deferred();
      palette.setQuery("deploy");
      palette.flushSearch();
      const deployCall = threadCalls.at(-1)!;
      assert.equal(deployCall.text, "deploy");
      assert.equal(outputCalls.length, 0, "multi-char query on tasks must not call api.outputs");
      assert.equal(palette.store.outputsLoaded, false);

      // 2. Switching tasks -> outputs aborts in-flight thread search and triggers outputs search.
      palette.setActiveTab("outputs");
      assert.equal(deployCall.signal.aborted, true, "switching to outputs must abort in-flight thread search");
      assert.equal(palette.store.loading, false);
      assert.equal(outputCalls.length, 1);
      assert.equal(outputCalls[0]!.text, "deploy");
      assert.equal(palette.store.outputsLoading, true);

      // 3. Switching outputs -> tasks aborts in-flight outputs search and triggers thread search for current query.
      const beforeReturnCount = threadCalls.length;
      threadGate = deferred();
      palette.setActiveTab("tasks");
      assert.equal(outputCalls[0]!.signal.aborted, true, "switching to tasks must abort in-flight outputs search");
      assert.equal(palette.store.outputsLoading, false);
      assert.equal(palette.store.outputsLoaded, false, "aborted outputs request must not mark outputsLoaded");
      assert.equal(threadCalls.length, beforeReturnCount + 1);
      assert.equal(threadCalls.at(-1)!.text, "deploy");

      // 4. Pending debounce timers on tasks are cancelled when switching to outputs before 250ms.
      const afterReturnCount = threadCalls.length;
      outputGate = deferred();
      palette.setQuery("beta");
      palette.setActiveTab("outputs");
      await new Promise((r) => setTimeout(r, 290));
      assert.equal(threadCalls.length, afterReturnCount, "thread debounce timer must be cancelled on switch to outputs");
      assert.equal(outputCalls.length, 2);
      assert.equal(outputCalls[1]!.text, "beta");

      // 5. Pending debounce timers on outputs are cancelled when switching to sources or actions before 250ms.
      outputGate.resolve({ items: [] });
      await new Promise((r) => setTimeout(r, 15));
      palette.setQuery("gamma");
      assert.equal(palette.store.outputsPending, true);
      palette.setActiveTab("sources");
      assert.equal(palette.store.outputsPending, false);
      await new Promise((r) => setTimeout(r, 290));
      assert.equal(outputCalls.length, 2, "outputs debounce timer must be cancelled on switch to sources");
      assert.equal(threadCalls.length, afterReturnCount, "sources tab must not trigger thread search");
    } finally {
      palette.dispose();
    }
  });

  it("runs server-side outputs search for empty, 1-char, and multi-term queries with 250ms debounce, abort on edit, and Enter flushSearch", async () => {
    const threadQueries: string[] = [];
    const outputCalls: Array<{ text: string; signal: AbortSignal }> = [];
    let outputGate = deferred<{ items: unknown[] }>();
    let previewCalls = 0;
    const { palette } = createPalette({
      onSearchThreads: async (text) => {
        if (text) threadQueries.push(text);
        return { hits: [], truncated: false };
      },
      onSearchOutputs: (text, signal) => {
        outputCalls.push({ text, signal });
        return outputGate.promise;
      },
      onPreview: async (threadId) => {
        previewCalls += 1;
        return makePreviewSnapshot(threadId);
      },
    });
    try {
      // Opening directly on outputs immediately queries recent outputs (q="").
      palette.open("outputs");
      assert.deepEqual(threadQueries, []);
      assert.equal(outputCalls.length, 1);
      assert.equal(outputCalls[0]!.text, "");
      assert.equal(palette.store.outputsLoading, true);

      outputGate.resolve({
        items: [
          {
            id: "pr:acme/repo#2854",
            kind: "pull_request",
            title: "Outputs SQL",
            timestampMs: 1_700_000_000_000,
            threadId: "task-1",
            threadOrigin: "task",
            taskTitle: "Implement search",
            pullRequest: {
              repository: "acme/repo",
              number: 2854,
              url: "https://github.com/acme/repo/pull/2854",
              title: "Outputs SQL",
              state: "TASK_PULL_REQUEST_STATE_OPEN",
              linkedAt: "2026-12-18T10:00:00Z",
            },
          },
        ],
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.outputsLoading, false);
      assert.equal(palette.store.outputsLoaded, true);
      assert.equal(palette.store.outputs.length, 1);
      assert.equal(palette.store.outputs[0]?.id, "pr:acme/repo#2854");

      // Single-char query "a" on outputs is debounced and hits server api.outputs("a").
      outputGate = deferred();
      palette.setQuery("a");
      assert.equal(palette.store.outputs.length, 0, "query change clears stale outputs immediately");
      assert.equal(palette.store.outputsLoaded, false);
      assert.equal(palette.store.outputsPending, true);
      assert.equal(palette.store.outputsLoading, false);

      // Editing before debounce replaces pending query; Enter flushSearch fires immediately.
      palette.setQuery("pr 2854");
      palette.flushSearch();
      assert.deepEqual(threadQueries, [], "outputs flushSearch must never call thread search");
      assert.equal(outputCalls.length, 2);
      assert.equal(outputCalls[1]!.text, "pr 2854");
      assert.equal(palette.store.outputsPending, false);
      assert.equal(palette.store.outputsLoading, true);
      assert.equal(previewCalls, 0, "outputs search must never fetch thread previews");

      // Typing another query while in-flight aborts previous outputs request and waits 250ms debounce.
      const prevSignal = outputCalls[1]!.signal;
      outputGate = deferred();
      palette.setQuery("budget");
      assert.equal(prevSignal.aborted, true, "new outputs query must abort prior in-flight outputs request");
      await new Promise((r) => setTimeout(r, 190));
      assert.equal(outputCalls.length, 2, "outputs search must stay debounced until 250ms elapses");
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(outputCalls.length, 3);
      assert.equal(outputCalls[2]!.text, "budget");

      outputGate.resolve({
        items: [
          {
            id: "drive:drive-budget",
            kind: "drive_file",
            title: "Q4-budget.xlsx",
            timestampMs: 1_700_000_005_000,
            driveFile: {
              itemId: "drive-budget",
              path: "/finance/Q4-budget.xlsx",
              contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
              contentSourceType: "file",
            },
          },
        ],
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.outputsLoading, false);
      assert.equal(palette.store.outputsLoaded, true);
      assert.equal(palette.store.outputs[0]?.id, "drive:drive-budget");
      assert.equal(palette.store.outputs[0]?.kind, "drive");

      // Typing on tasks clears stale outputsLoaded so Outputs tab never shows stale badge count.
      palette.setActiveTab("tasks");
      palette.setQuery("roadmap");
      assert.equal(palette.store.outputsLoaded, false);
      assert.equal(palette.store.outputs.length, 0);
    } finally {
      palette.dispose();
    }
  });

  it("isolates Tasks and Outputs search errors and retrySearch per active tab", async () => {
    let threadAttempts = 0;
    let outputAttempts = 0;
    const { palette } = createPalette({
      onSearchThreads: async (text) => {
        if (!text) return { hits: [], truncated: false };
        threadAttempts += 1;
        if (threadAttempts === 1) throw new Error("network down");
        return {
          hits: [
            {
              threadId: "t-recovered",
              title: "Recovered Task",
              threadOrigin: "task",
              matchKind: "title" as const,
              createdAtMs: 9_000,
            },
          ],
          truncated: false,
        };
      },
      onSearchOutputs: async () => {
        outputAttempts += 1;
        if (outputAttempts === 1) throw new Error("outputs backend down");
        return {
          items: [
            {
              id: "drive:drv-recovered",
              kind: "drive_file",
              title: "deploy.md",
              timestampMs: 9_000,
              driveFile: {
                itemId: "drv-recovered",
                path: "/docs/deploy.md",
                contentType: "text/markdown",
                contentSourceType: "file",
              },
            },
          ],
        };
      },
    });
    try {
      palette.open();
      palette.setQuery("deploy");
      palette.flushSearch();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(threadAttempts, 1);
      assert.equal(outputAttempts, 0, "tasks search must not call outputs");
      assert.equal(palette.store.error, "common.commandPalette.searchFailed");

      // Switching to actions or sources and calling retrySearch must NOT clear Tasks error or send requests.
      palette.setActiveTab("actions");
      palette.retrySearch();
      assert.equal(palette.store.error, "common.commandPalette.searchFailed");
      assert.equal(threadAttempts, 1);
      assert.equal(outputAttempts, 0);

      palette.setActiveTab("sources");
      palette.retrySearch();
      assert.equal(palette.store.error, "common.commandPalette.searchFailed");
      assert.equal(threadAttempts, 1);
      assert.equal(outputAttempts, 0);

      // Switching to outputs fires first outputs attempt (which fails) without touching tasks error.
      palette.setActiveTab("outputs");
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(outputAttempts, 1);
      assert.equal(threadAttempts, 1);
      assert.equal(palette.store.outputsError, "common.commandPalette.searchFailed");
      assert.equal(palette.store.error, "common.commandPalette.searchFailed");

      // Retrying on outputs retries only outputs and recovers cleanly.
      palette.retrySearch();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(outputAttempts, 2);
      assert.equal(threadAttempts, 1);
      assert.equal(palette.store.outputsError, "");
      assert.equal(palette.store.outputs.length, 1);
      assert.equal(palette.store.outputs[0]?.id, "drive:drv-recovered");

      // Returning to tasks retains the error and retrySearch recovers cleanly without calling outputs.
      palette.setActiveTab("tasks");
      assert.equal(palette.store.error, "common.commandPalette.searchFailed");
      palette.retrySearch();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(threadAttempts, 2);
      assert.equal(outputAttempts, 2);
      assert.equal(palette.store.error, "");
      assert.ok(
        palette.store.groups.some((g) => g.items.some((i) => i.key === "thread:t-recovered")),
        "retrying on tasks should recover and populate matched threads",
      );
    } finally {
      palette.dispose();
    }
  });

  it("separates Tasks (status=open) and Archived (status=closed) server searches without pre-fetching inactive tabs and uses 250ms debounce", async () => {
    const calls: Array<{ query: string; status: string }> = [];
    const workbench = { store: { threads: [] }, openById: async () => {} };
    const api = {
      threads: async (query: string, _includeRouter: boolean, status: "open" | "closed") => {
        calls.push({ query, status });
        if (status === "closed") {
          return {
            hits: [
              {
                threadId: "t-arch",
                title: "Archived deploy",
                threadOrigin: "task",
                matchKind: "title" as const,
                createdAtMs: 1000,
              },
            ],
            truncated: false,
          };
        }
        return {
          hits: [
            {
              threadId: "t-open",
              title: "Open deploy",
              threadOrigin: "task",
              matchKind: "title" as const,
              createdAtMs: 2000,
            },
          ],
          truncated: false,
        };
      },
      preview: async () => ({ thread: { id: "x" }, messages: [] }),
      outputs: async () => ({ items: [] }),
    };
    const palette = new CommandPalette(workbench as never, api as never, {
      openFile: () => {},
      openSurface: () => {},
    });
    try {
      palette.open("tasks");
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(calls, [{ query: "", status: "open" }]);
      assert.equal(palette.store.archivedThreads.length, 0);

      // Typing waits 250ms before hitting the server
      palette.setQuery("deploy");
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(calls.length, 1, "search must not fire before 250ms debounce");
      await new Promise((r) => setTimeout(r, 80));
      assert.deepEqual(calls, [
        { query: "", status: "open" },
        { query: "deploy", status: "open" },
      ]);
      assert.equal(palette.store.groups[0]?.items[0]?.key, "thread:t-open");
      assert.equal(palette.store.archivedThreads.length, 0);

      // Switching to Archived fetches status=closed for the active query
      palette.setActiveTab("archived");
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(calls, [
        { query: "", status: "open" },
        { query: "deploy", status: "open" },
        { query: "deploy", status: "closed" },
      ]);
      assert.deepEqual(
        palette.store.archivedThreads.map((t) => t.threadId),
        ["t-arch"],
      );

      // Unarchiving removes from archivedThreads and invalidates open cache
      palette.removeArchivedThread("t-arch");
      assert.equal(palette.store.archivedThreads.length, 0);
      palette.setActiveTab("tasks");
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(calls[3], { query: "deploy", status: "open" });
    } finally {
      palette.dispose();
    }
  });

  it("re-fetches when returning to Tasks after an in-flight search was aborted by tab switch", async () => {
    const calls: Array<{ query: string; status: string; aborted: boolean }> = [];
    let openGate = deferred<void>();
    let callIndex = 0;
    const workbench = { store: { threads: [] }, openById: async () => {} };
    const api = {
      threads: async (query: string, _includeRouter: boolean, status: "open" | "closed", signal: AbortSignal) => {
        const idx = callIndex++;
        const entry = { query, status, aborted: false };
        calls.push(entry);
        signal.addEventListener("abort", () => {
          entry.aborted = true;
        });
        if (idx === 0) {
          await openGate.promise;
        }
        return {
          hits: [
            {
              threadId: "t-open-1",
              title: "Open task",
              threadOrigin: "task",
              matchKind: "title" as const,
              createdAtMs: 1000,
            },
          ],
          truncated: false,
        };
      },
      preview: async () => ({ thread: { id: "x" }, messages: [] }),
      outputs: async () => ({ items: [] }),
    };
    const palette = new CommandPalette(workbench as never, api as never, {
      openFile: () => {},
      openSurface: () => {},
    });
    try {
      palette.open("tasks");
      assert.equal(calls.length, 1);
      assert.equal(calls[0]?.status, "open");

      // Switch to outputs while the open search is still in-flight -> aborts the in-flight request
      palette.setActiveTab("outputs");
      assert.equal(calls[0]?.aborted, true, "switching away from tasks must abort in-flight thread search");
      openGate.resolve();
      await new Promise((r) => setTimeout(r, 15));

      // Switch back to tasks -> must re-fetch because the aborted request did not commit queryKey
      palette.setActiveTab("tasks");
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(calls.length, 2, "returning to tasks after abort must re-fetch");
      assert.equal(calls[1]?.status, "open");
      assert.equal(palette.store.groups[0]?.items[0]?.key, "thread:t-open-1");
    } finally {
      palette.dispose();
    }
  });
});

describe("CommandPalette Sources server-side search", () => {
  it("never pre-fetches Sources while on inactive tabs and cancels in-flight Sources requests on tab switch", async () => {
    const sourceCalls: Array<{ query: string; signal: AbortSignal }> = [];
    let activeGate = deferred<{ items: unknown[]; total: number }>();
    const { palette } = createPalette({
      onSearchSources: (query, signal) => {
        sourceCalls.push({ query, signal });
        return activeGate.promise;
      },
    });
    try {
      // Open on tasks, browse outputs/actions/archived, type empty, single-char, and multi-char queries:
      // api.sources MUST never be called while activeTab !== "sources".
      palette.open();
      palette.setQuery("a");
      palette.setQuery("macbook");
      palette.flushSearch();
      palette.setActiveTab("outputs");
      palette.setActiveTab("actions");
      palette.setActiveTab("archived");
      await new Promise((r) => setTimeout(r, 280));
      assert.equal(sourceCalls.length, 0, "Sources API must never be pre-fetched on inactive tabs");
      assert.deepEqual(palette.store.sources, []);

      // Activating Sources tab immediately fires server search with the current query.
      palette.setActiveTab("sources");
      assert.equal(sourceCalls.length, 1);
      assert.equal(sourceCalls[0]?.query, "macbook");
      assert.equal(sourceCalls[0]?.signal.aborted, false);
      assert.equal(palette.store.sourcesLoading, true);

      // Switching away cancels the in-flight request via AbortController and clears store.sources.
      palette.setActiveTab("tasks");
      assert.equal(sourceCalls[0]?.signal.aborted, true, "leaving Sources must abort in-flight request");
      assert.equal(palette.store.sourcesLoading, false);
      assert.deepEqual(palette.store.sources, []);

      // Resolving the aborted request later must not pollute store.sources.
      activeGate.resolve({
        items: [
          {
            id: "workspace:ws-late",
            kind: "workspace",
            name: "Stale Workspace",
            status: "ready",
            live: true,
          },
        ],
        total: 1,
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(palette.store.sources, []);
    } finally {
      palette.dispose();
    }
  });

  it("supports empty, single-char, and multi-char server Sources queries with 250ms debounce, abort on retype, Enter flushSearch, and retrySearch", async () => {
    const sourceCalls: Array<{ query: string; signal: AbortSignal }> = [];
    let failNext = false;
    const { palette } = createPalette({
      onSearchSources: async (query, signal) => {
        sourceCalls.push({ query, signal });
        if (failNext) {
          failNext = false;
          throw new Error("sources backend down");
        }
        return {
          items: [
            {
              id: `ws-${query || "all"}`,
              kind: "workspace",
              name: query ? `Workspace ${query}` : "All Workspaces",
              status: "ready",
              live: true,
            },
          ],
          total: 1,
        };
      },
    });
    try {
      palette.open();
      palette.setActiveTab("sources");
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(
        sourceCalls.map((c) => c.query),
        [""],
        "opening Sources with empty query calls server with empty q",
      );
      assert.equal(palette.store.sources[0]?.id, "ws-all");

      // Single-char query uses 250ms debounce (NOT fired at 150ms, fired after 250ms).
      palette.setQuery("g");
      assert.equal(palette.store.sourcesPending, true);
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(sourceCalls.length, 1, "must wait full 250ms debounce before firing Sources search");
      await new Promise((r) => setTimeout(r, 140));
      assert.deepEqual(
        sourceCalls.map((c) => c.query),
        ["", "g"],
        "single-char Sources query must hit server after 250ms debounce",
      );
      assert.equal(palette.store.sourcesPending, false);
      assert.equal(palette.store.sources[0]?.id, "ws-g");

      // Multi-char query + Enter flushSearch fires immediately without waiting 250ms.
      palette.setQuery("linear prod");
      assert.equal(palette.store.sourcesPending, true);
      palette.flushSearch();
      assert.equal(palette.store.sourcesPending, false);
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(sourceCalls.map((c) => c.query), ["", "g", "linear prod"]);
      assert.equal(palette.store.sources[0]?.id, "ws-linear prod");

      // Clearing back to empty string also debounces and hits server with empty q.
      palette.setQuery("");
      assert.equal(palette.store.sourcesPending, true);
      palette.flushSearch();
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(sourceCalls.map((c) => c.query), ["", "g", "linear prod", ""]);

      // Error surfaces sourcesError and retrySearch recovers even with empty query.
      failNext = true;
      palette.retrySearch();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.sourcesError, "common.commandPalette.sources.loadError");

      palette.retrySearch();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.sourcesError, "");
      assert.equal(palette.store.sources[0]?.id, "ws-all");
    } finally {
      palette.dispose();
    }
  });
});

describe("CommandPalette loadMore pagination", () => {
  it("appends pages for tasks and archived threads without resetting selection, deduplicates, and recovers on retryLoadMore", async () => {
    const threadCalls: Array<{ status?: string; cursor?: string }> = [];
    let failSecondPage = false;
    const { palette } = createPalette({
      onSearchThreads: async (_text, _signal, cursor, status) => {
        threadCalls.push({ status, cursor });
        if (status === "closed") {
          if (!cursor) {
            return {
              hits: [{ threadId: "a-1", title: "Archived 1", threadOrigin: "task", matchKind: "title", createdAtMs: 20 }],
              truncated: false,
              nextCursor: "arch-p2",
            };
          }
          return {
            hits: [{ threadId: "a-2", title: "Archived 2", threadOrigin: "router", matchKind: "title", createdAtMs: 10 }],
            truncated: false,
          };
        }
        if (!cursor) {
          return {
            hits: [
              { threadId: "t-1", title: "Task 1", threadOrigin: "task", matchKind: "title", createdAtMs: 30 },
              { threadId: "t-2", title: "Task 2", threadOrigin: "task", matchKind: "title", createdAtMs: 20 },
            ],
            truncated: false,
            nextCursor: "open-p2",
          };
        }
        if (failSecondPage) {
          throw new Error("network");
        }
        return {
          hits: [
            // Duplicate of t-2 should be dropped cleanly
            { threadId: "t-2", title: "Task 2", threadOrigin: "task", matchKind: "title", createdAtMs: 20 },
            { threadId: "t-3", title: "Task 3", threadOrigin: "task", matchKind: "title", createdAtMs: 10 },
          ],
          truncated: false,
        };
      },
    });
    try {
      palette.open("tasks");
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.tasksHasMore, true);
      palette.select("thread:t-2", "keyboard");

      // Failure keeps existing items and blocks auto loadMore until retryLoadMore.
      failSecondPage = true;
      palette.loadMore();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.tasksLoadMoreError, "common.commandPalette.searchFailed");
      assert.equal(palette.store.groups[0]?.items.length, 2);
      assert.equal(palette.store.selected, "thread:t-2");

      const callsBeforeGuard = threadCalls.length;
      palette.loadMore();
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(threadCalls.length, callsBeforeGuard, "loadMore must not spin while loadMoreError is set");

      // retryLoadMore clears error, appends deduplicated t-3, preserves selection, clears tasksHasMore.
      failSecondPage = false;
      palette.retryLoadMore();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.tasksLoadMoreError, "");
      assert.equal(palette.store.tasksHasMore, false);
      assert.deepEqual(
        palette.store.groups[0]?.items.map(i => i.key),
        ["thread:t-1", "thread:t-2", "thread:t-3"],
      );
      assert.equal(palette.store.selected, "thread:t-2", "selection stays stable across loadMore");

      // Archived tab paginates independently.
      palette.setActiveTab("archived");
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.archivedHasMore, true);
      assert.equal(palette.store.archivedThreads.length, 1);

      palette.loadMore();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.archivedHasMore, false);
      assert.deepEqual(palette.store.archivedThreads.map(t => t.threadId), ["a-1", "a-2"]);

      // Actions tab loadMore is a no-op.
      palette.setActiveTab("actions");
      const callsBeforeActions = threadCalls.length;
      palette.loadMore();
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(threadCalls.length, callsBeforeActions);
    } finally {
      palette.dispose();
    }
  });

  it("appends pages for outputs and sources and aborts in-flight loadMore on query change", async () => {
    const outGate = deferred<{ items: unknown[]; nextCursor?: string }>();
    const outCursors: Array<string | undefined> = [];
    const srcCursors: Array<string | undefined> = [];
    const { palette } = createPalette({
      onSearchOutputs: async (_text, _signal, cursor) => {
        outCursors.push(cursor);
        if (!cursor) {
          return {
            items: [{
              id: "drive:d1",
              kind: "drive_file",
              title: "doc1.md",
              timestampMs: 200,
              driveFile: { itemId: "d1", path: "/doc1.md", contentType: "text/markdown", contentSourceType: "resource" },
            }],
            nextCursor: "so1.p2",
          };
        }
        return outGate.promise;
      },
      onSearchSources: async (_query, _signal, cursor) => {
        srcCursors.push(cursor);
        if (!cursor) {
          return {
            items: [{ id: "workspace:ws-1", kind: "workspace", name: "WS 1", status: "ready", live: true }],
            total: 2,
            nextCursor: "ss1.p2",
          };
        }
        return {
          items: [{ id: "workspace:ws-2", kind: "workspace", name: "WS 2", status: "paused", live: false }],
          total: 2,
        };
      },
    });
    try {
      palette.open("outputs");
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.outputsHasMore, true);
      assert.equal(palette.store.outputs.length, 1);

      // Kick off outputs loadMore, then change query -> in-flight page 2 is discarded cleanly.
      palette.loadMore();
      assert.equal(palette.store.outputsLoadingMore, true);
      palette.setQuery("next");
      assert.equal(palette.store.outputsLoadingMore, false);
      assert.equal(palette.store.outputsHasMore, false);
      outGate.resolve({
        items: [{
          id: "drive:d2",
          kind: "drive_file",
          title: "doc2.md",
          timestampMs: 100,
          driveFile: { itemId: "d2", path: "/doc2.md", contentType: "text/markdown", contentSourceType: "resource" },
        }],
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.outputs.length, 0, "stale aborted loadMore must not write into new query");
      assert.deepEqual(outCursors, [undefined, "so1.p2"]);

      // Sources tab loadMore appends page 2 and preserves exact sourcesTotal.
      palette.setQuery("");
      palette.setActiveTab("sources");
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.sourcesTotal, 2);
      assert.equal(palette.store.sourcesHasMore, true);
      assert.equal(palette.store.sources.length, 1);

      palette.loadMore();
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(palette.store.sourcesHasMore, false);
      assert.equal(palette.store.sourcesTotal, 2);
      assert.deepEqual(palette.store.sources.map(s => s.id), ["workspace:ws-1", "workspace:ws-2"]);
      assert.deepEqual(srcCursors, [undefined, "ss1.p2"]);
    } finally {
      palette.dispose();
    }
  });

  it("pauses auto loadMore after bounded empty/duplicate pages and resumes cleanly on retryLoadMore", async () => {
    const cursors: Array<string | undefined> = [];
    const { palette } = createPalette({
      onSearchThreads: async (_text, _signal, cursor) => {
        cursors.push(cursor);
        if (!cursor) {
          return {
            hits: [{ threadId: "t-1", title: "Task 1", threadOrigin: "task", matchKind: "title", createdAtMs: 30 }],
            truncated: false,
            nextCursor: "c1",
          };
        }
        if (cursor === "c1") {
          return {
            hits: [{ threadId: "t-1", title: "Task 1", threadOrigin: "task", matchKind: "title", createdAtMs: 30 }],
            truncated: false,
            nextCursor: "c2",
          };
        }
        if (cursor === "c2") {
          return {
            hits: [{ threadId: "t-1", title: "Task 1", threadOrigin: "task", matchKind: "title", createdAtMs: 30 }],
            truncated: false,
            nextCursor: "c3",
          };
        }
        return {
          hits: [{ threadId: "t-2", title: "Task 2", threadOrigin: "task", matchKind: "title", createdAtMs: 10 }],
          truncated: false,
        };
      },
    });
    try {
      palette.open("tasks");
      await new Promise((r) => setTimeout(r, 15));
      palette.loadMore();
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(cursors, [undefined, "c1", "c2"]);
      assert.equal(palette.store.tasksHasMore, true);
      assert.equal(palette.store.tasksLoadMorePaused, true, "auto loadMore pauses after 2 empty/dup pages");

      // Repeated auto loadMore is ignored while paused (prevents IntersectionObserver spin).
      palette.loadMore();
      await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(cursors, [undefined, "c1", "c2"]);

      // Manual retryLoadMore advances from c3 (never replaying c1/c2) and appends t-2.
      palette.retryLoadMore();
      await new Promise((r) => setTimeout(r, 15));
      assert.deepEqual(cursors, [undefined, "c1", "c2", "c3"]);
      assert.equal(palette.store.tasksLoadMorePaused, false);
      assert.equal(palette.store.tasksHasMore, false);
      assert.deepEqual(palette.store.groups[0]?.items.map(i => i.key), ["thread:t-1", "thread:t-2"]);
    } finally {
      palette.dispose();
    }
  });
});

describe("CommandPalette Router preview routing", () => {
  it("forwards threadOrigin and messageId for Router previews on both Tasks and Archived tabs", async () => {
    const previewTargets: Array<{ threadId: string; threadOrigin?: string; messageId?: string }> = [];
    const { palette } = createPalette({
      onSearchThreads: async () => ({
        hits: [
          {
            threadId: "router-1",
            title: "Untitled thread",
            threadOrigin: "router",
            matchKind: "body",
            createdAtMs: 100,
            bodyMatch: {
              messageId: "ref:router_reply:rep-1",
              runId: "run-1",
              authorRole: "assistant",
              snippet: "browser use 找 @张三",
            },
          },
        ],
        truncated: false,
      }),
    });
    const api = (palette as unknown as { api: { preview: (t: { threadId: string; threadOrigin?: string; messageId?: string }) => Promise<unknown> } }).api;
    const origPreview = api.preview;
    api.preview = async (target) => {
      previewTargets.push(target);
      if (target.threadOrigin === "router") {
        return {
          kind: "router",
          page: {
            conversation: makePreviewSnapshot(target.threadId),
            context: {
              replies: [],
              guestConversations: [],
              handoffs: [],
              runLinks: [],
              toolSettledRunIds: [],
              suppressedNativeReplyRunIds: ["run-1"],
              dispatchReceiptRunIds: [],
              missingReferences: [],
              handoffsUnavailable: false,
            },
          },
        };
      }
      return origPreview(target);
    };
    try {
      palette.open("tasks");
      palette.setQuery("browser use");
      palette.flushSearch();
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(previewTargets[0], {
        threadId: "router-1",
        threadOrigin: "router",
        messageId: "ref:router_reply:rep-1",
      });
      assert.equal(palette.store.preview.phase, "ready");
      if (palette.store.preview.phase === "ready") {
        assert.equal(palette.store.preview.payload.kind, "router");
      }

      palette.setActiveTab("archived");
      palette.previewThread("archived:project:router-arch", "router-arch", "keyboard", "msg-arch", "router");
      await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(previewTargets.at(-1), {
        threadId: "router-arch",
        threadOrigin: "router",
        messageId: "msg-arch",
      });
    } finally {
      palette.dispose();
    }
  });

  it("createPaletteSearchApi routes router previews through routerConversation/routerMessageContext with around:true and dialogue mode", async () => {
    const { createPaletteSearchApi } = await import("../infrastructure/web/searchApi.ts");
    const calls: Array<{ fn: string; args: unknown[] }> = [];
    const api = createPaletteSearchApi(
      {
        messageContext: async (...args) => {
          calls.push({ fn: "thread.messageContext", args });
          return makePreviewSnapshot(args[0]) as never;
        },
        snapshot: async (...args) => {
          calls.push({ fn: "thread.snapshot", args });
          return makePreviewSnapshot(args[0]) as never;
        },
      },
      {
        routerConversation: async (...args) => {
          calls.push({ fn: "assistant.routerConversation", args });
          return { conversation: makePreviewSnapshot(args[0]), context: {} } as never;
        },
        routerMessageContext: async (...args) => {
          calls.push({ fn: "assistant.routerMessageContext", args });
          return { conversation: makePreviewSnapshot(args[0]), context: {} } as never;
        },
      },
      { search: async () => ({ hits: [], truncated: false }) } as never,
      { outputs: async () => ({ items: [] }), sources: async () => ({ items: [], total: 0 }) } as never,
    );
    const signal = new AbortController().signal;

    const routerMsg = await api.preview({ threadId: "rc-1", threadOrigin: "router", messageId: "ref:router_reply:r1" }, signal);
    assert.equal(routerMsg.kind, "router");
    assert.equal(calls[0]?.fn, "assistant.routerMessageContext");
    assert.deepEqual(calls[0]?.args[3], {
      viewMode: "dialogue",
      around: true,
      summarizeTools: true,
      maxBodyBytes: 8192,
    });

    const routerHead = await api.preview({ threadId: "rc-1", threadOrigin: "router" }, signal);
    assert.equal(routerHead.kind, "router");
    assert.equal(calls[1]?.fn, "assistant.routerConversation");
    assert.deepEqual(calls[1]?.args[3], {
      viewMode: "dialogue",
      summarizeTools: true,
      maxBodyBytes: 8192,
    });

    const taskMsg = await api.preview({ threadId: "task-1", threadOrigin: "task", messageId: "m-1" }, signal);
    assert.equal(taskMsg.kind, "thread");
    assert.equal(calls[2]?.fn, "thread.messageContext");
    assert.deepEqual(calls[2]?.args[3], {
      around: true,
      maxBodyBytes: 8192,
    });
  });

  it("falls back empty-title Router main hits to Main chat while keeping empty side chats and Tasks as Untitled thread", async () => {
    const workbench = {
      store: { threadsById: {} },
      peekThread: () => undefined,
      openById: async () => undefined,
    };
    let searchMode: "untitled-main" | "titled-main" = "untitled-main";
    const api = {
      threads: async () => ({
        hits: [
          {
            threadId: "rc-main",
            title: searchMode === "untitled-main" ? "   " : "Daily Ops",
            threadOrigin: "router",
            matchKind: "body" as const,
            createdAtMs: 3_000,
            bodyMatch: {
              messageId: "msg-main-1",
              runId: "run-1",
              authorRole: "assistant",
              atMs: 3_000,
              snippet: "…deploy status…",
            },
          },
          {
            threadId: "rc-side-1",
            title: "",
            threadOrigin: "router",
            matchKind: "body" as const,
            createdAtMs: 2_000,
            bodyMatch: {
              messageId: "msg-side-1",
              runId: "run-2",
              authorRole: "assistant",
              atMs: 2_000,
              snippet: "…side deploy…",
            },
          },
          {
            threadId: "task-untitled",
            title: "",
            threadOrigin: "task",
            matchKind: "body" as const,
            createdAtMs: 1_000,
            bodyMatch: {
              messageId: "msg-task-1",
              runId: "run-3",
              authorRole: "assistant",
              atMs: 1_000,
              snippet: "…task deploy…",
            },
          },
        ],
        truncated: false,
      }),
      outputs: async () => ({ items: [] }),
      sources: async () => ({ items: [], total: 0 }),
      preview: async (target: { threadId: string }) => makePreviewSnapshot(target.threadId),
    };
    const navigation = {
      openFile: () => undefined,
      openSurface: () => undefined,
      mainRouterConversationId: () => "rc-main",
    };
    const palette = new CommandPalette(workbench as never, api as never, navigation as never);
    try {
      palette.open();
      palette.setQuery("deploy");
      palette.flushSearch();
      await new Promise((r) => setTimeout(r, 20));

      const threads = palette.store.groups.flatMap((g) => g.items).filter((item) => item.kind === "thread");
      const byId = new Map(threads.map((item) => [item.threadId, item]));
      assert.equal(byId.get("rc-main")?.title, "assistant.routerConversations.mainConversation");
      assert.equal(byId.get("rc-main")?.untitled, true);
      assert.equal(byId.get("rc-side-1")?.title, "common.commandPalette.untitledThread");
      assert.equal(byId.get("rc-side-1")?.untitled, true);
      assert.equal(byId.get("task-untitled")?.title, "common.commandPalette.untitledThread");
      assert.equal(byId.get("task-untitled")?.untitled, true);

      // Explicit custom title on Router main must not be overwritten.
      searchMode = "titled-main";
      palette.retrySearch();
      await new Promise((r) => setTimeout(r, 20));
      const updated = palette.store.groups
        .flatMap((g) => g.items)
        .find((item) => item.kind === "thread" && item.threadId === "rc-main");
      assert.equal(updated?.kind === "thread" ? updated.title : "", "Daily Ops");
      assert.equal(updated?.kind === "thread" ? updated.untitled : undefined, undefined);
    } finally {
      palette.dispose();
    }
  });
});
