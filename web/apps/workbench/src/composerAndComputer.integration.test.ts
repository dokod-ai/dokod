import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { after, beforeEach, it, mock } from "node:test";
import { fileURLToPath } from "node:url";
import { proxy } from "valtio/vanilla";
import { zhCNCommon } from "./i18n/locales/zh-CN.common.ts";
import { zhCNComputers } from "./i18n/locales/zh-CN.computers.ts";
import { zhCNAgent } from "./i18n/locales/zh-CN.agent.ts";
import { zhCNAssistant } from "./i18n/locales/zh-CN.assistant.ts";
import { LocalMac } from "./modules/computer-directory/application/localMac.ts";
import { zhCNWorkspaces } from "./i18n/locales/zh-CN.workspaces.ts";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/",
  pretendToBeVisual: true,
});
const { window } = dom;
for (const key of ["window", "document", "navigator", "Node", "HTMLElement", "Element", "MutationObserver",
  "Event", "CustomEvent", "MouseEvent", "KeyboardEvent", "DOMRect", "ShadowRoot", "getComputedStyle",
  "requestAnimationFrame", "cancelAnimationFrame", "localStorage", "Range", "DocumentFragment"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: window[key] });
}
window.matchMedia = (query) => ({
  matches: query === "(prefers-reduced-motion: reduce)",
  addEventListener() {},
  removeEventListener() {},
});
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
window.Range.prototype.getClientRects = () => [];
window.Range.prototype.getBoundingClientRect = () => new DOMRect();
window.HTMLElement.prototype.scrollIntoView = () => {};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
after(() => window.close());

const { act, createElement: h, useState } = await import("react");
const { createRoot } = await import("react-dom/client");

// Compile the real TSX components, editor and palette hooks with the Web build
// tools. Only replace page services and surrounding presentation dependencies.
const esbuild = createRequire(new URL("../../../package.json", import.meta.url))("esbuild");
const setupTranslations = {
  "workspaces.create.sizeMore": zhCNWorkspaces.create.sizeMore,
  "workspaces.create.sizeMoreWithoutDisk": zhCNWorkspaces.create.sizeMoreWithoutDisk,
  ...Object.fromEntries(Object.entries(zhCNWorkspaces.local)
    .map(([key, value]) => [`workspaces.local.${key}`, value])),
  "common.actions.copied": "已复制",
  "common.commandPalette.sources.offline": zhCNCommon.commandPalette.sources.offline,
  "common.commandPalette.sources.live": zhCNCommon.commandPalette.sources.live,
  "agent.navigation.openPage": zhCNAgent.navigation.openPage,
  "agent.navigation.labels.unifiedAgentComputers": zhCNAgent.navigation.labels.unifiedAgentComputers,
  "assistant.setup.cancelAutoSend": zhCNAssistant.setup.cancelAutoSend,
  "assistant.setup.installAgentGuide": zhCNAssistant.setup.installAgentGuide,
  "assistant.setup.installAgentAction": zhCNAssistant.setup.installAgentAction,
  "assistant.errors.retainedTargetUnavailable": zhCNAssistant.errors.retainedTargetUnavailable,
  "computers.computer.installDialog.title": zhCNComputers.computer.installDialog.title,
  "computers.computer.installDialog.installAction": zhCNComputers.computer.installDialog.installAction,
  "assistant.settings.retry": zhCNAssistant.settings.retry,
  "assistant.settings.sections.computerPreferences": zhCNAssistant.settings.sections.computerPreferences,
  "common.status.loading": "加载中",
  ...Object.fromEntries(Object.entries(zhCNAssistant.workspace)
    .map(([key, value]) => [`assistant.workspace.${key}`, value])),
  ...Object.fromEntries(Object.entries(zhCNAssistant.settings.modelConfig)
    .map(([key, value]) => [`assistant.settings.modelConfig.${key}`, value])),
};
const fixtures = {
  "../../i18n": `
    const setupTranslations = ${JSON.stringify(setupTranslations)};
    export const getDokodLocale = () => "zh-CN";
    export const formatLocaleDateTime = String;
    export const t = (k, v) => {
      const text = setupTranslations[k] ?? k;
      return Object.entries(v ?? {}).reduce((value, [key, input]) => value.replaceAll("{{" + key + "}}", String(input)), text);
    };
    export const useDokodI18n = () => ({ t });
  `,
  "../../../i18n": `
    const setupTranslations = ${JSON.stringify(setupTranslations)};
    export const ensureI18nNamespaces = async () => {};
    export const formatLocaleDateTime = String;
    export const compareLocaleStrings = (a, b) => a.localeCompare(b, "zh-CN");
    export const formatLocaleNumber = String;
    export const t = (k, v) => {
      const text = setupTranslations[k] ?? k;
      return Object.entries(v ?? {}).reduce((value, [key, input]) => value.replaceAll("{{" + key + "}}", String(input)), text);
    };
    export const useDokodI18n = () => ({ t });
    export const getDokodRuntime = () => ({ t });
  `,
  "../i18n": "export const t=k=>k; export const useDokodI18n=()=>({t})",
  "./AssistantGitHubConnectHint": "export const AssistantGitHubConnectHint=({enabled})=>enabled&&!globalThis.githubConnected?'GitHub':null",
  "./ChatLayout": "export const syncChatComposerDockHeight=()=>{}; export const resolveAgentArtwork=()=>null",
  "../../../shared/chat/ChatLayout": "export const AgentTileAvatar=()=>null; export const AgentAvatar=()=>null; export const resolveAgentArtwork=()=>({ url: 'data:image/svg+xml,<svg/>' });",
  "../../computers/presentation": `export * from ${JSON.stringify(fileURLToPath(new URL("./modules/computers/presentation/InstallAgentDialogGate.tsx", import.meta.url)))};`,
  "../QuickTooltip": "export const QuickTooltip=({children})=>children",
  "./voiceInputSupport": `
    export * from ${JSON.stringify(fileURLToPath(new URL("./shared/voiceInput/voiceInputSupport.ts", import.meta.url)))};
    export const isVoiceInputSupported = () => Boolean(globalThis.voiceSession);
  `,
  "./voiceInputEngine": `
    export * from ${JSON.stringify(fileURLToPath(new URL("./shared/voiceInput/voiceInputEngine.ts", import.meta.url)))};
    export const getSelectedVoiceInputPackage = () => "test";
    export const startVoiceInput = (_, partial) => globalThis.voiceSession(partial);
  `,
  "./quickPromptLibraryLazy": "export const LazyQuickPromptLibraryModal=()=>null,preloadQuickPromptLibraryModal=()=>{}",
  "@dokod/infra/di": `
    import { proxy } from "valtio";
    const empty = {
      "dokod-agent-workbench": {
        store: proxy({ threadsById: {} }),
        taskProgress: { store: proxy({ sections: { active: { ids: [], loaded: true, error: "", cursor: "" } } }), activate() {} },
        view: { store: proxy({ showRouterThreads: false }) },
      },
    };
    export const useService=(token)=>globalThis.pageServices?.[token] ?? (token === 'dokod-computer-directory' ? globalThis.computerDirectory : undefined) ?? globalThis.pageService ?? empty[token],createDecorator=(key)=>key;
  `,
  "../../agent-management/presentation": "export const AgentApiKeyDialog=()=>null",
  "./RouterOfficialLoginDialog": "export const RouterOfficialLoginDialog=()=>null",
  "../../../shared/QuickTooltip": "export const QuickTooltip=({children})=>children",
  "@dokod/ui-system/components/select": `
    import { createContext, useContext } from "react";
    const Ctx = createContext({ value: "", onValueChange: () => {} });
    export const Select = ({ value, onValueChange, children }) => <Ctx.Provider value={{ value, onValueChange }}>{children}</Ctx.Provider>;
    export const SelectTrigger = ({ children }) => <div>{children}</div>;
    export const SelectValue = () => null;
    export const SelectContent = ({ children }) => <div>{children}</div>;
    export const SelectItem = ({ value, children }) => { const { value: selected, onValueChange } = useContext(Ctx); return <button type="button" data-select-item={value} data-selected={value === selected || undefined} onClick={() => onValueChange(value)}>{children}</button>; };`,
  "@dokod/ui-system/components/sonner": "export const toast={info(){}}",
};
const result = await esbuild.build({
  stdin: {
    contents: `
      export { useAssistantComputerCatalog } from "./modules/assistant/presentation/AssistantComputerCatalog";
      export { AssistantRoutingPreferenceDialogProvider } from "./shared/AssistantRoutingInlineLink";
      export { AgentPromptComposer } from "./shared/chat/PromptEditor";
      export { CloudComputerSizePicker } from "./modules/workspaces/presentation/CloudComputerSizePicker";
      export { CreateWorkspaceDialog } from "./modules/workspaces/presentation/CreateWorkspaceDialog";
      export { AgentNavigationIcon } from "./shared/WorkbenchSurfaceIcons";
      export { AssistantSetupHint } from "./modules/assistant/presentation/AssistantSetupHint";
      export { RouterConversationsService } from "./modules/assistant/application/router-conversations-service";
      export { AssistantAgentInstallHint, useAssistantAgentInstall } from "./modules/assistant/presentation/AssistantAgentInstall";
      export { AssistantEmptyConfigChip } from "./modules/assistant/presentation/AssistantEmptyConfigChip";
      export { AgentModelCard } from "./modules/assistant/presentation/AgentModelCard";
      export { InstallAgentDialogGate } from "./modules/computers/presentation/InstallAgentDialogGate";
      export { NewComputerDialog } from "./modules/computers/presentation/NewComputerDialog";
      export { resetUxGuidanceAccount, setUxGuidanceAccount } from "./shared/uxDiscoveryGuidance";
    `,
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  write: false, bundle: true, platform: "node", format: "esm", jsx: "automatic",
  define: { "import.meta.env.BASE_URL": '"/workbench/"' },
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  external: ["react", "react-dom", "@tiptap/*", "valtio", "@dokod/sdk"],
  loader: { ".css": "empty", ".svg": "dataurl" },
  plugins: [{
    name: "fixtures",
    setup(build) {
      build.onResolve({ filter: /.*/ }, ({ path }) => Object.hasOwn(fixtures, path) ? { path, namespace: "fixture" } : null);
      build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
        contents: fixtures[path],
        loader: "jsx",
        resolveDir: fileURLToPath(new URL(".", import.meta.url)),
      }));
    },
  }],
});
const entry = new URL("./test-components.js", import.meta.url).href;
const hooks = registerHooks({
  resolve: (id, ctx, next) => id === entry ? { url: entry, shortCircuit: true } : next(id, ctx),
  load: (url, ctx, next) => url === entry
    ? { format: "module", source: result.outputFiles[0].text, shortCircuit: true }
    : next(url, ctx),
});
const {
  AgentNavigationIcon, AgentPromptComposer, useAssistantComputerCatalog, AssistantRoutingPreferenceDialogProvider, NewComputerDialog, InstallAgentDialogGate,
  resetUxGuidanceAccount, setUxGuidanceAccount,
  AssistantSetupHint, CloudComputerSizePicker, CreateWorkspaceDialog,
  AssistantAgentInstallHint, useAssistantAgentInstall, AssistantEmptyConfigChip, RouterConversationsService,
  AgentModelCard,
} = await import(entry);
hooks.deregister();

const container = document.querySelector("main")!;

/** The account's computer directory after a server read. */
function computerDirectory(computers: Array<Record<string, unknown>> = []) {
  const store = proxy({
    directory: { phase: "ready", synced: true, refreshing: false, error: "", computers: computers.map(computer => ({ kind: "cloud", name: "", status: "ready", ...computer })) },
    listed: { revision: 0, metrics: {} },
    activity: { creating: false, createError: "", deletingId: "", deleteError: "", renameTargetId: "", renameError: "" },
  });
  return {
    store,
    find: (id: string) => store.directory.computers.find(computer => computer.computerId === id),
    load: async () => {},
    refresh: async () => {},
  };
}
beforeEach(() => {
  window.localStorage.clear();
  globalThis.computerDirectory = computerDirectory();
});
it("shows fresh doko settings after the last Agent is removed, without loading old model catalogs", async () => {
  const root = createRoot(container);
  const oldTarget = { computerId: "old-computer", agentKey: "antigravity", modelSourceId: "old-source", model: "4 Hydrogen" };
  const unavailable = "请求的资源不存在或已被移除。";
  const draftState = proxy({
    selection: { computerId: "", agentKey: "", modelSourceId: "", model: "" },
    computers: [],
    agents: [],
    modelGroups: [],
    loading: false,
    error: "",
  });
  const profileState = proxy({ phase: "ready", profile: null, error: "", saving: false });
  const managementState = proxy({
    directory: { phase: "ready", catalog: [] },
    agentsByComputer: {},
  });
  const directory = computerDirectory();
  globalThis.computerDirectory = directory;
  const calls: string[] = [];
  const record = (call: string) => () => { calls.push(call); };
  const agentSources = {
    refresh: record("load sources"),
    refreshModels: record("load models"),
    store: proxy({ error: unavailable, sources: [], modelCatalogs: {} }),
  };
  globalThis.pageServices = {
    "personal-assistant": {
      store: proxy({ agent: null }),
      draft: {
        store: draftState,
        refresh: record("refresh draft target"),
        retain: record("retain draft target"),
        openComputers: record("open Agent page"),
      },
    },
    "personal-assistant-router-profile": { store: profileState, observeUsageLimits: record("observe stale profile") },
    "personal-assistant-router-conversations": { store: proxy({ drafts: {} }) },
    "dokod-agent-workbench": {
      management: { store: managementState, start() {}, agents: () => [{ ref: oldTarget, sources: agentSources }] },
      computers: directory,
      store: proxy({}),
    },
  };
  const copy = zhCNAssistant.settings.modelConfig;
  const agentButton = () => [...container.querySelectorAll("button")].find(button => button.textContent === copy.selectAgent);
  const modelButton = () => [...container.querySelectorAll("button")].find(button => button.textContent === copy.selectModel);
  try {
    await act(async () => root.render(h(AgentModelCard)));
    const freshText = container.textContent;
    assert.ok(freshText.includes(copy.noPrimaryAgentDetected));
    assert.ok(agentButton()?.disabled);
    assert.ok(modelButton()?.disabled);

    await act(async () => {
      managementState.directory.phase = "loading";
      profileState.profile = { ...oldTarget, backup: { agentKey: "claude", modelSourceId: "backup-source", model: "Old backup" } };
      profileState.error = unavailable;
      draftState.selection = oldTarget;
      draftState.error = unavailable;
    });
    assert.ok(!container.textContent?.includes(oldTarget.model));
    assert.deepEqual(calls, []);

    await act(async () => {
      directory.store.directory.computers = [{ computerId: oldTarget.computerId, name: "云电脑 1", kind: "cloud", status: "ready" }];
      managementState.agentsByComputer[oldTarget.computerId] = {
        antigravity: { management: { state: "not_installed" }, operation: { phase: "idle" } },
        claude: { management: { state: "not_installed" }, operation: { phase: "idle" } },
      };
      managementState.directory.phase = "ready";
    });
    assert.equal(container.textContent, freshText);
    assert.ok(agentButton()?.disabled);
    assert.ok(modelButton()?.disabled);
    assert.equal(container.querySelector("[role=alert]"), null);
    assert.deepEqual(calls, []);
    const openComputers = [...container.querySelectorAll("button")].find(button => button.textContent === "前往「电脑与 Agent」");
    assert.ok(openComputers);
    await act(async () => openComputers.click());
    assert.deepEqual(calls, ["open Agent page"]);
  } finally {
    await act(async () => root.unmount());
    delete globalThis.pageServices;
  }
});

it("opens the inline computer palette on / without a bottom-left button, filters, inserts rich links, and opens preferences", async () => {
  const root = createRoot(container);
  const directory = computerDirectory([
    { computerId: "sleep", name: "Cloud", status: "paused" },
    { computerId: "mac", name: "Mac", kind: "local" },
    { computerId: "offline", name: "Home", kind: "local", status: "offline" },
  ]);
  globalThis.computerDirectory = directory;
  let reads = 0;
  directory.refresh = async () => { reads++; };
  let draft = "";
  let sent = 0;
  let preferences = 0;
  function Composer() {
    const [value, setValue] = useState(draft);
    return h(AgentPromptComposer, {
      computerCatalog: useAssistantComputerCatalog(),
      controlsPlacement: "prompt-input", composerLayout: "two-row",
      value, onChange(next) { draft = next; setValue(next); },
      onSend() { sent++; },
      attachments: [],
      slashCommands: {
        supportsInlineSkills: true, known: true, loading: false, error: "",
        onOpen() {}, onRefresh() {}, commands: [{ kind: "skill", name: "review", label: "Review PR" }],
      },
    });
  }
  const palette = () => document.querySelector<HTMLElement>('[data-testid="composer-palette"]');
  const computerRow = (id: string) => palette()?.querySelector<HTMLElement>(`[data-computer-id="${id}"]`) ?? null;
  const focusAndInsert = (text: string) => act(async () => {
    const editable = container.querySelector<HTMLElement>(".ProseMirror")!;
    const editor = (editable as unknown as {
      editor: { commands: { focus(): void; insertContent(s: string): void } };
    }).editor;
    editable.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
    editor.commands.focus();
    editor.commands.insertContent(text);
    await new Promise(requestAnimationFrame);
  });
  try {
    await act(async () => root.render(h(AssistantRoutingPreferenceDialogProvider, { onOpenPreferences() { preferences++; } }, h(Composer))));
    assert.equal(container.querySelector("[data-workspace-mode]"), null, "no sticky work-computer button in composer footer");
    assert.equal(reads, 0);

    // Typing `/` opens the inline computer palette (never PromptSlashPalette skills) and refreshes metadata.
    await focusAndInsert("/");
    assert.ok(palette());
    assert.equal(reads, 1);
    assert.ok(computerRow("sleep"));
    assert.ok(computerRow("mac"));
    assert.ok(computerRow("offline"));
    assert.equal(palette()!.textContent?.includes("Review PR"), false);
    assert.equal(Boolean(palette()!.querySelector(".chat-computer-palette-hint")), false);
    assert.equal(palette()!.textContent?.includes("只影响这条消息"), false);

    // ArrowDown highlights the second row (Mac) and Enter inserts its rich link without sending.
    const editable = container.querySelector<HTMLElement>(".ProseMirror")!;
    await act(async () => {
      editable.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    });
    assert.equal(computerRow("mac")!.closest("button")!.getAttribute("aria-selected"), "true");
    await act(async () => {
      editable.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await new Promise(requestAnimationFrame);
    });
    assert.equal(palette(), null);
    assert.match(draft, /\[@Mac\]\(mention:\/\/computer\/mac\)/);
    assert.equal(sent, 0);

    // Reopening `/` mid-sentence resets highlight to the first row (Cloud), then `cl` filters and inserts it.
    await focusAndInsert("和 /");
    assert.equal(computerRow("sleep")!.closest("button")!.getAttribute("aria-selected"), "true");
    assert.equal(computerRow("mac")!.closest("button")!.getAttribute("aria-selected"), "false");
    await focusAndInsert("cl");
    assert.ok(computerRow("sleep"));
    assert.equal(computerRow("mac"), null);
    await act(async () => {
      computerRow("sleep")!.closest("button")!.click();
      await new Promise(requestAnimationFrame);
    });
    assert.match(draft, /\[@Mac\]\(mention:\/\/computer\/mac\)/);
    assert.match(draft, /\[@Cloud\]\(mention:\/\/computer\/sleep\)/);

    // Unmatched slash path (e.g. `/tmp`) hides the palette so normal typing/paths are never blocked.
    await focusAndInsert("/tmp");
    assert.equal(palette(), null);

    // Preferences button in the palette header opens computer preferences.
    await focusAndInsert(" /");
    const settings = palette()!.querySelector<HTMLButtonElement>('[data-testid="workspace-computer-preferences-link"]')!;
    assert.ok(settings);
    await act(async () => { settings.click(); });
    assert.equal(preferences, 1);
    assert.equal(palette(), null);
  } finally {
    await act(async () => root.unmount());
  }
});

it("opens the / palette on the computer the user most likely wants to switch to", async () => {
  const mac = { computerId: "mac", name: "Mac", kind: "local" };
  const cloud = { computerId: "cloud", name: "Cloud" };
  const nap = { computerId: "nap", name: "Nap", status: "paused" };
  const off = { computerId: "off", name: "Home", kind: "local", status: "offline" };
  const boot = { computerId: "boot", name: "Boot", status: "creating" };
  const mention = (id: string) => `[@${id}](mention://computer/${id}) `;
  const palette = () => document.querySelector<HTMLElement>('[data-testid="composer-palette"]');
  const highlighted = () => [...palette()?.querySelectorAll('[aria-selected="true"]') ?? []]
    .map(row => row.querySelector("[data-computer-id]")?.getAttribute("data-computer-id")).join();
  async function withComposer(
    options: { computers: Array<Record<string, unknown>>; last?: string; draft?: string },
    run: (page: {
      directory: ReturnType<typeof computerDirectory>;
      type(text: string): Promise<void>;
      erase(count: number): Promise<void>;
      press(key: string): Promise<void>;
      setLast(id: string): Promise<void>;
      draft(): string;
    }) => Promise<void>,
  ) {
    const root = createRoot(container);
    const directory = computerDirectory(options.computers);
    globalThis.computerDirectory = directory;
    let draft = options.draft ?? "";
    let setLast: (id: string) => void = () => {};
    function Composer() {
      const [value, setValue] = useState(draft);
      const [last, updateLast] = useState(options.last);
      setLast = updateLast;
      return h(AgentPromptComposer, {
        computerCatalog: useAssistantComputerCatalog(last),
        controlsPlacement: "prompt-input", composerLayout: "two-row",
        value, onChange(next) { draft = next; setValue(next); }, onSend() {}, attachments: [],
      });
    }
    try {
      await act(async () => root.render(h(Composer)));
      const editable = container.querySelector<HTMLElement>(".ProseMirror")!;
      const { editor } = editable as unknown as { editor: {
        state: { selection: { from: number } };
        commands: {
          focus(at?: string): void;
          insertContent(s: string): void;
          deleteRange(range: { from: number; to: number }): void;
        };
      } };
      await act(async () => {
        editable.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
        editor.commands.focus("end");
      });
      await run({
        directory,
        type: text => act(async () => {
          editor.commands.insertContent(text);
          await new Promise(requestAnimationFrame);
        }),
        erase: count => act(async () => {
          const { from } = editor.state.selection;
          editor.commands.deleteRange({ from: from - count, to: from });
          await new Promise(requestAnimationFrame);
        }),
        press: key => act(async () => {
          editable.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
          await new Promise(requestAnimationFrame);
        }),
        setLast: id => act(async () => setLast(id)),
        draft: () => draft,
      });
    } finally {
      await act(async () => root.unmount());
    }
  }

  const cases: Array<[string, Parameters<typeof withComposer>[0], string]> = [
    ["skips the last computer", { computers: [mac, cloud], last: "mac" }, "cloud"],
    ["stays on the first row when it is not the last computer", { computers: [mac, cloud], last: "cloud" }, "mac"],
    ["skips offline and starting computers but accepts a sleeping one", { computers: [mac, off, boot, nap, cloud], last: "mac" }, "nap"],
    ["leaves an offline last computer for the usable one", { computers: [{ ...mac, status: "offline" }, cloud], last: "mac" }, "cloud"],
    ["keeps the first row when the last computer is unknown", { computers: [off, mac, cloud] }, "off"],
    ["keeps the first row when the last computer was removed", { computers: [mac, cloud], last: "gone" }, "mac"],
    ["keeps the only computer", { computers: [mac], last: "mac" }, "mac"],
    ["keeps the first row when only the last computer is usable", { computers: [mac, off], last: "mac" }, "mac"],
    ["skips a computer already in the message", { computers: [mac, cloud, nap], last: "mac", draft: mention("cloud") }, "nap"],
    ["skips a mentioned computer when the last one is unknown", { computers: [mac, cloud], draft: mention("mac") }, "cloud"],
    ["prefers the last computer over one already in the message", { computers: [cloud, mac], last: "mac", draft: mention("cloud") }, "mac"],
  ];
  for (const [name, options, expected] of cases) {
    await withComposer(options, async ({ type }) => {
      await type("/");
      assert.equal(highlighted(), expected, name);
      assert.deepEqual(
        [...palette()!.querySelectorAll("[data-computer-id]")].map(row => row.getAttribute("data-computer-id")),
        options.computers.map(computer => computer.computerId),
        `${name}: order unchanged`,
      );
    });
  }

  // Enter switches at once, and reopening in the same message offers another computer.
  await withComposer({ computers: [mac, cloud, nap], last: "mac" }, async ({ type, press, draft }) => {
    await type("/");
    await press("Enter");
    assert.match(draft(), /mention:\/\/computer\/cloud\)/);
    await type("/");
    assert.equal(highlighted(), "nap");
  });

  // Filtering highlights the first match, even when it is the last computer.
  await withComposer({ computers: [mac, cloud, nap], last: "mac" }, async ({ type, erase }) => {
    await type("/ma");
    assert.equal(highlighted(), "mac");
    await erase(2);
    assert.equal(highlighted(), "cloud");
  });

  // Once the user moved, refreshed data must not move the highlight; closing forgets the move.
  await withComposer({ computers: [mac, cloud, nap], last: "mac" }, async ({ directory, type, erase, press, setLast }) => {
    await type("/");
    await press("ArrowDown");
    assert.equal(highlighted(), "nap");
    await act(async () => {
      directory.store.directory.computers = [
        { ...cloud, status: "ready" }, { ...off }, { ...nap }, { ...mac, status: "ready" },
      ];
    });
    assert.equal(highlighted(), "nap");
    await setLast("nap");
    assert.equal(highlighted(), "nap");
    await press("ArrowUp");
    assert.equal(highlighted(), "off", "arrows continue from the kept row");
    await erase(1);
    await setLast("cloud");
    await type("/");
    assert.equal(highlighted(), "nap");
  });

  // Pointer moves count as the user's choice too.
  await withComposer({ computers: [mac, cloud, nap], last: "mac" }, async ({ directory, type }) => {
    await type("/");
    const row = palette()!.querySelector('[data-computer-id="mac"]')!.closest("button")!;
    for (const x of [1, 20]) {
      await act(async () => {
        for (const kind of ["mouseover", "mousemove", "pointerover", "pointermove"]) {
          row.dispatchEvent(new window.MouseEvent(kind, { bubbles: true, clientX: x, clientY: x }));
        }
      });
    }
    assert.equal(highlighted(), "mac");
    await act(async () => {
      directory.store.directory.computers = [{ ...nap }, { ...cloud, status: "ready" }, { ...mac, status: "ready" }];
    });
    assert.equal(highlighted(), "mac");
  });
});

it("lists the account's Skills in @ and only Workflows in $", async () => {
  const root = createRoot(container);
  const edited: string[] = [];
  function Composer() {
    const [value, setValue] = useState("");
    return h(AgentPromptComposer, {
      controlsPlacement: "prompt-input",
      composerLayout: "two-row",
      value,
      onChange: setValue,
      attachments: [],
      slashCommands: {
        supportsInlineSkills: true,
        known: true,
        loading: false,
        error: "",
        onOpen() {},
        onRefresh() {},
        onManageSkills() {},
        commands: [
          { kind: "skill", name: "review-pr", label: "Review PR", description: "Review changes" },
          { kind: "workflow", id: "wf-1", name: "workflow-weekly", label: "Weekly report", description: "Every Friday" },
          { kind: "builtin-skill", name: "dokod-debug", label: "Fix a bug", description: "Find the cause" },
        ],
        onEditWorkflow(command) {
          edited.push(command.name);
        },
        async onDeleteWorkflow() {},
      },
    });
  }
  try {
    await act(async () => root.render(h(Composer)));
    const editable = document.querySelector<HTMLElement>(".ProseMirror")!;
    const editor = (editable as unknown as {
      editor: { commands: { focus(): void; clearContent(emitUpdate: boolean): void; insertContent(value: string): void } };
    }).editor;
    const open = async (trigger: string) => {
      await act(async () => {
        editable.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
        editor.commands.focus();
        editor.commands.clearContent(true);
        editor.commands.insertContent(trigger);
        await new Promise(requestAnimationFrame);
      });
      return document.querySelector<HTMLElement>("[data-composer-palette]")!;
    };

    const mention = await open("@");
    assert.match(mention.textContent ?? "", /Review PR/);
    assert.doesNotMatch(mention.textContent ?? "", /Fix a bug|Weekly report/);

    const workflows = await open("$");
    assert.match(workflows.textContent ?? "", /Fix a bug/);
    assert.match(workflows.textContent ?? "", /Weekly report/);
    assert.doesNotMatch(workflows.textContent ?? "", /workflow-weekly/);
    assert.doesNotMatch(workflows.textContent ?? "", /Review PR/);
    assert.equal(workflows.querySelector('[data-testid="slash-manage-skills"]'), null);

    // Clicking the trailing actions container near edit/delete never inserts the Workflow.
    const actionsZone = workflows.querySelector<HTMLElement>(".rich-text-at-mention-palette__row-actions");
    assert.ok(actionsZone);
    await act(async () => {
      actionsZone.click();
      await new Promise(requestAnimationFrame);
    });
    assert.equal(editable.textContent, "$");

    // Only the custom Workflow can be edited or deleted, and editing does not insert it.
    assert.equal(workflows.querySelectorAll('[data-testid="workflow-delete"]').length, 1);
    const edit = workflows.querySelectorAll<HTMLElement>('[data-testid="workflow-edit"]');
    assert.equal(edit.length, 1);
    await act(async () => {
      edit[0]!.click();
      await new Promise(requestAnimationFrame);
    });
    assert.deepEqual(edited, ["workflow-weekly"]);
    assert.equal(editable.textContent, "");
  } finally {
    await act(async () => root.unmount());
  }
});

it("opens @ from its button without writing it, and neither sends nor filters by existing text", async () => {
  const root = createRoot(container);
  let sent = 0;
  function Composer() {
    const [value, setValue] = useState("");
    return h(AgentPromptComposer, {
      controlsPlacement: "prompt-input",
      composerLayout: "two-row",
      showPaletteTriggers: true,
      value,
      onChange: setValue,
      onSend() {
        sent += 1;
      },
      attachments: [],
      slashCommands: {
        supportsInlineSkills: true,
        known: true,
        loading: false,
        error: "",
        onOpen() {},
        onRefresh() {},
        commands: [{ kind: "skill", name: "review-pr", label: "Review PR", description: "" }],
      },
    });
  }
  try {
    await act(async () => root.render(h(Composer)));
    const editable = document.querySelector<HTMLElement>(".ProseMirror")!;
    const { editor } = editable as unknown as {
      editor: {
        commands: {
          focus(): void;
          insertContent(value: string): void;
          setTextSelection(position: number): void;
        };
      };
    };
    const run = async (step: () => void) => {
      await act(async () => {
        step();
        await new Promise(requestAnimationFrame);
      });
    };
    const palette = () => document.querySelector("[data-composer-palette]");
    const clickButton = () =>
      document.querySelector<HTMLElement>('[data-composer-palette-trigger="@"]')!.click();

    await run(() => {
      editable.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
      editor.commands.focus();
      editor.commands.insertContent("看看review");
    });
    await run(() => editor.commands.setTextSelection(3));
    await run(clickButton);
    assert.ok(palette());
    assert.equal(editable.textContent, "看看review");

    // Moving over "rev" closes the palette instead of filtering by it.
    await run(() => editor.commands.setTextSelection(6));
    assert.equal(palette(), null);

    await run(clickButton);
    await run(() => editor.commands.insertContent("zzz"));
    assert.ok(palette());
    await run(() =>
      editable.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      ),
    );
    assert.equal(palette(), null);
    assert.equal(sent, 0);
    assert.equal(editable.textContent, "看看revzzziew");
  } finally {
    await act(async () => root.unmount());
  }
});

it("omits threads, drive, and connectors from @ palette, avoids cold thread search, and completes skills via Tab", async () => {
  const root = createRoot(container);
  let draft = "";
  let coldSearchCalls = 0;
  function Composer() {
    const [value, setValue] = useState("");
    return h(AgentPromptComposer, {
      controlsPlacement: "prompt-input",
      composerLayout: "two-row",
      value,
      onChange(next) {
        draft = next;
        setValue(next);
      },
      attachments: [],
      threadCatalog: {
        loading: false,
        error: "",
        onRefresh() {},
        async onSearch() {
          coldSearchCalls += 1;
          return [];
        },
      },
      slashCommands: {
        supportsInlineSkills: true,
        known: true,
        loading: false,
        error: "",
        onOpen() {},
        onRefresh() {},
        commands: [
          { kind: "skill", name: "review-pr", label: "Review PR", description: "Audit changes", inputHint: "", insertText: "/review-pr" },
        ],
      },
    });
  }
  try {
    await act(async () => root.render(h(Composer)));
    const editable = document.querySelector<HTMLElement>(".ProseMirror")!;
    const editor = (editable as unknown as {
      editor: { isFocused: boolean; commands: { focus(): void; insertContent(value: string): void } };
    }).editor;
    await act(async () => {
      editable.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
      editor.commands.focus();
      editor.commands.insertContent("@");
      await new Promise(requestAnimationFrame);
    });

    const palette = document.querySelector<HTMLElement>("[data-composer-palette]")!;
    assert.ok(palette, "mention palette should open");
    assert.equal(palette.querySelector('[data-slot="segment-bar"]'), null, "mention palette must not render SegmentBar tabs");
    assert.equal(palette.querySelector('[role="tablist"]'), null, "mention palette must not render a tablist");

    // `@` must never fire cold thread search and must omit Threads, Drive, and Connectors.
    assert.equal(coldSearchCalls, 0);
    assert.doesNotMatch(palette.textContent ?? "", /Task 1/);
    assert.doesNotMatch(palette.textContent ?? "", /Task 4/);
    assert.doesNotMatch(palette.textContent ?? "", /spec\.md/);
    assert.doesNotMatch(palette.textContent ?? "", /GitHub/);
    assert.match(palette.textContent ?? "", /Review PR/);
    assert.equal(
      palette.querySelector(".rich-text-at-mention-palette__expand-button"),
      null,
      "@ palette should show all items directly without +N expand button",
    );

    const options = Array.from(palette.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    const skillIndex = options.findIndex((opt) => (opt.textContent ?? "").includes("Review PR"));
    assert.ok(skillIndex >= 0, "Review PR skill should appear in @ palette");
    for (let step = 0; step < skillIndex; step += 1) {
      await act(async () => {
        editable.dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
      });
    }
    await act(async () => {
      editable.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }));
    });
    assert.match(draft, /\/review-pr/);
    assert.equal(editor.isFocused, true);
  } finally {
    await act(async () => root.unmount());
  }
});

const regionItem = (name: string) => document.querySelector<HTMLButtonElement>(`button[data-select-item="${name}"]`);
const pickedRegion = () => document.querySelector<HTMLButtonElement>("button[data-select-item][data-selected]")?.dataset.selectItem;
const pickRegion = (name: string) => act(async () => regionItem(name)!.click());
const buttonNamed = (text: string) => [...document.querySelectorAll("button")].find((item) => item.textContent === text);

it("warns before a further computer leaves the region of the existing ones, and forgets the pick once closed", async () => {
  const region = { store: proxy({ status: "ready", workRegion: "eu", workRegions: ["us", "eu"], error: "" }), load() {} };
  globalThis.pageServices = { "dokod-settings": {}, "dokod-work-region": region };
  const created: unknown[] = [];
  const root = createRoot(container);
  const render = (open: boolean) => act(async () => root.render(h(CreateWorkspaceDialog, {
    open, initialMode: "cloud", onPrepareCreate() {}, onOpenChange() {}, localWorkspaces: [],
    cloudComputers: [{ computerId: "c1", name: "One", workRegion: "eu" }, { computerId: "c2", name: "Two", workRegion: "us" }],
    async onCreateCloud(_name: string, _agents: unknown, _size: unknown, workRegion: unknown) {
      created.push(workRegion);
      return { created: true };
    },
  })));
  const submit = () => act(async () => document.querySelector<HTMLButtonElement>('[data-testid="create-cloud-workspace-submit"]')!.click());
  const keep = "common.workRegion.confirmChange.keepCurrent";
  const change = "common.workRegion.confirmChange.confirm";
  try {
    await render(true);
    assert.equal(pickedRegion(), "eu");
    await pickRegion("us");
    assert.ok(document.body.textContent?.includes("common.workRegion.confirmChange.description"));
    await act(async () => buttonNamed(keep)!.click());
    assert.equal(pickedRegion(), "eu");
    await pickRegion("us");
    await act(async () => buttonNamed(change)!.click());
    assert.equal(buttonNamed(change), undefined);
    assert.equal(pickedRegion(), "us");
    await submit();
    // Going back to the region of the existing computers needs no warning.
    await pickRegion("eu");
    assert.equal(buttonNamed(change), undefined);
    assert.equal(pickedRegion(), "eu");
    await pickRegion("us");
    await act(async () => buttonNamed(change)!.click());
    await render(false);
    await render(true);
    assert.equal(pickedRegion(), "eu");
    await submit();
    assert.deepEqual(created, ["us", undefined]);
  } finally {
    delete globalThis.pageServices;
    await act(async () => root.unmount());
  }
});

it("preselects Agents in NewComputerDialog on 1st second-computer open, then defaults unchecked on subsequent opens", async () => {
  resetUxGuidanceAccount(true);
  setUxGuidanceAccount("new-computer-preselect-test");
  globalThis.pageService = {
    store: proxy({ status: "ready", workRegion: "us", workRegions: ["us", "eu"], error: "" }),
    load() {},
  };
  const management = {
    store: proxy({
      directory: { catalog: [{ agentKey: "codex" }, { agentKey: "claude" }] },
      agentsByComputer: {
        "computer-1": {
          codex: { management: { state: "installed" } },
        },
      } as Record<string, Record<string, { management: { state: string } }>>,
    }),
  };
  globalThis.computerDirectory = computerDirectory([{ computerId: "computer-1" }]);
  const root = createRoot(container);
  const render = (open: boolean) => act(async () => root.render(h(NewComputerDialog, {
    open,
    management,
    labelOf: String,
    nextComputerName: "Computer 2",
    createDisabled: false,
    onCreate: () => {},
    onOpenChange: () => {},
  })));
  try {
    await render(true);
    // 1st time preparing to create the 2nd computer: all installable Agents checked by default.
    const checkboxes = Array.from(document.querySelectorAll<HTMLButtonElement>('button[role="checkbox"]'));
    const codexBox = checkboxes.find((el) => el.textContent?.includes("codex"));
    const claudeBox = checkboxes.find((el) => el.textContent?.includes("claude"));
    assert.ok(codexBox && claudeBox);
    assert.equal(codexBox.getAttribute("aria-checked"), "true");
    assert.equal(claudeBox.getAttribute("aria-checked"), "true");

    // Reopening NewComputerDialog for the 2nd time defaults all Agents to unchecked.
    await render(false);
    await render(true);
    const reopenedBoxes = Array.from(document.querySelectorAll<HTMLButtonElement>('button[role="checkbox"]'));
    assert.equal(reopenedBoxes.length, 2);
    assert.ok(reopenedBoxes.every((el) => el.getAttribute("aria-checked") === "false"));
  } finally {
    await act(async () => root.unmount());
    resetUxGuidanceAccount(true);
  }
});

it("closes a computer's install dialog only after its last Agent is installed", async () => {
  globalThis.pageService = {
    store: proxy({ status: "ready", workRegion: "us", workRegions: ["us"], error: "" }),
    load() {},
  };
  const agentKeys = ["claude-code", "codex", "grok"];
  const computer = { computerId: "cloud-1", name: "Cloud 1", kind: "cloud", status: "ready" };

  async function withDialog(
    installed: string[],
    run: (view: {
      set(agentKey: string, state: string, phase?: string): Promise<void>;
      setOpen(open: boolean): Promise<void>;
      isOpen(): boolean;
      changes: boolean[];
    }) => Promise<void>,
  ) {
    const agents = Object.fromEntries(agentKeys.map((agentKey) => [agentKey, {
      management: { state: installed.includes(agentKey) ? "installed" : "not_installed" },
      operation: { phase: "idle", kind: "install" },
      action: null,
    }]));
    const management = {
      store: proxy({
        directory: { phase: "ready", catalog: agentKeys.map((agentKey) => ({ agentKey })) },
        agentsByComputer: { [computer.computerId]: agents },
      }),
    };
    const changes: boolean[] = [];
    let setDialogOpen: (open: boolean) => void;
    function Setup() {
      const [open, setOpen] = useState(true);
      setDialogOpen = setOpen;
      return h(InstallAgentDialogGate, {
        open,
        preferredComputerId: computer.computerId,
        preferredComputerName: computer.name,
        management,
        computers: [computer],
        labelOf: String,
        createDisabled: false,
        createError: "",
        onOpenChange: (next) => { changes.push(next); setOpen(next); },
        onInstall: () => false,
        onCreateForAgent: () => assert.fail("The computer already exists"),
      });
    }
    const root = createRoot(container);
    try {
      await act(async () => root.render(h(Setup)));
      await run({
        set: (agentKey, state, phase = "idle") => act(async () => {
          const agent = management.store.agentsByComputer[computer.computerId][agentKey];
          agent.management.state = state;
          agent.operation.phase = phase;
        }),
        setOpen: (open) => act(async () => setDialogOpen(open)),
        isOpen: () => document.querySelector('[data-testid="install-agent-dialog"]') !== null,
        changes,
      });
    } finally {
      await act(async () => root.unmount());
    }
  }

  await withDialog(["claude-code", "codex"], async ({ set, isOpen, changes }) => {
    await set("grok", "not_installed", "submitting");
    assert.equal(isOpen(), true, "Stays open while installing");
    await set("grok", "failed");
    assert.equal(isOpen(), true, "Stays open after a failure");
    await set("grok", "failed", "submitting");
    await set("grok", "installed");
    assert.equal(isOpen(), false, "Closes after the last install succeeds");
    assert.deepEqual(changes, [false]);
  });

  await withDialog(["claude-code"], async ({ set, isOpen }) => {
    await set("codex", "not_installed", "submitting");
    await set("grok", "not_installed", "submitting");
    await set("codex", "installed");
    assert.equal(isOpen(), true, "Waits for the other install");
    await set("grok", "installed");
    assert.equal(isOpen(), false);
  });

  await withDialog(["claude-code"], async ({ set, isOpen }) => {
    await set("codex", "not_installed", "submitting");
    await set("codex", "installed");
    assert.equal(isOpen(), true, "Stays open while another Agent can be installed");
  });

  await withDialog(agentKeys, async ({ isOpen, changes }) => {
    assert.equal(isOpen(), true, "Stays open when everything was already installed");
    assert.deepEqual(changes, []);
  });

  await withDialog(["claude-code", "codex"], async ({ set, setOpen, isOpen, changes }) => {
    await set("grok", "not_installed", "submitting");
    await setOpen(false);
    await set("grok", "installed");
    assert.deepEqual(changes, [], "Does nothing after the user closed it");
    await setOpen(true);
    assert.equal(isOpen(), true, "Reopening it later does not close it");
  });
});

it("guides a reset account with an empty cloud computer to install, preserving its draft", async () => {
  const agentRef = { computerId: "existing-cloud", agentKey: "codex" };
  const computer = { computerId: agentRef.computerId, name: "Cloud 1", kind: "cloud", status: "ready" };
  const agent = proxy({
    management: { state: "not_installed" },
    availability: { status: "unavailable" },
    sourceSummary: [],
    operation: { phase: "idle", kind: "install" },
    action: null,
  });
  let directoryRead = Promise.withResolvers<void>();
  const management = {
    store: proxy({
      directory: { phase: "loading", catalog: [{ agentKey: agentRef.agentKey }] },
      agentsByComputer: { [computer.computerId]: { [agentRef.agentKey]: agent } },
    }),
    agents: () => [],
    start: () => directoryRead.promise,
  };
  const directory = computerDirectory([computer]);
  globalThis.computerDirectory = directory;
  const workbench = { management, computers: directory, store: proxy({}) };
  const tabs = new RouterConversationsService(crypto.randomUUID());
  let pending: AbortController | undefined;
  const sent: string[] = [];
  const captured: boolean[] = [];
  const service = {
    store: proxy({ firstInstallSendPending: false, selectedRouterConversationId: "", agent: { mainRouterConversationId: "", setupState: "retained_target_unavailable" } }),
    captureFirstInstallDraft() {
      if (!service.draft.store.text && !service.draft.store.attachments.length) return;
      service.cancelFirstInstallDraft();
      const controller = new AbortController();
      pending = controller;
      service.store.firstInstallSendPending = true;
      return { signal: controller.signal, cancel: () => {
        controller.abort();
        if (pending === controller) service.store.firstInstallSendPending = false;
      } };
    },
    cancelFirstInstallDraft() {
      pending?.abort();
      pending = undefined;
      service.store.firstInstallSendPending = false;
    },
    draft: {
      store: proxy({ selection: { computerId: "", agentKey: "", model: "" }, agents: [], text: "Review this", attachments: [{ name: "notes.md" }] }),
    },
  };
  const directInstalls: Array<typeof agentRef> = [];
  const computers = {
    store: proxy({ createError: "", pendingComputer: null, firstInstallInstalling: false, firstInstallError: "" }),
    prepareCreate() { this.store.firstInstallError = ""; },
    createComputerWithAgents: () => assert.fail("Use the existing cloud computer"),
    installAgent(ref, continuation) {
      directInstalls.push(ref);
      captured.push(Boolean(continuation && !continuation.signal.aborted));
      agent.operation.phase = "submitting";
      return true;
    },
  };
  globalThis.pageService = {
    ...workbench,
    store: proxy({ status: "ready", workRegion: "us", workRegions: ["us"], error: "" }),
    load() {},
  };
  globalThis.githubConnected = false;
  function Home() {
    const { install, dialog } = useAssistantAgentInstall(service, workbench, computers, {}, tabs);
    return h("div", null,
      h(AssistantEmptyConfigChip, { service, onOpenSettings() {} }),
      h(AssistantAgentInstallHint, { install, ready: true }),
      h("button", {
        "data-testid": "try-send",
        onClick: () => assert.equal(install.interceptSend(true, "", () => sent.push(tabs.store.drafts[tabs.store.activeTabId]?.text ?? service.draft.store.text)), true),
      }, "Send"),
      dialog,
    );
  }

  const root = createRoot(container);
  const installGuide = () => container.querySelector('[role="status"] button');
  try {
    await act(async () => root.render(h(Home)));
    assert.equal(installGuide(), null, "No install guide before the Agent directory loads");
    assert.doesNotMatch(container.textContent, /GitHub|重置前/);
    await act(async () => container.querySelector('[data-testid="try-send"]').click());
    assert.equal(document.querySelector('[data-testid="install-agent-dialog"]'), null);
    await act(async () => {
      management.store.directory.phase = "error";
      directoryRead.resolve();
    });
    assert.equal(document.querySelector('[data-testid="install-agent-dialog"]'), null);
    assert.equal(container.querySelector('[role="alert"]'), null, "The conversation's load failure pill reports the directory failure");
    await act(async () => { management.store.directory.phase = "ready"; });
    assert.match(container.textContent, /先安装一个 Agent，即可开始对话/);
    assert.doesNotMatch(container.textContent, /GitHub|重置前/);
    assert.equal(container.querySelector('[data-testid="assistant-empty-settings-trigger"]'), null);

    directoryRead = Promise.withResolvers();
    await act(async () => { management.store.directory.phase = "loading"; });
    await act(async () => container.querySelector('[data-testid="try-send"]').click());
    await act(async () => {
      const side = tabs.createDraft({ computerId: "existing-cloud", agentKey: "codex" });
      tabs.updateDraft(side, { text: "Side draft B" });
      assert.equal(service.store.selectedRouterConversationId, "");
      agent.management.state = "installed";
      management.store.directory.phase = "ready";
      directoryRead.resolve();
    });
    assert.deepEqual(sent, []);
    await act(async () => {
      tabs.select("");
      agent.management.state = "not_installed";
    });

    directoryRead = Promise.withResolvers();
    await act(async () => { management.store.directory.phase = "loading"; });
    await act(async () => container.querySelector('[data-testid="try-send"]').click());
    await act(async () => {
      service.cancelFirstInstallDraft();
      agent.management.state = "installed";
      management.store.directory.phase = "ready";
      directoryRead.resolve();
    });
    assert.deepEqual(sent, [], "A cancelled deferred submit cannot send after the directory loads");
    await act(async () => { agent.management.state = "not_installed"; });

    const files = service.draft.store.attachments;
    await act(async () => {
      service.draft.store.text = "";
      service.draft.store.attachments = [];
      agent.operation.phase = "submitting";
    });
    assert.doesNotMatch(container.textContent, /取消自动发送/);
    await act(async () => {
      service.draft.store.text = "Review this";
      service.draft.store.attachments = files;
      agent.operation.phase = "idle";
    });

    await act(async () => installGuide()?.click());
    let dialog = document.querySelector('[data-testid="install-agent-dialog"]');
    assert.ok(dialog);
    // If another tab starts installing the first Agent while Home's dialog is open, Home closes the dialog and cancels its pending draft continuation.
    await act(async () => { agent.operation.phase = "submitting"; });
    assert.equal(document.querySelector('[data-testid="install-agent-dialog"]'), null);
    assert.equal(service.store.firstInstallSendPending, false);
    await act(async () => { agent.operation.phase = "idle"; });

    await act(async () => installGuide()?.click());
    dialog = document.querySelector('[data-testid="install-agent-dialog"]');
    assert.ok(dialog);
    const close = dialog.querySelector('button[data-slot="dialog-close"]');
    assert.ok(close);
    await act(async () => close.click());
    directoryRead = Promise.withResolvers();
    await act(async () => { management.store.directory.phase = "loading"; });
    await act(async () => container.querySelector('[data-testid="try-send"]').click());
    assert.equal(document.querySelector('[data-testid="install-agent-dialog"]'), null);
    await act(async () => {
      management.store.directory.phase = "ready";
      directoryRead.resolve();
    });
    dialog = document.querySelector('[data-testid="install-agent-dialog"]');
    assert.ok(dialog);
    await act(async () => dialog.querySelector('[data-testid="install-cloud-action-codex"]').click());
    assert.deepEqual(directInstalls, [agentRef]);
    assert.equal(document.querySelector('[data-testid="install-agent-dialog"]'), null);
    assert.match(container.textContent, /installingAgent/);
    const cancelSend = [...container.querySelectorAll("button")].find(button => button.textContent === "取消自动发送");
    assert.ok(cancelSend);
    await act(async () => cancelSend.click());
    assert.doesNotMatch(container.textContent, /取消自动发送/);
    assert.match(container.textContent, /installingAgent/);
    assert.doesNotMatch(container.textContent, /GitHub|重置前/);
    assert.equal(service.draft.store.text, "Review this");
    assert.deepEqual(service.draft.store.attachments, [{ name: "notes.md" }]);

    await act(async () => {
      agent.operation.phase = "idle";
      computers.store.firstInstallError = "Agent 安装失败。草稿已保留，可以重试安装。";
    });
    assert.match(container.querySelector('[role="alert"]')?.textContent ?? "", /安装失败.*重试/);
    assert.equal(service.draft.store.text, "Review this");
    await act(async () => container.querySelector('[data-slot="error-state"] button').click());
    assert.ok(document.querySelector('[data-testid="install-agent-dialog"]'));
    await act(async () => document.querySelector('[data-testid="install-cloud-action-codex"]').click());
    assert.deepEqual(captured, [true, true], "Retry captures the draft again after the old intent was cancelled");
    service.cancelFirstInstallDraft();
    await act(async () => {
      agent.management.state = "installed";
      agent.operation.phase = "idle";
    });
    assert.doesNotMatch(container.textContent, /GitHub/);
    assert.equal(
      container.querySelector('[data-testid="assistant-empty-settings-trigger"]'),
      null,
      "Settings chip stays hidden until an installed Agent is signed in or has a usable API key",
    );
    await act(async () => {
      agent.management.account = "signed_in";
      agent.availability.status = "available";
    });
    assert.doesNotMatch(container.textContent, /GitHub/);
    assert.match(container.textContent, /重置前/);
    assert.ok(container.querySelector('[data-testid="assistant-empty-settings-trigger"]'));
  } finally {
    tabs.dispose();
    await act(async () => root.unmount());
  }
});

const offeredRegions = () => ({ store: proxy({ status: "ready", workRegion: "us", workRegions: ["us", "eu"], error: "" }), load() {} });

it("waits for this Mac and treats an enabled but offline workspace as connected", async () => {
  const root = createRoot(container);
  const status = Promise.withResolvers<{ code: string; data: { desired: "online"; remoteExecutionAvailable: boolean } }>();
  let reads = 0;
  const localMac = new LocalMac("owner", {
    status() { reads++; return status.promise; },
    start: async () => assert.fail(),
    diskAccess: async () => assert.fail(),
    openDiskSettings: async () => assert.fail(),
  }, globalThis.computerDirectory);
  globalThis.pageServices = { "dokod-computer-directory": { localMac }, "dokod-work-region": offeredRegions() };
  try {
    const renderDialog = (open: boolean) => act(async () => root.render(h(CreateWorkspaceDialog, {
      open, onPrepareCreate() {}, onOpenChange() {}, localWorkspaces: [],
    })));
    await renderDialog(true);
    assert.equal(reads, 0);
    const local = document.querySelector<HTMLButtonElement>('[role="radio"][data-indicator-key="local"]')!;
    await act(async () => local.click());
    assert.equal(reads, 1);
    const panel = document.querySelector('section[aria-label="workspaces.create.localTitle"]')!;
    assert.match(panel.textContent!, /workspaces.create.checking/);
    assert.equal(panel.querySelector("button, a"), null);
    await act(async () => status.resolve({ code: "OK", data: { desired: "online", remoteExecutionAvailable: false } }));
    assert.equal(panel.textContent, "当前电脑已接入");
    assert.equal(panel.querySelector("button, a"), null);
    await renderDialog(false);
    await renderDialog(true);
    assert.equal(document.querySelector('[data-indicator-key="cloud"]')?.getAttribute("aria-checked"), "true");
    assert.equal(reads, 1, "reopening on Cloud Computer should not query this Mac");
  } finally {
    delete globalThis.pageServices;
    await act(async () => root.unmount());
  }
});

it("retries an unavailable status and explicitly reconnects this Mac", async () => {
  const root = createRoot(container);
  const events: unknown[] = [];
  const localMac = new LocalMac("owner", {
    async status() {
      events.push("status");
      return events.length === 1 ? { code: "UNAVAILABLE" } : { code: "OK", data: null };
    },
    async start() { events.push("start"); return { code: "UNAVAILABLE" }; },
    diskAccess: async () => assert.fail(),
    openDiskSettings: async () => assert.fail(),
  }, globalThis.computerDirectory);
  globalThis.pageServices = { "dokod-computer-directory": { localMac }, "dokod-work-region": offeredRegions() };
  try {
    await act(async () => root.render(h(CreateWorkspaceDialog, {
      open: true, initialMode: "local", onPrepareCreate() {},
      localWorkspaces: [{ computerId: "other", name: "Air", status: "ready" }],
      onOpenChange: (open: boolean) => events.push(open),
    })));
    const panel = document.querySelector('section[aria-label="workspaces.create.localTitle"]')!;
    assert.equal(panel.querySelector('[role="alert"]')?.textContent, "无法读取本机状态");
    assert.equal(panel.querySelector("button")?.textContent, "common.actions.retry");
    assert.equal(panel.querySelector("a"), null);
    await act(async () => panel.querySelector("button")!.click());
    assert.equal(panel.querySelector("button")?.textContent, "workspaces.page.connectLocalMacAction");
    await act(async () => panel.querySelector("button")!.click());
    assert.deepEqual(events, ["status", "status", "start", "status"]);
    assert.ok(panel.querySelector('[role="alert"]'));
  } finally {
    delete globalThis.pageServices;
    await act(async () => root.unmount());
  }
});

it("omits the disk claim when the plan has no disk total", async () => {
  const root = createRoot(container);
  try {
    await act(async () => root.render(h(CloudComputerSizePicker, {
      options: [{ cpuCount: 8, memoryGib: 64, memoryMib: 65536, locked: true, diskTotalGib: 0 }],
      onSelect() {}, onUpgrade() {},
    })));
    assert.equal(container.querySelector('[data-testid="create-cloud-size-more"]')?.textContent,
      "升级后最高可选 8 核、64 GB 电脑");
  } finally {
    await act(async () => root.unmount());
  }
});

it("offers the plan's Cloud Computer sizes, shows the upgrade ceiling, and creates the chosen size", async () => {
  const root = createRoot(container);
  const created: unknown[] = [];
  const events: string[] = [];
  const option = (cpuCount: number, memoryGib: number, weight: number, requiredPlan = "", isDefault = false, diskTotalGib = 800) => ({
    cpuCount, memoryMib: memoryGib * 1024, memoryGib, weight, minutesPerHour: weight * 60,
    default: isDefault, requiredPlan, diskTotalGib, locked: requiredPlan !== "",
  });
  globalThis.pageServices = { "dokod-settings": {}, "dokod-work-region": offeredRegions() };
  try {
    await act(async () => root.render(h(CreateWorkspaceDialog, {
      open: true, initialMode: "cloud", onPrepareCreate() {}, localChecking: false, localError: "",
      localWorkspaces: [], cloudComputers: [], existingCloudNames: [],
      sizeOptions: [option(2, 4, 1, "", false, 20), option(4, 8, 2, "", true, 20), option(4, 16, 4, "plus", false, 400), option(8, 64, 16, "ultra", false, 800)],
      async onCreateCloud(name: string, agentKeys?: readonly string[], size?: unknown) {
        created.push({ name, agentKeys, size });
        return { created: true };
      },
      onUpgradePlan() { events.push("upgrade"); },
      onCheckLocal() {},
      onOpenChange(open: boolean) { events.push("open:" + open); },
    })));
    const sizes = () => [...document.querySelectorAll<HTMLButtonElement>('[data-testid="create-cloud-size"]')];
    // Only the sizes the plan allows can be chosen; higher sizes are summarized as plain text next to upgrade.
    assert.deepEqual(sizes().map(b => `${b.dataset.size}:${b.getAttribute("aria-checked")}`), ["4096:false", "8192:true"]);
    assert.ok(sizes()[0]!.textContent!.includes("workspaces.create.sizeMinutes"));
    const more = document.querySelector<HTMLElement>('[data-testid="create-cloud-size-more"]')!;
    assert.equal(more.tagName, "P");
    assert.equal(more.textContent, "升级后最高可选 8 核、64 GB 电脑，硬盘总量可达 800 GB");
    assert.equal(document.querySelectorAll('[data-testid="create-cloud-size-locked"]').length, 0);
    await act(async () => sizes()[0]!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="create-cloud-workspace-submit"]')!.click());
    assert.deepEqual(created.map(c => (c as { size: unknown }).size), [{ cpuCount: 2, memoryMib: 4096 }]);

    const upgrades = document.querySelectorAll<HTMLButtonElement>('[data-testid="create-cloud-size-upgrade"]');
    assert.equal(upgrades.length, 1, "the larger sizes offer the plan view once");
    await act(async () => upgrades[0]!.click());
    assert.deepEqual(events, ["open:false", "upgrade"], "the plan view opens over the dialog, which stays");
  } finally {
    delete globalThis.pageServices;
    await act(async () => root.unmount());
  }
});

it("preselects all Agents only for the 1st computer or 1st second-computer open in CreateWorkspaceDialog, then defaults unchecked", async () => {
  resetUxGuidanceAccount(true);
  setUxGuidanceAccount("create-workspace-preselect-test");
  const root = createRoot(container);
  const created: Array<{ name: string; agentKeys?: readonly string[] }> = [];
  const management = {
    store: proxy({
      directory: {
        phase: "ready",
        refreshing: false,
        error: "",
        catalog: [
          { agentKey: "codex", displayName: "Codex" },
          { agentKey: "claude", displayName: "Claude Code" },
        ],
        defaultAgentKey: "codex",
      },
      agentsByComputer: {
        "computer-1": {
          codex: { management: { state: "installed" } },
        },
      } as Record<string, Record<string, { management: { state: string } }>>,
    }),
  };
  globalThis.pageServices = { "dokod-settings": {}, "dokod-work-region": offeredRegions() };
  const render = (opts: {
    open: boolean;
    initialMode?: "cloud" | "local";
    cloudComputers: Array<{ computerId: string; name: string; status: string }>;
  }) =>
    act(async () => root.render(h(CreateWorkspaceDialog, {
      open: opts.open,
      initialMode: opts.initialMode ?? "cloud",
      onPrepareCreate() {},
     
      localWorkspaces: [],
      cloudComputers: opts.cloudComputers,
      existingCloudNames: opts.cloudComputers.map((c) => c.name),
      management,
      async onCreateCloud(name: string, agentKeys?: readonly string[]) {
        created.push({ name, agentKeys });
        return { created: true };
      },
      onOpenChange() {},
    })));
  try {
    // 1. First computer (0 cloud computers): all Agents preselected, does NOT consume 2nd-computer hint.
    await render({ open: true, cloudComputers: [] });
    let checkboxes = Array.from(document.querySelectorAll<HTMLButtonElement>('button[role="checkbox"]'));
    assert.equal(checkboxes.length, 2);
    assert.ok(checkboxes.every((el) => el.getAttribute("aria-checked") === "true"));
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="create-cloud-workspace-submit"]')!.click();
    });
    assert.equal(created.length, 1);
    assert.deepEqual(created[0]?.agentKeys, ["codex", "claude"]);

    // 2. Opening in local mode with 1 cloud computer does NOT consume the 1st-time 2nd-computer preselect.
    const oneComputer = [{ computerId: "computer-1", name: "Computer 1", status: "ready" }];
    await render({ open: false, cloudComputers: oneComputer });
    await render({ open: true, initialMode: "local", cloudComputers: oneComputer });
    await render({ open: false, cloudComputers: oneComputer });

    // 3. First time opening cloud mode with 1 cloud computer: all Agents preselected.
    await render({ open: true, initialMode: "cloud", cloudComputers: oneComputer });
    checkboxes = Array.from(document.querySelectorAll<HTMLButtonElement>('button[role="checkbox"]'));
    assert.ok(checkboxes.every((el) => el.getAttribute("aria-checked") === "true"));

    // 4. Reopening with 1 cloud computer: defaults to unchecked, can create without preinstalled Agents.
    await render({ open: false, cloudComputers: oneComputer });
    await render({ open: true, initialMode: "cloud", cloudComputers: oneComputer });
    checkboxes = Array.from(document.querySelectorAll<HTMLButtonElement>('button[role="checkbox"]'));
    assert.ok(checkboxes.every((el) => el.getAttribute("aria-checked") === "false"));
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="create-cloud-workspace-submit"]')!.click();
    });
    assert.equal(created.length, 2);
    assert.equal(created[1]?.agentKeys, undefined);

    // 5. Fresh account that already has 2 cloud computers: defaults to unchecked immediately.
    setUxGuidanceAccount("create-workspace-third-computer-account");
    const twoComputers = [
      ...oneComputer,
      { computerId: "computer-2", name: "Computer 2", status: "ready" },
    ];
    await render({ open: false, cloudComputers: twoComputers });
    await render({ open: true, initialMode: "cloud", cloudComputers: twoComputers });
    checkboxes = Array.from(document.querySelectorAll<HTMLButtonElement>('button[role="checkbox"]'));
    assert.ok(checkboxes.every((el) => el.getAttribute("aria-checked") === "false"));
  } finally {
    delete globalThis.pageServices;
    await act(async () => root.unmount());
    resetUxGuidanceAccount(true);
  }
});

it("keeps the editor intact on setup clicks and Enter until sending becomes available", async () => {
  const root = createRoot(container);
  let sent = 0;
  let opened = 0;
  const setupAction = { label: "Configure", open: () => { opened++; } };
  const render = (blocked: boolean) => act(async () => root.render(h(AgentPromptComposer, {
    value: "keep this draft", attachments: [], onChange() {},
    setupAction: blocked ? setupAction : undefined,
    onSend() { sent++; },
  })));
  try {
    await render(true);
    const editable = container.querySelector<HTMLElement>(".ProseMirror")!;
    const send = () => container.querySelector<HTMLButtonElement>(".chat-send")!;
    await act(async () => send().click());
    assert.equal(sent, 0);
    assert.equal(send().getAttribute("aria-label"), "Configure");
    await act(async () => {
      editable.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    assert.equal(opened, 2);
    assert.equal(sent, 0);
    assert.equal(editable.textContent, "keep this draft");
    await render(false);
    assert.equal(container.querySelector(".ProseMirror"), editable);
    assert.equal(editable.textContent, "keep this draft");
    await act(async () => send().click());
    assert.equal(sent, 1);
  } finally {
    await act(async () => root.unmount());
  }
});

it("removes one attachment per double-click and keeps the clicks after it working", async () => {
  const root = createRoot(container);
  const previewed: string[] = [];
  function Composer() {
    const [attachments, setAttachments] = useState(
      ["a.pdf", "b.xlsx", "c.zip", "d.docx"].map((name) => ({ id: name, name, status: "ready" })),
    );
    return h(AgentPromptComposer, {
      value: "", onChange() {}, onFiles() {}, attachments,
      canPreviewAttachment: () => true,
      onPreviewAttachment: (id: string) => { previewed.push(id); },
      onRemoveAttachment: (id: string) => setAttachments((items) => items.filter((item) => item.id !== id)),
    });
  }
  const names = () => [...container.querySelectorAll("[data-composer-attachment-card]")]
    .map((card) => card.getAttribute("aria-label"));
  // Browsers count consecutive clicks at one spot in `detail`; the keyboard reports 0.
  const click = (selector: string, detail: number) => act(async () => {
    container.querySelector(selector)!
      .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true, detail }));
  });
  const remove = "[data-composer-attachment-remove]";
  // The remove control only takes the pointer once hovered, so a fast second click hits the card.
  const card = "[data-composer-attachment-card]";
  try {
    await act(async () => root.render(h(Composer)));
    await click(remove, 1);
    await click(remove, 2);
    assert.deepEqual(names(), ["b.xlsx", "c.zip", "d.docx"]);
    await click(remove, 3);
    await click(card, 4);
    assert.deepEqual(names(), ["c.zip", "d.docx"]);
    assert.deepEqual(previewed, []);
    await click(card, 1);
    assert.deepEqual(previewed, ["c.zip"]);
    await click(remove, 0);
    await click(remove, 0);
    assert.deepEqual(names(), []);
  } finally {
    await act(async () => root.unmount());
  }
});

for (const { text, imeEscape } of [
  { text: "今天", imeEscape: false },
  { text: "", imeEscape: false },
  { text: "今天", imeEscape: true },
]) {
  it(`keeps the voice send cancellable through IME commit with ${text ? "unchanged" : "empty"} transcription and ${imeEscape ? "IME" : "ordinary"} Escape`, async () => {
    const root = createRoot(container);
    const transcript = Promise.withResolvers<string>();
    let say!: (text: string) => void;
    globalThis.voiceSession = (partial: typeof say) => {
      say = partial;
      return {
        kind: "streaming", level: () => 0,
        finish: () => transcript.promise,
        cancel: () => transcript.resolve(""),
      };
    };
    const sent: string[] = [];
    let stopped = 0;
    let draft = "";
    function Composer() {
      const [value, setValue] = useState("");
      return h(AgentPromptComposer, {
        voiceInput: true, controlsPlacement: "prompt-input", composerLayout: "two-row",
        canCancel: true, onCancel() { stopped++; },
        value, onChange(next: string) { draft = next; setValue(next); },
        onSend() { sent.push(draft); return true; }, attachments: [],
      });
    }
    const send = () => act(async () => container.querySelector<HTMLButtonElement>(".chat-send")!.click());
    try {
      await act(async () => root.render(h(Composer)));
      await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="composer-voice-input"]')!.click());
      if (text) await act(async () => say(text));
      const editor = container.querySelector<HTMLElement>(".ProseMirror")!;
      await act(async () => void editor.dispatchEvent(new dom.window.CompositionEvent("compositionstart", { bubbles: true })));
      await send();
      await act(async () => transcript.resolve(text));
      await send();
      assert.equal(stopped, 0);
      const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: imeEscape });
      await act(async () => void (imeEscape ? editor : window).dispatchEvent(escape));
      if (imeEscape) assert.equal(escape.defaultPrevented, false);
      await act(async () => {
        editor.dispatchEvent(new dom.window.CompositionEvent("compositionend", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 80));
      });
      assert.deepEqual(sent, []);
      assert.equal(draft, imeEscape ? text : "");
    } finally {
      globalThis.voiceSession = undefined;
      await act(async () => root.unmount());
    }
  });
}

it("ends dictation on send and sends the settled words once, including after composition", async () => {
  const root = createRoot(container);
  const sent: string[] = [];
  const dictated: boolean[] = [];
  let replaceDraft!: (value: string) => void;
  let partial!: (text: string) => void;
  let resolve!: (text: string) => void;
  let finishes = 0;
  let stopped = 0;
  const start = async (kind = "streaming") => {
    const transcript = new Promise<string>((done) => { resolve = done; });
    globalThis.voiceSession = (write: typeof partial) => {
      partial = write;
      return {
        kind, level: () => 0,
        finish() { finishes++; return transcript; },
        cancel() { resolve(""); },
      };
    };
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="composer-voice-input"]')!.click());
  };
  let draft = "";
  function Composer() {
    const [value, setValue] = useState("");
    replaceDraft = setValue;
    return h(AgentPromptComposer, {
      voiceInput: true, controlsPlacement: "prompt-input", composerLayout: "two-row",
      canCancel: true, onCancel() { stopped++; },
      value, onChange(next: string) { draft = next; setValue(next); },
      onSend({ draftContinues }: { draftContinues: boolean }) { dictated.push(draftContinues); sent.push(draft); draft = ""; setValue(""); return true; },
      attachments: [],
    });
  }
  type Undoable = HTMLElement & { editor: { commands: { insertContent(text: string): void; undo(): void } } };
  const input = () => container.querySelector<Undoable>(".ProseMirror")!;
  const say = (heard: string) => act(async () => partial(heard));
  const send = () => act(async () => container.querySelector<HTMLButtonElement>(".chat-send")!.click());
  const finish = (text: string) => act(async () => resolve(text));
  const escape = () => act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  globalThis.voiceSession = () => assert.fail("unexpected microphone start");
  try {
    await act(async () => root.render(h(Composer)));
    await start();
    await say("今天");
    await send();
    await send();
    assert.equal(finishes, 1);
    assert.deepEqual(sent, []);
    const late = partial;
    await finish("今天下午");
    assert.deepEqual(sent, ["今天下午"]);
    assert.equal(draft, "");

    await start();
    await say("三点");
    await act(async () => late("上一条"));
    assert.equal(draft, "三点");
    await send();
    await finish("三点");
    assert.deepEqual(sent, ["今天下午", "三点"]);

    await start("offline");
    await act(async () => input().editor.commands.insertContent("看下"));
    await send();
    assert.equal(sent.length, 2);
    assert.equal(draft, "看下");
    await finish("这个文件");
    assert.deepEqual(sent.slice(2), ["看下这个文件"]);
    assert.equal(draft, "");
    assert.deepEqual(dictated, [true, true, true]);

    // Nothing is typed: the recording alone is a message.
    await act(async () => root.render(h(Composer, { key: "empty" })));
    await start("offline");
    await send();
    await finish("只有录音");
    assert.deepEqual(sent.slice(3), ["只有录音"]);

    // A streaming model may not yet have reported its first partial result.
    await start();
    await send();
    await send();
    assert.equal(stopped, 0);
    await finish("第一句");
    assert.deepEqual(sent.slice(4), ["第一句"]);

    // Words the recognizer heard while an input method composes are part of the message as well.
    await act(async () => root.render(h(Composer, { key: "composing" })));
    await start();
    await say("今天");
    const editor = container.querySelector<HTMLElement>(".ProseMirror")!;
    await act(async () => void editor.dispatchEvent(new dom.window.CompositionEvent("compositionstart", { bubbles: true })));
    await send();
    await finish("今天下午");
    assert.equal(sent.length, 5);
    await act(async () => {
      editor.dispatchEvent(new dom.window.CompositionEvent("compositionend", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    assert.deepEqual(sent.slice(5), ["今天下午"]);

    // Escape while waiting for the tail cancels this send and keeps only the typed text.
    await act(async () => input().editor.commands.insertContent("保留"));
    await start();
    await say("今天");
    await send();
    await escape();
    await finish("今天下午");
    assert.equal(sent.length, 6);
    assert.equal(draft, "保留");

    // A final transcript can still be waiting for IME composition to finish.
    await start();
    await act(async () => void editor.dispatchEvent(new dom.window.CompositionEvent("compositionstart", { bubbles: true })));
    await send();
    await finish("待写入");
    await send();
    await escape();
    await act(async () => {
      editor.dispatchEvent(new dom.window.CompositionEvent("compositionend", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 80));
    });
    assert.equal(sent.length, 6);
    assert.equal(draft, "保留");
    assert.equal(stopped, 0);
    await act(async () => root.render(h(Composer, { key: "returned" })));

    // A message that failed to send returns in front of the words said since.
    await start();
    await say("今天");
    await act(async () => replaceDraft("今天去\n今天"));
    await say("今天开会");
    assert.equal(draft, "今天去\n今天开会");
    await escape();
    assert.equal(draft.trim(), "今天去");

    // It came back into an empty draft, or was sent from an offline recording: undo leaves it alone.
    await act(async () => root.render(h(Composer, { key: "undo" })));
    await start();
    await say("今天");
    await send();
    await finish("今天");
    await start();
    await act(async () => replaceDraft("今天"));
    await act(async () => input().editor.commands.insertContent("X"));
    await say("下午");
    assert.equal(draft, "今天X下午");
    await act(async () => input().editor.commands.undo());
    assert.equal(draft, "今天下午");

    await act(async () => root.render(h(Composer, { key: "offline-undo" })));
    await start("offline");
    await send();
    await finish("只有录音");
    await act(async () => input().editor.commands.insertContent("X"));
    await act(async () => input().editor.commands.undo());
    assert.equal(draft, "");
    await act(async () => replaceDraft("只有录音"));
    await act(async () => input().editor.commands.insertContent("X"));
    await act(async () => input().editor.commands.undo());
    assert.equal(draft, "只有录音");

    // Sending typed text while the microphone opens must also close a late session.
    let opened!: () => void;
    let closed = false;
    globalThis.voiceSession = () => new Promise((done) => {
      opened = () => done({ kind: "streaming", level: () => 0, finish: async () => "", cancel() { closed = true; } });
    });
    await act(async () => container.querySelector<HTMLButtonElement>('[data-testid="composer-voice-input"]')!.click());
    await send();
    await act(async () => opened());
    assert.equal(closed, true);
    assert.equal(sent.at(-1), "只有录音");
    assert.equal(draft, "");
  } finally {
    globalThis.voiceSession = undefined;
    await act(async () => root.unmount());
  }
});

it("opens the Workflow palette for ¥ (U+00A5) and full-width ￥ (U+FFE5) and inserts canonical $name", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let draft = "";
  let sent = 0;
  function Composer() {
    const [value, setValue] = useState("");
    return h(AgentPromptComposer, {
      controlsPlacement: "prompt-input",
      composerLayout: "two-row",
      value,
      onChange(next) {
        draft = next;
        setValue(next);
      },
      onSend() {
        sent += 1;
      },
      attachments: [],
      slashCommands: {
        supportsInlineSkills: true,
        known: true,
        loading: false,
        error: "",
        onOpen() {},
        onRefresh() {},
        commands: [
          { kind: "command", name: "compact", description: "Compact", inputHint: "" },
          { kind: "skill", name: "lint", label: "Lint skill", description: "Lint", inputHint: "" },
          { kind: "workflow", name: "review", label: "Review PR", description: "Review", inputHint: "" },
        ],
      },
    });
  }
  const palette = () => document.querySelector<HTMLElement>('[data-testid="composer-palette"]');
  const focusAndInsert = (text: string) =>
    act(async () => {
      const editable = container.querySelector<HTMLElement>(".ProseMirror")!;
      const editor = (
        editable as unknown as {
          editor: { commands: { focus(): void; insertContent(s: string): void } };
        }
      ).editor;
      editable.dispatchEvent(new window.FocusEvent("focusin", { bubbles: true }));
      editor.commands.focus();
      editor.commands.insertContent(text);
      await new Promise(requestAnimationFrame);
    });
  try {
    await act(async () => root.render(h(Composer)));

    // Typing half-width ¥ opens the Workflow palette (excludes native commands and skills).
    await focusAndInsert("¥");
    assert.ok(palette(), "expected palette to open on ¥");
    assert.ok(palette()!.textContent?.includes("Review PR"));
    assert.equal(palette()!.textContent?.includes("compact"), false);
    assert.equal(palette()!.textContent?.includes("Lint skill"), false);

    // Selecting with Enter inserts canonical `$review` (never `¥review`).
    const editable = container.querySelector<HTMLElement>(".ProseMirror")!;
    await act(async () => {
      editable.dispatchEvent(
        new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );
      await new Promise(requestAnimationFrame);
    });
    assert.equal(palette(), null);
    assert.equal(draft.trim(), "$review");
    assert.equal(sent, 0);

    // Typing full-width ￥ inline filters and inserts canonical `$review` on click.
    await focusAndInsert(" 请用 ￥rev");
    assert.ok(palette(), "expected palette to open on inline ￥");
    const row = Array.from(palette()!.querySelectorAll("button")).find((btn) =>
      btn.textContent?.includes("Review PR"),
    );
    assert.ok(row, "expected Review PR row in palette");
    await act(async () => {
      row.click();
      await new Promise(requestAnimationFrame);
    });
    assert.equal(palette(), null);
    assert.match(draft, /\$review.*请用 \$review/);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
