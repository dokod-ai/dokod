import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/",
  pretendToBeVisual: true,
});
const { window } = dom;
for (const key of [
  "window",
  "document",
  "navigator",
  "Node",
  "NodeFilter",
  "HTMLElement",
  "HTMLButtonElement",
  "SVGElement",
  "Element",
  "Event",
  "MouseEvent",
  "DocumentFragment",
  "DOMRect",
  "File",
] as const) {
  const value = (window as unknown as Record<string, unknown>)[key];
  if (value !== undefined) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value,
    });
  }
}
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement: h, useCallback, useRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))(
  "esbuild",
);

const host = {
  sounds: [] as string[],
  preloadCalls: 0,
  dialogOpenEvents: [] as boolean[],
  failOpeningRender: false,
  lastDialogProps: null as null | {
    open: boolean;
    description?: string;
    onOpenChange: (open: boolean) => void;
    onCreateForAgent: (agentKey: string, firstInstall: boolean) => Promise<boolean>;
  },
};
(globalThis as unknown as Record<string, unknown>).__lightTrialTestHost = host;

const fixtures: Record<string, string> = {
  "@dokod/ui-system/sound": `
    export const playUiSound = (name) => {
      globalThis.__lightTrialTestHost.sounds.push(String(name));
    };
  `,
  "../../../i18n": `
    import { zhCNCommon as common } from "../../../i18n/locales/zh-CN.common";
    import { zhCNAssistant as assistant } from "../../../i18n/locales/zh-CN.assistant";
    const dict = { common, assistant };
    const lookup = (key) => {
      let cur = dict;
      for (const part of key.split(".")) {
        if (cur == null || typeof cur !== "object") return key;
        cur = cur[part];
      }
      return typeof cur === "string" ? cur : key;
    };
    export const t = (key, params) => {
      let text = lookup(key);
      if (params && typeof params === "object") {
        for (const [k, v] of Object.entries(params)) {
          text = text.replaceAll("{{" + k + "}}", String(v));
        }
      }
      return text;
    };
    export const formatLocaleNumber = (value) => String(value);
    export const formatLocaleDateTime = (value) => String(value);
    export const useDokodI18n = () => ({ t, locale: "zh-CN" });
  `,
  "../../../shared/useVisibleSnapshot": `
    import { useSnapshot } from "valtio";
    export const usePaneVisibility = () => true;
    export const usePaneSnapshot = (store) => useSnapshot(store);
  `,
  "../../../shared/chat/markdown/ChatChoiceHighlightOverlay": `
    export const ChatChoiceHighlightOverlay = ({ activeQuote }) => (
      activeQuote ? <span data-testid="topic-quote">{activeQuote}</span> : null
    );
  `,
  "./AssistantAvatar": `
    export const AssistantProfileAvatar = ({ ariaLabel, size }) => (
      <span data-testid="trial-doko-avatar" data-size={size} aria-label={ariaLabel} />
    );
  `,
  "./AssistantEmptyConfigChip": `
    export const AssistantEmptyConfigChip = () => null;
  `,
  "./AssistantGitHubConnectHint": `
    export const AssistantGitHubConnectHint = ({ enabled }) => (
      enabled ? <div data-testid="github-connect-hint">GitHub</div> : null
    );
  `,
  "../../../shared/chat/ConversationMessages": `
    export const AgentTranscriptSkeleton = ({ label }) => (
      <div data-testid="initial-draft-progress-loading" role="status">{label}</div>
    );
  `,
  "./InitialDraftProgress": `
    export const InitialDraftProgress = (props) => (
      <div data-testid="real-initial-draft-progress">{props.draft.text}</div>
    );
  `,
  "./RouterDraftConversation": `
    export const RouterDraftConversation = () => null;
  `,
  "./AssistantDraftComposer": `
    export const AssistantDraftComposer = () => null;
  `,
  "../../computers/presentation": `
    export const preloadInstallAgentDialog = () => {
      globalThis.__lightTrialTestHost.preloadCalls += 1;
    };
    export const InstallAgentDialogGate = (props) => {
      globalThis.__lightTrialTestHost.lastDialogProps = props;
      globalThis.__lightTrialTestHost.dialogOpenEvents.push(Boolean(props.open));
      if (!props.open) return null;
      return (
        <div role="dialog" data-testid="install-agent-dialog" data-description={props.description || ""}>
          {props.description ? <p data-testid="install-dialog-description">{props.description}</p> : null}
          <button
            type="button"
            data-testid="mock-install-confirm"
            onClick={() => void props.onCreateForAgent("codex", true)}
          >
            Install Codex
          </button>
          <button
            type="button"
            data-testid="mock-install-close"
            onClick={() => props.onOpenChange(false)}
          >
            Close
          </button>
        </div>
      );
    };
  `,
};

// Build main bundle with real AssistantEmptyOpening, AssistantLightTrialView,
// AssistantLazySlots (AssistantEmptyOpeningSlot, useAssistantLightTrial),
// and AssistantAgentInstall.
const result = await esbuild.build({
  stdin: {
    contents: `
      export {
        canStartLightTrial,
        classifyLightTrialIntent,
        formatLightTrialTopicSnippet,
        appendLightTrialTurn,
        buildHandedOffLightTrialTurns,
        matchesLightTrialDraftBinding,
        resolveChatSetupRequest,
        resolveLightTrialContinuation,
        lightTrialContinuationToDialogOptions,
      } from "../domain/lightTrialConversation";
      export { AssistantEmptyOpening } from "./AssistantEmptyOpening";
      export {
        AssistantLightTrialView,
        LIGHT_TRIAL_THINKING_DELAY_MS,
        LIGHT_TRIAL_STREAM_TICK_MS,
      } from "./AssistantLightTrialView";
      export {
        AssistantEmptyOpeningSlot,
        InitialDraftProgressSlot,
        useAssistantLightTrial,
      } from "./AssistantLazySlots";
      export {
        useAssistantAgentInstall,
        AssistantAgentInstallHint,
      } from "./AssistantAgentInstall";
      export { preloadableLazy } from "../../../shared/preloadableLazy";
      export { SurfaceErrorBoundary, FallbackErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
      export { t as zhCNTranslate } from "../../../i18n";
      export { lightTrialTopicChoices } from "./lightTrialTopics";
    `,
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  external: ["react", "react-dom", "valtio", "valtio/vanilla"],
  banner: {
    js: 'import { createRequire as __dokodTestRequire } from "node:module"; const require = __dokodTestRequire(import.meta.url);',
  },
  loader: { ".css": "empty", ".gif": "empty", ".svg": "empty" },
  plugins: [
    {
      name: "fixtures",
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path, importer }) => {
          if (
            path === "./AssistantEmptyOpening" &&
            importer.endsWith("AssistantLazySlots.tsx")
          ) {
            return { path: "faultable-empty-opening", namespace: "faultable" };
          }
          return Object.hasOwn(fixtures, path)
            ? { path, namespace: "fixture" }
            : null;
        });
        build.onLoad({ filter: /.*/, namespace: "faultable" }, () => ({
          contents: `
            import { AssistantEmptyOpening as RealAssistantEmptyOpening } from "./AssistantEmptyOpening";
            export function AssistantEmptyOpening(props) {
              if (globalThis.__lightTrialTestHost.failOpeningRender) {
                throw new Error("ChunkLoadError: opening render failed");
              }
              return <RealAssistantEmptyOpening {...props} />;
            }
          `,
          loader: "jsx",
          resolveDir: fileURLToPath(new URL(".", import.meta.url)),
        }));
        build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
          contents: fixtures[path],
          loader: "jsx",
          resolveDir: fileURLToPath(new URL(".", import.meta.url)),
        }));
      },
    },
  ],
});

const entry = new URL("./test-light-trial.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve: (id, ctx, next) =>
    id === entry ? { url: entry, shortCircuit: true } : next(id, ctx),
  load: (url, ctx, next) =>
    url === entry
      ? { format: "module", source: result.outputFiles[0].text, shortCircuit: true }
      : next(url, ctx),
});
const {
  canStartLightTrial,
  classifyLightTrialIntent,
  formatLightTrialTopicSnippet,
  appendLightTrialTurn,
  buildHandedOffLightTrialTurns,
  resolveChatSetupRequest,
  resolveLightTrialContinuation,
  AssistantEmptyOpening,
  AssistantLightTrialView,
  LIGHT_TRIAL_THINKING_DELAY_MS,
  LIGHT_TRIAL_STREAM_TICK_MS,
  AssistantEmptyOpeningSlot,
  InitialDraftProgressSlot,
  useAssistantLightTrial,
  useAssistantAgentInstall,
  AssistantAgentInstallHint,
  preloadableLazy,
  SurfaceErrorBoundary,
  zhCNTranslate,
  lightTrialTopicChoices,
} = await import(entry);
hooks.deregister();

async function mount(node: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(node);
  });
  return {
    container,
    rerender: async (next: React.ReactElement) => {
      await act(async () => {
        root.render(next);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function createCompositionEnv(options?: {
  createResults?: boolean[];
}) {
  const agent = proxy({
    management: {
      state: "not_installed" as "not_installed" | "installed",
      account: "signed_out" as "unknown" | "signed_in" | "signed_out",
    },
    availability: { status: "unavailable" as "available" | "unavailable" },
    sourceSummary: [] as Array<{ kind: "api" | "official" }>,
    operation: { phase: "idle" as "idle" | "submitting", kind: "install" as const },
    action: null,
  });
  const focusCalls: Array<{
    ref: { computerId: string; agentKey: string };
    opts?: { tab?: string };
  }> = [];
  const navigateCalls: string[] = [];
  const selectComputerCalls: string[] = [];

  const management = {
    store: proxy({
      directory: {
        phase: "ready" as "ready" | "loading" | "error",
        catalog: [{ agentKey: "codex" }],
      },
      agentsByComputer: {} as Record<string, Record<string, typeof agent>>,
    }),
    start: async () => {},
    focus: (ref: { computerId: string; agentKey: string }, opts?: { tab?: string }) => {
      focusCalls.push({ ref, opts });
    },
  };
  const computerDirectory = {
    store: proxy({
      directory: { phase: "ready", synced: true, computers: [] as Array<{ computerId: string; kind: string; name: string }> },
      activity: { creating: false, createError: "", deletingId: "" },
    }),
  };
  const workbench = {
    management,
    computers: computerDirectory,
    store: proxy({}),
    navigate: (surface: string) => {
      navigateCalls.push(surface);
    },
  };
  const tabs = {
    store: proxy({ activeTabId: "" }),
    activeTabRevision: 1,
  };

  const fileMap = new Map<string, File>();
  const draftState = {
    revision: 1,
    store: proxy({
      text: "",
      attachments: [] as Array<{ id: string; name: string }>,
    }),
    get draftRevision() {
      return this.revision;
    },
    setText(text: string) {
      this.store.text = text;
      this.revision += 1;
    },
    setAttachments(items: Array<{ id: string; name: string; file: File }>) {
      fileMap.clear();
      for (const item of items) {
        fileMap.set(item.id, item.file);
      }
      this.store.attachments = items.map(({ id, name }) => ({ id, name }));
      this.revision += 1;
    },
    localAttachmentFile(id: string) {
      return fileMap.get(id);
    },
  };

  const capturedCalls: Array<{
    routerId?: string;
    starterText?: string;
    draftText?: string;
    attachmentIds: string[];
    cancelled: boolean;
  }> = [];
  const createdWithContinuations: Array<{
    hasLiveContinuation: boolean;
    starterText?: string;
  }> = [];
  const createQueue = [...(options?.createResults ?? [])];

  const service = {
    account: { id: "acct-new" },
    store: proxy({ firstInstallSendPending: false }),
    draft: draftState,
    changeText(text: string) {
      draftState.setText(text);
    },
    captureFirstInstallDraft(
      _beforeSubmit: () => Promise<void>,
      routerId?: string,
      opts?: { starterText?: string },
    ) {
      const record = {
        routerId,
        starterText: opts?.starterText,
        draftText: opts?.starterText ? undefined : draftState.store.text,
        attachmentIds: opts?.starterText
          ? []
          : draftState.store.attachments.map((a) => a.id),
        cancelled: false,
      };
      capturedCalls.push(record);
      const controller = new AbortController();
      service.store.firstInstallSendPending = true;
      return {
        signal: controller.signal,
        sendWithoutLogin: routerId !== undefined,
        starterText: opts?.starterText,
        ready: async () => {},
        cancel: () => {
          record.cancelled = true;
          service.store.firstInstallSendPending = false;
          controller.abort();
        },
      };
    },
    cancelFirstInstallDraft() {
      service.store.firstInstallSendPending = false;
    },
  };

  const computersService = {
    store: proxy({
      createError: "",
      pendingComputer: null,
      firstInstallInstalling: false,
      firstInstallError: "",
      firstInstallLogin: null as null | { computerId: string; agentKey: string },
    }),
    select(computerId: string) {
      selectComputerCalls.push(computerId);
    },
    prepareCreate() {
      this.store.createError = "";
      this.store.firstInstallError = "";
    },
    installAgent() {
      return true;
    },
    async createComputerWithAgents(
      _agentKeys: readonly string[],
      _name: string,
      opts?: {
        continuation?: {
          signal: AbortSignal;
          starterText?: string;
          cancel?: () => void;
        } | null;
      },
    ) {
      const live = Boolean(opts?.continuation && !opts.continuation.signal.aborted);
      createdWithContinuations.push({
        hasLiveContinuation: live,
        starterText: opts?.continuation?.starterText,
      });
      const ok = createQueue.length > 0 ? createQueue.shift()! : true;
      if (!ok) {
        opts?.continuation?.cancel?.();
        this.store.createError = "Create computer failed";
        return false;
      }
      this.store.firstInstallInstalling = true;
      return true;
    },
  };

  return {
    agent,
    management,
    workbench,
    tabs,
    draftState,
    service,
    computersService,
    capturedCalls,
    createdWithContinuations,
    focusCalls,
    navigateCalls,
    selectComputerCalls,
  };
}

describe("0-computer light trial conversation, continuation safety, and slot resilience", () => {
  after(() => {
    dom.window.close();
  });

  it("M2: classifies manual capability questions & greetings across all 12 locales as chat, and never resurrects old tasks after a chat turn", async () => {
    // Explicit Simplified & Traditional Chinese capability questions & greetings
    const chatInputs = [
      "随便聊聊，你能帮我做什么",
      "隨便聊聊，你能幫我做什麼",
      "你能帮我做什么",
      "你能幫我做什麼",
      "你可以帮我做什么？",
      "你好，doko",
      "你好 doko",
      "你好呀！",
      "谢谢",
      "謝謝",
      "谢谢 doko",
      "thanks",
      "好的",
      "Hi, what can you do?",
    ];
    for (const text of chatInputs) {
      assert.deepEqual(
        classifyLightTrialIntent({ text }),
        { intentKind: "chat", replyVariant: "custom-chat" },
        `Expected manual input "${text}" to classify as casual chat`,
      );
    }

    // All 12 locales' casualChat starter strings must classify as chat even when typed manually
    const localesDir = fileURLToPath(new URL("../../../i18n/locales", import.meta.url));
    const localeNames = readdirSync(localesDir)
      .filter((name) => name.endsWith(".assistant.ts"))
      .sort();
    assert.equal(localeNames.length, 12);
    for (const file of localeNames) {
      const mod = await import(pathToFileURL(`${localesDir}/${file}`).href);
      const dict = Object.values(mod)[0] as {
        opening: { starters: { casualChat: string } };
      };
      assert.deepEqual(
        classifyLightTrialIntent({ text: dict.opening.starters.casualChat }),
        { intentKind: "chat", replyVariant: "custom-chat" },
        `Manual typing of ${file} casualChat starter "${dict.opening.starters.casualChat}" must classify as chat`,
      );
    }

    // Real task cues remain substantive tasks
    for (const text of [
      "你好，帮我修一下 acme/repo 的登录 bug",
      "帮我做个部署脚本",
      "幫我查一下這個 PR",
      "你好，顺便帮我分析这份代码",
    ]) {
      assert.deepEqual(
        classifyLightTrialIntent({ text }),
        { intentKind: "task", replyVariant: "custom-task" },
        `Expected "${text}" to classify as task`,
      );
    }
    assert.deepEqual(
      classifyLightTrialIntent({ text: "你好", hasAttachments: true }),
      { intentKind: "task", replyVariant: "custom-task" },
    );

    // Multi-turn: Task A followed by pure casual chat must NOT implicitly resurrect Task A
    const turnA = appendLightTrialTurn(null, {
      id: "t1",
      accountId: "acct-1",
      scopeKey: "initial",
      routerId: "",
      userText: "帮我连上 GitHub 看个仓库",
      source: "starter",
      starterId: "github-repo",
    });
    assert.deepEqual(resolveLightTrialContinuation(turnA), {
      mode: "text",
      routerId: "",
      text: "帮我连上 GitHub 看个仓库",
    });

    const turnBChat = appendLightTrialTurn(turnA, {
      id: "t2",
      accountId: "acct-1",
      scopeKey: "initial",
      routerId: "",
      userText: "你好，doko",
      source: "manual",
    });
    assert.deepEqual(
      resolveLightTrialContinuation(turnBChat),
      { mode: "none" },
      "Sending a casual chat turn after Task A must not revive Task A",
    );

    const longText =
      "帮我分析一下过去三个月所有仓库的测试失败趋势并整理一份详细的排查清单与优先级建议";
    const snippet = formatLightTrialTopicSnippet(longText);
    assert.ok(snippet.endsWith("…"));
    assert.ok(Array.from(snippet).length <= 37);
  });

  it("the conversation's setup asks which computer to use, starts only on an Agent click, and keeps every request", async () => {
    const turn = (current: ReturnType<typeof appendLightTrialTurn> | null, id: string, userText: string) => appendLightTrialTurn(current, {
      id, accountId: "acct-1", scopeKey: "initial", routerId: "", userText, source: "manual", offerSetup: true,
    });
    const asked = turn(null, "t1", "帮我做个部署脚本");
    const settled = { ...asked, turns: asked.turns.map((item) => ({ ...item, settled: true })) };
    const calls: string[] = [];
    const setup = (overrides: Record<string, unknown>) => ({
      setup: null, declined: false, agents: [{ agentKey: "codex", label: "Codex" }], agentLabel: "Codex", account: null,
      macs: [], localMac: null, cloudAllowed: true, offersMac: true, freePlan: { days: 7, minutes: 100, idleDeletionDays: 3 },
      start: (agentKey: string, macId?: string) => calls.push(`start:${agentKey}:${macId ?? ""}`),
      choose: (place: string | null) => calls.push(`choose:${place}`),
      decline: (value: boolean) => calls.push(`decline:${value}`),
      openLogin: () => calls.push("login"),
      readComputers: () => calls.push("read"),
      ...overrides,
    });
    const state = (overrides: Record<string, unknown>) => ({
      place: "cloud", phase: "choosing", computerId: "", agentKey: "", request: "帮我做个部署脚本",
      requestReturned: false, failedStep: "", error: "", ...overrides,
    });
    const show = async (chatSetup: unknown) => {
      const view = await mount(h(AssistantLightTrialView, { trial: settled, readiness: "needs_install", chatSetup } as never));
      const find = (id: string) => view.container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      return { ...view, find, click: async (id: string) => { await act(async () => { find(id)!.click(); }); } };
    };

    let view = await show(setup({}));
    assert.ok(view.find("chat-setup-place-cloud"));
    assert.ok(view.find("chat-setup-place-mac"));
    assert.equal(view.find("assistant-light-trial-hint"), null);
    await view.click("chat-setup-place-cloud");
    await view.click("chat-setup-decline");
    assert.deepEqual(calls.splice(0), ["choose:cloud", "decline:true"]);
    await view.unmount();

    view = await show(setup({ cloudAllowed: false, setup: state({ place: undefined }) }));
    assert.equal((view.find("chat-setup-place-cloud") as HTMLButtonElement).disabled, true);
    assert.equal(view.find("chat-setup-places")?.querySelectorAll("button").length, 2, "nothing leads to a plan or a trial");
    await view.click("chat-setup-place-mac");
    assert.deepEqual(calls.splice(0), ["choose:mac"]);
    await view.unmount();

    view = await show(setup({ setup: state({}) }));
    await view.click("chat-setup-agent-codex");
    assert.deepEqual(calls.splice(0), ["start:codex:"]);
    assert.equal(view.find("chat-setup-free-plan"), null);
    await view.unmount();

    view = await show(setup({ setup: state({ place: "mac" }) }));
    assert.equal(view.find("chat-setup-download")?.getAttribute("href"), "https://dokod.ai/download/mac");
    assert.ok(view.find("chat-setup-open-app"));
    assert.equal(view.find("chat-setup-agent-codex"), null, "No Agent to install before the Mac is connected");
    window.dispatchEvent(new window.Event("focus"));
    assert.deepEqual(calls.splice(0), ["read"], "Coming back to the page reads whether the Mac was connected");
    await view.unmount();

    view = await show(setup({ setup: state({ place: "mac" }), macs: [{ computerId: "mac-1", kind: "local", status: "ready" }] }));
    assert.equal(view.find("chat-setup-download"), null);
    await view.click("chat-setup-agent-codex");
    assert.deepEqual(calls.splice(0), ["start:codex:mac-1"]);
    await view.unmount();

    const account = { isLocal: false, store: proxy({ loginMethods: [{ id: "oauth", kind: "oauth" }] }) };
    view = await show(setup({ account, setup: state({ phase: "sign_in", computerId: "c", agentKey: "codex" }) }));
    assert.ok(view.find("chat-setup-free-plan"));
    await view.click("chat-setup-login");
    assert.deepEqual(calls.splice(0), ["login"]);
    await view.unmount();

    view = await show(setup({ account, setup: state({ place: "mac", phase: "sign_in", computerId: "m", agentKey: "codex" }) }));
    assert.equal(view.find("chat-setup-free-plan"), null, "The free plan limits Cloud Computers only");
    await view.unmount();

    view = await show(setup({ setup: state({ phase: "failed", failedStep: "create", error: "no capacity", agentKey: "codex" }) }));
    assert.match(view.container.querySelector('[role="alert"]')?.textContent ?? "", /no capacity/);
    await view.click("chat-setup-retry");
    assert.deepEqual(calls.splice(0), ["start:codex:"]);
    await view.unmount();

    const more = turn(turn(asked, "t2", "顺便写个 README"), "t3", "你好，doko");
    assert.deepEqual(resolveChatSetupRequest(more, null), {
      text: "帮我做个部署脚本\n顺便写个 README",
      options: { routerId: "", starterText: "帮我做个部署脚本\n顺便写个 README" },
    });
    assert.deepEqual(resolveChatSetupRequest(turn(null, "t4", "你好"), null), { text: "", options: { skipContinuation: true } });
    // Sending with a file moved the earlier request into the composer; sending that as text later repeats nothing.
    const binding = { routerId: "", revision: 1, text: "帮我做个部署脚本\n再看看文件", attachmentIds: ["f1"] };
    const withFile = appendLightTrialTurn(asked, {
      id: "t5", accountId: "acct-1", scopeKey: "initial", routerId: "", userText: "再看看文件", source: "manual",
      attachmentNames: ["a.txt"], draftBinding: binding as never,
    });
    assert.equal(resolveChatSetupRequest(withFile, binding as never).text, binding.text);
    assert.equal(resolveChatSetupRequest(turn(withFile, "t6", binding.text), null).text, binding.text);
  });

  it("S1: restricts light trial strictly to brand-new users in ready main conversations", () => {
    assert.equal(
      canStartLightTrial({
        isMainConversation: true,
        hasAgentState: true,
        hasStartedConversation: false,
        historyKnown: true,
        historicalTaskCount: 0,
      }),
      true,
    );
    // Side conversations are excluded
    assert.equal(
      canStartLightTrial({
        isMainConversation: false,
        hasAgentState: true,
        hasStartedConversation: false,
        historyKnown: true,
        historicalTaskCount: 0,
      }),
      false,
    );
    // Unready existing Router thread is excluded
    assert.equal(
      canStartLightTrial({
        isMainConversation: true,
        hasAgentState: true,
        hasStartedConversation: false,
        historyKnown: true,
        historicalTaskCount: 0,
        threadPhase: "loading",
      }),
      false,
    );
    // Ready existing empty main Router thread for brand-new user is allowed
    assert.equal(
      canStartLightTrial({
        isMainConversation: true,
        hasAgentState: true,
        hasStartedConversation: false,
        historyKnown: true,
        historicalTaskCount: 0,
        threadPhase: "ready",
      }),
      true,
    );
    // Returning user or unconfirmed history is excluded
    assert.equal(
      canStartLightTrial({
        isMainConversation: true,
        hasAgentState: true,
        hasStartedConversation: false,
        historyKnown: false,
        historicalTaskCount: 0,
      }),
      false,
    );
    assert.equal(
      canStartLightTrial({
        isMainConversation: true,
        hasAgentState: true,
        hasStartedConversation: false,
        historyKnown: true,
        historicalTaskCount: 1,
      }),
      false,
    );
    assert.equal(
      canStartLightTrial({
        isMainConversation: true,
        hasAgentState: true,
        hasStartedConversation: false,
        historyKnown: true,
        historicalTaskCount: 0,
        hasRetainedSetupState: true,
      }),
      false,
    );
  });

  it("M1 + M3 + M4 + S3 + N2: real composition enforces attachment draft binding, fallback continuation parity, create/install retry semantics, and installed-vs-ready distinction", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const settleLightTrialReply = async () => {
      await act(async () => {
        t.mock.timers.tick(LIGHT_TRIAL_THINKING_DELAY_MS);
      });
      await act(async () => {
        t.mock.timers.tick(LIGHT_TRIAL_STREAM_TICK_MS * 60);
      });
    };
    host.failOpeningRender = false;
    host.sounds.length = 0;
    const env = createCompositionEnv({
      createResults: [false, true], // First create fails inside dialog, second succeeds
    });
    const realSends: string[] = [];

    function RealCompositionHarness() {
      const resolveCurrentDraft = useCallback(
        (routerId: string) => {
          if (routerId !== "") return null;
          return {
            routerId: "",
            revision: env.service.draft.draftRevision,
            text: env.service.draft.store.text,
            attachmentIds: env.service.draft.store.attachments.map((a) => a.id),
            attachmentFiles: env.service.draft.store.attachments.map((a) =>
              env.service.draft.localAttachmentFile(a.id),
            ),
          };
        },
        [],
      );
      const resolveOpenOptionsRef = useRef<
        () => ReturnType<typeof trialController.resolveOpenOptions>
      >(() => null);
      const { install, dialog } = useAssistantAgentInstall(
        env.service as never,
        env.workbench as never,
        env.computersService as never,
        { ready: async () => {} } as never,
        env.tabs as never,
        {
          resolveCurrentDraft,
          resolveLightTrialOpenOptions: () => resolveOpenOptionsRef.current(),
        },
      );
      const trialController = useAssistantLightTrial({
        accountId: env.service.account.id,
        scopeKey: "initial",
        suspended: false,
        resolveCurrentDraft,
        onTurnRecorded: install.invalidateRetryOptions,
      });
      resolveOpenOptionsRef.current = trialController.resolveOpenOptions;

      const handleConfigureLightTrial = useCallback(
        () => trialController.configureFromTrial(install),
        [install, trialController],
      );

      const triggerStarter = (
        prompt: string,
        starterId: "casual-chat" | "github-repo" | "daily-briefing",
      ) => {
        if (install.installation === "installed") {
          trialController.clear();
          realSends.push(prompt);
          return true;
        }
        install.interceptSend(true, "", () => realSends.push(prompt), {
          starterText: prompt,
          onEmptyAgentLightTrial: () => {
            trialController.recordTurn({
              scopeKey: "initial",
              routerId: "",
              userText: prompt,
              source: "starter",
              starterId,
            });
          },
        });
        return true;
      };

      const triggerManualSend = () => {
        const rawText = env.service.draft.store.text;
        const sentText = rawText.trim();
        const attachmentNames = env.service.draft.store.attachments.map((a) => a.name);
        const hasAttachments = attachmentNames.length > 0;
        const revision = env.service.draft.draftRevision;
        const draftBinding = hasAttachments
          ? {
              routerId: "",
              revision,
              text: rawText,
              attachmentIds: env.service.draft.store.attachments.map((a) => a.id),
              attachmentFiles: env.service.draft.store.attachments.map((a) =>
                env.service.draft.localAttachmentFile(a.id),
              ),
            }
          : undefined;
        install.interceptSend(Boolean(sentText || hasAttachments), "", () => realSends.push(sentText), {
          onEmptyAgentLightTrial: () => {
            if (!hasAttachments && env.service.draft.draftRevision === revision) {
              env.service.changeText("");
            }
            trialController.recordTurn({
              scopeKey: "initial",
              routerId: "",
              userText: sentText,
              attachmentNames,
              source: "manual",
              draftBinding,
            });
          },
        });
      };

      return h(
        "div",
        null,
        h(
          "button",
          {
            type: "button",
            "data-testid": "manual-send",
            onClick: triggerManualSend,
          },
          "Manual Send",
        ),
        h(
          "button",
          {
            type: "button",
            "data-testid": "send-task-b",
            onClick: () =>
              triggerStarter(
                zhCNTranslate("assistant.opening.starters.dailyBriefing"),
                "daily-briefing",
              ),
          },
          "Task B",
        ),
        h(
          "button",
          {
            type: "button",
            "data-testid": "send-chat-turn",
            onClick: () => {
              env.draftState.setText("你好，doko");
              env.draftState.setAttachments([]);
              triggerManualSend();
            },
          },
          "Chat Turn",
        ),
        h(AssistantEmptyOpeningSlot, {
          resetKey: `initial:${env.service.account.id}:${host.failOpeningRender ? "fail" : "ok"}`,
          lightTrial: trialController.activeTrial,
          agentInstall: install,
          onConfigureLightTrial: handleConfigureLightTrial,
          onSelectStarter: triggerStarter,
        }),
        h(AssistantAgentInstallHint, {
          install,
          ready: true,
          suppressIdleGuide:
            Boolean(trialController.activeTrial) || !install.installGuideRevealed,
        }),
        dialog,
      );
    }

    const view = await mount(h(RealCompositionHarness));
    try {
      // Before sending in the composer, the idle install-agent banner is hidden for new users.
      assert.equal(view.container.querySelector(".chat-recovery"), null);

      // --- M1: Attachment draft binding invalidates on text or attachment edits ---
      const fileA = new File(["alpha"], "report-a.pdf", { type: "application/pdf" });
      const fileB = new File(["beta"], "report-b.pdf", { type: "application/pdf" });
      env.draftState.setText("帮我分析报告 A");
      env.draftState.setAttachments([{ id: "att-a", name: "report-a.pdf", file: fileA }]);

      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-testid="manual-send"]')!.click();
      });
      assert.ok(view.container.querySelector('[data-testid="assistant-light-trial"]'));
      assert.ok(
        view.container.querySelector('[data-testid="assistant-light-trial-thinking"]'),
        "Expected simulated thinking indicator immediately after sending",
      );
      await settleLightTrialReply();
      assert.equal(view.container.querySelector('[data-testid="trial-doko-avatar"]'), null);
      // During light trial, the in-stream hint is the single CTA — no duplicate bottom banner.
      assert.equal(view.container.querySelector(".chat-recovery"), null);
      assert.equal(document.querySelector('[data-testid="install-agent-dialog"]'), null);

      // 1a. Unchanged draft -> Configure captures the exact bound draft + dialog shows N2 setupDialogNote
      await act(async () => {
        view.container
          .querySelector<HTMLButtonElement>('[data-testid="assistant-light-trial-configure"]')!
          .click();
      });
      assert.equal(env.capturedCalls.length, 1);
      assert.equal(env.capturedCalls[0]!.draftText, "帮我分析报告 A");
      assert.deepEqual(env.capturedCalls[0]!.attachmentIds, ["att-a"]);
      assert.equal(
        document.querySelector('[data-testid="install-dialog-description"]')?.textContent,
        zhCNTranslate("assistant.opening.trial.setupDialogNote"),
      );
      // Close dialog (explicit cancel) -> cancels continuation, leaves draft intact
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="mock-install-close"]')!.click();
      });
      assert.equal(env.capturedCalls[0]!.cancelled, true);

      // 1b. User edits composer text -> original draft binding MUST be invalidated (never send new draft!)
      env.draftState.setText("改写的新草稿，尚未提交");
      await act(async () => {
        view.container
          .querySelector<HTMLButtonElement>('[data-testid="assistant-light-trial-configure"]')!
          .click();
      });
      assert.equal(
        env.capturedCalls.length,
        1,
        "Edited composer text must invalidate bound attachment continuation",
      );
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="mock-install-close"]')!.click();
      });

      // 1c. Re-send with attachment A, then swap attachment to B -> MUST also invalidate!
      env.draftState.setText("帮我分析报告 A");
      env.draftState.setAttachments([{ id: "att-a", name: "report-a.pdf", file: fileA }]);
      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-testid="manual-send"]')!.click();
      });
      await settleLightTrialReply();
      env.draftState.setAttachments([{ id: "att-b", name: "report-b.pdf", file: fileB }]);
      await act(async () => {
        view.container
          .querySelector<HTMLButtonElement>('[data-testid="assistant-light-trial-configure"]')!
          .click();
      });
      assert.equal(
        env.capturedCalls.length,
        1,
        "Swapping attachment must invalidate bound attachment continuation",
      );
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="mock-install-close"]')!.click();
      });

      // --- M3: Real AssistantEmptyOpeningSlot fallback preserves exact continuation semantics ---
      const origConsoleError = console.error;
      console.error = () => {};
      try {
        // Send casual chat turn, then break opening render -> fallback must NOT capture composer draft
        await act(async () => {
          view.container
            .querySelector<HTMLButtonElement>('[data-testid="send-chat-turn"]')!
            .click();
        });
        env.draftState.setText("unrelated draft while fallback active");
        host.failOpeningRender = true;
        await view.rerender(h(RealCompositionHarness));
        const fallbackBtn = view.container.querySelector<HTMLButtonElement>(
          '[data-testid="assistant-light-trial-fallback-action"]',
        )!;
        assert.ok(fallbackBtn, "Fallback button should render when opening throws");
        await act(async () => {
          fallbackBtn.click();
        });
        assert.equal(
          env.capturedCalls.length,
          1,
          "Fallback configure after casual chat must NOT capture composer draft",
        );
        await act(async () => {
          document.querySelector<HTMLButtonElement>('[data-testid="mock-install-close"]')!.click();
        });

        // Send substantive Task B while still in fallback -> fallback MUST capture Task B starterText!
        await act(async () => {
          view.container
            .querySelector<HTMLButtonElement>('[data-testid="send-task-b"]')!
            .click();
        });
        await act(async () => {
          view.container
            .querySelector<HTMLButtonElement>('[data-testid="assistant-light-trial-fallback-action"]')!
            .click();
        });
        assert.equal(env.capturedCalls.length, 2);
        assert.equal(
          env.capturedCalls[1]!.starterText,
          zhCNTranslate("assistant.opening.starters.dailyBriefing"),
        );
        await act(async () => {
          document.querySelector<HTMLButtonElement>('[data-testid="mock-install-close"]')!.click();
        });

        // Recover opening render via resetKey change
        host.failOpeningRender = false;
        await view.rerender(h(RealCompositionHarness));
      } finally {
        console.error = origConsoleError;
      }

      // --- M4: In-dialog create failure re-binds continuation; install failure + new input updates Retry target ---
      // Start with Task A (githubRepo)
      env.draftState.setText("帮我连上 GitHub 看个仓库");
      env.draftState.setAttachments([]);
      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-testid="manual-send"]')!.click();
      });
      await settleLightTrialReply();
      await act(async () => {
        view.container
          .querySelector<HTMLButtonElement>('[data-testid="assistant-light-trial-configure"]')!
          .click();
      });
      const captureIndexBeforeCreate = env.capturedCalls.length - 1;
      assert.equal(env.capturedCalls[captureIndexBeforeCreate]!.starterText, "帮我连上 GitHub 看个仓库");

      // First click Install inside open dialog -> createComputerWithAgents returns false (fails),
      // dialog stays open AND re-captures a fresh continuation automatically!
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="mock-install-confirm"]')!.click();
      });
      assert.equal(env.createdWithContinuations[0]!.hasLiveContinuation, true);
      assert.equal(env.createdWithContinuations[0]!.starterText, "帮我连上 GitHub 看个仓库");
      assert.ok(
        document.querySelector('[data-testid="install-agent-dialog"]'),
        "Dialog stays open after create failure",
      );
      assert.equal(
        env.capturedCalls.length,
        captureIndexBeforeCreate + 2,
        "Create failure inside open dialog must re-bind a fresh continuation for retry",
      );

      // Second click Install inside the SAME open dialog -> receives fresh, live continuation!
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="mock-install-confirm"]')!.click();
      });
      assert.equal(env.createdWithContinuations[1]!.hasLiveContinuation, true);
      assert.equal(env.createdWithContinuations[1]!.starterText, "帮我连上 GitHub 看个仓库");

      // Close dialog as InstallAgentDialog does on create success, then simulate async install failure
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="mock-install-close"]')!.click();
      });
      await act(async () => {
        env.computersService.store.firstInstallInstalling = false;
        env.computersService.store.firstInstallError = "Agent 安装失败";
      });

      // User now sends Task B in light trial -> Retry MUST bind Task B, NOT stale Task A!
      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-testid="send-task-b"]')!.click();
      });
      const retryBtn = view.container.querySelector<HTMLButtonElement>('[data-slot="error-state"] button')!;
      assert.ok(retryBtn);
      await act(async () => {
        retryBtn.click();
      });
      assert.equal(
        env.capturedCalls[env.capturedCalls.length - 1]!.starterText,
        zhCNTranslate("assistant.opening.starters.dailyBriefing"),
        "Retry after sending new Task B must carry Task B, never stale Task A",
      );
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="mock-install-close"]')!.click();
      });

      // Simulate async install error again, then user sends casual chat -> Retry must NOT revive Task B!
      const capturesBeforeChatRetry = env.capturedCalls.length;
      await act(async () => {
        env.computersService.store.firstInstallError = "Agent 安装失败";
      });
      await act(async () => {
        view.container
          .querySelector<HTMLButtonElement>('[data-testid="send-chat-turn"]')!
          .click();
      });
      await settleLightTrialReply();
      await act(async () => {
        view.container.querySelector<HTMLButtonElement>('[data-slot="error-state"] button')!.click();
      });
      assert.equal(
        env.capturedCalls.length,
        capturesBeforeChatRetry,
        "Retry after casual chat turn must NOT revive an older task",
      );
      await act(async () => {
        document.querySelector<HTMLButtonElement>('[data-testid="mock-install-close"]')!.click();
      });

      // --- S3: Installed without official login / usable model source MUST NOT show ready ---
      await act(async () => {
        env.computersService.store.firstInstallError = "";
        env.service.store.firstInstallSendPending = false;
        env.agent.management.state = "installed";
        env.agent.management.account = "signed_out";
        env.agent.availability.status = "available";
        env.agent.sourceSummary = [];
        env.workbench.computers.store.directory.computers = [{ computerId: "host-1", kind: "cloud", name: "" }];
        env.management.store.agentsByComputer = { "host-1": { codex: env.agent } };
      });
      const needsAuthHint = view.container.querySelector('[data-testid="assistant-light-trial-hint"]')!;
      assert.equal(needsAuthHint.getAttribute("data-readiness"), "needs_auth");
      assert.equal(needsAuthHint.getAttribute("data-ready"), null);
      assert.ok(
        needsAuthHint.textContent?.includes(zhCNTranslate("assistant.opening.trial.needsAuthHintText")),
      );
      assert.equal(
        view.container.querySelector('[data-testid="assistant-light-trial-followups"]'),
        null,
        "Follow-up task pills must stay hidden until Agent is actually ready to send",
      );

      // Clicking "继续完成配置" focuses the installed Agent and navigates to computers
      const completeSetupBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="assistant-light-trial-complete-setup"]',
      )!;
      assert.ok(completeSetupBtn);
      await act(async () => {
        completeSetupBtn.click();
      });
      assert.deepEqual(env.selectComputerCalls, ["host-1"]);
      assert.deepEqual(env.focusCalls, [
        { ref: { computerId: "host-1", agentKey: "codex" }, opts: { tab: "official" } },
      ]);
      assert.deepEqual(env.navigateCalls, ["computers"]);

      assert.equal(
        view.container
          .querySelector('[data-testid="assistant-light-trial-hint"]')
          ?.getAttribute("data-readiness"),
        "needs_auth",
      );

      // Once signed in (or configured with an API key), flips to ready and follow-up pills dispatch real send!
      await act(async () => {
        env.agent.management.account = "signed_in";
      });
      await view.rerender(h(RealCompositionHarness));
      const readyHint = view.container.querySelector('[data-testid="assistant-light-trial-hint"]')!;
      assert.equal(readyHint.getAttribute("data-readiness"), "ready");
      assert.equal(readyHint.getAttribute("data-ready"), "true");
      const followUpBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="assistant-light-trial-followup-github-repo"]',
      )!;
      assert.ok(followUpBtn);
      assert.ok(followUpBtn.querySelector('svg.lucide-send[aria-hidden="true"]'));
      await act(async () => {
        followUpBtn.click();
      });
      assert.deepEqual(realSends, [zhCNTranslate("assistant.opening.starters.githubRepo")]);
      assert.equal(view.container.querySelector('[data-testid="assistant-light-trial"]'), null);
    } finally {
      host.failOpeningRender = false;
      await view.unmount();
    }
  });

  const introTurn = (id: string) =>
    appendLightTrialTurn(null, {
      id,
      accountId: "acc-topics",
      scopeKey: "initial",
      routerId: "",
      userText: "随便聊聊，你能帮我做什么",
      source: "starter",
      starterId: "casual-chat",
    });
  const topicLabels = (container: Element) =>
    [
      ...container.querySelectorAll(
        '[data-testid="assistant-light-trial-topics"] .chat-inline-choices__option',
      ),
    ].map((el) => el.textContent);
  const settle = async (timers: { tick(ms: number): void }) => {
    await act(async () => timers.tick(LIGHT_TRIAL_THINKING_DELAY_MS));
    await act(async () => timers.tick(LIGHT_TRIAL_STREAM_TICK_MS * 200));
  };
  const demoRunning = (container: Element) =>
    container.querySelector("[data-quote-card-open]") !== null;

  it("hands off light-trial turns to a read-only prelude, binds mainThreadId, and preserves them on follow-up send", async () => {
    let ctrl: ReturnType<typeof useAssistantLightTrial> | null = null;
    function Harness(props: {
      scopeKey: string;
      suspended: boolean;
      handoffOnSuspend?: boolean;
      pendingMainLaunch?: boolean;
      mainThreadId?: string;
      pendingMainUserText?: string;
    }) {
      ctrl = useAssistantLightTrial({
        accountId: "acc-prelude",
        scopeKey: props.scopeKey,
        suspended: props.suspended,
        handoffOnSuspend: props.handoffOnSuspend,
        pendingMainLaunch: props.pendingMainLaunch,
        mainThreadId: props.mainThreadId,
        pendingMainUserText: props.pendingMainUserText,
        resolveCurrentDraft: () => null,
      });
      return null;
    }

    const view = await mount(
      h(Harness, { scopeKey: "initial", suspended: false, pendingMainLaunch: false, mainThreadId: "" }),
    );
    try {
      await act(async () => {
        ctrl!.recordTurn({
          scopeKey: "initial",
          routerId: "",
          userText: "随便聊聊，你能帮我做什么",
          source: "starter",
          starterId: "casual-chat",
        });
        ctrl!.recordTurn({
          scopeKey: "initial",
          routerId: "",
          userText: "你好呀",
          source: "manual",
        });
      });
      assert.equal(ctrl!.activeTrial?.turns.length, 2);

      // Simulate clicking a follow-up starter: handoff promotes both turns instead of clearing them.
      let snapshot: ReturnType<typeof ctrl.handoffToMain> = null;
      await act(async () => {
        snapshot = ctrl!.handoffToMain({ dedupeTrailingUserText: "定个每天早上的简报" });
      });
      assert.equal(ctrl!.activeTrial, null);
      assert.equal(ctrl!.handedOffTrial?.threadId, "");
      assert.deepEqual(
        ctrl!.handedOffTrial?.turns.map((turn) => turn.userText),
        ["随便聊聊，你能帮我做什么", "你好呀"],
      );
      assert.ok(ctrl!.handedOffTrial?.turns.every((turn) => turn.settled === true));

      // Rollback restores active trial if the send was rejected.
      await act(async () => {
        ctrl!.rollbackHandoff(snapshot);
      });
      assert.equal(ctrl!.activeTrial?.turns.length, 2);
      assert.equal(ctrl!.handedOffTrial, null);

      // Async initialize failure: handoffOnSuspend enters pendingMainLaunch, then fails without creating mainThreadId -> auto-restores activeTrial.
      await view.rerender(
        h(Harness, {
          scopeKey: "initial",
          suspended: true,
          handoffOnSuspend: true,
          pendingMainLaunch: true,
          mainThreadId: "",
          pendingMainUserText: "定个每天早上的简报",
        }),
      );
      assert.equal(ctrl!.activeTrial, null);
      assert.equal(ctrl!.handedOffTrial?.threadId, "");
      assert.equal(ctrl!.handedOffTrial?.turns.length, 2);

      await view.rerender(
        h(Harness, {
          scopeKey: "initial",
          suspended: false,
          handoffOnSuspend: false,
          pendingMainLaunch: false,
          mainThreadId: "",
        }),
      );
      assert.equal(ctrl!.activeTrial?.turns.length, 2, "failed initialize must restore previous active trial");
      assert.equal(ctrl!.handedOffTrial, null, "failed initialize must clear pending handedOff prelude");

      // Re-launch into InitialDraftProgress and simulate realtime push landing mainThreadId BEFORE initialize ends.
      await view.rerender(
        h(Harness, {
          scopeKey: "initial",
          suspended: true,
          handoffOnSuspend: true,
          pendingMainLaunch: true,
          mainThreadId: "",
          pendingMainUserText: "定个每天早上的简报",
        }),
      );
      assert.equal(ctrl!.handedOffTrial?.turns.length, 2);

      await view.rerender(
        h(Harness, {
          scopeKey: "initial",
          suspended: true,
          handoffOnSuspend: true,
          pendingMainLaunch: true,
          mainThreadId: "rc-main-1",
          pendingMainUserText: "定个每天早上的简报",
        }),
      );
      assert.equal(ctrl!.handedOffTrial?.threadId, "rc-main-1");
      assert.equal(
        ctrl!.handedOffTrial?.turns.length,
        2,
        "prelude must remain available while InitialDraftProgress is still mounted after mainThreadId arrives",
      );

      await view.rerender(
        h(Harness, {
          scopeKey: "router:rc-main-1:rc-main-1",
          suspended: false,
          pendingMainLaunch: false,
          mainThreadId: "rc-main-1",
        }),
      );
      assert.equal(ctrl!.handedOffTrial?.threadId, "rc-main-1");
      assert.equal(ctrl!.handedOffTrial?.turns.length, 2);

      // Prelude view shows greeting + all previous turns with diagram, without stale follow-up buttons or setup hints.
      const preludeView = await mount(
        h(AssistantEmptyOpening, {
          resetKey: "prelude:acc-prelude:rc-main-1",
          prelude: true,
          lightTrial: {
            accountId: "acc-prelude",
            scopeKey: "router:rc-main-1:rc-main-1",
            routerId: "rc-main-1",
            turns: ctrl!.handedOffTrial!.turns,
          },
          onSelectStarter: () => true,
        }),
      );
      try {
        assert.ok(preludeView.container.querySelector('[data-testid="assistant-opening-prelude"]'));
        assert.ok(preludeView.container.querySelector('[data-testid="assistant-light-trial-prelude"]'));
        assert.equal(preludeView.container.querySelectorAll('[data-testid^="assistant-light-trial-turn-"]').length, 2);
        assert.equal(preludeView.container.querySelectorAll(".dokod-lt-diagram").length, 1);
        assert.equal(preludeView.container.querySelector('[data-testid="assistant-light-trial-thinking"]'), null);
        assert.equal(preludeView.container.querySelector('[data-testid="assistant-light-trial-hint"]'), null);
        assert.equal(preludeView.container.querySelector('[data-testid="assistant-light-trial-followups"]'), null);
      } finally {
        await preludeView.unmount();
      }

      // Resetting the main conversation drops the old thread's prelude once mainThreadId clears.
      await view.rerender(
        h(Harness, { scopeKey: "initial", suspended: false, pendingMainLaunch: false, mainThreadId: "" }),
      );
      assert.equal(ctrl!.handedOffTrial, null);

      // Multi-turn offersSetup dedupe drops all joined setup-offer turns while preserving earlier chat turns.
      const multiDeduped = buildHandedOffLightTrialTurns(
        [
          {
            id: "t1",
            userText: "随便聊聊，你能帮我做什么",
            attachmentNames: [],
            source: "starter",
            starterId: "casual-chat",
            intentKind: "chat",
            replyVariant: "casual-chat",
          },
          {
            id: "t2",
            userText: "帮我查一下今天的 PR",
            attachmentNames: [],
            source: "manual",
            intentKind: "task",
            replyVariant: "custom-task",
            offersSetup: true,
            offersSetupPlace: "mac",
          },
          {
            id: "t3",
            userText: "再帮我总结一下变更",
            attachmentNames: [],
            source: "manual",
            intentKind: "task",
            replyVariant: "custom-task",
            offersSetup: true,
            offersSetupPlace: "mac",
          },
        ],
        "帮我查一下今天的 PR\n再帮我总结一下变更",
      );
      assert.deepEqual(
        multiDeduped.map((turn) => turn.id),
        ["t1"],
      );

      // Retained offersSetup turn preserves its original setup-offer wording (Mac vs Cloud) verbatim in prelude.
      const preservedOfferTurns = buildHandedOffLightTrialTurns(
        [
          {
            id: "t-offer",
            userText: "帮我查一下今天的 PR",
            attachmentNames: [],
            source: "manual",
            intentKind: "task",
            replyVariant: "custom-task",
            offersSetup: true,
            offersSetupPlace: "mac",
          },
        ],
        "定个每天早上的简报",
      );
      assert.equal(preservedOfferTurns.length, 1);
      assert.equal(preservedOfferTurns[0]!.offersSetup, true);
      assert.equal(preservedOfferTurns[0]!.offersSetupPlace, "mac");

      const offerPreludeView = await mount(
        h(AssistantLightTrialView, {
          trial: {
            accountId: "acc-prelude",
            scopeKey: "router:rc-main-1:rc-main-1",
            routerId: "rc-main-1",
            turns: preservedOfferTurns,
          },
          readiness: "ready",
          prelude: true,
        }),
      );
      try {
        const replyText =
          offerPreludeView.container.querySelector('[data-testid="assistant-light-trial-reply"]')?.textContent ?? "";
        assert.equal(replyText, zhCNTranslate("assistant.chatSetup.offer"));
      } finally {
        await offerPreludeView.unmount();
      }
    } finally {
      await view.unmount();
    }
  });
});
