import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy, unstable_getInternalStates } from "valtio/vanilla";
import type { ConversationMessage, HistoricalAttachmentService, ThreadService } from "../contract";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function useDokodI18n(){return {t, locale:'en-US'};} export function formatLocaleDateTime(v){return String(v ?? '');} export function formatLocaleDate(v){return String(v ?? '');} export async function ensureI18nNamespaces(){}";
const SOUND_STUB_URL =
  "data:text/javascript,export function playUiSound(){} export function parseUiSoundAttribute(){return null;}";
const TOOLTIP_STUB_URL =
  "data:text/javascript,export function Tooltip({ children }){ return children; } export function TooltipTrigger({ children }){ return children; } export function TooltipContent({ children, className }){ return children; } export function TooltipProvider({ children }){ return children; } export function OverflowTooltip({ children }){ return children; } export function QuickTooltip({ children }){ return children; }";
const WEB_CONFIG_STUB_URL =
  "data:text/javascript,export function websitePath(){ return '/'; } export function workbenchPath(p){ return '/workbench/' + (p || ''); } export function defaultPublicOrigin(){ return 'https://app.dokod.test'; } export function peekWebConfig(){ return null; } export function loadWebConfig(){ return Promise.resolve({}); }";
const DI_STUB_URL = `data:text/javascript,${encodeURIComponent(`
  import { proxy } from "${import.meta.resolve("valtio/vanilla")}";
  const viewer = { store: proxy({ downloadingIds: {} }), openGallery() {}, openAttachment() {} };
  export function useService() { return viewer; }
  export function createServiceIdentifier(id) { return id; }
  export function createDecorator(id) { return id; }
`)}`;
const SDK_STUB_URL =
  "data:text/javascript,export const dokodRequestTimeoutMs = 10000; export class DokodClientError extends Error {} export class DokodServerError extends Error {} export class UploadVerificationError extends Error {} export const planLimitOf = () => null; export const planRefusalOf = () => null; export class DriveLinkValidationError extends Error {} export async function downloadFileContent(){return new ArrayBuffer(0);}";
const DRIVE_PRES_STUB_URL =
  "data:text/javascript,export function preloadDriveItemViewerDialog(){} export function DriveSaveAction(){return null}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.startsWith("data:")) {
      return nextResolve(specifier, { ...context, parentURL: import.meta.url });
    }
    if (specifier.endsWith("/i18n") || specifier === "../../i18n" || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/tooltip") {
      return { url: TOOLTIP_STUB_URL, shortCircuit: true };
    }
    if (specifier.endsWith("/webConfig")) {
      return { url: WEB_CONFIG_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/infra/di") {
      return { url: DI_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/sdk" || specifier.startsWith("@dokod/sdk/")) {
      return { url: SDK_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../drive/presentation") {
      return { url: DRIVE_PRES_STUB_URL, shortCircuit: true };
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

const { AgentConversationFlow } = await import("../../../shared/chat/ConversationMessages.tsx");
const { PaneVisibilityProvider } = await import("../../../shared/useVisibleSnapshot.ts");
const { ThreadUserInput } = await import("./ThreadUserInput.tsx");

const LABELS = {
  toolCallsLabel: (count: number) => `${count} tools`,
  thinkingLabel: "Thinking",
  processing: "Working",
};

function makeAssistantMessage(input: {
  id: string;
  runId: string;
  ordinal: string;
  text: string;
  occurredAtUnixMs: string;
  version?: string;
}): ConversationMessage {
  return {
    id: input.id,
    threadId: "thread-quote-1",
    runId: input.runId,
    commandId: "",
    ordinal: input.ordinal,
    version: input.version ?? "1",
    detailVersion: input.version ?? "1",
    role: "assistant",
    kind: "text",
    status: "completed",
    textBody: { text: input.text },
    createdAtUnixMs: input.occurredAtUnixMs,
    occurredAtUnixMs: input.occurredAtUnixMs,
  };
}

function makeUserMessage(input: {
  id: string;
  runId: string;
  ordinal: string;
  text: string;
  occurredAtUnixMs: string;
  replyTo?: {
    targetMessageId: string;
    targetRunId?: string;
    role: "user" | "assistant";
    excerpt: string;
    truncated?: boolean;
  };
}): ConversationMessage {
  return {
    id: input.id,
    threadId: "thread-quote-1",
    runId: input.runId,
    commandId: "",
    ordinal: input.ordinal,
    version: "1",
    detailVersion: "1",
    role: "user",
    kind: "text",
    status: "completed",
    textBody: { text: input.text },
    input: {
      inputId: `input-${input.id}`,
      text: input.text,
      content: [{ type: "text", text: input.text }],
      ...(input.replyTo
        ? {
            replyTo: {
              target: {
                messageId: input.replyTo.targetMessageId,
                version: "1",
              },
              runId: input.replyTo.targetRunId ?? "",
              role: input.replyTo.role,
              excerpt: input.replyTo.excerpt,
              truncated: Boolean(input.replyTo.truncated),
            },
          }
        : {}),
    },
    createdAtUnixMs: input.occurredAtUnixMs,
    occurredAtUnixMs: input.occurredAtUnixMs,
  };
}

const runCache = new Map<string, { run: Record<string, unknown> }>();

function makeConversation(messages: readonly ConversationMessage[]) {
  const runsById = new Map<string, { run: Record<string, unknown> }>();
  for (const m of messages) {
    if (!runsById.has(m.runId)) {
      let entry = runCache.get(m.runId);
      if (!entry) {
        entry = {
          run: {
            id: m.runId,
            threadId: "thread-quote-1",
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
      id: "thread-quote-1",
      agentKey: "codex",
      agentComputerId: "comp-1",
      workspaceComputerId: "comp-1",
      title: "Reply Quote Test",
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

describe("ThreadUserInput reply quote store subscription", () => {
  it("updates reply quote preview with full text and timestamp when older history is backfilled or target body expands, without re-rendering unrelated rows", async () => {
    const host = document.createElement("div");
    host.setAttribute("data-agent-conversation-host", "true");
    document.body.appendChild(host);
    const root = createRoot(host);

    const oldTargetTs = String(Date.UTC(2026, 4, 15, 10, 30, 0));
    const u1 = makeUserMessage({
      id: "u-1",
      runId: "run-1",
      ordinal: "3",
      text: "Unrelated question 1",
      occurredAtUnixMs: String(Date.UTC(2026, 4, 15, 10, 31, 0)),
    });
    const a1 = makeAssistantMessage({
      id: "a-1",
      runId: "run-1",
      ordinal: "4",
      text: "Unrelated answer 1",
      occurredAtUnixMs: String(Date.UTC(2026, 4, 15, 10, 32, 0)),
    });
    const uMiddle = makeUserMessage({
      id: "u-middle",
      runId: "run-middle",
      ordinal: "4.5",
      text: "Unrelated middle question",
      occurredAtUnixMs: String(Date.UTC(2026, 4, 15, 10, 32, 30)),
    });
    const aMiddle = makeAssistantMessage({
      id: "a-middle",
      runId: "run-middle",
      ordinal: "4.6",
      text: "Unrelated middle answer",
      occurredAtUnixMs: String(Date.UTC(2026, 4, 15, 10, 32, 45)),
    });
    const u2Quoted = makeUserMessage({
      id: "u-2",
      runId: "run-2",
      ordinal: "5",
      text: "Follow up on older answer",
      occurredAtUnixMs: String(Date.UTC(2026, 4, 15, 10, 33, 0)),
      replyTo: {
        targetMessageId: "a-0",
        targetRunId: "run-0",
        role: "assistant",
        excerpt: "Short frozen excerpt",
        truncated: true,
      },
    });
    const a2 = makeAssistantMessage({
      id: "a-2",
      runId: "run-2",
      ordinal: "6",
      text: "Latest answer 2",
      occurredAtUnixMs: String(Date.UTC(2026, 4, 15, 10, 34, 0)),
    });

    const historicalAttachments = {
      store: proxy({ items: {}, localPreviews: {} }),
      peekContent() {
        return undefined;
      },
    } as unknown as HistoricalAttachmentService;

    const store = proxy({
      messages: [u1, a1, uMiddle, aMiddle, u2Quoted, a2] as ConversationMessage[],
      pendingInputs: [] as unknown[],
      loadingOlder: false,
    });
    const service = {
      store,
      historicalAttachments,
      revealMessage() {},
      locateMessage: async () => {},
      loadMessageBody: async () => {},
    } as unknown as ThreadService;

    const userRenderCounts = new Map<string, number>();
    const assistantRenderCounts = new Map<string, number>();

    const renderUserMessage = (m: ConversationMessage, footer?: React.ReactNode) => {
      userRenderCounts.set(m.id, (userRenderCounts.get(m.id) ?? 0) + 1);
      return React.createElement(ThreadUserInput, {
        message: m,
        service,
        onLinkClick: () => {},
        footer,
      });
    };
    const renderAssistantHeader = (m: { id: string }) => {
      assistantRenderCounts.set(m.id, (assistantRenderCounts.get(m.id) ?? 0) + 1);
      return undefined;
    };

    const renderFlow = async (messages: readonly ConversationMessage[]) => {
      await React.act(async () => {
        root.render(
          React.createElement(AgentConversationFlow as unknown as React.ComponentType<Record<string, unknown>>, {
            conversation: makeConversation(messages),
            labels: LABELS,
            liveReady: true,
            avatarPerAssistantBubble: true,
            renderUserMessage,
            renderAssistantHeader,
            assistantChromeKeyByMessageId: new Map(),
          }),
        );
      });
      await flushReactAndMicrotasks();
    };

    // 1. Initial mount: target a-0 is NOT in store.messages yet -> fallback to frozen excerpt, no timestamp
    await renderFlow([u1, a1, uMiddle, aMiddle, u2Quoted, a2]);
    await React.act(async () => {
      flushAnimationFrames();
    });
    await flushReactAndMicrotasks();

    const quoteSectionBefore = host.querySelector('[data-message-id="u-2"] [data-reply-quote]');
    assert.ok(quoteSectionBefore, "quoted user message should render ReplyQuote");
    assert.equal(
      quoteSectionBefore.querySelector(".dokod-reply-quote-preview__time"),
      null,
      "timestamp must be absent before older target message is loaded",
    );
    assert.match(
      quoteSectionBefore.querySelector(".dokod-reply-quote-preview__body")?.textContent ?? "",
      /Short frozen excerpt/,
    );

    userRenderCounts.clear();
    assistantRenderCounts.clear();

    // 2. Backfill older history containing a-0 (mirrors reconcileProjectedMessages prepend replace)
    const a0Backfilled = makeAssistantMessage({
      id: "a-0",
      runId: "run-0",
      ordinal: "2",
      text: "Full original assistant answer from older history.",
      occurredAtUnixMs: oldTargetTs,
    });
    const backfilledMessages = [a0Backfilled, u1, a1, uMiddle, aMiddle, u2Quoted, a2];
    await React.act(async () => {
      // Mirror reconcileProjectedMessages: pass a copy so Valtio proxying does not mutate the caller's array
      store.messages = [...backfilledMessages];
    });
    await flushReactAndMicrotasks();
    await renderFlow(backfilledMessages);

    const quoteSectionAfterBackfill = host.querySelector('[data-message-id="u-2"] [data-reply-quote]');
    assert.ok(quoteSectionAfterBackfill);
    assert.match(
      quoteSectionAfterBackfill.querySelector(".dokod-reply-quote-preview__body")?.textContent ?? "",
      /Full original assistant answer from older history\./,
      "quote preview must update to the backfilled target message's full text",
    );
    const timeEl = quoteSectionAfterBackfill.querySelector(".dokod-reply-quote-preview__time");
    assert.ok(timeEl && (timeEl.textContent?.trim().length ?? 0) > 0, "quote preview must render timestamp after backfill");

    // Unrelated rows AND u-2's outer ThreadUserInput must NOT re-render
    assert.equal(userRenderCounts.get("u-middle") ?? 0, 0, "unrelated user row u-middle must not re-render");
    assert.equal(userRenderCounts.get("u-2") ?? 0, 0, "u-2 outer ThreadUserInput must not re-render");
    assert.equal(assistantRenderCounts.get("a-1") ?? 0, 0, "unrelated assistant row a-1 must not re-render");
    assert.equal(assistantRenderCounts.get("a-middle") ?? 0, 0, "unrelated assistant row a-middle must not re-render");
    assert.equal(assistantRenderCounts.get("a-2") ?? 0, 0, "unrelated assistant row a-2 must not re-render");

    // 3. Target message's truncated body expands in place (loadMessageBody patch) -> preview updates immediately
    userRenderCounts.clear();
    assistantRenderCounts.clear();
    const a0Expanded = makeAssistantMessage({
      id: "a-0",
      runId: "run-0",
      ordinal: "2",
      text: "Expanded full body after loadMessageBody.",
      occurredAtUnixMs: oldTargetTs,
      version: "2",
    });
    await React.act(async () => {
      store.messages[0] = a0Expanded;
    });
    await flushReactAndMicrotasks();

    const quoteSectionAfterExpand = host.querySelector('[data-message-id="u-2"] [data-reply-quote]');
    assert.match(
      quoteSectionAfterExpand?.querySelector(".dokod-reply-quote-preview__body")?.textContent ?? "",
      /Expanded full body after loadMessageBody\./,
      "quote preview must update when target message body expands in place",
    );
    assert.equal(userRenderCounts.size, 0, "in-place target expansion must not re-render user rows");
    assert.equal(assistantRenderCounts.size, 0, "in-place target expansion must not re-render assistant rows");

    // 4. Unrelated store mutations & unrelated message append do not break or re-render u-2
    const u3 = makeUserMessage({
      id: "u-3",
      runId: "run-3",
      ordinal: "7",
      text: "Brand new message",
      occurredAtUnixMs: String(Date.UTC(2026, 4, 15, 10, 35, 0)),
    });
    await React.act(async () => {
      store.loadingOlder = true;
      store.messages.push(u3);
    });
    await flushReactAndMicrotasks();
    assert.equal(userRenderCounts.get("u-2") ?? 0, 0);
    assert.match(
      host.querySelector('[data-message-id="u-2"] .dokod-reply-quote-preview__body')?.textContent ?? "",
      /Expanded full body after loadMessageBody\./,
    );

    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("does not drop reply quote updates after an aborted Suspense transition render", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    const oldTargetTs = String(Date.UTC(2026, 4, 15, 10, 30, 0));
    const u2Quoted = makeUserMessage({
      id: "u-suspense-2",
      runId: "run-suspense-2",
      ordinal: "5",
      text: "Follow up after suspense",
      occurredAtUnixMs: String(Date.UTC(2026, 4, 15, 10, 33, 0)),
      replyTo: {
        targetMessageId: "a-suspense-0",
        targetRunId: "run-suspense-0",
        role: "assistant",
        excerpt: "Short frozen excerpt",
        truncated: true,
      },
    });
    const historicalAttachments = {
      store: proxy({ items: {}, localPreviews: {} }),
      peekContent() {
        return undefined;
      },
    } as unknown as HistoricalAttachmentService;
    const store = proxy({
      messages: [u2Quoted] as ConversationMessage[],
      pendingInputs: [] as unknown[],
    });
    const service = {
      store,
      historicalAttachments,
      revealMessage() {},
      locateMessage: async () => {},
      loadMessageBody: async () => {},
    } as unknown as ThreadService;

    let resolvePending: (() => void) | null = null;
    const pendingPromise = new Promise<void>((resolve) => {
      resolvePending = resolve;
    });
    let suspendedAttempts = 0;

    function ConditionalSuspender({ shouldSuspend }: { shouldSuspend: boolean }) {
      if (shouldSuspend) {
        suspendedAttempts += 1;
        throw pendingPromise;
      }
      return null;
    }

    let setPhase: ((next: { tick: number; suspend: boolean }) => void) | null = null;

    const a0Backfilled = makeAssistantMessage({
      id: "a-suspense-0",
      runId: "run-suspense-0",
      ordinal: "2",
      text: "Backfilled full text after aborted suspense.",
      occurredAtUnixMs: oldTargetTs,
    });
    let mutatedInTransition = false;

    function MutateBeforeQuote({ active }: { active: boolean }) {
      if (active && !mutatedInTransition) {
        mutatedInTransition = true;
        // Mutate synchronously during the transition render right before ThreadUserInput calls
        // getSnapshot(), so Valtio's microtask notification fires AFTER getSnapshot() already
        // wrote the new messagesVersion into cacheRef and the sibling suspended/aborted commit.
        store.messages = [a0Backfilled, u2Quoted];
      }
      return null;
    }

    function SuspenseHarness() {
      const [phase, setLocalPhase] = React.useState({ tick: 0, suspend: false });
      setPhase = setLocalPhase;
      return React.createElement(
        React.Suspense,
        { fallback: React.createElement("div", { "data-suspense-fallback": "true" }, "Loading") },
        React.createElement(
          "div",
          { "data-phase-tick": String(phase.tick) },
          React.createElement(MutateBeforeQuote, { active: phase.suspend }),
          React.createElement(ThreadUserInput, {
            message: u2Quoted,
            service,
            onLinkClick: () => {},
          }),
          React.createElement(ConditionalSuspender, { shouldSuspend: phase.suspend }),
        ),
      );
    }

    await React.act(async () => {
      root.render(React.createElement(SuspenseHarness));
    });
    await flushReactAndMicrotasks();

    assert.equal(host.querySelector(".dokod-reply-quote-preview__time"), null);
    assert.match(
      host.querySelector(".dokod-reply-quote-preview__body")?.textContent ?? "",
      /Short frozen excerpt/,
    );

    await React.act(async () => {
      React.startTransition(() => {
        setPhase?.({ tick: 1, suspend: true });
      });
    });
    await flushReactAndMicrotasks();

    assert.equal(mutatedInTransition, true, "mutation should have occurred inside transition render");
    assert.ok(suspendedAttempts >= 1, "transition render should have attempted and suspended");
    assert.match(
      host.querySelector(".dokod-reply-quote-preview__body")?.textContent ?? "",
      /Backfilled full text after aborted suspense\./,
      "aborted Suspense transition must not drop the backfilled reply quote update",
    );
    const timeEl = host.querySelector(".dokod-reply-quote-preview__time");
    assert.ok(timeEl && (timeEl.textContent?.trim().length ?? 0) > 0, "timestamp must appear after backfill");

    resolvePending?.();
    await React.act(async () => {
      root.unmount();
    });
    host.remove();
  });

  it("detaches Valtio subscription with zero commits while pane is hidden and resyncs immediately when visible again", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    const oldTargetTs = String(Date.UTC(2026, 4, 15, 10, 30, 0));
    const u2Quoted = makeUserMessage({
      id: "u-hidden-2",
      runId: "run-hidden-2",
      ordinal: "5",
      text: "Follow up in keep-alive pane",
      occurredAtUnixMs: String(Date.UTC(2026, 4, 15, 10, 33, 0)),
      replyTo: {
        targetMessageId: "a-hidden-0",
        targetRunId: "run-hidden-0",
        role: "assistant",
        excerpt: "Short frozen excerpt",
        truncated: true,
      },
    });
    const historicalAttachments = {
      store: proxy({ items: {}, localPreviews: {} }),
      peekContent() {
        return undefined;
      },
    } as unknown as HistoricalAttachmentService;
    const store = proxy({
      messages: [u2Quoted] as ConversationMessage[],
      pendingInputs: [] as unknown[],
    });

    // Track exact active Valtio listener count on this test's private store proxy.
    const proxyState = unstable_getInternalStates().proxyStateMap.get(store) as
      | [object, () => void, (listener: (op?: unknown) => void) => () => void]
      | undefined;
    assert.ok(proxyState, "store must be a Valtio proxy");
    let activeSubscriptions = 0;
    const origAddListener = proxyState[2];
    proxyState[2] = (listener) => {
      activeSubscriptions += 1;
      const remove = origAddListener(listener);
      return () => {
        activeSubscriptions -= 1;
        remove();
      };
    };

    const service = {
      store,
      historicalAttachments,
      revealMessage() {},
      locateMessage: async () => {},
      loadMessageBody: async () => {},
    } as unknown as ThreadService;

    let commits = 0;
    const renderWithVisibility = async (visible: boolean) => {
      await React.act(async () => {
        root.render(
          React.createElement(
            PaneVisibilityProvider,
            { visible },
            React.createElement(
              React.Profiler,
              {
                id: "reply-quote-pane",
                onRender: () => {
                  commits += 1;
                },
              },
              React.createElement(ThreadUserInput, {
                message: u2Quoted,
                service,
                onLinkClick: () => {},
              }),
            ),
          ),
        );
      });
      await flushReactAndMicrotasks();
    };

    // 1. Visible mount subscribes once
    await renderWithVisibility(true);
    assert.equal(activeSubscriptions, 1, "visible pane should attach exactly 1 Valtio subscription");
    assert.match(
      host.querySelector(".dokod-reply-quote-preview__body")?.textContent ?? "",
      /Short frozen excerpt/,
    );

    // 2. Hide pane -> subscription detaches completely
    await renderWithVisibility(false);
    assert.equal(activeSubscriptions, 0, "hidden pane must hold 0 active Valtio subscriptions");

    // 3. Mutate store.messages while hidden -> 0 subscriptions, 0 React commits, frozen preview retained
    const commitsAfterHide = commits;
    const a0Backfilled = makeAssistantMessage({
      id: "a-hidden-0",
      runId: "run-hidden-0",
      ordinal: "2",
      text: "Backfilled while pane was hidden.",
      occurredAtUnixMs: oldTargetTs,
    });
    const a0Expanded = makeAssistantMessage({
      id: "a-hidden-0",
      runId: "run-hidden-0",
      ordinal: "2",
      text: "Latest expanded text synced on visibility restore.",
      occurredAtUnixMs: oldTargetTs,
      version: "2",
    });
    await React.act(async () => {
      store.messages = [a0Backfilled, u2Quoted];
    });
    await flushReactAndMicrotasks();
    await React.act(async () => {
      store.messages[0] = a0Expanded;
    });
    await flushReactAndMicrotasks();

    assert.equal(activeSubscriptions, 0, "hidden pane must remain unsubscribed during background mutations");
    assert.equal(commits, commitsAfterHide, "hidden pane must perform 0 React commits on background mutations");
    assert.match(
      host.querySelector(".dokod-reply-quote-preview__body")?.textContent ?? "",
      /Short frozen excerpt/,
      "hidden pane retains last preview snapshot until visible again",
    );

    // 4. Restore visibility -> resubscribes and synchronously displays latest full text & timestamp
    await renderWithVisibility(true);
    assert.equal(activeSubscriptions, 1, "visible pane must re-attach Valtio subscription");
    assert.match(
      host.querySelector(".dokod-reply-quote-preview__body")?.textContent ?? "",
      /Latest expanded text synced on visibility restore\./,
      "restoring visibility must immediately sync the latest target message text",
    );
    const timeEl = host.querySelector(".dokod-reply-quote-preview__time");
    assert.ok(timeEl && (timeEl.textContent?.trim().length ?? 0) > 0, "timestamp must sync on visibility restore");

    // 5. Subsequent live updates continue working after visibility restore
    const a0Live = makeAssistantMessage({
      id: "a-hidden-0",
      runId: "run-hidden-0",
      ordinal: "2",
      text: "Live update after visibility restore.",
      occurredAtUnixMs: oldTargetTs,
      version: "3",
    });
    await React.act(async () => {
      store.messages[0] = a0Live;
    });
    await flushReactAndMicrotasks();
    assert.match(
      host.querySelector(".dokod-reply-quote-preview__body")?.textContent ?? "",
      /Live update after visibility restore\./,
    );

    await React.act(async () => {
      root.unmount();
    });
    assert.equal(activeSubscriptions, 0, "unmount must clean up Valtio subscription");
    host.remove();
  });

  it("renders the hover preview and jumps to or reveals the quoted message when clicked", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);

    const targetTs = String(Date.UTC(2026, 4, 15, 10, 30, 0));
    const a0 = makeAssistantMessage({
      id: "a-jump-0",
      runId: "run-jump-0",
      ordinal: "1",
      text: "Original assistant message body.",
      occurredAtUnixMs: targetTs,
    });
    const u1Quoted = makeUserMessage({
      id: "u-jump-1",
      runId: "run-jump-1",
      ordinal: "2",
      text: "Follow up referencing a-jump-0",
      occurredAtUnixMs: String(Date.UTC(2026, 4, 15, 10, 31, 0)),
      replyTo: {
        targetMessageId: "a-jump-0",
        targetRunId: "run-jump-0",
        role: "assistant",
        excerpt: "Original assistant message",
        truncated: false,
      },
    });
    const historicalAttachments = {
      store: proxy({ items: {}, localPreviews: {} }),
      peekContent() {
        return undefined;
      },
    } as unknown as HistoricalAttachmentService;
    const store = proxy({
      messages: [a0, u1Quoted] as ConversationMessage[],
      pendingInputs: [] as unknown[],
    });
    const revealed: string[] = [];
    const jumped: string[] = [];
    const service = {
      store,
      historicalAttachments,
      revealMessage(id: string) {
        revealed.push(id);
      },
      locateMessage: async () => {},
      loadMessageBody: async () => {},
    } as unknown as ThreadService;

    try {
      await React.act(async () => {
        root.render(
          React.createElement(ThreadUserInput, {
            message: u1Quoted,
            service,
            onLinkClick: () => {},
            onJumpToQuote: (id: string) => jumped.push(id),
          }),
        );
      });
      await flushReactAndMicrotasks();

      const quoteSection = host.querySelector("[data-reply-quote]");
      assert.ok(quoteSection, "quoted user message should render ReplyQuote");

      const previewBody = quoteSection.querySelector(".dokod-reply-quote-preview__body");
      assert.match(previewBody?.textContent ?? "", /Original assistant message body\./);

      const triggerButton = quoteSection.querySelector<HTMLButtonElement>(
        'button[aria-label="agent.conversation.replyQuote.jumpAria"]',
      );
      assert.ok(triggerButton, "quote trigger must stay a clickable button with jump aria-label");

      await React.act(async () => {
        triggerButton.click();
      });
      assert.deepEqual(jumped, ["a-jump-0"], "clicking quote trigger must invoke onJumpToQuote");

      // Also verify default fallback path (without onJumpToQuote prop) reveals the loaded message.
      await React.act(async () => {
        root.render(
          React.createElement(ThreadUserInput, {
            message: u1Quoted,
            service,
            onLinkClick: () => {},
          }),
        );
      });
      await flushReactAndMicrotasks();
      const defaultTrigger = host.querySelector<HTMLButtonElement>(
        '[data-reply-quote] button[aria-label="agent.conversation.replyQuote.jumpAria"]',
      );
      assert.ok(defaultTrigger);
      await React.act(async () => {
        defaultTrigger.click();
      });
      assert.deepEqual(revealed, ["a-jump-0"], "clicking quote trigger without custom handler must reveal target message");
    } finally {
      await React.act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});

describe("ThreadUserInput source marker", () => {
  const sent = { ...makeUserMessage({ id: "sent", runId: "run-sent", ordinal: "1", text: "Fix the login button", occurredAtUnixMs: "1" }) };
  const message = { ...sent, input: { ...sent.input!, inputOrigin: "assistant" } } as ConversationMessage;
  const render = async (props: Record<string, unknown>) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await React.act(async () => root.render(React.createElement(ThreadUserInput, {
      message,
      service: { store: proxy({ pendingInputs: [] }), historicalAttachments: {} } as unknown as ThreadService,
      inputOrigin: "assistant",
      onLinkClick() {},
      ...props,
    } as Parameters<typeof ThreadUserInput>[0])));
    return { host, marker: host.querySelector<HTMLElement>(".dokod-user-message-marker")!, close: () => React.act(async () => root.unmount()) };
  };

  it("opens the message that sent the input", async () => {
    const located: string[] = [];
    const { marker, close } = await render({ onLocateSource: (id: string) => located.push(id) });
    assert.equal(marker.tagName, "BUTTON");
    await React.act(async () => marker.click());
    assert.deepEqual(located, ["input-sent"]);
    await close();
  });

  it("shows what an inline HTML page sent without its quote and leads back to the page", async () => {
    const page = makeUserMessage({
      id: "from-page", runId: "run-page", ordinal: "2", text: "会议安排：周四下午", occurredAtUnixMs: "2",
      replyTo: { targetMessageId: "page-message", role: "assistant", excerpt: "请填写会议安排" },
    });
    const mention = "[@“请填写会议安排”](mention://message-quote/q-1)";
    const text = `${mention} 会议安排：周四下午`;
    const quoted = {
      ...page,
      textBody: { text },
      input: {
        ...page.input!, replyTo: undefined, text, content: [{ type: "text", text }],
        messageQuotes: [{ id: "q-1", messageId: "page-message", role: "assistant", text: "请填写会议安排" }],
      },
    } as ConversationMessage;
    // A page whose message cannot be replied to yet is quoted in front of the text instead.
    for (const message of [page, quoted]) {
      const jumps: string[] = [];
      const { host, marker, close } = await render({
        message, inputOrigin: "inline_html", onJumpToQuote: (id: string) => jumps.push(id),
      });
      assert.equal(marker.tagName, "BUTTON");
      assert.equal(marker.getAttribute("aria-label"), "agent.conversation.fromPage");
      assert.equal(host.querySelector(".thread-user-message")?.textContent?.trim(), "会议安排：周四下午");
      await React.act(async () => marker.click());
      assert.deepEqual(jumps, ["page-message"]);
      await close();
    }
  });

  it("is a plain mark where the source cannot be opened", async () => {
    const readOnly = await render({});
    assert.equal(readOnly.marker.tagName, "SPAN");
    await readOnly.close();
    const automation = await render({ inputOrigin: "automation", onLocateSource() {} });
    assert.equal(automation.marker.tagName, "SPAN");
    await automation.close();
  });
});
