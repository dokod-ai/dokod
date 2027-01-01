import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, it, type TestContext } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ComponentProps, MouseEvent as ReactMouseEvent, ReactNode } from "react";
import type { ConversationScrollRestoreHandle } from "./ConversationMessages.tsx";
import type { DokodTranscriptMessage, TranscriptRun } from "./conversation.ts";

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

const hooks = registerHooks({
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
class MockObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

dom.window.matchMedia = (query) => ({
  matches: query === "(prefers-reduced-motion: reduce)",
  media: query,
  onchange: null,
  addEventListener() {},
  removeEventListener() {},
  addListener() {},
  removeListener() {},
  dispatchEvent: () => false,
});
dom.window.ResizeObserver = MockObserver;
dom.window.IntersectionObserver = MockObserver as unknown as typeof IntersectionObserver;

let rafId = 0;
const pendingRafs = new Map<number, FrameRequestCallback>();
dom.window.requestAnimationFrame = (callback) => {
  pendingRafs.set(++rafId, callback);
  return rafId;
};
dom.window.cancelAnimationFrame = (id) => {
  pendingRafs.delete(id);
};

const globals = {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  HTMLDivElement: dom.window.HTMLDivElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  NodeFilter: dom.window.NodeFilter,
  Text: dom.window.Text,
  Range: dom.window.Range,
  Event: dom.window.Event,
  CustomEvent: dom.window.CustomEvent,
  MutationObserver: dom.window.MutationObserver,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  ResizeObserver: MockObserver,
  IntersectionObserver: MockObserver,
  requestAnimationFrame: dom.window.requestAnimationFrame,
  cancelAnimationFrame: dom.window.cancelAnimationFrame,
  IS_REACT_ACT_ENVIRONMENT: true,
};
const originalGlobals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries(globals)) {
  originalGlobals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}

after(() => {
  pendingRafs.clear();
  dom.window.close();
  for (const [key, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  hooks.deregister();
});

const React = requireFromWorkbench("react") as typeof import("react");
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");
const { AgentConversationFlow, AgentTranscriptSkeleton, shouldPassThroughNativeContextMenu } =
  await import("./ConversationMessages.tsx");
const { ChannelReplyRow } =
  await import("../../modules/agent/presentation/ThreadInlineViews.tsx");
const { projectDokodConversation } = await import("./conversation.ts");

const THREAD_ID = "thread-1";
const RUN_ID = "run-1";
const labels = {
  toolCallsLabel: (count: number) => `${count} tools`,
  thinkingLabel: "Thinking",
  processing: "Processing",
};
const participantPresentation = {
  enabled: true,
  status: "ready",
  user: { name: "Morgan" },
  agent: { name: "Codex" },
};

function message(
  ordinal: number,
  role: "user" | "assistant" | "system",
  text: string,
  overrides: Partial<DokodTranscriptMessage> = {},
): DokodTranscriptMessage {
  return {
    id: `message-${ordinal}`,
    threadId: THREAD_ID,
    runId: RUN_ID,
    commandId: "command-1",
    ordinal: String(ordinal),
    version: "1",
    role,
    kind: "text",
    status: "completed",
    textBody: { text },
    ...overrides,
  };
}

function transcript(
  messages: DokodTranscriptMessage[],
  run: Partial<TranscriptRun> = {},
) {
  return projectDokodConversation({
    thread: { id: THREAD_ID, agentKey: "codex" },
    messages,
    runs: [{ run: { id: RUN_ID, threadId: THREAD_ID, order: 1, state: "completed", ...run } }],
  });
}

type FlowProps = ComponentProps<typeof AgentConversationFlow>;

function flow(conversation: FlowProps["conversation"], props: Partial<FlowProps> = {}) {
  return React.createElement(AgentConversationFlow, {
    conversation,
    labels,
    isLoading: false,
    loadingLabel: "Loading conversation",
    empty: null,
    ...props,
  });
}

async function mount(t: TestContext, element: ReactNode) {
  const host = document.createElement("div");
  host.setAttribute("data-agent-conversation-host", "true");
  document.body.appendChild(host);
  const root = createRoot(host);
  t.after(async () => {
    try {
      await React.act(async () => root.unmount());
    } finally {
      host.remove();
      document.getSelection()?.removeAllRanges();
      pendingRafs.clear();
    }
  });
  await React.act(async () => root.render(element));
  return host;
}

function find<E extends Element = HTMLElement>(scope: ParentNode, selector: string): E {
  const element = scope.querySelector<E>(selector);
  assert.ok(element, `Expected ${selector}`);
  return element;
}

function contextMenu(target: EventTarget) {
  return target.dispatchEvent(new dom.window.MouseEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    button: 2,
    clientX: 24,
    clientY: 32,
  }));
}

it("renders each participant with their message and formats user and assistant text", async (t) => {
  const host = await mount(t, flow(transcript([
    message(1, "user", "Review **the plan** with `pnpm check`."),
    message(2, "assistant", "The **plan is ready**."),
  ]), { participantPresentation }));

  const user = find(host, '[data-message-role="user"]');
  const assistant = find(host, '[data-message-role="assistant"]');
  const profile = 'button[aria-label="common.chat.messages.openProfileCardAria"]';
  assert.match(find(user, profile).textContent ?? "", /Morgan/);
  assert.match(find(assistant, profile).textContent ?? "", /Codex/);
  assert.equal(find(user, "p").textContent, "Review the plan with pnpm check.");
  assert.equal(find(user, "code").textContent, "pnpm check");
  assert.equal(user.querySelector("strong"), null);
  assert.equal(find(assistant, "strong").textContent, "plan is ready");
});

it("presents a system notice as an alert with its own details", async (t) => {
  const host = await mount(t, flow(transcript([
    message(1, "user", "Open the project"),
    message(2, "system", "Try reopening the project.", {
      kind: "agent_system_notice",
      notice: { severity: "error", title: "Project unavailable" },
    }),
  ]), { participantPresentation }));

  const notice = find(host, '[data-message-role="system"] [role="alert"]');
  assert.match(notice.textContent ?? "", /Project unavailable/);
  assert.equal(find(notice, "summary").textContent, "common.chat.messages.viewDetails");
  assert.equal(find(notice, "pre").textContent, "Try reopening the project.");
  assert.equal(notice.closest("[data-message-role]")?.querySelector("button"), null);
});

it("reveals reasoning only while its disclosure is open", async (t) => {
  const host = await mount(t, flow(transcript([
    message(1, "user", "Which route is shorter?"),
    message(2, "assistant", "Compare **both routes** first.", { kind: "reasoning" }),
  ])));
  const details = find<HTMLDetailsElement>(host, "details");
  const summary = find(details, "summary");
  assert.equal(summary.textContent, "Thinking");
  assert.equal(details.open, false);
  assert.doesNotMatch(details.textContent ?? "", /both routes/);

  async function toggle() {
    await React.act(async () => {
      const toggled = once(details, "toggle");
      summary.click();
      await toggled;
    });
  }

  await toggle();
  assert.equal(details.open, true);
  assert.equal(find(details, "strong").textContent, "both routes");
  await toggle();
  assert.equal(details.open, false);
  assert.doesNotMatch(details.textContent ?? "", /both routes/);
});

it("marks a settled work group by its last tool call and each failed call on its own row", async (t) => {
  const command = (status: string) => (ordinal: number) => message(ordinal, "assistant", "", {
    kind: "tool_call",
    status,
    textBody: undefined,
    agentItem: { item: { commandExecution: {
      command: `step ${ordinal}`,
      output: `output ${ordinal}`,
      exitCode: status === "failed" ? 1 : 0,
    } } },
  });
  const ok = command("completed");
  const bad = command("failed");
  const declined = command("declined");
  const thought = (ordinal: number) => message(ordinal, "assistant", "Next step", { kind: "reasoning" });
  const cases = [
    { name: "success, failure, success", steps: [ok, bad, ok], header: "completed", rows: ["completed", "failed", "completed"] },
    { name: "failure, failure, success", steps: [bad, bad, ok], header: "completed", rows: ["failed", "failed", "completed"] },
    { name: "success, failure, reasoning", steps: [ok, bad, thought], header: "failed", rows: ["completed", "failed"] },
    { name: "success, success", steps: [ok, ok], header: "completed", rows: ["completed", "completed"] },
    { name: "success, declined", steps: [ok, declined], header: "failed", rows: ["completed", "declined"] },
  ];
  const failedMark = '[role="img"][aria-label="common.chat.tool.status.failed"]';

  for (const { name, steps, header, rows } of cases) {
    const host = await mount(t, flow(transcript([
      message(1, "user", "Fix the retry button"),
      // Expansion is remembered per message, so each case needs its own.
      ...steps.map((step, index) => ({ ...step(index + 2), id: `${name}-${index}` })),
    ]), { minimalTimeline: true }));
    await React.act(async () => find(host, ".chat-run-fold__toggle").click());
    const group = find(host, ".chat-worklog-group");
    const toggle = find(group, ".chat-worklog-row");
    assert.equal(group.dataset.toolStatus, header, name);
    assert.equal(
      Boolean(toggle.querySelector('[role="img"][aria-label="common.chat.tool.groupLatestFailed"]')),
      header === "failed",
      name,
    );

    await React.act(async () => toggle.click());
    const calls = [...group.querySelectorAll<HTMLElement>("details[data-tool-status]")];
    assert.deepEqual(calls.map((call) => call.dataset.toolStatus), rows, name);
    for (const call of calls) {
      const failed = call.dataset.toolStatus === "failed";
      assert.equal(Boolean(call.querySelector(failedMark)), failed, name);
      assert.equal(
        call.querySelector(".chat-tool__status")?.textContent,
        call.dataset.toolStatus === "declined" ? "common.chat.tool.status.declined" : undefined,
        name,
      );
    }

    const failedCall = calls.find((call) => call.dataset.toolStatus === "failed");
    if (failedCall) {
      await React.act(async () => {
        const toggled = once(failedCall, "toggle");
        find(failedCall, "summary").click();
        await toggled;
      });
      assert.ok(failedCall.querySelector('.chat-tool-badge[data-error="true"]'), name);
      assert.match(find(failedCall, ".chat-tool-code").textContent ?? "", /^output \d$/, name);
    }
  }
});

it("reads the steps of a finished Run when it is unfolded, and offers a retry after a failure", async (t) => {
  const asked: string[] = [];
  const conversation = transcript([
    message(1, "user", "Fix the retry button"),
    message(2, "assistant", "First thought", { kind: "reasoning" }),
    message(3, "assistant", "Done."),
  ]);
  const runId = conversation.runs[0]!.run.id;
  let update: (status: "unloaded" | "loading" | "failed" | undefined) => void = () => undefined;
  function Harness() {
    const [status, setStatus] = React.useState<"unloaded" | "loading" | "failed" | undefined>("unloaded");
    update = setStatus;
    return flow(conversation, {
      minimalTimeline: true,
      omittedSteps: status ? { [runId]: status } : {},
      onLoadRunSteps: (id: string) => asked.push(id),
    });
  }
  const host = await mount(t, React.createElement(Harness));
  assert.deepEqual(asked, []);
  assert.equal(host.querySelector(".chat-run-steps-status"), null);

  await React.act(async () => find(host, ".chat-run-fold__toggle").click());
  assert.deepEqual(asked, [runId]);
  await React.act(async () => update("loading"));
  assert.equal(find(host, ".chat-run-steps-status").textContent, "common.chat.messages.runStepsLoading");

  await React.act(async () => update("failed"));
  assert.deepEqual(asked, [runId], "a failed read waits for the owner");
  assert.match(find(host, ".chat-run-steps-status").textContent ?? "", /runStepsLoadFailed/);
  await React.act(async () => find(host, ".chat-run-steps-status button").click());
  assert.deepEqual(asked, [runId, runId]);

  await React.act(async () => update(undefined));
  assert.equal(host.querySelector(".chat-run-steps-status"), null);
});

it("shows a working header and live processing status for a running Run", async (t) => {
  const host = await mount(t, flow(transcript([
    message(1, "user", "Check the project"),
  ], {
    state: "running",
    createdAt: "2020-01-01T00:00:00Z",
  }), { minimalTimeline: true }));

  const statuses = Array.from(host.querySelectorAll('[role="status"]'), (node) => node.textContent);
  assert.ok(statuses.some((text) => /^common\.chat\.messages\.workingDuration/.test(text ?? "")));
  assert.ok(statuses.includes("Processing"));
});

it("shows a stopped Run with a retry action that sends the original input", async (t) => {
  const prompt = "Check the project";
  const conversation = transcript([
    message(1, "user", prompt, { input: { inputId: "input-1", text: prompt } }),
  ], { state: "interrupted" });
  const retries: Array<[string, string]> = [];
  const host = await mount(t, flow(conversation, {
    onRetryStoppedRun: (run, text) => {
      retries.push([run.id, text]);
    },
  }));

  const footer = find(host, '[role="status"]');
  assert.match(footer.textContent ?? "", /common\.chat\.messages\.stoppedDefault/);
  const retry = find<HTMLButtonElement>(footer, "button");
  assert.equal(retry.textContent, "common.actions.retry");
  assert.equal(retry.disabled, false);
  assert.deepEqual(retries, []);
  await React.act(async () => retry.click());
  assert.deepEqual(retries, [], "running it again asks first");
  const confirm = [...document.querySelectorAll<HTMLButtonElement>("[data-radix-popper-content-wrapper] button")].at(-1)!;
  await React.act(async () => confirm.click());
  assert.deepEqual(retries, [[RUN_ID, prompt]]);
});

it("allows native context menus on links, inputs, textareas and selections", async (t) => {
  const results: boolean[] = [];
  const host = await mount(t, React.createElement(
    "div",
    {
      onContextMenu: (event: ReactMouseEvent<HTMLElement>) => {
        results.push(shouldPassThroughNativeContextMenu(event));
      },
    },
    React.createElement("a", { href: "/project" }, React.createElement("span", null, "Project")),
    React.createElement("input", { "aria-label": "Search" }),
    React.createElement("textarea", { "aria-label": "Notes" }),
    React.createElement("p", null, "Plain assistant prose"),
  ));

  const prose = find(host, "p");
  for (const target of [find(host, "a span"), find(host, "input"), find(host, "textarea"), prose]) {
    contextMenu(target);
  }
  const selection = dom.window.getSelection();
  assert.ok(selection);
  selection.selectAllChildren(prose);
  assert.equal(selection.toString(), "Plain assistant prose");
  contextMenu(prose);
  assert.deepEqual(results, [true, true, true, false, true]);
});

it("opens an assistant reply context menu and dismisses it on Escape", async (t) => {
  const host = await mount(t, flow(transcript([
    message(1, "user", "What changed?"),
    message(2, "assistant", "The route is shorter."),
  ]), {
    canReplyToMessage: () => true,
    onReplyToMessage: () => {},
  }));
  const reply = find(host, '[data-message-role="assistant"]');
  const previousFocus = find(reply, 'button[aria-label="common.chat.messages.copyMessage"]');
  previousFocus.focus();
  assert.equal(document.activeElement, previousFocus);
  await React.act(async () => assert.equal(contextMenu(find(reply, "p")), false));

  const menu = find(document, '[role="menu"]');
  assert.deepEqual(
    Array.from(menu.querySelectorAll('[role="menuitem"]'), (item) => item.textContent),
    ["common.chat.messages.quoteReply", "common.chat.messages.copyMessage"],
  );
  assert.equal(document.activeElement, menu);

  await React.act(async () => {
    menu.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  assert.equal(document.querySelector('[role="menu"]'), null);
  await React.act(async () => {
    const callbacks = [...pendingRafs.values()];
    pendingRafs.clear();
    for (const callback of callbacks) callback(performance.now());
  });
  assert.equal(document.activeElement, previousFocus);
});

it("exposes scroll restoration and the live tail through the transcript ref", async (t) => {
  const scrollRestoreRef = React.createRef<ConversationScrollRestoreHandle>();
  const messages = Array.from({ length: 48 }, (_, index) => {
    const ordinal = index + 1;
    return message(ordinal, ordinal % 2 ? "user" : "assistant", `Message ${ordinal}`);
  });
  const host = await mount(t, flow(transcript(messages), { scrollRestoreRef }));
  Object.defineProperties(host, {
    clientHeight: { value: 200 },
    scrollHeight: { value: 500 },
  });

  const scroll = scrollRestoreRef.current;
  assert.ok(scroll);
  assert.match(scroll.getLatestUserMessageElement()?.textContent ?? "", /Message 47/);
  assert.equal(scroll.snapToLiveTail(), false);
  assert.deepEqual(scroll.restorePosition({ scrollTop: 120 }), {
    anchorAligned: false,
    hasAnchorInRows: false,
    needsRenderPass: false,
  });
  assert.equal(host.scrollTop, 120);
  assert.equal(host.querySelector('[data-message-id="message-1"]'), null);

  await React.act(async () => {
    assert.deepEqual(scroll.restorePosition({
      scrollTop: 120,
      anchorMessageId: "message-1",
      anchorOffset: 20,
    }), {
      anchorAligned: true,
      hasAnchorInRows: true,
      needsRenderPass: true,
    });
    assert.equal(scroll.alignMountedAnchor("message-1", 40), true);
  });
  assert.equal(host.scrollTop, 60);
  assert.ok(host.querySelector('[data-message-id="message-1"]'));
  assert.equal(host.querySelector('[data-message-id="message-48"]'), null);

  await React.act(async () => assert.equal(scroll.snapToLiveTail(), true));
  assert.ok(host.querySelector('[data-message-id="message-48"]'));
  assert.equal(scroll.hasLaterRows(), false);
});

it("announces the transcript skeleton as a busy loading status", async (t) => {
  const host = await mount(t, React.createElement(AgentTranscriptSkeleton, {
    label: "Loading conversation",
  }));
  const status = find(host, '[role="status"]');
  assert.equal(status.getAttribute("aria-label"), "Loading conversation");
  assert.equal(status.getAttribute("aria-busy"), "true");
});

it("renders inline channel replies as a single chat-row while keeping card references wrapped", async (t) => {
  const replyRef: DokodTranscriptMessage = {
    ...message(1, "system", ""),
    id: "ref-reply-1",
    kind: "reference",
    textBody: undefined,
    reference: { refKind: "router_reply", refId: "rep-1" },
  };
  const questionRef: DokodTranscriptMessage = {
    ...message(2, "system", ""),
    id: "ref-question-1",
    kind: "reference",
    textBody: undefined,
    reference: { refKind: "router_reply", refId: "q-1" },
  };
  const renderChannelReply = (m: DokodTranscriptMessage) =>
    m.reference?.refKind === "router_reply" && m.reference.refId === "rep-1"
      ? React.createElement(
          ChannelReplyRow,
          {
            replyAttachmentId: "channel-reply:rep-1",
            createdAt: "2026-04-01T12:00:00.000Z",
            locale: "en-US",
            copyableText: "Sent to Feishu.",
            copyAriaLabel: "Copy reply",
            copiedLabel: "Copied",
            copyFailedLabel: "Copy failed",
            replyAriaLabel: "Quote reply",
            canReply: true,
            pendingConfirmation: true,
            onReply: () => {},
          },
          React.createElement(
            "div",
            { className: "chat-markdown" },
            React.createElement("p", null, "Sent to Feishu."),
          ),
        )
      : null;
  const renderCardReference = (m: DokodTranscriptMessage) =>
    m.reference?.refKind === "router_reply" && m.reference.refId === "q-1"
      ? React.createElement(
          "div",
          { className: "dokod-inline-card-host", "data-chat-message": "question:q-1" },
          React.createElement("section", { className: "dokod-inline-card" }, "Question card"),
        )
      : null;

  const conversation = projectDokodConversation({
    thread: { id: THREAD_ID, agentKey: "codex" },
    messages: [replyRef, questionRef],
    runs: [{ run: { id: RUN_ID, threadId: THREAD_ID, order: 1, state: "completed" } }],
    showReferences: true,
  });

  const host = await mount(
    t,
    flow(conversation, {
      renderReferenceRow: renderChannelReply,
      renderReferenceMessage: renderCardReference,
    }),
  );

  assert.equal(host.querySelector(".chat-row .chat-row"), null, "channel reply must not nest .chat-row");

  const replyRow = find(host, '[data-message-id="ref-reply-1"]');
  assert.equal(replyRow.classList.contains("chat-row"), true);
  assert.equal(replyRow.classList.contains("chat-reference-row"), true);
  assert.equal(replyRow.getAttribute("data-message-role"), "assistant");
  assert.equal(replyRow.getAttribute("data-chat-message"), "ref-reply-1");
  assert.equal(replyRow.getAttribute("data-agent-transcript-row"), "ref-reply-1");
  assert.equal(replyRow.getAttribute("data-reference-kind"), "router_reply");
  assert.equal(replyRow.getAttribute("data-reference-id"), "rep-1");
  assert.equal(replyRow.getAttribute("data-assistant-markdown"), "true");
  assert.equal(replyRow.getAttribute("data-pending-confirmation"), "true");
  assert.equal(replyRow.querySelectorAll(".chat-row").length, 0);
  assert.equal(replyRow.querySelectorAll(".chat-message-anchor").length, 1);
  assert.ok(
    replyRow.querySelector(":scope > .chat-message-anchor > footer.chat-message-footer"),
    "footer remains direct child of the single anchor",
  );
  const quoteNode = find(replyRow, '[data-agent-quote-role="assistant"]');
  assert.equal(quoteNode.getAttribute("data-chat-message"), "channel-reply:rep-1");
  assert.equal(quoteNode.getAttribute("data-agent-quote-source-message"), "channel-reply:rep-1");

  await React.act(async () => assert.equal(contextMenu(find(replyRow, "p")), false));
  assert.equal(replyRow.getAttribute("data-context-menu-open"), "true");
  const menu = find(document, '[role="menu"]');
  await React.act(async () => {
    menu.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  assert.equal(replyRow.getAttribute("data-context-menu-open"), null);

  const questionRow = find(host, '[data-message-id="ref-question-1"]');
  assert.equal(questionRow.classList.contains("chat-row"), true);
  assert.equal(questionRow.classList.contains("chat-reference-row"), true);
  assert.equal(questionRow.getAttribute("data-message-role"), "system");
  assert.equal(questionRow.getAttribute("data-assistant-markdown"), null);
  assert.ok(
    questionRow.querySelector(
      ':scope > .chat-message-anchor > .dokod-inline-card-host[data-chat-message="question:q-1"] > .dokod-inline-card',
    ),
    "question reference card preserves locate-highlight DOM path",
  );
});

it("keeps a revealed hidden commentary row rendered when hideSettledRunWork is enabled, as read-only narration", async (t) => {
  const userMsg = message(1, "user", "Check the diff");
  const revealedCommentary: DokodTranscriptMessage = {
    ...message(2, "assistant", "Inspecting files.\n\n- [ ] Choice A\n- [ ] Choice B"),
    semantics: { userVisibleAssistantResponse: false, memorySync: false },
    agentItem: {
      item: {
        assistantText: {
          text: "Inspecting files.\n\n- [ ] Choice A\n- [ ] Choice B",
          phase: "ASSISTANT_PHASE_COMMENTARY",
          userVisibleResponse: false,
        },
      },
    },
    revealed: true,
  };
  const hiddenCommentary: DokodTranscriptMessage = {
    ...message(3, "assistant", "Another hidden step."),
    semantics: { userVisibleAssistantResponse: false, memorySync: false },
    agentItem: {
      item: {
        assistantText: {
          text: "Another hidden step.",
          phase: "ASSISTANT_PHASE_COMMENTARY",
          userVisibleResponse: false,
        },
      },
    },
  };
  const finalReply = message(4, "assistant", "All done.");

  const host = await mount(
    t,
    flow(transcript([userMsg, revealedCommentary, hiddenCommentary, finalReply]), {
      hideSettledRunWork: true,
      canReplyToMessage: () => true,
      onReplyToMessage: () => {},
      onSelectChoice: () => {},
    }),
  );

  const revealedRow = find(host, '[data-message-id="message-2"]');
  assert.equal(revealedRow.getAttribute("data-narration"), "true");
  assert.equal(revealedRow.querySelector("footer.chat-message-footer"), null, "revealed narration hides reply footer");
  assert.equal(revealedRow.querySelector(".chat-inline-choices-wrap"), null, "revealed narration disables interactive choices");
  assert.equal(host.querySelector('[data-message-id="message-3"]'), null, "non-revealed commentary stays hidden");

  await React.act(async () => assert.equal(contextMenu(find(revealedRow, "p")), false));
  const menu = find(document, '[role="menu"]');
  assert.deepEqual(
    Array.from(menu.querySelectorAll('[role="menuitem"]'), (item) => item.textContent),
    ["common.chat.messages.copyMessage"],
    "revealed narration omits Reply in context menu while keeping Copy",
  );
  await React.act(async () => {
    menu.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
});

it("keeps a failed Run's notice where the Run was when its work is hidden and later Runs follow", async (t) => {
  const run = (id: string, order: number, overrides: Partial<TranscriptRun> = {}) => ({
    run: { id, threadId: THREAD_ID, order, state: "completed", ...overrides } as TranscriptRun,
  });
  const hiddenStep = (ordinal: number, runId: string) =>
    message(ordinal, "assistant", "Checking.", { runId, kind: "reasoning" });
  const conversation = (messages: DokodTranscriptMessage[]) =>
    projectDokodConversation({
      thread: { id: THREAD_ID, agentKey: "codex" },
      messages,
      runs: [
        run("run-a", 1),
        run("run-b", 2, { state: "failed", errorMessage: "The model source refused the request." }),
        run("run-c", 3),
      ],
    });
  const before = [message(1, "user", "First", { runId: "run-a" }), message(2, "assistant", "First answer", { runId: "run-a" })];
  const after = [message(4, "user", "Second", { runId: "run-c" }), message(5, "assistant", "Second answer", { runId: "run-c" })];
  const isBefore = (a: Element, b: Element) =>
    Boolean(a.compareDocumentPosition(b) & dom.window.Node.DOCUMENT_POSITION_FOLLOWING);

  const host = await mount(t, flow(conversation([...before, hiddenStep(3, "run-b"), ...after]), { hideSettledRunWork: true }));
  const notices = host.querySelectorAll('[role="alert"]');
  assert.equal(notices.length, 1);
  assert.ok(isBefore(find(host, '[data-message-id="message-2"]'), notices[0]!));
  assert.ok(isBefore(notices[0]!, find(host, '[data-message-id="message-4"]')));

  // With nothing visible after it, the notice closes the conversation.
  const tail = await mount(t, flow(conversation([...before, hiddenStep(3, "run-b")]), { hideSettledRunWork: true }));
  assert.equal(tail.querySelectorAll('[role="alert"]').length, 1);
  assert.ok(isBefore(find(tail, '[data-message-id="message-2"]'), find(tail, '[role="alert"]')));
});
