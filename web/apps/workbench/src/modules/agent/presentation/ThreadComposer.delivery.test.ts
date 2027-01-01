import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import type { ThreadService, ThreadState } from "../contract";
import type { OpenPrimaryRouterOptions } from "../../../shared/AssistantRoutingInlineLink";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const { JSDOM } = requireFromWorkbench("jsdom") as typeof import("jsdom");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function useDokodI18n(){return {t, locale:'zh-CN'};} export function formatLocaleNumber(n){return String(n);} export function formatLocaleDateTime(v){return String(v??'');}";
const SOUND_STUB_URL = "data:text/javascript,export function playUiSound(){}";
const SONNER_STUB_URL =
  "data:text/javascript,export const toastErrors = []; export const toastSuccesses = []; export const toast = { error(msg){ toastErrors.push(String(msg)); }, success(msg){ toastSuccesses.push(String(msg)); } };";
const SDK_STUB_URL =
  "data:text/javascript,export const dokodRequestTimeoutMs = 10000; export function downloadFileContent(){throw new Error('Unexpected file download');} export class DokodClientError extends Error {} export class DokodServerError extends Error {} export class UploadVerificationError extends Error {} export const planLimitOf = () => null; export const planRefusalOf = () => null; export class DriveLinkValidationError extends Error {}";

const DI_STUB_URL = `data:text/javascript,${encodeURIComponent(`
  import { proxy } from "${import.meta.resolve("valtio/vanilla")}";
  const account = {
    account: { id: "u-1", displayName: "Tester", avatarUrl: "" },
    store: proxy({
      stoppingThreadIds: [],
      threadsById: {},
      driveItems: [],
      driveItemsLoading: false,
      driveItemsError: "",
      error: "",
      loading: false,
    }),
    management: {
      store: proxy({
        agentsByComputer: {
          "computer-1": {
            "codex": {
              management: { state: "installed" },
              sourceSummary: [{ modelSourceId: "api", kind: "api" }],
              availability: { status: "available", reason: "" },
            },
          },
        },
        directory: { phase: "ready" },
      }),
      agents() { return [{ ref: { agentKey: "codex" }, label: "Codex" }]; },
      selectable(id) { return id === "mac-1" ? [{ ref: { agentKey: "codex" } }] : []; },
    },
    computers: {
      store: proxy({
        directory: { synced: true, computers: [{ computerId: "computer-1", kind: "cloud" }] },
      }),
    },
    taskProgress: { store: proxy({ sections: [], counts: {} }) },
    navigate() {},
    refreshDriveItems() {},
  };
  globalThis.__testComposerAccount = account;
  const fallback = { store: proxy({ items: [], open: false, tabs: [] }), open() {}, close() {} };
  globalThis.__testComposerBrowser = fallback;
  const credits = { store: proxy({ machineMinutes: null, plans: null }), refresh: async () => {}, openCenter() {}, preloadCenter() {} };
  globalThis.__testComposerCredits = credits;
  export function useService(id) {
    if (String(id) === "dokod-account-credits") return credits;
    if (String(id).toLowerCase().includes("workbench")) return account;
    return fallback;
  }
  export function createServiceIdentifier(id) { return id; }
  export function createDecorator(id) { return id; }
`)}`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/infra/di") {
      return { url: DI_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/sdk" || specifier.startsWith("@dokod/sdk/")) {
      return { url: SDK_STUB_URL, shortCircuit: true };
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
      if (parsed.pathname.endsWith("/shared/chat/PromptEditor.tsx")) {
        return {
          format: "module",
          source: "import { createElement } from 'react'; export function AgentPromptComposer({ note, disabled, setupAction, labels }){ return createElement('div', { 'data-testid': 'composer-stub', 'data-setup': setupAction?.label, 'data-disabled': String(Boolean(disabled)), 'data-placeholder': labels?.placeholder ?? '' }, note); }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/shared/voiceInput/VoiceInputControl.tsx")) {
        return {
          format: "module",
          source: "export function useVoiceInputControl(){ return {}; } export function VoiceInputControl(){ return null; } export function VoiceInputLanguagePrompt(){ return null; }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/shared/chat/ChatLayout.tsx")) {
        return {
          format: "module",
          source: "import { createElement } from 'react'; export function AgentComposerDock({ children }){ return createElement('div', null, children); } export function AgentThreadCreatorPresentationProvider({ children }){ return children; }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/shared/chat/ChatMarkdown.tsx")) {
        return {
          format: "module",
          source: "import { createElement } from 'react'; export function AgentMessageMarkdown({ content }){ return createElement('span', null, content); }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/shared/chat/useComposerImagePreview.ts")) {
        return {
          format: "module",
          source: "export function useComposerImagePreview(){ return { onPreviewAttachment(){}, onPreloadAttachmentPreview(){} }; }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/modules/agent/presentation/ThreadBackgroundTasks.tsx")) {
        return {
          format: "module",
          source: "export function ThreadBackgroundTasks(){ return null; }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/shared/ConfirmPopover.tsx")) {
        return {
          format: "module",
          source: "import { cloneElement, createElement as h } from 'react'; export function ConfirmPopover(p){ return h('div', null, cloneElement(p.trigger, { onClick: () => p.onOpenChange(true) }), p.open ? h('div', null, h('p', null, p.title), h('button', { onClick: p.onConfirm }, p.confirmLabel)) : null); }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/modules/agent/presentation/ReplyQuote.tsx")) {
        return {
          format: "module",
          source: "export function ReplyQuote(){ return null; }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/modules/agent/presentation/composerSlashCommands.ts")) {
        return {
          format: "module",
          source: "export function useComposerSlashCommands(){ return undefined; }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/modules/agent/presentation/composerExtensionMentions.ts")) {
        return {
          format: "module",
          source: "export function useComposerExtensionMentions(){ return { catalog: undefined }; }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/shared/useVisibleSnapshot.ts")) {
        return {
          format: "module",
          source: `import { useSnapshot } from "${import.meta.resolve("valtio")}"; export function usePaneSnapshot(store){ return useSnapshot(store); } export function usePaneVisibility(){ return true; }`,
          shortCircuit: true,
        };
      }
      if (
        parsed.pathname.endsWith(".css") ||
        parsed.pathname.endsWith(".svg") ||
        parsed.pathname.endsWith(".png") ||
        parsed.pathname.endsWith(".webp")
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

const React = requireFromWorkbench("react") as typeof import("react");
const { flushSync } = requireFromWorkbench("react-dom") as typeof import("react-dom");
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");
const { toastErrors, toastSuccesses } = (await import("@dokod/ui-system/components/sonner")) as unknown as {
  toastErrors: string[];
  toastSuccesses: string[];
};
const { ThreadComposer, latestCompletedPromptSuggestionRunId } = (await import("./ThreadComposer.tsx")) as {
  ThreadComposer: typeof import("./ThreadComposer").ThreadComposer;
  latestCompletedPromptSuggestionRunId: typeof import("./ThreadComposer").latestCompletedPromptSuggestionRunId;
};

const { AssistantRoutingPreferenceDialogProvider } = (await import("../../../shared/AssistantRoutingInlineLink.tsx")) as typeof import("../../../shared/AssistantRoutingInlineLink");
let openPrimaryRouter: (options?: OpenPrimaryRouterOptions) => void = () => {};

async function flushReact(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 20));
}

function makeThreadStore(overrides: Partial<ThreadState> = {}): ThreadState {
  return proxy<ThreadState>({
    stoppingTaskIds: [],
    matchTerms: [],
    acceptedInputRevision: 0,
    locatingMessage: false,
    thread: {
      id: "t-composer-1",
      title: "Delivery test",
      status: "open",
      origin: "direct",
      agentComputerId: "computer-1",
      agentKey: "codex",
      modelSourceId: "api",
      model: "gpt",
      readOnlyReason: "",
      currentRunState: "",
    } as never,
    phase: "ready",
    snapshotAuthoritative: true,
    error: "",
    messages: [],
    choiceAnswerEvidence: {},
    guidanceMessageQuotes: {},
    pendingInputs: [],
    queuedInputs: [],
    queueBusyIds: [],
    conversationRuns: [],
    preparingInputId: null,
    inputBusy: false,
    hasActiveRun: false,
    runs: [],
    interactions: [],
    hasMore: false,
    loadingOlder: false,
    olderError: "",
    command: "",
    commandError: "",
    switchingExecution: false,
    sendUnconfirmed: false,
    sendReconciling: false,
    sendUnconfirmedError: "",
    text: "",
    attachments: [],
    draftMessageQuotes: {},
    websiteComments: [],
    composerFocusRevision: 0,
    stopOutcome: "",
    ...overrides,
  });
}

async function mountComposer(
  t: { after(fn: () => Promise<void> | void): void },
  overrides: Record<string, unknown> = {},
  props: Partial<React.ComponentProps<typeof ThreadComposer>> = {},
) {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>");
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    HTMLElement: globalThis.HTMLElement,
    Node: globalThis.Node,
    CustomEvent: globalThis.CustomEvent,
  };
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    CustomEvent: dom.window.CustomEvent,
  });
  toastErrors.length = 0;
  toastSuccesses.length = 0;

  const store = makeThreadStore(overrides);
  const counts = { retry: 0, refresh: 0, retried: [] as unknown[] };
  const service = {
    store,
    composer: {
      store: proxy({
        commandsSelectionKey: "",
        commands: [],
        commandsKnown: false,
        commandsLoading: false,
        commandsError: "",
      }),
      openCommands() {},
      refreshCommands() {},
    },
    retrySend: async (id?: string) => { counts.retry += 1; counts.retried.push(id); },
    refresh: async () => { counts.refresh += 1; },
    clearPlanRefusal() { store.computerQuotaExhausted = false; },
    changeText() {},
    send: async () => undefined,
    cancel: async () => undefined,
    addFiles() {},
    removeAttachment: async () => undefined,
    clearReply() {},
    takeComposerInsert() { return null; },
  } as unknown as ThreadService;

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  t.after(async () => {
    root.unmount();
    await flushReact();
    Object.assign(globalThis, prev);
  });

  flushSync(() => root.render(React.createElement(
    AssistantRoutingPreferenceDialogProvider,
    {
      onOpen() {},
      onOpenPrimaryRouter: (options?: OpenPrimaryRouterOptions) => openPrimaryRouter(options),
      children: React.createElement(ThreadComposer, { service, toolbar: null, ...props }),
    },
  )));
  await flushReact();
  return { store, container, counts };
}

describe("ThreadComposer delivery reconciliation and non-delivery errors", () => {
  it("keeps task input editable and offers configuration until the selected model is restored", async (t) => {
    const { store, container } = await mountComposer(t);
    const composer = () => container.querySelector<HTMLElement>("[data-testid='composer-stub']")!;
    store.thread.model = "";
    await flushReact();
    assert.equal(composer().dataset.disabled, "false");
    assert.equal(composer().dataset.setup, "common.chat.composer.configureAgent");
    store.thread.model = "gpt";
    await flushReact();
    assert.equal(composer().dataset.setup, undefined);
  });

  it("shows syncing banner with disabled recovery buttons while reconciling, still toasts non-delivery commandError, and enables resend on escalation", async (t) => {
    const { store, container, counts } = await mountComposer(t, {
      sendUnconfirmed: true,
      sendReconciling: true,
      sendUnconfirmedError: "",
      commandError: "",
      pendingInputs: [{ id: "blocked", status: "accepted" }, { id: "unconfirmed", status: "unconfirmed" }],
    });

    // 1. Checking state: neutral syncing tone, checking text, both buttons disabled, no error toast.
    const banner1 = container.querySelector<HTMLElement>(".chat-recovery");
    assert.ok(banner1);
    assert.equal(banner1.dataset.tone, "syncing");
    assert.equal(banner1.querySelector(".chat-recovery__text")?.textContent, "agent.errors.inputUnconfirmedChecking");
    const buttons1 = [...banner1.querySelectorAll<HTMLButtonElement>("button")];
    assert.equal(buttons1.length, 2);
    assert.equal(buttons1[0]?.disabled, true);
    assert.equal(buttons1[1]?.disabled, true);
    assert.deepEqual(toastErrors, []);

    // 2. Non-delivery error during reconciliation (e.g. >20 MiB attachment) must NOT be swallowed.
    store.commandError = "agent.errors.fileSizeLimitExceeded";
    await flushReact();
    assert.deepEqual(toastErrors, ["agent.errors.fileSizeLimitExceeded"]);
    const banner2 = container.querySelector<HTMLElement>(".chat-recovery");
    assert.equal(banner2?.dataset.tone, "syncing");
    assert.equal(banner2?.querySelector(".chat-recovery__text")?.textContent, "agent.errors.inputUnconfirmedChecking");
    const buttons2 = [...(banner2?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    assert.equal(buttons2[0]?.disabled, true);
    assert.equal(buttons2[1]?.disabled, true);

    // 3. Escalated danger state: shows sendUnconfirmedError (not overwritten by commandError), enables recovery actions.
    store.sendUnconfirmedError = "agent.errors.submitTimedOutUnconfirmed";
    store.sendReconciling = false;
    await flushReact();
    assert.deepEqual(toastErrors, ["agent.errors.fileSizeLimitExceeded"]);
    const banner3 = container.querySelector<HTMLElement>(".chat-recovery");
    assert.equal(banner3?.dataset.tone, "danger");
    assert.equal(banner3?.querySelector(".chat-recovery__text")?.textContent, "agent.errors.submitTimedOutUnconfirmed");
    const buttons3 = [...(banner3?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    assert.equal(buttons3[0]?.disabled, false);
    assert.equal(buttons3[1]?.disabled, false);

    buttons3[0]?.click();
    await flushReact();
    assert.equal(counts.refresh, 1);
    assert.equal(counts.retry, 0);

    // 4. Resending asks first: the earlier message may have arrived.
    const button = (label: string) =>
      [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent === label);
    button("agent.composer.recovery.resendAsk")?.click();
    await flushReact();
    assert.equal(counts.retry, 0);
    assert.match(document.body.textContent ?? "", /agent\.composer\.recovery\.resendConfirm/);
    button("agent.composer.recovery.resendRun")?.click();
    await flushReact();
    assert.deepEqual(counts.retried, ["unconfirmed"]);
  });

  it("says a Task's progress may be out of date only while the connection is being re-established", async (t) => {
    const { __testComposerAccount: account } = globalThis as unknown as {
      __testComposerAccount: { store: { realtimeReconnecting?: boolean } };
    };
    t.after(() => { account.store.realtimeReconnecting = false; });
    const { container, counts } = await mountComposer(t);
    assert.equal(container.querySelector(".chat-recovery"), null);
    account.store.realtimeReconnecting = true;
    await flushReact();
    const notice = container.querySelector<HTMLElement>(".chat-recovery");
    assert.equal(notice?.querySelector(".chat-recovery__text")?.textContent, "agent.composer.recovery.reconnecting");
    notice?.querySelector("button")?.click();
    await flushReact();
    assert.equal(counts.refresh, 1);
    account.store.realtimeReconnecting = false;
    await flushReact();
    assert.equal(container.querySelector(".chat-recovery"), null);
  });

  describe("used-up Cloud Computer time", () => {
    const { __testComposerCredits: credits, __testComposerAccount: account } = globalThis as unknown as {
      __testComposerCredits: { store: { machineMinutes: unknown; plans: unknown } };
      __testComposerAccount: { computers: { store: { directory: { computers: { computerId: string; kind: string }[] } } } };
    };
    const spent = { plan: "free", exhausted: true, leftMinutes: 0, usedMinutes: 200, allowanceMinutes: 200, overageMinutes: 0, windowEnd: null, trialDays: 7, trialEndsAt: null, creditsShort: false };
    const banner = (container: HTMLElement) => container.querySelector<HTMLElement>("[data-testid='plan-refusal-banner']");
    const says = (container: HTMLElement) => banner(container)?.querySelector(".chat-recovery__text")?.textContent;
    const actions = (container: HTMLElement) => [...(banner(container)?.querySelectorAll("button") ?? [])].map(button => button.textContent);

    it("is said before anything is typed or sent, and goes when time is back", async (t) => {
      t.after(() => { credits.store.machineMinutes = null; });
      const { container } = await mountComposer(t);
      assert.equal(banner(container), null);
      credits.store.machineMinutes = { ...spent };
      await flushReact();
      assert.equal(banner(container)?.dataset.tone, "danger");
      assert.equal(says(container), "common.credits.sendBlockedMinutes");
      assert.deepEqual(actions(container), ["common.chat.recovery.plan"], "a Task whose files are on a Cloud Computer has no Mac to go to");
      credits.store.machineMinutes = { ...spent, usedMinutes: 40, trialEndsAt: "2026-01-01T00:00:00Z" };
      await flushReact();
      assert.equal(says(container), "common.credits.sendBlockedTrial");
      credits.store.machineMinutes = { ...spent, exhausted: false, leftMinutes: 90 };
      await flushReact();
      assert.equal(banner(container), null);
    });

    it("names the credits on a paid plan, and only a top-up on the top one", async (t) => {
      t.after(() => { credits.store.machineMinutes = null; credits.store.plans = null; });
      credits.store.machineMinutes = { ...spent, plan: "plus", creditsShort: true };
      const { container } = await mountComposer(t);
      assert.equal(says(container), "common.credits.sendBlockedCredits");
      assert.deepEqual(actions(container), ["common.chat.recovery.topUp", "common.chat.recovery.plan"]);
      credits.store.plans = { tiers: [{ plan: "free" }, { plan: "plus" }], computerSizes: [], unitMemoryGib: 4 };
      await flushReact();
      assert.deepEqual(actions(container), ["common.chat.recovery.topUp"]);
    });

    it("is not said beside a notice that already says it", async (t) => {
      t.after(() => { credits.store.machineMinutes = null; });
      credits.store.machineMinutes = { ...spent };
      const { container } = await mountComposer(t, {}, { notedRefusal: "time" });
      assert.equal(banner(container), null);
    });

    it("is not said to an Agent on the local computer", async (t) => {
      const { computers } = account.computers.store.directory;
      t.after(() => { credits.store.machineMinutes = null; computers[0]!.kind = "cloud"; });
      credits.store.machineMinutes = { ...spent };
      computers[0]!.kind = "local";
      const { container } = await mountComposer(t);
      assert.equal(banner(container), null);
    });

    describe("with a connected Mac", () => {
      type Computer = { computerId: string; kind: string; status?: string; name?: string };
      const connectMac = (t: { after(fn: () => void): void }) => {
        const { directory } = account.computers.store;
        const before = directory.computers;
        directory.computers = [{ computerId: "computer-1", kind: "cloud" }, { computerId: "mac-1", kind: "local", status: "ready", name: "Studio" }] as Computer[];
        credits.store.machineMinutes = { ...spent };
        t.after(() => { directory.computers = before; credits.store.machineMinutes = null; });
      };
      const thread = (over: Record<string, unknown>) => ({ thread: { ...makeThreadStore().thread, workspaceComputerId: "computer-1", ...over } });
      const button = (container: HTMLElement, label: string) =>
        [...(banner(container)?.querySelectorAll("button") ?? [])].find(item => item.textContent === label)!;

      it("opens the main conversation's Agent dialog on the Mac and switches nothing by itself", async (t) => {
        connectMac(t);
        const opened: (OpenPrimaryRouterOptions | undefined)[] = [];
        openPrimaryRouter = options => opened.push(options);
        const { container, counts } = await mountComposer(t, thread({ origin: "router" }));
        assert.equal(says(container), "common.credits.sendBlockedMinutes");
        button(container, "common.chat.recovery.local").click();
        await flushReact();
        assert.deepEqual(opened[0]?.switchTo, { computerId: "mac-1", agentKey: "codex" });
        assert.ok(banner(container), "stays until the user saves");
        assert.equal(counts.retry, 0);
      });

      it("sends the refused message again only once a Mac is saved", async (t) => {
        connectMac(t);
        const opened: (OpenPrimaryRouterOptions | undefined)[] = [];
        openPrimaryRouter = options => opened.push(options);
        const queued = { inputId: "i-1", text: "hi", planRefusal: "time" };
        const { container, counts } = await mountComposer(t, { ...thread({ origin: "router" }), queuedInputs: [queued] });
        button(container, "common.chat.recovery.localSend").click();
        await flushReact();
        opened[0]?.onSaved?.({ computerId: "computer-1", agentKey: "codex" });
        assert.equal(counts.retry, 0, "another Cloud Computer would refuse it again");
        opened[0]?.onSaved?.({ computerId: "mac-1", agentKey: "codex" });
        assert.equal(counts.retry, 1);
      });

      it("is gone as soon as the main conversation goes on with the Mac", async (t) => {
        connectMac(t);
        const { container } = await mountComposer(
          t,
          { ...thread({ origin: "router" }), computerQuotaExhausted: true },
          { nextExecutionTarget: { computerId: "mac-1", agentKey: "codex" } },
        );
        assert.equal(banner(container), null);
      });

      it("keeps a Router composer open after deleting the old computer and rebinding to a new computer or Agent", async (t) => {
        const account = (globalThis as unknown as {
          __testComposerAccount: {
            management: {
              store: { agentsByComputer: Record<string, Record<string, unknown>> };
            };
          };
        }).__testComposerAccount;
        const previousAgents = account.management.store.agentsByComputer;
        account.management.store.agentsByComputer = {
          "computer-new": {
            codex: {
              management: { state: "installed" },
              sourceSummary: [{ modelSourceId: "api", kind: "api" }],
              availability: { status: "available", reason: "" },
            },
            "claude-code": {
              management: { state: "installed" },
              sourceSummary: [{ modelSourceId: "api", kind: "api" }],
              availability: { status: "available", reason: "" },
            },
          },
        };
        t.after(() => {
          account.management.store.agentsByComputer = previousAgents;
        });

        const staleRouterThread = thread({
          id: "thread-router-stale",
          agentComputerId: "computer-deleted",
          workspaceComputerId: "computer-deleted",
          agentKey: "codex",
          modelSourceId: "src-1",
          model: "gpt",
          readOnlyReason: "",
          origin: "router",
        });

        await t.test("rebound to a new computer with the same Agent", async (st) => {
          const reboundSameAgent = await mountComposer(st, staleRouterThread, {
            nextExecutionTarget: { computerId: "computer-new", agentKey: "codex" },
          });
          assert.equal(reboundSameAgent.container.querySelector(".chat-recovery"), null);
          assert.equal(
            reboundSameAgent.container.querySelector<HTMLElement>("[data-testid='composer-stub']")?.dataset.disabled,
            "false",
          );
        });

        await t.test("rebound to a new computer and a different Agent", async (st) => {
          const reboundOtherAgent = await mountComposer(st, staleRouterThread, {
            nextExecutionTarget: { computerId: "computer-new", agentKey: "claude-code" },
          });
          assert.equal(reboundOtherAgent.container.querySelector(".chat-recovery"), null);
          assert.equal(
            reboundOtherAgent.container.querySelector<HTMLElement>("[data-testid='composer-stub']")?.dataset.disabled,
            "false",
          );
        });

        await t.test("cleared RouterProfile with setupAction stays editable for guidance", async (st) => {
          const clearedWithSetup = await mountComposer(st, staleRouterThread, {
            nextExecutionTarget: null,
            setupAction: { label: "Configure Agent", open: () => {} },
          });
          assert.equal(clearedWithSetup.container.querySelector(".chat-recovery"), null);
          assert.equal(
            clearedWithSetup.container.querySelector<HTMLElement>("[data-testid='composer-stub']")?.dataset.disabled,
            "false",
          );
        });
      });

      it("moves a Task whose files are on the Mac there and says so", async (t) => {
        connectMac(t);
        const moves: unknown[] = [];
        const settings = { store: proxy({}), moveExecution: async (target: unknown) => { moves.push(target); return { ok: true }; } };
        const { container } = await mountComposer(t, thread({ workspaceComputerId: "mac-1" }), { settings: settings as never });
        button(container, "common.chat.recovery.local").click();
        await flushReact();
        assert.deepEqual(moves, [{ agentComputerId: "mac-1", workspaceComputerId: "mac-1", agentKey: "codex" }]);
        assert.deepEqual(toastSuccesses, ["common.chat.recovery.localSwitched"]);
      });
    });

    it("only warns about a limit on running computers", async (t) => {
      credits.store.machineMinutes = { ...spent, exhausted: false, leftMinutes: 90 };
      t.after(() => { credits.store.machineMinutes = null; });
      const { container } = await mountComposer(t, { planRefusal: "limit" });
      assert.equal(banner(container)?.dataset.tone, "warning");
      assert.equal(says(container), "common.chat.failures.planLimit");
    });
  });

  it("asks for help in a browser tab until its Agent goes on without it", async (t) => {
    const { __testComposerBrowser: browser, __testComposerAccount: account } = globalThis as unknown as {
      __testComposerBrowser: { store: { tabs: unknown[] }; handBack?: (tabId: string) => Promise<string> };
      __testComposerAccount: { store: { threadsById: Record<string, unknown> } };
    };
    t.after(() => {
      browser.store.tabs = [];
      delete browser.handBack;
      account.store.threadsById = {};
    });
    const handedOver = (tabId: string, threadId: string) => ({
      tabId, threadId, cloudContextId: "ctx", ownerKind: "human", handoffReason: `Sign in ${tabId}`,
      url: "https://example.com/", humanControlSince: "2026-12-28T08:00:00Z",
    });
    const { container } = await mountComposer(t);
    const notices = () => [...container.querySelectorAll<HTMLElement>("[data-slot='browser-handoff-notice']")];
    browser.store.tabs = [handedOver("mine", "t-composer-1"), handedOver("other", "t-composer-2")];
    await flushReact();
    assert.equal(notices().length, 1);
    assert.match(notices()[0]!.textContent ?? "", /Sign in mine/);

    const handedBack: string[] = [];
    browser.handBack = async (tabId) => { handedBack.push(tabId); return "not_notified"; };
    notices()[0]!.querySelectorAll<HTMLButtonElement>("button")[1]!.click();
    await flushReact();
    assert.deepEqual(handedBack, ["mine"]);
    const advance = (label: string) => [...container.querySelectorAll("button")].find(item => item.textContent === label)!.click();
    advance("1/2");
    await flushReact();
    assert.match(container.textContent ?? "", /browserHandoff\.agentNotNotified/);
    advance("2/2");
    await flushReact();

    account.store.threadsById = { "t-composer-1": { progress: { runStartedAt: "2026-12-28T07:00:00Z" } } };
    await flushReact();
    assert.equal(notices().length, 1);
    account.store.threadsById = { "t-composer-1": { progress: { runStartedAt: "2026-12-28T08:01:00Z" } } };
    await flushReact();
    assert.equal(notices().length, 0);
  });

  it("shows the computer-deleted warning banner and re-toasts repeated commandError after clear", async (t) => {
    const { store, container } = await mountComposer(t);
    store.thread.readOnlyReason = "computer_deleted";
    await flushReact();

    const banner = container.querySelector<HTMLElement>(".chat-recovery");
    assert.ok(banner);
    assert.equal(banner.dataset.tone, "warning");
    assert.equal(banner.querySelector(".chat-recovery__text")?.textContent, "common.requestErrors.computerDeleted");

    store.commandError = "common.requestErrors.computerDeleted";
    await flushReact();
    store.commandError = "";
    await flushReact();
    store.commandError = "common.requestErrors.computerDeleted";
    await flushReact();
    assert.deepEqual(toastErrors, [
      "common.requestErrors.computerDeleted",
      "common.requestErrors.computerDeleted",
    ]);

    // Repeating the same error string with an incremented commandErrorRevision still re-toasts.
    store.commandError = "agent.errors.combinedAttachmentSizeExceeded";
    store.commandErrorRevision = 1;
    await flushReact();
    store.commandErrorRevision = 2;
    await flushReact();
    assert.deepEqual(toastErrors.slice(-2), [
      "agent.errors.combinedAttachmentSizeExceeded",
      "agent.errors.combinedAttachmentSizeExceeded",
    ]);
  });

  it("disables input with the computer-deleted copy once a synced directory lacks the Thread's agent computer", async (t) => {
    const directory = (globalThis as unknown as {
      __testComposerAccount: { computers: { store: { directory: { synced: boolean; computers: { computerId: string; kind: string }[] } } } };
    }).__testComposerAccount.computers.store.directory;
    t.after(() => {
      directory.synced = true;
      directory.computers = [{ computerId: "computer-1", kind: "cloud" }];
    });
    const { container } = await mountComposer(t);
    assert.equal(container.querySelector(".chat-recovery"), null, "a listed computer keeps the composer open");
    assert.equal(container.querySelector<HTMLElement>("[data-testid='composer-stub']")?.dataset.disabled, "false");

    directory.synced = false;
    directory.computers = [];
    await flushReact();
    assert.equal(container.querySelector(".chat-recovery"), null, "a cached directory never decides deletion");

    directory.synced = true;
    await flushReact();
    const banner = container.querySelector<HTMLElement>(".chat-recovery");
    assert.equal(banner?.dataset.tone, "warning");
    assert.equal(banner?.querySelector(".chat-recovery__text")?.textContent, "common.requestErrors.computerDeleted");
    assert.equal(container.querySelector<HTMLElement>("[data-testid='composer-stub']")?.dataset.disabled, "true");
  });

  it("preserves explicit empty placeholder on router threads without falling back to agent default while honoring placeholderOverride", async (t) => {
    await t.test("router thread keeps explicit empty placeholder", async (st) => {
      const routerEmpty = await mountComposer(
        st,
        {
          thread: {
            id: "thread-router-1",
            agentComputerId: "computer-1",
            agentKey: "codex",
            modelSourceId: "src-1",
            model: "gpt",
            readOnlyReason: "",
            origin: "router",
          },
        },
        { placeholder: "" },
      );
      assert.equal(
        routerEmpty.container.querySelector<HTMLElement>("[data-testid='composer-stub']")?.dataset.placeholder,
        "",
      );
    });

    await t.test("placeholderOverride overrides empty placeholder", async (st) => {
      const routerOverride = await mountComposer(
        st,
        {
          thread: {
            id: "thread-router-2",
            agentComputerId: "computer-1",
            agentKey: "codex",
            modelSourceId: "src-1",
            model: "gpt",
            readOnlyReason: "",
            origin: "router",
          },
        },
        { placeholder: "", placeholderOverride: "Answer this question..." },
      );
      assert.equal(
        routerOverride.container.querySelector<HTMLElement>("[data-testid='composer-stub']")?.dataset.placeholder,
        "Answer this question...",
      );
    });

    await t.test("task thread keeps rotating task placeholder", async (st) => {
      const taskThread = await mountComposer(st);
      assert.equal(
        taskThread.container.querySelector<HTMLElement>("[data-testid='composer-stub']")?.dataset.placeholder,
        "agent.composer.placeholders.task1",
      );
    });
  });

  it("allows prompt suggestions after historical answered/superseded interactions and blocks only pending interactions", () => {
    const recent = new Date().toISOString();
    const baseState = makeThreadStore({
      thread: {
        id: "thread-1",
        agentComputerId: "computer-1",
        agentKey: "codex",
        modelSourceId: "src-1",
        model: "gpt",
        readOnlyReason: "",
        origin: "task",
        status: "open",
      },
      runs: [
        { run: { id: "run-1", state: "completed", createdAt: recent, totalElapsedMs: 1000 } } as never,
        { run: { id: "run-2", state: "completed", createdAt: recent, totalElapsedMs: 1000 } } as never,
      ],
      interactions: [
        { id: "ix-1", runId: "run-1", status: "answered" } as never,
        { id: "ix-2", runId: "run-1", status: "superseded" } as never,
        { id: "ix-3", runId: "run-1", status: "interrupted" } as never,
      ],
    });
    assert.equal(latestCompletedPromptSuggestionRunId(baseState as never, true, false), "run-2");

    const pendingState = makeThreadStore({
      ...baseState,
      interactions: [
        ...baseState.interactions,
        { id: "ix-4", runId: "run-2", status: "pending" } as never,
      ],
    });
    assert.equal(latestCompletedPromptSuggestionRunId(pendingState as never, true, false), null);
  });

  it("shows the reconnect notice at once and the confirming status only after five seconds", async (t) => {
    const mounted = await mountComposer(t, {
      runs: [
        {
          run: {
            id: "run-rec-1",
            state: "running",
            recoveryState: "waiting_reconnect",
            createdAt: new Date().toISOString(),
          },
        } as never,
      ],
    });
    const waitingBanner = mounted.container.querySelector<HTMLElement>(".chat-recovery");
    assert.equal(waitingBanner?.dataset.tone, "syncing");
    assert.equal(
      waitingBanner?.querySelector(".chat-recovery__text")?.textContent,
      "agent.composer.recovery.waitingComputerReconnect",
    );
    const refreshBtn = waitingBanner?.querySelector<HTMLButtonElement>("button");
    assert.ok(refreshBtn);
    refreshBtn.click();
    await flushReact();
    assert.equal(mounted.counts.refresh, 1);

    mounted.store.runs = [
      {
        run: {
          id: "run-rec-1",
          state: "running",
          recoveryState: "confirming",
          createdAt: new Date().toISOString(),
        },
      } as never,
    ];
    await flushReact();
    const confirming = () => mounted.container.querySelector<HTMLElement>(".chat-run-confirming");
    assert.equal(mounted.container.querySelector(".chat-recovery"), null);
    assert.equal(confirming(), null);
    await new Promise((resolve) => setTimeout(resolve, 5_050));
    assert.equal(confirming()?.textContent, "agent.composer.recovery.confirmingRunStatus");
    assert.equal(confirming()?.querySelector("button"), null);

    mounted.store.runs = [
      {
        run: {
          id: "run-rec-1",
          state: "running",
          recoveryState: "waiting_reconnect",
          createdAt: new Date().toISOString(),
        },
      } as never,
    ];
    await flushReact();
    assert.equal(confirming(), null);

    // A second notice waits behind it, one page further.
    const { __testComposerAccount: account } = globalThis as unknown as {
      __testComposerAccount: { store: { realtimeReconnecting?: boolean } };
    };
    t.after(() => { account.store.realtimeReconnecting = false; });
    account.store.realtimeReconnecting = true;
    await flushReact();
    const shown = () => [...mounted.container.querySelectorAll(".chat-recovery__text")].map((el) => el.textContent);
    assert.deepEqual(shown(), ["agent.composer.recovery.waitingComputerReconnect"]);
    [...mounted.container.querySelectorAll("button")].find((item) => item.textContent === "1/2")!.click();
    await flushReact();
    assert.deepEqual(shown(), ["agent.composer.recovery.reconnecting"]);
  });

  it("renders the reconnect notice while the Agent's Mac is offline and removes it once the Mac is back", async (t) => {
    const { directory } = (globalThis as unknown as {
      __testComposerAccount: { computers: { store: { directory: { computers: Computer[] } } } };
    }).__testComposerAccount.computers.store;
    const before = directory.computers;
    t.after(() => { directory.computers = before; });
    const mac = { computerId: "computer-1", kind: "local", status: "offline", name: "Studio" };
    directory.computers = [mac] as Computer[];
    const { container } = await mountComposer(t, {
      runs: [{ run: { id: "run-1", state: "running", createdAt: new Date().toISOString() } } as never],
    });
    assert.equal(
      container.querySelector(".chat-recovery__text")?.textContent,
      "agent.composer.recovery.waitingComputerReconnect",
    );

    directory.computers = [{ ...mac, status: "ready" }] as Computer[];
    await flushReact();
    assert.equal(container.querySelector(".chat-recovery"), null);
  });

  it("says a recorded stop takes effect when the Mac is back, without offering to stop again", async (t) => {
    const { directory } = (globalThis as unknown as {
      __testComposerAccount: { computers: { store: { directory: { computers: Computer[] } } } };
    }).__testComposerAccount.computers.store;
    const before = directory.computers;
    t.after(() => { directory.computers = before; });
    const mac = { computerId: "computer-1", kind: "local", status: "offline", name: "Studio" };
    directory.computers = [mac] as Computer[];
    const { container } = await mountComposer(t, {
      stopOutcome: "unknown",
      runs: [{ run: { id: "run-1", state: "running", stopRequested: true, createdAt: new Date().toISOString() } } as never],
    });
    const notices = () => [...container.querySelectorAll(".chat-recovery__text")].map((el) => el.textContent);
    assert.deepEqual(notices(), ["agent.composer.recovery.stopWaitsForComputer"]);

    // The Mac is back and still has not confirmed the stop.
    directory.computers = [{ ...mac, status: "ready" }] as Computer[];
    await flushReact();
    assert.deepEqual(notices(), ["agent.composer.recovery.stopUnknown"]);
  });
});
