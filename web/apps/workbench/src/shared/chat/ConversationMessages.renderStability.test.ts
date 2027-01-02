import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function useDokodI18n(){return {t, locale:'en-US'};} export function formatLocaleDateTime(v){return String(v ?? '');} export function formatLocaleDate(v){return String(v ?? '');} export async function ensureI18nNamespaces(){}";
const UI_SOUND_STUB_URL =
  "data:text/javascript,export function playUiSound(){} export function parseUiSoundAttribute(){return null;}";
const UI_TOOLTIP_STUB_URL =
  "data:text/javascript,export function Tooltip({ children }){ return children; } export function TooltipTrigger({ children }){ return children; } export function TooltipContent({ children }){ return children; } export function TooltipProvider({ children }){ return children; } export function OverflowTooltip({ children }){ return children; } export function QuickTooltip({ children }){ return children; }";
const WEB_CONFIG_STUB_URL =
  "data:text/javascript,export function websitePath(){ return '/'; } export function workbenchPath(p){ return '/workbench/' + (p || ''); } export function defaultPublicOrigin(){ return 'https://app.dokod.test'; } export function peekWebConfig(){ return null; } export function loadWebConfig(){ return Promise.resolve({}); }";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith("data:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    if (specifier.endsWith("/i18n") || specifier === "../../i18n" || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound") {
      return { url: UI_SOUND_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/tooltip") {
      return { url: UI_TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/webConfig")) {
      return { url: WEB_CONFIG_STUB_URL, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [
        `${base.href}.tsx`,
        `${base.href}.ts`,
        `${base.href}/index.tsx`,
        `${base.href}/index.ts`,
      ]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const parsed = new URL(url);
      if (
        parsed.pathname.endsWith(".css") ||
        parsed.pathname.endsWith(".svg") ||
        parsed.pathname.endsWith(".png")
      ) {
        return { format: "module", source: "export default '';", shortCircuit: true };
      }
      if (
        (parsed.pathname.endsWith(".tsx") || parsed.pathname.endsWith(".ts")) &&
        !parsed.pathname.includes("/node_modules/")
      ) {
        const filePath = fileURLToPath(parsed);
        const source = readFileSync(filePath, "utf8");
        const transformed = esbuild.transformSync(source, {
          loader: parsed.pathname.endsWith(".tsx") ? "tsx" : "ts",
          jsx: "automatic",
          format: "esm",
          sourcefile: filePath,
          target: "es2022",
        });
        return { format: "module", source: transformed.code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://app.dokod.test/workbench/",
});
Object.defineProperty(dom.window.document, "visibilityState", {
  configurable: true,
  get: () => "visible",
});
const g = globalThis as Record<string, unknown>;
g.window = dom.window;
g.document = dom.window.document;
g.HTMLElement = dom.window.HTMLElement;
g.HTMLDivElement = dom.window.HTMLDivElement;
g.Element = dom.window.Element;
g.Node = dom.window.Node;
g.NodeFilter = dom.window.NodeFilter;
g.Text = dom.window.Text;
g.Range = dom.window.Range;
g.Event = dom.window.Event;
g.CustomEvent = dom.window.CustomEvent;
g.MutationObserver = dom.window.MutationObserver;
g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
g.IS_REACT_ACT_ENVIRONMENT = true;

dom.window.matchMedia = (() =>
  ({
    matches: false,
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent() {
      return false;
    },
  }) as unknown as MediaQueryList);

class MockObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
g.ResizeObserver = MockObserver;
dom.window.ResizeObserver = MockObserver as unknown as typeof ResizeObserver;
g.IntersectionObserver = MockObserver;
dom.window.IntersectionObserver = MockObserver as unknown as typeof IntersectionObserver;

class MockHighlight {
  readonly ranges = new Set<AbstractRange>();
  clear(): void {
    this.ranges.clear();
  }
  add(range: AbstractRange): void {
    this.ranges.add(range);
  }
}
const highlightRegistry = new Map<string, MockHighlight>();
g.CSS = { highlights: highlightRegistry };
g.Highlight = MockHighlight;

let rafId = 0;
const pendingRafs = new Map<number, (time: number) => void>();
dom.window.requestAnimationFrame = (cb) => {
  rafId += 1;
  pendingRafs.set(rafId, cb);
  return rafId;
};
dom.window.cancelAnimationFrame = (id) => {
  pendingRafs.delete(id);
};
g.requestAnimationFrame = dom.window.requestAnimationFrame;
g.cancelAnimationFrame = dom.window.cancelAnimationFrame;

function flushAnimationFrames(now = performance.now()): void {
  const callbacks = [...pendingRafs.values()];
  pendingRafs.clear();
  for (const cb of callbacks) cb(now);
}

const React = requireFromWorkbench("react") as typeof import("react");
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");

const { AgentConversationFlow, composeConversationFooter } = await import("./ConversationMessages.tsx");
const { captureMessageQuoteSelection } = await import("../../modules/agent/domain/messageQuoteMentions.ts");
const { ReturnedInputActions } = await import("../../modules/agent/presentation/ReturnedInputActions.tsx");

const LABELS = {
  toolCallsLabel: (count: number) => `${count} tools`,
  thinkingLabel: "Thinking",
  processing: "Working",
};

function makeMessage(input: {
  id: string;
  role: "user" | "assistant";
  runId: string;
  ordinal: number;
  text: string;
  occurredAtUnixMs?: number;
}) {
  const ts = input.occurredAtUnixMs ?? Date.now() - 60_000 + input.ordinal * 100;
  return {
    id: input.id,
    role: input.role,
    kind: "text" as const,
    runId: input.runId,
    ordinal: input.ordinal,
    status: "completed" as const,
    textBody: { text: input.text },
    version: "1",
    detailVersion: "1",
    createdAtUnixMs: ts,
    occurredAtUnixMs: ts,
    bodyTruncated: false,
  };
}

const runCache = new Map<string, { run: Record<string, unknown> }>();

function makeConversation(messages: ReturnType<typeof makeMessage>[]) {
  const runsById = new Map<string, { run: Record<string, unknown> }>();
  for (const m of messages) {
    if (!runsById.has(m.runId)) {
      let entry = runCache.get(m.runId);
      if (!entry) {
        entry = {
          run: {
            id: m.runId,
            threadId: "thread-perf-1",
            state: "completed",
            createdAtUnixMs: m.createdAtUnixMs,
          },
        };
        runCache.set(m.runId, entry);
      }
      runsById.set(m.runId, entry);
    }
  }
  return {
    thread: {
      id: "thread-perf-1",
      agentKey: "codex",
      agentComputerId: "comp-1",
      workspaceComputerId: "comp-1",
      title: "Perf Test",
    },
    messages,
    runs: [...runsById.values()],
  };
}

async function flushReactAndMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

const confirmButton = () =>
  [...document.querySelectorAll<HTMLButtonElement>("[data-radix-popper-content-wrapper] button")].at(-1)!;

describe("AgentConversationFlow render stability", () => {
  it("waits for the full tail before auto-expanding near the top, then allows scrolling back", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const messages = Array.from({ length: 80 }, (_, i) => makeMessage({
      id: `history-${i}`,
      role: i % 2 ? "assistant" : "user",
      runId: `history-run-${Math.floor(i / 2)}`,
      ordinal: i + 1,
      text: `Message ${i}`,
    }));
    const count = () => host.querySelectorAll("[data-message-id]").length;
    Object.defineProperties(host, {
      clientHeight: { value: 800 },
      scrollHeight: { get: () => count() * 120 },
    });
    try {
      await React.act(async () => {
        root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
          conversation: makeConversation(messages),
          labels: LABELS,
          liveReady: true,
        }));
      });
      assert.equal(count(), 12);
      // The initial bottom is close enough to the top to trigger edge loading.
      host.scrollTop = host.scrollHeight - host.clientHeight;
      host.dispatchEvent(new Event("scroll"));
      await React.act(async () => flushAnimationFrames());
      assert.equal(count(), 36);

      host.scrollTop = 200;
      host.dispatchEvent(new Event("scroll"));
      await React.act(async () => flushAnimationFrames());
      assert.equal(count(), 60);
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  });

  it("keeps the same rows drawn when the early messages are let go, and shifts back when they return", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const messages = Array.from({ length: 160 }, (_, i) => makeMessage({
      id: `trim-${i}`,
      role: i % 2 ? "assistant" : "user",
      runId: `trim-run-${Math.floor(i / 2)}`,
      ordinal: i + 1,
      text: `Message ${i}`,
    }));
    const drawn = () => [...host.querySelectorAll("[data-message-id]")];
    Object.defineProperties(host, {
      clientHeight: { value: 800 },
      scrollHeight: { get: () => drawn().length * 120 },
    });
    const draw = (from: number) => React.act(async () => {
      root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
        conversation: makeConversation(messages.slice(from)),
        labels: LABELS,
        liveReady: true,
        followEndMode: "following",
      }));
    });
    try {
      await draw(0);
      await React.act(async () => flushAnimationFrames());
      const before = drawn();
      assert.equal(before.length, 36);
      // Fewer rows stay than the window's old start: without a shift only the last few would be drawn.
      await draw(110);
      assert.deepEqual(drawn(), before, "the very same elements stay");
      await draw(0);
      assert.deepEqual(drawn(), before);
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  });

  it("keeps scrolling down to the last message after the reader scrolls back and forth", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const messages = Array.from({ length: 200 }, (_, i) => makeMessage({
      id: `long-${i}`,
      role: i % 2 ? "assistant" : "user",
      runId: `long-run-${Math.floor(i / 2)}`,
      ordinal: i + 1,
      text: `Message ${i}`,
    }));
    const drawnIds = () =>
      [...host.querySelectorAll("[data-message-id]")].map((row) => row.getAttribute("data-message-id"));
    Object.defineProperties(host, {
      clientHeight: { value: 800 },
      scrollHeight: { get: () => drawnIds().length * 120 },
    });
    const wheelAtEdge = async (direction: "up" | "down", { slowRender = false } = {}) => {
      await React.act(async () => {
        host.scrollTop = direction === "up" ? 0 : host.scrollHeight - host.clientHeight;
        host.dispatchEvent(
          new dom.window.WheelEvent("wheel", { deltaY: direction === "up" ? -100 : 100, bubbles: true }),
        );
        // A frame passes before the new rows are committed.
        if (slowRender) flushAnimationFrames();
      });
      await React.act(async () => flushAnimationFrames());
    };
    try {
      await React.act(async () => {
        root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
          conversation: makeConversation(messages),
          labels: LABELS,
          liveReady: true,
          followEndMode: "detached",
        }));
      });
      await React.act(async () => flushAnimationFrames());
      for (let i = 0; i < 4; i += 1) await wheelAtEdge("up");
      const before = drawnIds();
      assert.notEqual(before.at(-1), "long-199");

      await wheelAtEdge("down", { slowRender: true });
      await wheelAtEdge("up");
      assert.deepEqual(drawnIds(), before);

      for (let i = 0; i < 4; i += 1) await wheelAtEdge("down");
      assert.equal(drawnIds().at(-1), "long-199");
      for (let i = 0; i < 8; i += 1) await wheelAtEdge("up");
      assert.equal(drawnIds()[0], "long-0");
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  });

  it("assistantChromeKeyByMessageId updates only the affected row while live task status updates via footer context with zero Message re-renders", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);

    const TaskStatusContext = React.createContext<Record<string, string>>({ w1: "running" });
    const LiveFooter = React.memo(function LiveFooter({
      messageId,
      taskId,
    }: {
      messageId: string;
      taskId: string;
    }) {
      const statuses = React.useContext(TaskStatusContext);
      return React.createElement(
        "div",
        { "data-live-footer": messageId, "data-task-status": statuses[taskId] ?? "unknown" },
        `${taskId}:${statuses[taskId] ?? "unknown"}`,
      );
    });

    const headerRenderCounts = new Map<string, number>();
    const footerRenderCounts = new Map<string, number>();
    const headerLabelById = new Map<string, string>([["a-5", "Origin v1"]]);
    const footerTaskById = new Map<string, string>([
      ["a-5", "w1"],
      ["a-12", "w1"],
    ]);

    const renderAssistantHeader = (m: { id: string }) => {
      headerRenderCounts.set(m.id, (headerRenderCounts.get(m.id) ?? 0) + 1);
      const label = headerLabelById.get(m.id);
      if (!label) return undefined;
      return React.createElement("div", { "data-origin-header": m.id }, label);
    };
    const renderAssistantFooter = (m: { id: string }) => {
      footerRenderCounts.set(m.id, (footerRenderCounts.get(m.id) ?? 0) + 1);
      const taskId = footerTaskById.get(m.id);
      if (!taskId) return undefined;
      return React.createElement(LiveFooter, { messageId: m.id, taskId });
    };

    // Build 36 historical messages (18 user + 18 assistant)
    const baseMessages: ReturnType<typeof makeMessage>[] = [];
    for (let i = 1; i <= 18; i += 1) {
      baseMessages.push(
        makeMessage({
          id: `u-${i}`,
          role: "user",
          runId: `run-${i}`,
          ordinal: i * 2 - 1,
          text: `Question ${i}`,
        }),
        makeMessage({
          id: `a-${i}`,
          role: "assistant",
          runId: `run-${i}`,
          ordinal: i * 2,
          text: `Historical reply ${i}`,
        }),
      );
    }

    const baseConversation = makeConversation(baseMessages);
    const chromeMap1 = new Map<string, string>([
      ["a-5", "1|Origin v1||1|"],
      ["a-12", "0|||1|"],
    ]);

    const renderTree = async (input: {
      conversation: ReturnType<typeof makeConversation>;
      chromeMap: ReadonlyMap<string, string>;
      taskStatuses: Record<string, string>;
    }) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            TaskStatusContext.Provider,
            { value: input.taskStatuses },
            React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
              conversation: input.conversation,
              labels: LABELS,
              liveReady: true,
              avatarPerAssistantBubble: true,
              renderAssistantHeader,
              renderAssistantFooter,
              assistantChromeKeyByMessageId: input.chromeMap,
            }),
          ),
        );
      });
      await flushReactAndMicrotasks();
    };

    await renderTree({
      conversation: baseConversation,
      chromeMap: chromeMap1,
      taskStatuses: { w1: "running" },
    });
    // Let first-frame progressive hydration expand to the full 36-row window
    await React.act(async () => {
      flushAnimationFrames();
    });
    await flushReactAndMicrotasks();

    assert.equal(host.querySelectorAll("[data-message-id]").length, 36);
    assert.equal(host.querySelector('[data-origin-header="a-5"]')?.textContent, "Origin v1");
    assert.equal(host.querySelector('[data-live-footer="a-5"]')?.getAttribute("data-task-status"), "running");

    // Snapshot baseline render counts for all historical assistant messages
    headerRenderCounts.clear();
    footerRenderCounts.clear();

    // 1. Append 1 new assistant message with a new task link -> 0 unrelated historical messages re-render
    footerTaskById.set("a-19", "w2");
    const withNewMessage = makeConversation([
      ...baseMessages,
      makeMessage({
        id: "u-19",
        role: "user",
        runId: "run-19",
        ordinal: 37,
        text: "Question 19",
        occurredAtUnixMs: Date.now(),
      }),
      makeMessage({
        id: "a-19",
        role: "assistant",
        runId: "run-19",
        ordinal: 38,
        text: "Fresh reply with task",
        occurredAtUnixMs: Date.now(),
      }),
    ]);
    const chromeMap2 = new Map<string, string>([
      ["a-5", "1|Origin v1||1|"],
      ["a-12", "0|||1|"],
      ["a-19", "0|||1|"],
    ]);

    await renderTree({
      conversation: withNewMessage,
      chromeMap: chromeMap2,
      taskStatuses: { w1: "running", w2: "running" },
    });

    // Historical messages a-1..a-17 must NOT re-render (a-18 is previous latest, allowed to flip isLatest)
    for (let i = 1; i <= 17; i += 1) {
      assert.equal(
        headerRenderCounts.get(`a-${i}`) ?? 0,
        0,
        `historical message a-${i} should not re-render when a-19 arrives with task chrome`,
      );
      assert.equal(
        footerRenderCounts.get(`a-${i}`) ?? 0,
        0,
        `historical message a-${i} footer should not re-render when a-19 arrives`,
      );
    }
    assert.equal(headerRenderCounts.get("a-19"), 1);
    assert.equal(host.querySelector('[data-live-footer="a-19"]')?.getAttribute("data-task-status"), "running");

    // 2. Update chrome ONLY for settled message a-5 -> ONLY a-5 re-renders and updates its header DOM
    headerRenderCounts.clear();
    footerRenderCounts.clear();
    headerLabelById.set("a-5", "Origin v2 (taskRunId)");
    const chromeMap3 = new Map<string, string>([
      ["a-5", "1|Origin v2 (taskRunId)||1|"],
      ["a-12", "0|||1|"],
      ["a-19", "0|||1|"],
    ]);

    await renderTree({
      conversation: withNewMessage,
      chromeMap: chromeMap3,
      taskStatuses: { w1: "running", w2: "running" },
    });

    assert.equal(headerRenderCounts.get("a-5"), 1);
    assert.equal(host.querySelector('[data-origin-header="a-5"]')?.textContent, "Origin v2 (taskRunId)");
    for (let i = 1; i <= 19; i += 1) {
      if (i === 5) continue;
      assert.equal(
        headerRenderCounts.get(`a-${i}`) ?? 0,
        0,
        `unrelated message a-${i} should not re-render when only a-5 chrome changed`,
      );
    }

    // 3. Task status updates via live footer context -> footer DOM updates with ZERO Message re-renders
    headerRenderCounts.clear();
    footerRenderCounts.clear();

    await renderTree({
      conversation: withNewMessage,
      chromeMap: chromeMap3,
      taskStatuses: { w1: "completed", w2: "running" },
    });

    assert.equal(host.querySelector('[data-live-footer="a-5"]')?.getAttribute("data-task-status"), "completed");
    assert.equal(host.querySelector('[data-live-footer="a-12"]')?.getAttribute("data-task-status"), "completed");
    assert.equal(headerRenderCounts.size, 0, "live task status update should not re-render any Message");
    assert.equal(footerRenderCounts.size, 0, "live task status update should not re-call renderAssistantFooter");

    // 4. Footer removed from settled message a-12 -> ONLY a-12 re-renders and unmounts its footer
    headerRenderCounts.clear();
    footerRenderCounts.clear();
    footerTaskById.delete("a-12");
    const chromeMap4 = new Map<string, string>([
      ["a-5", "1|Origin v2 (taskRunId)||1|"],
      ["a-19", "0|||1|"],
    ]);

    await renderTree({
      conversation: withNewMessage,
      chromeMap: chromeMap4,
      taskStatuses: { w1: "completed", w2: "running" },
    });

    assert.equal(headerRenderCounts.get("a-12"), 1);
    assert.equal(host.querySelector('[data-live-footer="a-12"]'), null);
    for (let i = 1; i <= 19; i += 1) {
      if (i === 12) continue;
      assert.equal(
        headerRenderCounts.get(`a-${i}`) ?? 0,
        0,
        `unrelated message a-${i} should not re-render when only a-12 lost its footer`,
      );
    }

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("liveArrival triggers initial reveal without causing a secondary re-render on the next frame, and stable footer preserves AgentConversationFlow memo", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);

    const messageRenderCounts = new Map<string, number>();
    let flowRenderLoopCalls = 0;
    const renderAssistantHeader = (m: { id: string }) => {
      messageRenderCounts.set(m.id, (messageRenderCounts.get(m.id) ?? 0) + 1);
      return undefined;
    };
    const resolveAssistantCollapse = () => {
      flowRenderLoopCalls += 1;
      return undefined;
    };

    const baseMessages = [
      makeMessage({
        id: "u-1",
        role: "user",
        runId: "run-1",
        ordinal: 1,
        text: "Hi",
      }),
      makeMessage({
        id: "a-1",
        role: "assistant",
        runId: "run-1",
        ordinal: 2,
        text: "Initial baseline reply.",
      }),
    ];
    const baseConversation = makeConversation(baseMessages);
    const stableFooter = React.createElement("div", { "data-test-footer": "true" }, "Footer v1");

    function Harness({
      conversation,
      footer,
      isAtLiveBottom,
      unrelatedTick,
    }: {
      conversation: ReturnType<typeof makeConversation>;
      footer: React.ReactNode;
      isAtLiveBottom: boolean;
      unrelatedTick: number;
    }) {
      void unrelatedTick;
      return React.createElement(
        AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>,
        {
          conversation,
          labels: LABELS,
          liveReady: true,
          avatarPerAssistantBubble: true,
          renderAssistantHeader,
          resolveAssistantCollapse,
          isAtLiveBottom,
          footer,
        },
      );
    }

    // 1. Baseline mount
    await React.act(async () => {
      root.render(
        React.createElement(Harness, {
          conversation: baseConversation,
          footer: stableFooter,
          isAtLiveBottom: true,
          unrelatedTick: 0,
        }),
      );
    });
    await flushReactAndMicrotasks();

    // 2. Append a freshly arrived live assistant message
    const liveConversation = makeConversation([
      ...baseMessages,
      makeMessage({
        id: "a-live",
        role: "assistant",
        runId: "run-2",
        ordinal: 3,
        text: "Fresh live message.",
        occurredAtUnixMs: Date.now(),
      }),
    ]);

    messageRenderCounts.clear();
    await React.act(async () => {
      root.render(
        React.createElement(Harness, {
          conversation: liveConversation,
          footer: stableFooter,
          isAtLiveBottom: true,
          unrelatedTick: 0,
        }),
      );
    });
    await flushReactAndMicrotasks();

    // Mounted once and activated CSS Custom Highlight reveal on mount
    assert.equal(messageRenderCounts.get("a-live"), 1);
    const liveRow = host.querySelector('[data-message-id="a-live"]');
    assert.ok(liveRow, "live message row should be mounted");
    assert.ok(
      liveRow.querySelector('[data-agent-stream-reveal-active="true"]'),
      "liveArrival should trigger initial reveal on mount",
    );

    // 3. Next render of AgentConversationFlow after consumeLiveArrival ran in useEffect:
    //    must NOT cause a secondary re-render of a-live!
    await React.act(async () => {
      root.render(
        React.createElement(Harness, {
          conversation: liveConversation,
          footer: stableFooter,
          isAtLiveBottom: false,
          unrelatedTick: 0,
        }),
      );
    });
    await flushReactAndMicrotasks();

    assert.equal(
      messageRenderCounts.get("a-live"),
      1,
      "liveArrival consumption must not trigger a secondary re-render of the live message",
    );

    // 4. Parent re-renders with identical stable footer & props -> AgentConversationFlow memo skips completely
    flowRenderLoopCalls = 0;
    await React.act(async () => {
      root.render(
        React.createElement(Harness, {
          conversation: liveConversation,
          footer: stableFooter,
          isAtLiveBottom: false,
          unrelatedTick: 1,
        }),
      );
    });
    await flushReactAndMicrotasks();

    assert.equal(
      flowRenderLoopCalls,
      0,
      "AgentConversationFlow memo must skip render when footer reference is stable",
    );
    assert.equal(messageRenderCounts.get("a-live"), 1);
    assert.equal(host.querySelector('[data-test-footer="true"]')?.textContent, "Footer v1");

    // 5. Updating footer reference re-renders AgentConversationFlow and updates rendered footer DOM
    const updatedFooter = React.createElement("div", { "data-test-footer": "true" }, "Footer v2");
    await React.act(async () => {
      root.render(
        React.createElement(Harness, {
          conversation: liveConversation,
          footer: updatedFooter,
          isAtLiveBottom: false,
          unrelatedTick: 2,
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.ok(flowRenderLoopCalls > 0, "AgentConversationFlow should render when footer changes");
    assert.equal(host.querySelector('[data-test-footer="true"]')?.textContent, "Footer v2");
    assert.equal(messageRenderCounts.get("a-live"), 1);

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("composeConversationFooter keeps Fragment structure stable so queued panel and trailing footer never remount when the sibling toggles", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);

    let queuedMounts = 0;
    let queuedUnmounts = 0;
    let trailingMounts = 0;
    let trailingUnmounts = 0;

    function TrackedQueuedPanel({ count }: { count: number }) {
      const [showAll, setShowAll] = React.useState(false);
      React.useEffect(() => {
        queuedMounts += 1;
        return () => {
          queuedUnmounts += 1;
        };
      }, []);
      return React.createElement(
        "div",
        { "data-queued-panel": "true", "data-show-all": String(showAll) },
        React.createElement(
          "button",
          {
            type: "button",
            "data-toggle-show-all": "true",
            onClick: () => setShowAll((prev) => !prev),
          },
          `queued:${count}:${showAll}`,
        ),
      );
    }

    function TrackedTrailingFooter({ step }: { step: string }) {
      const [scrolledCount, setScrolledCount] = React.useState(0);
      React.useEffect(() => {
        trailingMounts += 1;
        setScrolledCount((n) => n + 1);
        return () => {
          trailingUnmounts += 1;
        };
      }, []);
      return React.createElement(
        "div",
        { "data-trailing-footer": "true", "data-scroll-triggers": String(scrolledCount) },
        `guide:${step}`,
      );
    }

    const emptyConversation = makeConversation([]);
    const nonEmptyConversation = makeConversation([
      makeMessage({
        id: "u-footer-1",
        role: "user",
        runId: "run-footer-1",
        ordinal: 1,
        text: "Hello",
      }),
    ]);

    function FooterHarness({
      conversation,
      hidden,
      queuedCount,
      trailingStep,
    }: {
      conversation: ReturnType<typeof makeConversation>;
      hidden: boolean;
      queuedCount: number;
      trailingStep: string | null;
    }) {
      const leading = React.useMemo(
        () => (queuedCount > 0 ? React.createElement(TrackedQueuedPanel, { count: queuedCount }) : null),
        [queuedCount],
      );
      const trailing = React.useMemo(
        () => (trailingStep ? React.createElement(TrackedTrailingFooter, { step: trailingStep }) : null),
        [trailingStep],
      );
      const footer = React.useMemo(
        () => composeConversationFooter({ hidden, leading, trailing }),
        [hidden, leading, trailing],
      );
      return React.createElement(
        AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>,
        {
          conversation,
          labels: LABELS,
          liveReady: true,
          empty: React.createElement("p", { "data-empty-state": "true" }, "Empty"),
          footer,
        },
      );
    }

    // 1. Neither footer present -> composeConversationFooter returns null so empty state shows
    await React.act(async () => {
      root.render(
        React.createElement(FooterHarness, {
          conversation: emptyConversation,
          hidden: false,
          queuedCount: 0,
          trailingStep: null,
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.ok(host.querySelector('[data-empty-state="true"]'), "empty state must render when footer is null");

    // 2. Only trailingFooter present -> mounts TrackedTrailingFooter once
    await React.act(async () => {
      root.render(
        React.createElement(FooterHarness, {
          conversation: nonEmptyConversation,
          hidden: false,
          queuedCount: 0,
          trailingStep: "v1",
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.equal(trailingMounts, 1);
    assert.equal(trailingUnmounts, 0);
    assert.equal(queuedMounts, 0);

    // 3. Queued panel appears alongside trailingFooter -> trailingFooter must NOT remount
    await React.act(async () => {
      root.render(
        React.createElement(FooterHarness, {
          conversation: nonEmptyConversation,
          hidden: false,
          queuedCount: 2,
          trailingStep: "v1",
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.equal(queuedMounts, 1);
    assert.equal(queuedUnmounts, 0);
    assert.equal(trailingMounts, 1, "trailingFooter must not remount when queuedPanel appears");
    assert.equal(trailingUnmounts, 0, "trailingFooter must not unmount when queuedPanel appears");

    // Toggle local showAll state inside TrackedQueuedPanel
    const toggleBtn = host.querySelector('[data-toggle-show-all="true"]') as HTMLButtonElement | null;
    assert.ok(toggleBtn);
    await React.act(async () => {
      toggleBtn.click();
    });
    assert.equal(host.querySelector('[data-queued-panel="true"]')?.getAttribute("data-show-all"), "true");

    // 4. trailingFooter disappears while queuedPanel stays -> queuedPanel must NOT remount or lose showAll
    await React.act(async () => {
      root.render(
        React.createElement(FooterHarness, {
          conversation: nonEmptyConversation,
          hidden: false,
          queuedCount: 2,
          trailingStep: null,
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.equal(trailingUnmounts, 1);
    assert.equal(queuedMounts, 1, "queuedPanel must not remount when trailingFooter disappears");
    assert.equal(queuedUnmounts, 0, "queuedPanel must not unmount when trailingFooter disappears");
    assert.equal(
      host.querySelector('[data-queued-panel="true"]')?.getAttribute("data-show-all"),
      "true",
      "queuedPanel local showAll state must survive trailingFooter removal",
    );

    // 5. trailingFooter returns, then queuedPanel disappears -> trailingFooter must NOT remount
    await React.act(async () => {
      root.render(
        React.createElement(FooterHarness, {
          conversation: nonEmptyConversation,
          hidden: false,
          queuedCount: 2,
          trailingStep: "v2",
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.equal(trailingMounts, 2);

    await React.act(async () => {
      root.render(
        React.createElement(FooterHarness, {
          conversation: nonEmptyConversation,
          hidden: false,
          queuedCount: 0,
          trailingStep: "v2",
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.equal(queuedUnmounts, 1);
    assert.equal(trailingMounts, 2, "trailingFooter must not remount when queuedPanel disappears");
    assert.equal(trailingUnmounts, 1, "trailingFooter must not unmount when queuedPanel disappears");

    // 6. historyFocus hides footer completely
    await React.act(async () => {
      root.render(
        React.createElement(FooterHarness, {
          conversation: emptyConversation,
          hidden: true,
          queuedCount: 1,
          trailingStep: "v2",
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.ok(host.querySelector('[data-empty-state="true"]'), "hidden footer must return null");

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("folds automatic root compaction into the worklog in minimal timeline, keeps explicit /compact in main timeline, and hides subagent compaction", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const ts = Date.now() - 30_000;

    // 1. Active ordinary run: automatic compaction folds into live-work with "contextCompacting" status,
    //    revealing only the root compaction (not subagent compaction) when expanded.
    const activeAutoConversation = {
      thread: {
        id: "thread-compact-filter",
        agentKey: "codex",
        agentComputerId: "comp-1",
        workspaceComputerId: "comp-1",
        title: "Compaction Test",
      },
      messages: [
        makeMessage({
          id: "user-compact-1",
          role: "user",
          runId: "run-compact-1",
          ordinal: 1,
          text: "Run subagents",
          occurredAtUnixMs: ts,
        }),
        {
          id: "subagent-compact-1",
          role: "system" as const,
          kind: "agent_system_notice" as const,
          runId: "run-compact-1",
          ordinal: 2,
          status: "completed" as const,
          child: { agentSessionId: "subagent-1" },
          agentItem: { item: { compaction: { summary: "subagent summary" } } },
          version: "1",
          detailVersion: "1",
          createdAtUnixMs: ts + 100,
          occurredAtUnixMs: ts + 100,
          bodyTruncated: false,
        },
        {
          id: "root-compact-1",
          role: "system" as const,
          kind: "agent_system_notice" as const,
          runId: "run-compact-1",
          ordinal: 3,
          status: "running" as const,
          agentItem: { item: { compaction: { summary: "root summary" } } },
          version: "1",
          detailVersion: "1",
          createdAtUnixMs: ts + 200,
          occurredAtUnixMs: ts + 200,
          bodyTruncated: false,
        },
      ],
      runs: [
        {
          run: {
            id: "run-compact-1",
            threadId: "thread-compact-filter",
            state: "running",
            createdAtUnixMs: ts,
          },
        },
      ],
    };

    await React.act(async () => {
      root.render(
        React.createElement(AgentConversationFlow, {
          conversation: activeAutoConversation as never,
          labels: LABELS,
          minimalTimeline: true,
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.equal(
      host.querySelectorAll(".chat-compaction-divider").length,
      0,
      "automatic compaction must fold into live-work instead of interrupting the main timeline",
    );
    const liveWorkButton = host.querySelector(
      "button.chat-worklog-row--live",
    ) as HTMLButtonElement | null;
    assert.ok(liveWorkButton, "expected expandable live-work row for automatic compaction");
    assert.match(
      liveWorkButton.textContent ?? "",
      /common\.chat\.messages\.contextCompacting/,
    );
    await React.act(async () => {
      liveWorkButton.click();
    });
    await flushReactAndMicrotasks();
    const expandedLiveDividers = host.querySelectorAll(
      ".chat-worklog-notice .chat-compaction-divider",
    );
    assert.equal(expandedLiveDividers.length, 1);
    assert.match(expandedLiveDividers[0]?.textContent ?? "", /root summary/);
    assert.doesNotMatch(host.textContent ?? "", /subagent summary/);

    // 2. Settled ordinary run: automatic compaction folds under run-fold until expanded.
    const settledAutoConversation = {
      ...activeAutoConversation,
      messages: [
        activeAutoConversation.messages[0]!,
        activeAutoConversation.messages[1]!,
        { ...activeAutoConversation.messages[2]!, status: "completed" as const },
        makeMessage({
          id: "assistant-compact-1",
          role: "assistant",
          runId: "run-compact-1",
          ordinal: 4,
          text: "Finished",
          occurredAtUnixMs: ts + 300,
        }),
      ],
      runs: [
        {
          run: {
            id: "run-compact-1",
            threadId: "thread-compact-filter",
            state: "completed",
            createdAtUnixMs: ts,
          },
        },
      ],
    };
    await React.act(async () => {
      root.render(
        React.createElement(AgentConversationFlow, {
          conversation: settledAutoConversation as never,
          labels: LABELS,
          minimalTimeline: true,
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.equal(
      host.querySelectorAll(".chat-compaction-divider").length,
      0,
      "settled automatic compaction stays folded by default",
    );
    const foldToggle = host.querySelector(
      "button.chat-run-fold__toggle",
    ) as HTMLButtonElement | null;
    assert.ok(foldToggle, "expected run-fold toggle for settled compaction work");
    await React.act(async () => {
      foldToggle.click();
    });
    await flushReactAndMicrotasks();
    assert.equal(host.querySelectorAll(".chat-compaction-divider").length, 1);
    assert.doesNotMatch(host.textContent ?? "", /subagent summary/);

    // 3. Explicit `/compact` command: stays visible in main timeline as confirmation.
    const manualCompactConversation = {
      ...settledAutoConversation,
      messages: [
        makeMessage({
          id: "user-manual-compact",
          role: "user",
          runId: "run-manual-compact",
          ordinal: 1,
          text: "/compact",
          occurredAtUnixMs: ts,
        }),
        {
          ...activeAutoConversation.messages[2]!,
          id: "manual-compact-item",
          runId: "run-manual-compact",
          ordinal: 2,
          status: "completed" as const,
        },
      ],
      runs: [
        {
          run: {
            id: "run-manual-compact",
            threadId: "thread-compact-filter",
            state: "completed",
            createdAtUnixMs: ts,
          },
        },
      ],
    };
    await React.act(async () => {
      root.render(
        React.createElement(AgentConversationFlow, {
          conversation: manualCompactConversation as never,
          labels: LABELS,
          minimalTimeline: true,
        }),
      );
    });
    await flushReactAndMicrotasks();
    const manualDividers = host.querySelectorAll(".chat-compaction-divider");
    assert.equal(
      manualDividers.length,
      1,
      "explicit /compact turn must keep its compaction divider visible in the main timeline",
    );
    assert.match(manualDividers[0]?.textContent ?? "", /root summary/);

    // 4. Non-minimal timeline keeps root compaction visible while hiding subagent compaction.
    await React.act(async () => {
      root.render(
        React.createElement(AgentConversationFlow, {
          conversation: settledAutoConversation as never,
          labels: LABELS,
          minimalTimeline: false,
        }),
      );
    });
    await flushReactAndMicrotasks();
    const nonMinimalDividers = host.querySelectorAll(".chat-compaction-divider");
    assert.equal(nonMinimalDividers.length, 1);
    assert.match(nonMinimalDividers[0]?.textContent ?? "", /root summary/);
    assert.doesNotMatch(host.textContent ?? "", /subagent summary/);

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("suppresses unrelated live activeRun thinking status and orphan run footers while historyFocused", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const ts = Date.now() - 60_000;

    const historicalSliceWithLiveRun = {
      thread: {
        id: "thread-history-focus-busy",
        agentKey: "claude-code",
        agentComputerId: "comp-1",
        workspaceComputerId: "comp-1",
        title: "History Focus Busy",
      },
      messages: [
        makeMessage({
          id: "old-user-1",
          role: "user",
          runId: "run-old-1",
          ordinal: 1,
          text: "Old question",
          occurredAtUnixMs: ts,
        }),
        makeMessage({
          id: "old-assistant-1",
          role: "assistant",
          runId: "run-old-1",
          ordinal: 2,
          text: "Old answer",
          occurredAtUnixMs: ts + 1000,
        }),
      ],
      runs: [
        {
          run: {
            id: "run-old-1",
            threadId: "thread-history-focus-busy",
            state: "completed",
            createdAtUnixMs: ts,
          },
        },
        {
          run: {
            id: "run-live-99",
            threadId: "thread-history-focus-busy",
            state: "running",
            createdAtUnixMs: ts + 50_000,
          },
        },
        {
          run: {
            id: "run-live-failed-98",
            threadId: "thread-history-focus-busy",
            state: "failed",
            failure: { class: "FAILURE_CLASS_INTERNAL", message: "boom" },
            createdAtUnixMs: ts + 40_000,
          },
        },
      ],
      preparingInputId: "pending-99",
    };

    // 1. In historyFocus: live activeRun is not in the slice -> no thinking status, no orphan RunFooter,
    //    and unanchored trailing attachments do not leak onto the bottom of the historical slice
    //    while attachments anchored to runs in the slice still render.
    const runAttachments = [
      {
        id: "old-in-slice",
        anchorRunId: "run-old-1",
        content: React.createElement("div", { "data-test-att": "old-in-slice" }, "In-slice attachment"),
      },
      {
        id: "live-unanchored",
        anchorRunId: null,
        content: React.createElement("div", { "data-test-att": "live-unanchored" }, "Live workspace notice"),
      },
      {
        id: "live-off-slice-run",
        anchorRunId: "run-live-99",
        content: React.createElement("div", { "data-test-att": "live-off-slice-run" }, "Live question card"),
      },
    ];
    await React.act(async () => {
      root.render(
        React.createElement(AgentConversationFlow, {
          conversation: historicalSliceWithLiveRun as never,
          labels: LABELS,
          historyFocused: true,
          runAttachments: runAttachments as never,
          pendingTransitionStatus: { kind: "routing", label: "Summarizing" } as never,
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.equal(
      host.querySelector(".chat-activity-status"),
      null,
      "historyFocus must not render live thinking indicator for a run outside the focused slice",
    );
    assert.equal(
      host.querySelector(".chat-activity-slot")?.getAttribute("data-busy"),
      null,
    );
    assert.doesNotMatch(host.textContent ?? "", /boom/);
    assert.ok(
      host.querySelector('[data-test-att="old-in-slice"]'),
      "attachment anchored to a visible historical run should still render",
    );
    assert.equal(
      host.querySelector('[data-test-att="live-unanchored"]'),
      null,
      "unanchored live attachment must not leak at the bottom of a historyFocus slice",
    );
    assert.equal(
      host.querySelector('[data-test-att="live-off-slice-run"]'),
      null,
      "attachment for an off-slice live run must not leak at the bottom of a historyFocus slice",
    );

    // 2. Minimal timeline in historyFocus must also suppress synthetic preparing rows.
    await React.act(async () => {
      root.render(
        React.createElement(AgentConversationFlow, {
          conversation: historicalSliceWithLiveRun as never,
          labels: LABELS,
          historyFocused: true,
          minimalTimeline: true,
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.equal(host.querySelector(".chat-live-work"), null);
    assert.doesNotMatch(host.textContent ?? "", /boom/);

    // 3. Returning to live view (historyFocused: false) renders the active thinking indicator
    //    and unanchored live attachments normally.
    await React.act(async () => {
      root.render(
        React.createElement(AgentConversationFlow, {
          conversation: historicalSliceWithLiveRun as never,
          labels: LABELS,
          historyFocused: false,
          runAttachments: runAttachments as never,
        }),
      );
    });
    await flushReactAndMicrotasks();
    assert.ok(
      host.querySelector(".chat-activity-status"),
      "live view must render thinking indicator for active run",
    );
    assert.equal(
      host.querySelector(".chat-activity-slot")?.getAttribute("data-busy"),
      "true",
    );
    assert.ok(host.querySelector('[data-test-att="live-unanchored"]'));

    // 4. Work whose Run is not in the conversation shows the same indicator, until it ends.
    const settled = { ...historicalSliceWithLiveRun, preparingInputId: null, runs: historicalSliceWithLiveRun.runs.slice(0, 1) };
    for (const hiddenWork of [true, false]) {
      await React.act(async () => {
        root.render(React.createElement(AgentConversationFlow, { conversation: { ...settled, hiddenWork } as never, labels: LABELS }));
      });
      await flushReactAndMicrotasks();
      assert.equal(host.querySelector(".chat-activity-slot")?.getAttribute("data-busy"), hiddenWork ? "true" : null);
    }

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("hides a quota error only for its own automatic backup replay", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const first = makeMessage({ id: "first", role: "user", runId: "limited", ordinal: 1, text: "do it" });
    const failed = { id: first.runId, agentKey: "codex", threadId: "thread-perf-1", state: "failed", errorClass: "FAILURE_CLASS_USAGE_LIMIT" };
    const render = (routerBackup: string, inputId: string, switchReason = "usage_limit_backup") => React.act(async () => {
      const next = { ...makeMessage({ id: "next", role: inputId === "callback" ? "assistant" : "user", runId: "second", ordinal: 2, text: "next" }), input: { inputId } };
      root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
        conversation: {
          ...makeConversation(inputId ? [first, next] : [first]),
          runs: [{ run: failed }, { run: { id: next.runId, agentKey: "claude-code", threadId: failed.threadId, state: "completed", switchReason } }],
        },
        labels: LABELS, liveReady: true, routerBackup, renderExecutionBoundary: () => "switched",
      }));
    });
    try {
      await render("configured", "usage-backup-limited");
      assert.equal(host.querySelector(".chat-run-error"), null);
      assert.match(host.textContent ?? "", /switched/);
      await render("configured", "callback");
      assert.ok(host.querySelector(".chat-run-error"));
      await render("configured", "independent");
      assert.ok(host.querySelector(".chat-run-error"));
      await render("configured", "usage-backup-limited", "sign_in_backup");
      assert.equal(host.querySelector(".chat-run-error"), null);
      await render("configured", "usage-backup-limited", "primary_restored");
      assert.ok(host.querySelector(".chat-run-error"));
      await render("configured", "usage-backup-limited", "manual");
      assert.ok(host.querySelector(".chat-run-error"));
      await render("none", "");
      assert.match(host.querySelector(".chat-run-error")?.textContent ?? "", /usageLimitNoBackup/);
      failed.errorClass = "FAILURE_CLASS_BALANCE_INSUFFICIENT";
      await render("configured", "usage-backup-limited");
      assert.equal(host.querySelector(".chat-run-error"), null);
      await render("none", "");
      assert.match(host.querySelector(".chat-run-error")?.textContent ?? "", /balanceInsufficient/);
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  });

  it("lets a message its computer never got be retried or edited, and drops its failed Run once it is retried", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const pressed: string[] = [];
    const store = proxy({
      thread: { status: "open" }, command: "", switchingExecution: false, queueBusyIds: [] as string[],
      returnedInput: { runId: "run-1", queuedInput: { inputId: "first" } },
    });
    const service = {
      store,
      retrySend: async (id: string) => { pressed.push(`retry ${id}`); },
      editQueuedInput: async (id: string) => { pressed.push(`edit ${id}`); },
    } as never;
    const failed = { id: "run-1", threadId: "thread-perf-1", state: "failed", errorClass: "FAILURE_CLASS_COMPUTER_UNAVAILABLE" };
    const render = (runId: string, extra: Record<string, unknown> = {}) => React.act(async () => {
      root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
        conversation: {
          ...makeConversation([{ ...makeMessage({ id: "first", role: "user", runId, ordinal: 1, text: "do it" }), threadId: "thread-perf-1" } as never]),
          runs: [{ run: failed }],
          ...extra,
        },
        labels: LABELS,
        liveReady: true,
        renderRunFailureActions: (run: { id: string }) => React.createElement(ReturnedInputActions, { service, runId: run.id }),
      }));
    });
    const buttons = () => [...host.querySelectorAll<HTMLButtonElement>(".chat-run-error__actions button")];
    try {
      await render("run-1");
      assert.deepEqual(buttons().map(button => button.textContent), ["common.actions.retry", "common.actions.edit"]);
      await React.act(async () => buttons()[0].click());
      assert.deepEqual(pressed, ["retry first"]);
      assert.equal(document.querySelector('[role="dialog"]'), null);
      await React.act(async () => buttons()[1].click());
      assert.deepEqual(pressed, ["retry first", "edit first"]);
      await React.act(async () => { store.queueBusyIds.push("first"); });
      assert.deepEqual(buttons().map(button => button.disabled), [true, true]);

      await render("run-2", { preparingInputId: "run-2" });
      assert.equal(host.querySelectorAll(".chat-run-error").length, 0, "the later Run is starting");
      await render("run-2", { runs: [{ run: failed }, { run: { ...failed, id: "run-2", state: "completed", errorClass: undefined } }] });
      assert.equal(host.querySelectorAll(".chat-run-error").length, 0, "the later Run is done");
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  });

  it("lets the user send a message again when setup failed before the model got it", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const sent: string[] = [];
    const render = (errorClass: string, input: Record<string, unknown> = {}) => React.act(async () => {
      root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
        conversation: {
          ...makeConversation([{
            ...makeMessage({ id: "first", role: "user", runId: "run-1", ordinal: 1, text: "do it" }),
            threadId: "thread-perf-1", input: { inputId: "first", text: "do it", ...input },
          } as never]),
          runs: [{ run: { id: "run-1", threadId: "thread-perf-1", state: "failed", errorClass } }],
        },
        labels: LABELS,
        liveReady: true,
        onRetryStoppedRun: (_run: unknown, text: string) => { sent.push(text); },
      }));
    });
    const buttons = () => [...host.querySelectorAll<HTMLButtonElement>(".chat-run-error__actions button")];
    try {
      await render("FAILURE_CLASS_PREPARATION_FAILED");
      assert.deepEqual(buttons().map(button => button.textContent), ["common.actions.retry"]);
      await React.act(async () => buttons()[0].click());
      assert.deepEqual(sent, [], "running it again asks first");
      await React.act(async () => confirmButton().click());
      assert.deepEqual(sent, ["do it"]);

      await render("FAILURE_CLASS_PREPARATION_FAILED", { inputOrigin: "assistant" });
      assert.equal(buttons().length, 0, "the Router dispatched it and decides");
      await render("FAILURE_CLASS_AGENT_START_FAILED");
      assert.deepEqual(buttons().map(button => button.textContent), ["common.actions.retry"]);
      await render("FAILURE_CLASS_AGENT_EXITED");
      assert.equal(buttons().length, 0, "the Agent may have done part of the work");
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  });

  it("shows no status at any point of a Run that only skips its reply", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const ts = Date.now();
    const work = (id: string, ordinal: number, kind: string, status: string, tool?: string) => ({
      ...makeMessage({ id, role: "assistant", runId: "run-1", ordinal, text: "", occurredAtUnixMs: ts }),
      kind,
      status,
      ...(tool ? { agentItem: { item: { mcpToolCall: { server: "dokod", tool } } } } : {}),
    });
    const user = makeMessage({ id: "u-1", role: "user", runId: "run-1", ordinal: 1, text: "Ask the team", occurredAtUnixMs: ts });
    const renderStatus = async (
      messages: readonly unknown[],
      activityMessages: readonly unknown[],
      props: Record<string, unknown>,
    ) => {
      await React.act(async () => {
        root.render(React.createElement(AgentConversationFlow, {
          conversation: {
            thread: { id: "thread-skip", agentKey: "codex", agentComputerId: "c-1", workspaceComputerId: "c-1", title: "Skip" },
            messages,
            activityMessages,
            runs: [{ run: { id: "run-1", threadId: "thread-skip", state: "running", createdAtUnixMs: ts } }],
          } as never,
          labels: LABELS,
          ...props,
        }));
      });
      await flushReactAndMicrotasks();
      return host.querySelector(".chat-activity-status")?.textContent ?? null;
    };
    const thinking = work("reason-1", 2, "reasoning", "running");
    const thought = work("reason-1", 2, "reasoning", "completed");
    const skipping = work("skip", 3, "tool_call", "running", "assistant_reply_skip");
    const skipped = work("skip", 3, "tool_call", "completed", "assistant_reply_skip");
    const closing = work("reason-2", 4, "reasoning", "running");

    // A background Run: nobody is waiting, so no frame shows a status.
    for (const frame of [[], [thinking], [thought, skipping], [thought, skipped], [thought, skipped, closing]]) {
      assert.equal(await renderStatus([], frame, { suppressEmptyProcessingIndicator: true }), null);
    }

    // The user's own Run shows status until the skip has finished it, then stays quiet.
    assert.ok(await renderStatus([user], [thinking], {}));
    assert.equal(await renderStatus([user], [thought, skipped, closing], { toolSettledRunIds: ["run-1"] }), null);

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("keeps the restart continuation line in place while a finished Run's work is folded", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const command = (id: string, ordinal: number) => ({
      ...makeMessage({ id, role: "assistant", runId: "run-restart", ordinal, text: "" }),
      kind: "tool_call",
      agentItem: { item: { fileRead: { path: "/workspace/README.md" } } },
    });
    const conversation = makeConversation([
      makeMessage({ id: "u-restart", role: "user", runId: "run-restart", ordinal: 1, text: "Ship it" }),
      command("tool-before", 2),
      {
        ...makeMessage({ id: "restart-line", role: "assistant", runId: "run-restart", ordinal: 3, text: "" }),
        role: "system",
        kind: "agent_system_notice",
        textBody: undefined,
        agentItem: { item: { notice: { kind: "NOTICE_KIND_COMPUTER_RESTART_CONTINUED" } } },
      },
      command("tool-after", 4),
      makeMessage({ id: "a-restart", role: "assistant", runId: "run-restart", ordinal: 5, text: "Shipped." }),
    ] as ReturnType<typeof makeMessage>[]);

    for (const minimalTimeline of [true, false]) {
      await React.act(async () => {
        root.render(
          React.createElement(AgentConversationFlow, { conversation: conversation as never, labels: LABELS, minimalTimeline }),
        );
      });
      await flushReactAndMicrotasks();

      assert.equal(host.querySelector('[data-message-id="tool-after"]'), null, "the Run's work stays folded");
      assert.match(
        host.querySelector(".chat-system-notice")?.textContent ?? "",
        /common\.chat\.messages\.restartContinued/,
        `minimalTimeline=${minimalTimeline}`,
      );
    }

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("words a wake without a named cause in the reader's language and keeps a named cause", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const notice = (id: string, ordinal: number, fields: { noticeKind: string; title?: string; text?: string; detail?: string }) => ({
      ...makeMessage({ id, role: "system", runId: id, ordinal, text: "" }),
      kind: "notice",
      textBody: undefined,
      notice: { severity: "info", ...fields },
    });
    const conversation = makeConversation([
      notice("wake", 1, { noticeKind: "native_wake" }),
      notice("wake-cause", 2, { noticeKind: "native_wake", title: "Watch the deployment", text: "Watch the deployment" }),
      notice("task-wait", 3, { noticeKind: "task_wait", text: "Task finished", detail: "Task finished" }),
    ] as unknown as ReturnType<typeof makeMessage>[]);
    await React.act(async () => {
      root.render(React.createElement(AgentConversationFlow, { conversation: conversation as never, labels: LABELS }));
    });
    await flushReactAndMicrotasks();

    const text = (id: string) => host.querySelector(`[data-message-id="${id}"] .chat-system-notice`)?.textContent ?? "";
    assert.equal(text("wake"), "common.chat.messages.agentContinued");
    assert.equal(text("wake-cause"), "Watch the deployment");
    assert.match(text("task-wait"), /^common\.chat\.messages\.systemNoticeDefault/);

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("words a missing reply in the reader's language and keeps the sentence stored with an older row", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const notice = (id: string, ordinal: number, fields: { kind: string; title?: string }) => ({
      ...makeMessage({ id, role: "system", runId: "", ordinal, text: "" }),
      kind: "agent_system_notice",
      textBody: undefined,
      agentItem: { item: { notice: fields } },
    });
    const conversation = makeConversation([
      notice("empty-reply", 1, { kind: "NOTICE_KIND_EMPTY_REPLY" }),
      notice("older-row", 2, { kind: "NOTICE_KIND_INFO", title: "The assistant sent no reply." }),
    ] as unknown as ReturnType<typeof makeMessage>[]);
    await React.act(async () => {
      root.render(React.createElement(AgentConversationFlow, { conversation: conversation as never, labels: LABELS }));
    });
    await flushReactAndMicrotasks();

    const text = (id: string) => host.querySelector(`[data-message-id="${id}"] .chat-system-notice`)?.textContent ?? "";
    assert.equal(text("empty-reply"), "common.chat.messages.emptyReply");
    assert.equal(text("older-row"), "The assistant sent no reply.");

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("renders structured handoff delivery failure notices with frozen run placement, localized copy, recovery action, and Open task button without <pre>", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const openedThreads: string[] = [];
    const seenFailureRuns: Array<{
      id: string;
      errorClass?: string;
      agentKey?: string;
      agentComputerId?: string;
      workspaceComputerId?: string;
      createdAt?: string;
    }> = [];
    const computerNames: Record<string, string> = {
      "comp-1": "Current Cloud Computer",
      "comp-old": "Failed Cloud Computer",
    };

    const noticeMessage = {
      ...makeMessage({ id: "handoff-fail-1", role: "assistant", runId: "", ordinal: 2, text: "" }),
      role: "system",
      kind: "agent_system_notice",
      textBody: undefined,
      createdAtUnixMs: "1767076299000",
      agentItem: {
        item: {
          notice: {
            kind: "NOTICE_KIND_ERROR",
            failure: { class: "FAILURE_CLASS_COMPUTER_UNAVAILABLE" },
            handoffDeliveryFailure: {
              kind: "HANDOFF_DELIVERY_KIND_REPORT",
              taskThreadId: "task-thread-42",
              taskTitle: "Check 17 changes",
              runId: "failed-router-run-1",
              agentKey: "claude-code",
              agentComputerId: "comp-old",
              workspaceComputerId: "comp-old",
            },
          },
        },
      },
    };
    const conversation = makeConversation([
      makeMessage({ id: "u-1", role: "user", runId: "run-1", ordinal: 1, text: "Start task" }),
      noticeMessage,
    ] as ReturnType<typeof makeMessage>[]);

    await React.act(async () => {
      root.render(
        React.createElement(AgentConversationFlow, {
          conversation: conversation as never,
          labels: LABELS,
          resolveWorkspaceName: (id: string) => computerNames[id],
          resolveAgentComputerName: (run: { agentComputerId?: string }) =>
            run.agentComputerId ? computerNames[run.agentComputerId] : undefined,
          onOpenAgentThread: (threadId: string) => {
            openedThreads.push(threadId);
          },
          renderRunFailureActions: (run: {
            id: string;
            errorClass?: string;
            agentKey?: string;
            agentComputerId?: string;
            workspaceComputerId?: string;
            createdAt?: string;
          }) => {
            seenFailureRuns.push({
              id: run.id,
              errorClass: run.errorClass,
              agentKey: run.agentKey,
              agentComputerId: run.agentComputerId,
              workspaceComputerId: run.workspaceComputerId,
              createdAt: run.createdAt,
            });
            return React.createElement(
              "button",
              { type: "button", "data-testid": "recovery-btn" },
              "common.chat.recovery.workspace",
            );
          },
        }),
      );
    });
    await flushReactAndMicrotasks();

    const alert = host.querySelector(".chat-system-notice--alert");
    assert.ok(alert, "renders alert notice card");
    assert.equal(alert.getAttribute("data-notice-tone"), "danger");
    assert.equal(alert.getAttribute("role"), "alert");
    assert.equal(alert.querySelector("pre"), null, "never wraps natural language in a <pre> code block");
    assert.match(alert.querySelector(".chat-system-notice__title")?.textContent ?? "", /common\.chat\.messages\.handoffDeliveryReportNamed/);
    assert.match(alert.querySelector(".chat-system-notice__reason")?.textContent ?? "", /common\.chat\.failures\.agentComputerUnreachable/);
    assert.ok(alert.querySelector('[data-testid="recovery-btn"]'), "renders recovery action button");
    assert.deepEqual(seenFailureRuns, [
      {
        id: "failed-router-run-1",
        errorClass: "FAILURE_CLASS_COMPUTER_UNAVAILABLE",
        agentKey: "claude-code",
        agentComputerId: "comp-old",
        workspaceComputerId: "comp-old",
        createdAt: new Date(1767076299000).toISOString(),
      },
    ]);

    const openTaskBtn = Array.from(alert.querySelectorAll("button")).find((b) =>
      (b.textContent ?? "").includes("common.chat.messages.openTask"),
    );
    assert.ok(openTaskBtn, "renders Open task button");
    await React.act(async () => {
      openTaskBtn.click();
    });
    assert.deepEqual(openedThreads, ["task-thread-42"]);

    // Question variant without runId or failure (e.g. pre-Run refusal) falls back to UNKNOWN and never blames current computer.
    seenFailureRuns.length = 0;
    const staleQuestionConversation = makeConversation([
      {
        ...noticeMessage,
        id: "handoff-fail-2",
        ordinal: 1,
        agentItem: {
          item: {
            notice: {
              kind: "NOTICE_KIND_ERROR",
              handoffDeliveryFailure: {
                kind: "HANDOFF_DELIVERY_KIND_QUESTION",
                taskThreadId: "task-thread-99",
                taskTitle: "",
              },
            },
          },
        },
      },
      makeMessage({ id: "u-later", role: "user", runId: "run-2", ordinal: 2, text: "Later message" }),
    ] as ReturnType<typeof makeMessage>[]);

    await React.act(async () => {
      root.render(
        React.createElement(AgentConversationFlow, {
          conversation: staleQuestionConversation as never,
          labels: LABELS,
          resolveWorkspaceName: (id: string) => computerNames[id],
          resolveAgentComputerName: (run: { agentComputerId?: string }) =>
            run.agentComputerId ? computerNames[run.agentComputerId] : undefined,
          onOpenAgentThread: (threadId: string) => {
            openedThreads.push(threadId);
          },
          renderRunFailureActions: (run: {
            id: string;
            errorClass?: string;
            agentKey?: string;
            agentComputerId?: string;
            workspaceComputerId?: string;
            createdAt?: string;
          }) => {
            seenFailureRuns.push({
              id: run.id,
              errorClass: run.errorClass,
              agentKey: run.agentKey,
              agentComputerId: run.agentComputerId,
              workspaceComputerId: run.workspaceComputerId,
              createdAt: run.createdAt,
            });
            return null;
          },
        }),
      );
    });
    await flushReactAndMicrotasks();

    const staleAlert = host.querySelector(".chat-system-notice--alert");
    assert.ok(staleAlert);
    assert.equal(staleAlert.getAttribute("data-notice-tone"), "danger");
    assert.match(staleAlert.querySelector(".chat-system-notice__title")?.textContent ?? "", /common\.chat\.messages\.handoffDeliveryQuestion/);
    assert.match(staleAlert.querySelector(".chat-system-notice__reason")?.textContent ?? "", /common\.chat\.failures\.unknown/);
    assert.deepEqual(seenFailureRuns, [
      {
        id: "__stale_notice__",
        errorClass: "FAILURE_CLASS_UNKNOWN",
        agentKey: undefined,
        agentComputerId: undefined,
        workspaceComputerId: undefined,
        createdAt: new Date(1767076299000).toISOString(),
      },
    ]);

    // Legacy persisted NOTICE_KIND_ERROR renders prose directly without <pre>, while NOTICE_KIND_CONTEXT_FULL keeps its disclosure.
    const legacyConversation = makeConversation([
      {
        ...makeMessage({ id: "legacy-err", role: "assistant", runId: "", ordinal: 1, text: "" }),
        role: "system",
        kind: "agent_system_notice",
        textBody: undefined,
        agentItem: {
          item: {
            notice: {
              kind: "NOTICE_KIND_ERROR",
              title: "Failed to deliver a report from task.",
              detail: "This Agent needs to be signed in.",
            },
          },
        },
      },
      {
        ...makeMessage({ id: "ctx-full", role: "assistant", runId: "run-1", ordinal: 2, text: "" }),
        role: "system",
        kind: "agent_system_notice",
        textBody: undefined,
        agentItem: {
          item: {
            notice: {
              kind: "NOTICE_KIND_CONTEXT_FULL",
              title: "Context compaction interrupted.",
              detail: "Raw adapter detail",
            },
          },
        },
      },
    ] as ReturnType<typeof makeMessage>[]);

    await React.act(async () => {
      root.render(
        React.createElement(AgentConversationFlow, {
          conversation: legacyConversation as never,
          labels: LABELS,
        }),
      );
    });
    await flushReactAndMicrotasks();

    const legacyAlert = host.querySelector(".chat-system-notice--alert");
    assert.ok(legacyAlert);
    assert.equal(legacyAlert.querySelector("pre"), null);
    const legacyCopy = legacyAlert.querySelector('[role="alert"]');
    assert.ok(legacyCopy);
    assert.deepEqual(
      Array.from(legacyCopy.children, (child) => child.textContent),
      ["Failed to deliver a report from task", "This Agent needs to be signed in."],
    );

    const ctxFullNotice = host.querySelector('[data-message-id="ctx-full"] .chat-system-notice');
    assert.ok(ctxFullNotice);
    assert.equal(ctxFullNotice.querySelector("details > summary")?.textContent, "common.chat.messages.viewDetails");
    assert.equal(ctxFullNotice.querySelector("details > pre")?.textContent, "Raw adapter detail");

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("folds ASSISTANT_PHASE_COMMENTARY into the completed Run's work block while keeping ASSISTANT_PHASE_FINAL visible", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const conversation = makeConversation([
      makeMessage({ id: "u-1", role: "user", runId: "run-commentary", ordinal: 1, text: "Check the file" }),
      {
        ...makeMessage({ id: "a-commentary", role: "assistant", runId: "run-commentary", ordinal: 2, text: "Let me inspect that file first." }),
        agentItem: { item: { assistantText: { text: "Let me inspect that file first.", phase: "ASSISTANT_PHASE_COMMENTARY", userVisibleResponse: false } } },
        semantics: { userVisibleAssistantResponse: false },
      },
      {
        ...makeMessage({ id: "tool-1", role: "assistant", runId: "run-commentary", ordinal: 3, text: "" }),
        kind: "tool_call",
        agentItem: { item: { fileRead: { path: "/workspace/README.md" } } },
      },
      {
        ...makeMessage({ id: "a-final", role: "assistant", runId: "run-commentary", ordinal: 4, text: "Here is the verified summary." }),
        agentItem: { item: { assistantText: { text: "Here is the verified summary.", phase: "ASSISTANT_PHASE_FINAL", userVisibleResponse: true } } },
        semantics: { userVisibleAssistantResponse: true },
      },
    ] as ReturnType<typeof makeMessage>[]);

    await React.act(async () => {
      root.render(React.createElement(AgentConversationFlow, { conversation: conversation as never, labels: LABELS }));
    });
    await flushReactAndMicrotasks();

    assert.equal(host.querySelector('[data-message-id="a-commentary"]'), null);
    assert.ok(host.querySelector('[data-message-id="a-final"]'));
    assert.match(host.textContent ?? "", /Here is the verified summary\./);
    assert.doesNotMatch(host.textContent ?? "", /Let me inspect that file first\./);

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });
});

describe("AgentConversationFlow reply quoting", () => {
  it("lets the user quote visible text of a reply whose collapse control says collapsed", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await React.act(async () => {
        root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
          conversation: makeConversation([
            makeMessage({ id: "u-quote", role: "user", runId: "run-quote", ordinal: 1, text: "Hi" }),
            makeMessage({ id: "a-quote", role: "assistant", runId: "run-quote", ordinal: 2, text: "Short reply" }),
          ]),
          labels: LABELS,
          liveReady: true,
          avatarPerAssistantBubble: true,
          resolveAssistantCollapse: () => ({ collapsed: true, onToggle() {} }),
        }));
      });
      await flushReactAndMicrotasks();
      const row = host.querySelector<HTMLElement>('[data-message-id="a-quote"]');
      const paragraph = row?.querySelector("p");
      assert.ok(row && paragraph, "the reply body should be rendered");
      const range = document.createRange();
      range.selectNodeContents(paragraph);
      assert.equal(captureMessageQuoteSelection(row, range)?.captured.text, "Short reply");
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  });
});

describe("AgentConversationFlow historyFocused attachment anchoring", () => {
  it("renders tail persisted attachments by anchorOrdinal in historyFocused while filtering off-window attachments", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      await React.act(async () => {
        root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
          conversation: makeConversation([
            makeMessage({ id: "u-1", role: "user", runId: "run-1", ordinal: 10, text: "First turn" }),
            makeMessage({ id: "a-1", role: "assistant", runId: "run-1", ordinal: 11, text: "First reply" }),
            makeMessage({ id: "u-3", role: "user", runId: "run-3", ordinal: 30, text: "Third turn" }),
          ]),
          labels: LABELS,
          historyFocused: true,
          runAttachments: [
            {
              id: "request-card:connector:mid",
              anchorRunId: "run-2",
              placement: "in-reply",
              missingAnchorBehavior: "trailing",
              anchorOrdinal: 20,
              occurredAt: 9_999_999_999_999,
              content: React.createElement("div", { "data-testid": "mid-card" }, "Mid card"),
            },
            {
              id: "request-card:connector:tail",
              anchorRunId: "run-4",
              placement: "in-reply",
              missingAnchorBehavior: "trailing",
              anchorOrdinal: 40,
              occurredAt: 9_999_999_999_999,
              content: React.createElement("div", { "data-testid": "tail-card" }, "Tail card"),
            },
            {
              id: "channel-reply:off-window-live",
              anchorRunId: "run-live",
              occurredAt: 9_999_999_999_999,
              content: React.createElement("div", { "data-testid": "off-window-reply" }, "Live reply"),
            },
          ],
        }));
      });
      await flushReactAndMicrotasks();
      assert.ok(host.querySelector('[data-testid="mid-card"]'), "in-window mid card should render");
      assert.ok(host.querySelector('[data-testid="tail-card"]'), "in-window tail card should render in historyFocused");
      assert.equal(host.querySelector('[data-testid="off-window-reply"]'), null, "off-window attachment without anchorOrdinal stays filtered");
      const text = host.textContent ?? "";
      assert.ok(text.indexOf("First reply") < text.indexOf("Mid card"));
      assert.ok(text.indexOf("Mid card") < text.indexOf("Third turn"));
      assert.ok(text.indexOf("Third turn") < text.indexOf("Tail card"));
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("puts an attachment anchored before every message first, also while there is no message", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    const render = (messages: ReturnType<typeof makeMessage>[]) =>
      React.act(async () => {
        root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
          conversation: makeConversation(messages),
          labels: LABELS,
          runAttachments: [{
            id: "interaction:voice",
            anchorRunId: "run-hidden",
            placement: "in-reply",
            missingAnchorBehavior: "hide",
            anchorOrdinal: 0,
            content: React.createElement("div", { "data-testid": "voice-card" }, "Voice card"),
          }],
        }));
      });
    try {
      await render([]);
      await flushReactAndMicrotasks();
      assert.ok(host.querySelector('[data-testid="voice-card"]'));
      await render([makeMessage({ id: "a-1", role: "assistant", runId: "run-1", ordinal: 5, text: "Call minutes" })]);
      await flushReactAndMicrotasks();
      const text = host.textContent ?? "";
      assert.ok(text.includes("Voice card"));
      assert.ok(text.indexOf("Voice card") < text.indexOf("Call minutes"));
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("drops unanchored attachments of settled runs, preserves request_card anchorOrdinal across steers, and recognizes inline router_reply references as visible replies", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      const refRow = {
        ...makeMessage({ id: "ref-live", role: "assistant", runId: "run-active", ordinal: 50, text: "" }),
        role: "system",
        kind: "reference",
        reference: { refKind: "router_reply", refId: "rep-live" },
      };
      const conv = {
        thread: { id: "thread-single-track", agentKey: "codex" },
        messages: [
          makeMessage({ id: "u-steer-1", role: "user", runId: "run-steer", ordinal: 20, text: "Initial ask" }),
          makeMessage({ id: "u-steer-2", role: "user", runId: "run-steer", ordinal: 25, text: "Follow-up steer" }),
          makeMessage({ id: "a-steer-2", role: "assistant", runId: "run-steer", ordinal: 26, text: "Final reply" }),
          refRow,
        ],
        runs: [
          { run: { id: "run-settled-off-window", threadId: "thread-single-track", order: 1, state: "completed" } },
          { run: { id: "run-steer", threadId: "thread-single-track", order: 2, state: "completed" } },
          { run: { id: "run-active", threadId: "thread-single-track", order: 3, state: "running" } },
        ],
        activityMessages: [],
      };
      await React.act(async () => {
        root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
          conversation: conv,
          labels: LABELS,
          renderReferenceMessage: (m: { reference?: { refId?: string } }) =>
            React.createElement("div", { "data-testid": `inline-ref-${m.reference?.refId}` }, "Inline channel reply"),
          pendingTransitionStatus: { kind: "routing", label: "Summarizing" },
          runAttachments: [
            {
              id: "deliverables:run-settled-off-window",
              anchorRunId: "run-settled-off-window",
              placement: "in-reply",
              missingAnchorBehavior: "hide",
              content: React.createElement("div", { "data-testid": "settled-off-window-deliverable" }, "Stale deliverable"),
            },
            {
              id: "channel-reply:stale-settled",
              anchorRunId: "run-settled-off-window",
              content: React.createElement("div", { "data-testid": "settled-off-window-reply" }, "Stale settled reply"),
            },
            {
              id: "request-card:connector:before-steer",
              anchorRunId: "run-steer",
              placement: "in-reply",
              missingAnchorBehavior: "trailing",
              anchorOrdinal: 22,
              content: React.createElement("div", { "data-testid": "card-before-steer" }, "Connector card"),
            },
          ],
        }));
      });
      await flushReactAndMicrotasks();
      assert.equal(
        host.querySelector('[data-testid="settled-off-window-deliverable"]'),
        null,
        "settled run with no visible messages must not dump deliverables at the live tail",
      );
      assert.equal(
        host.querySelector('[data-testid="settled-off-window-reply"]'),
        null,
        "settled run with no visible messages must not dump unanchored replies at the live tail",
      );
      assert.ok(host.querySelector('[data-testid="card-before-steer"]'), "request card should render at its ordinal");
      const text = host.textContent ?? "";
      assert.ok(text.indexOf("Initial ask") < text.indexOf("Connector card"), "card stays after initial ask");
      assert.ok(text.indexOf("Connector card") < text.indexOf("Follow-up steer"), "card stays before follow-up steer");
      assert.ok(host.querySelector('[data-testid="inline-ref-rep-live"]'), "inline router_reply renders");
      assert.equal(
        text.includes("Summarizing"),
        false,
        "inline router_reply reference counts as a visible reply for activeRunHasVisibleReply",
      );
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  });

  it("places ordinal-backed request cards after a same-Run steer even when an earlier router_reply exists, both with and without a following Run", async () => {
    const baseMessages = [
      {
        id: "m-ask",
        threadId: "t-card-after-steer",
        runId: "run-1",
        ordinal: "20",
        role: "user",
        kind: "text",
        status: "completed",
        textBody: { text: "Initial ask" },
      },
      {
        id: "ref-router_reply-r1",
        threadId: "t-card-after-steer",
        runId: "run-1",
        ordinal: "23",
        role: "system",
        kind: "reference",
        status: "completed",
        reference: { refKind: "router_reply", refId: "r1" },
      },
      {
        id: "m-steer",
        threadId: "t-card-after-steer",
        runId: "run-1",
        ordinal: "25",
        role: "user",
        kind: "text",
        status: "completed",
        textBody: { text: "Follow-up steer" },
      },
    ];
    const nextRunMsg = {
      id: "m-next",
      threadId: "t-card-after-steer",
      runId: "run-2",
      ordinal: "50",
      role: "user",
      kind: "text",
      status: "completed",
      textBody: { text: "Next run prompt" },
    };

    for (const { name, messages, runs, historyFocused } of [
      {
        name: "live tail without next run",
        messages: baseMessages,
        runs: [{ run: { id: "run-1", state: "completed", order: 1 }, items: [] }],
        historyFocused: false,
      },
      {
        name: "followed by next run",
        messages: [...baseMessages, nextRunMsg],
        runs: [
          { run: { id: "run-1", state: "completed", order: 1 }, items: [] },
          { run: { id: "run-2", state: "completed", order: 2 }, items: [] },
        ],
        historyFocused: false,
      },
      {
        name: "historyFocused window",
        messages: [...baseMessages, nextRunMsg],
        runs: [
          { run: { id: "run-1", state: "completed", order: 1 }, items: [] },
          { run: { id: "run-2", state: "completed", order: 2 }, items: [] },
        ],
        historyFocused: true,
      },
    ]) {
      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      try {
        const conv = {
          thread: { id: "t-card-after-steer", status: "active" },
          runs,
          messages,
        } as unknown as DokodConversation;
        await React.act(async () => {
          root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
            conversation: conv,
            labels: LABELS,
            historyFocused,
            renderReferenceMessage: (m: { reference?: { refId?: string } }) =>
              React.createElement("div", { "data-testid": `inline-ref-${m.reference?.refId}` }, "Channel reply"),
            runAttachments: [
              {
                id: "request-card:connector:after-steer",
                anchorRunId: "run-1",
                placement: "in-reply",
                missingAnchorBehavior: "trailing",
                anchorOrdinal: 27,
                content: React.createElement("div", { "data-testid": "card-after-steer" }, "Request card"),
              },
            ],
          }));
        });
        await flushReactAndMicrotasks();
        const text = host.textContent ?? "";
        assert.ok(text.indexOf("Initial ask") < text.indexOf("Channel reply"), `${name}: reply after ask`);
        assert.ok(text.indexOf("Channel reply") < text.indexOf("Follow-up steer"), `${name}: steer after reply`);
        assert.ok(text.indexOf("Follow-up steer") < text.indexOf("Request card"), `${name}: card after steer`);
        if (text.includes("Next run prompt")) {
          assert.ok(text.indexOf("Request card") < text.indexOf("Next run prompt"), `${name}: card before next run`);
        }
      } finally {
        await React.act(async () => root.unmount());
        host.remove();
      }
    }
  });

  it("hides the empty welcome state when the current window has no visible messages but older history exists", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const conv = {
      thread: { id: "t-suppressed-page", status: "active" },
      runs: [{ run: { id: "run-304", state: "completed", order: 304 }, items: [] }],
      messages: [],
    } as unknown as DokodConversation;
    try {
      await React.act(async () => {
        root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
          conversation: conv,
          labels: LABELS,
          hasMoreHistory: true,
          empty: React.createElement("div", { "data-testid": "welcome-empty" }, "Welcome new user"),
        }));
      });
      await flushReactAndMicrotasks();
      assert.equal(host.querySelector('[data-testid="welcome-empty"]'), null, "must not flash welcome state while older history exists");

      await React.act(async () => {
        root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
          conversation: conv,
          labels: LABELS,
          hasMoreHistory: false,
          empty: React.createElement("div", { "data-testid": "welcome-empty" }, "Welcome new user"),
        }));
      });
      await flushReactAndMicrotasks();
      assert.ok(host.querySelector('[data-testid="welcome-empty"]'), "renders welcome state for genuinely empty thread");
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  });

  it("never renders minimalTimeline working headers or thinking status for pending or running reply_only Runs", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      for (const state of ["pending", "running"] as const) {
        const conv = {
          thread: { id: `t-ro-${state}`, status: "open", agentKey: "codex" },
          runs: [{
            run: {
              id: `run-ro-${state}`,
              threadId: `t-ro-${state}`,
              state,
              exposure: "reply_only",
              order: "1",
            },
          }],
          messages: [
            {
              id: `msg-ro-${state}`,
              threadId: `t-ro-${state}`,
              runId: `run-ro-${state}`,
              commandId: "",
              ordinal: "1",
              version: "1",
              role: "assistant",
              kind: "text",
              status: "completed",
              textBody: { text: "语音通话纪要正文" },
            },
          ],
        } as unknown as DokodConversation;
        await React.act(async () => {
          root.render(React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
            conversation: conv,
            labels: LABELS,
            minimalTimeline: true,
          }));
        });
        await flushReactAndMicrotasks();
        assert.equal(host.querySelector(".chat-working-header"), null, `${state}: must not render working header`);
        assert.equal(host.querySelector(".chat-live-work"), null, `${state}: must not render live work row`);
        assert.equal(host.querySelector(".chat-activity-status"), null, `${state}: must not render thinking status`);
        assert.match(host.textContent ?? "", /语音通话纪要正文/, `${state}: must still render reply text`);
      }
    } finally {
      await React.act(async () => root.unmount());
      host.remove();
    }
  });
});
