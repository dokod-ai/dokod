import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import v8 from "node:v8";
import { JSDOM } from "jsdom";
import type { ComponentProps, ReactNode } from "react";
import type { AgentConversationFlow as AgentConversationFlowType } from "../../../shared/chat/ConversationMessages";
import type { PublishedReply } from "../domain/publishedReplies";
import type { useThreadRunAttachments as UseThreadRunAttachments } from "./useThreadRunAttachments";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const stub = (source: string) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/\.(?:svg|png|webp)$/.test(specifier) || specifier.endsWith("?url")) return stub('export default "";');
    if (specifier.endsWith(".css")) return stub("export {};");
    if (/^\.{1,2}\//.test(specifier) && context.parentURL?.startsWith("file:")) {
      for (const suffix of [".ts", ".tsx", "/index.tsx", "/index.ts"]) {
        const url = new URL(specifier + suffix, context.parentURL);
        if (existsSync(fileURLToPath(url))) return { url: url.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && url.endsWith(".tsx") && !url.includes("/node_modules/")) {
      const { code } = esbuild.transformSync(readFileSync(new URL(url), "utf8"), {
        loader: "tsx",
        define: { "import.meta.glob": "Object" },
        jsx: "automatic",
        format: "esm",
      });
      return { format: "module", source: code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

const { window } = new JSDOM("<!doctype html><body></body>", {
  url: "https://example.test/workbench/",
  pretendToBeVisual: true,
});
class InertObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}
for (const key of [
  "window", "document", "navigator", "Node", "Element", "HTMLElement", "HTMLDivElement", "HTMLButtonElement",
  "HTMLImageElement", "HTMLInputElement", "SVGElement", "Text", "Range", "Event", "CustomEvent",
  "MutationObserver", "NodeFilter", "getComputedStyle", "localStorage", "requestAnimationFrame", "cancelAnimationFrame",
]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: Reflect.get(window, key) });
}
for (const key of ["ResizeObserver", "IntersectionObserver"]) {
  Reflect.set(globalThis, key, InertObserver);
  Reflect.set(window, key, InertObserver);
}
window.matchMedia = () =>
  ({ matches: false, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList;

// The build users run: development React keeps a creation stack on every element, and
// that stack holds the scope the element was made in.
process.env.NODE_ENV = "production";
const { createElement: h } = await import("react");
const { flushSync } = await import("react-dom");
const { createRoot } = await import("react-dom/client");
const { TooltipProvider } = await import("@dokod/ui-system/components/tooltip");
const { AgentConversationFlow } = await import("../../../shared/chat/ConversationMessages.tsx");
const { useThreadRunAttachments } = await import("./useThreadRunAttachments.tsx");
const { setDokodLocale, useDokodI18n } = await import("../../../i18n/index.tsx");
await setDokodLocale("en-US");

type FlowProps = ComponentProps<typeof AgentConversationFlowType>;
type RunAttachmentsInput = Parameters<typeof UseThreadRunAttachments>[0];

const UPDATES = 40;
// React keeps the current and the previous tree, and first-render callbacks keep theirs.
const KEPT_RENDERS = 4;

// `queryObjects` runs a full collection before it counts, so the result does not
// depend on when the engine would have collected.
const countAlive = (type: new () => object) => {
  const { queryObjects } = v8 as unknown as {
    queryObjects(type: new () => object, options: { format: "count" }): number;
  };
  return queryObjects(type, { format: "count" });
};

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function mount() {
  const host = document.createElement("div");
  host.setAttribute("data-agent-conversation-host", "true");
  document.body.append(host);
  const root = createRoot(host);
  cleanups.push(() => {
    flushSync(() => root.unmount());
    host.remove();
  });
  return {
    host,
    render: async (node: ReactNode) => {
      flushSync(() => root.render(h(TooltipProvider, null, node)));
      // Passive effects and the frame callbacks they schedule.
      await new Promise((resolve) => window.requestAnimationFrame(() => setTimeout(resolve, 0)));
    },
  };
}

const LABELS: FlowProps["labels"] = {
  toolCallsLabel: (count) => `${count} tools`,
  thinkingLabel: "Thinking",
  processing: "Working",
};

function message(index: number, text = `Message ${index}`) {
  const at = String(Date.now() - 60_000 + index * 100);
  return {
    id: `m-${index}`,
    role: index % 2 ? "user" : "assistant",
    kind: "text",
    runId: `run-${Math.ceil(index / 2)}`,
    ordinal: String(index),
    status: "completed",
    textBody: { text },
    version: "1",
    detailVersion: "1",
    createdAtUnixMs: at,
    occurredAtUnixMs: at,
    bodyTruncated: false,
  };
}

function conversation(messages: ReturnType<typeof message>[]) {
  const runIds = [...new Set(messages.map((item) => item.runId))];
  return {
    thread: { id: "thread-1", agentKey: "codex" },
    messages,
    runs: runIds.map((id) => ({ run: { id, threadId: "thread-1", state: "completed" } })),
  } as unknown as FlowProps["conversation"];
}

describe("a conversation that stays open", () => {
  it("lets go of old list renders when messages and task activity change in turn", async () => {
    class RenderProbe {}
    const { render } = mount();
    const messages = Array.from({ length: 6 }, (_, index) => message(index + 1));
    let shown = conversation(messages);
    let runActivities: FlowProps["runActivities"] = {};
    for (let update = 0; update < UPDATES; update += 1) {
      if (update % 2) shown = conversation([...messages.slice(0, -1), message(6, `Edited ${update}`)]);
      else runActivities = { "run-3": update % 4 ? "working" : "idle" };
      await render(h(AgentConversationFlow, {
        conversation: shown, labels: LABELS, isLoading: false, liveReady: true, runActivities,
        onLinkAction: () => {}, renderProbe: new RenderProbe(),
      } as FlowProps));
    }
    const alive = countAlive(RenderProbe);
    assert.ok(alive <= KEPT_RENDERS, `${alive} of ${UPDATES} list renders are still alive`);
  });

  it("lets go of old row settings while messages keep arriving", async () => {
    class SettingsProbe {}
    const { host, render } = mount();
    const messages = [message(1), message(2)];
    const saved: string[] = [];
    const settings = (update: number) => {
      const probe = new SettingsProbe();
      return {
        renderRunFailureActions: () => (probe ? null : undefined),
        canSaveToInbox: () => true,
        onSaveToInbox: (target: { id: string }) => saved.push(`${target.id}@${update}`),
      };
    };
    for (let update = 1; update <= UPDATES; update += 1) {
      messages.push(message(messages.length + 1), message(messages.length + 2));
      await render(h(AgentConversationFlow, {
        conversation: conversation([...messages]), labels: LABELS, isLoading: false, liveReady: true,
        onLinkAction: () => {}, ...settings(update),
      } as unknown as FlowProps));
    }
    const alive = countAlive(SettingsProbe);
    assert.ok(alive <= KEPT_RENDERS, `${alive} of ${UPDATES} row settings are still alive`);

    // The oldest row on screen was first drawn many updates ago.
    const row = host.querySelector<HTMLElement>("[data-message-id]")!;
    assert.notEqual(row.dataset.messageId, messages.at(-1)!.id);
    const saveBtn = row.querySelector<HTMLButtonElement>(".chat-message-inbox-btn");
    flushSync(() => saveBtn!.click());
    assert.deepEqual(saved, [`${row.dataset.messageId}@${UPDATES}`]);
  });

  it("reuses cached replies without keeping the renders they were built in, and calls the current handlers", async () => {
    class RenderProbe {}
    const { host, render } = mount();
    const quoted: string[] = [];
    let latest: ReturnType<typeof UseThreadRunAttachments> | undefined;
    const none = new Map();
    const empty: never[] = [];
    const noIds = new Set<string>();
    const nothing = () => undefined;
    const renderedConversation = { messages: empty, runs: empty };
    const state = {
      thread: { id: "router-1", origin: "router", status: "open" }, phase: "ready", runs: empty,
      guidanceMessageQuotes: {}, choiceAnswerEvidence: empty, pendingInputs: empty, queuedInputs: empty,
      interactions: empty, snapshotAuthoritative: true,
    };
    const titles = {};
    const renderReferenceMessage = () => null;
    const filterVisibleTaskLinks = (links: readonly unknown[]) => links;
    const resolveTaskTodoProgress = () => none;

    // Like ThreadConversation: every handler closes over the render that made it.
    function Conversation({ update, replies }: { update: number; replies: readonly PublishedReply[] }) {
      const probe = new RenderProbe();
      const { t, locale } = useDokodI18n();
      const handler = () => void probe;
      latest = useThreadRunAttachments({
        trace: {
          renderedConversation, taskTrace: null, channelReplies: replies, dispatchEntries: empty,
          dispatchThreadsByRun: none, threadIdByHandoffId: none, runLinksByRunId: none, runReportThreads: none,
          taskStatusById: none, effectiveRunActivities: titles, runningTaskIds: noIds, channelReplyTaskLinks: none,
          resolveBubbleTaskStatuses: nothing, threadById: none,
          resolveTaskTodoProgress, filterVisibleTaskLinks,
          resolveSupersededTaskIds: nothing, jumpToLatestTask: handler,
          canStopDispatchedTask: true,
          requestStopDispatchedTask: handler, jumpToMessage: handler,
        },
        buildAssistantCollapseControl: () => ({ collapsed: false, onToggle: handler }),
        deliverableAttachments: empty, dialogueOnly: true, handleSelectQuickReply: handler, locale, mentions: none,
        openAgentThread: handler, openLink: handler, pendingChoiceBadgeLabel: "Pending",
        prefetchAgentThread: handler, publishedReplies: replies, readOnlyCards: false, renderReferenceMessage,
        replyTaskTitles: titles, requestCardAttachments: empty, resolvedRunTaskTitles: none, resumedTaskIds: noIds,
        runAttachments: empty, state, stoppingTaskIds: noIds, t, threadPeek: null, workDispatches: empty,
        selectReplyQuote: () => {
          void probe;
          quoted.push(`update ${update}`);
        },
      } as unknown as RunAttachmentsInput);
      return latest.inlineChannelRepliesByReplyId.get("reply-1")?.content;
    }

    let replies: readonly PublishedReply[] = [];
    let first: ReactNode;
    for (let update = 1; update <= UPDATES; update += 1) {
      replies = [...replies, {
        id: `reply-${update}`, routerConversationId: "router-1", runId: `run-${update}`, kind: "reply",
        origin: "explicit_reply", text: `Reply ${update}`, createdAt: new Date(update * 1000).toISOString(),
      }];
      await render(h(Conversation, { update, replies }));
      first ??= latest!.inlineChannelRepliesByReplyId.get("reply-1")!.content;
    }
    assert.equal(latest!.inlineChannelRepliesByReplyId.size, UPDATES);
    assert.equal(latest!.inlineChannelRepliesByReplyId.get("reply-1")!.content, first);
    const alive = countAlive(RenderProbe);
    assert.ok(alive <= KEPT_RENDERS, `${alive} of ${UPDATES} conversation renders are still alive`);

    flushSync(() => host.querySelector<HTMLButtonElement>(".chat-message-actions button")!.click());
    assert.deepEqual(quoted, [`update ${UPDATES}`]);
  });
});
