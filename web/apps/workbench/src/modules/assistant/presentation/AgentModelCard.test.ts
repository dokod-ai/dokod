import { registerWorkbenchError } from "../../../../scripts/resolveWorkbenchError.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const { JSDOM } = await import("jsdom");
const dom = new JSDOM("<!doctype html><body><main></main></body>", {
  url: "https://example.test/workbench/assistant",
  pretendToBeVisual: true,
});
const { window } = dom;
for (const key of [
  "window",
  "document",
  "navigator",
  "Node",
  "HTMLElement",
  "HTMLButtonElement",
  "SVGElement",
  "Element",
  "MutationObserver",
  "Event",
  "CustomEvent",
  "MouseEvent",
  "KeyboardEvent",
  "DOMRect",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "DocumentFragment",
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: (window as unknown as Record<string, unknown>)[key],
  });
}
window.matchMedia = () =>
  ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as MediaQueryList;
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");
const resolvedVendorUrls: Readonly<Record<string, string>> = {
  react: pathToFileURL(requireFromWorkbench.resolve("react")).href,
  "react-dom/client": pathToFileURL(requireFromWorkbench.resolve("react-dom/client")).href,
  "react/jsx-runtime": pathToFileURL(requireFromWorkbench.resolve("react/jsx-runtime")).href,
  valtio: pathToFileURL(requireFromWorkbench.resolve("valtio")).href,
  "valtio/vanilla": pathToFileURL(requireFromWorkbench.resolve("valtio/vanilla")).href,
};

const toastCalls: {
  success: Array<{ message: string; options?: unknown }>;
  error: Array<{ message: string; options?: unknown }>;
} = {
  success: [],
  error: [],
};
(globalThis as Record<string, unknown>).__testToastCalls = toastCalls;
(globalThis as Record<string, unknown>).__testServices = new Map<unknown, unknown>();

const EMPTY_MODULE_URL = "data:text/javascript,export {};";
const I18N_STUB_URL = `data:text/javascript,
export function t(key){ return key; }
export function useDokodI18n(){ return { t, locale: "zh-CN" }; }
export function formatLocaleDateTime(v){ return String(v); }
export function formatLocaleNumber(v){ return String(v); }`;
const DI_STUB_URL = `data:text/javascript,
export function createDecorator(id){ return id; }
export function useService(id){ return globalThis.__testServices.get(id); }`;
const SONNER_STUB_URL = `data:text/javascript,
export const toast = {
  success(message, options){ globalThis.__testToastCalls.success.push({ message, options }); },
  error(message, options){ globalThis.__testToastCalls.error.push({ message, options }); },
};`;
const BUTTON_STUB_URL = `data:text/javascript,
import React from "react";
export function Button({ children, onClick, disabled, type = "button", unsaved: _unsaved, variant: _variant, size: _size, ...rest }){
  return React.createElement("button", { type, onClick, disabled, ...rest }, children);
}`;
const FORM_FIELD_STUB_URL = `data:text/javascript,
import React from "react";
export const fieldTriggerClassName = "";
export function FormField({ label, children }){
  return React.createElement("div", { "data-field-label": label }, children);
}`;
const MODEL_PICKER_STUB_URL = `data:text/javascript,
import React from "react";
export function AssistantModelPicker({ agentKey, groups = [], modelSourceId, modelId, modelLabel, sourceLabel, onSelect, disabled }){
  return React.createElement(
    "div",
    {
      "data-testid": "model-picker-" + agentKey,
      "data-source": modelSourceId,
      "data-model": modelId,
      "data-model-label": modelLabel ?? "",
      "data-source-label": sourceLabel ?? "",
      "data-group-models": JSON.stringify(groups.map(group => ({
        value: group.value,
        defaultModelId: group.defaultModelId ?? "",
        models: (group.models ?? []).map(model => model.value),
      }))),
    },
    React.createElement("button", {
      type: "button",
      disabled,
      "data-testid": "pick-model-" + agentKey,
      onClick: () => onSelect("src-alt-" + agentKey, "model-next"),
    }, "pick-model"),
  );
}`;
const REASONING_PICKER_STUB_URL = `data:text/javascript,
import React from "react";
export function ReasoningDialPicker({ value, onSelect, disabled }){
  return React.createElement(
    "div",
    { "data-testid": "reasoning-picker", "data-value": value },
    React.createElement("button", {
      type: "button",
      disabled,
      "data-testid": "pick-reasoning-high",
      onClick: () => onSelect("high"),
    }, "pick-high"),
  );
}`;
const DROPDOWN_STUB_URL = `data:text/javascript,
import React from "react";
export function DropdownMenu({ children }){ return React.createElement("div", null, children); }
export function DropdownMenuTrigger({ children }){ return React.createElement("div", null, children); }
export function DropdownMenuContent({ children }){ return React.createElement("div", null, children); }
const ValueChange = React.createContext(undefined);
export function DropdownMenuRadioGroup({ children, onValueChange }){
  return React.createElement(ValueChange.Provider, { value: onValueChange }, React.createElement("div", null, children));
}
export function DropdownMenuRadioItem({ value, children, disabled, ...rest }){
  const onValueChange = React.useContext(ValueChange);
  return React.createElement("button", {
    type: "button",
    disabled,
    "aria-description": rest["aria-description"],
    "data-agent-option": value,
    onClick: () => onValueChange?.(value),
  }, children);
}`;
const ICON_STUB_URL = `data:text/javascript,
import React from "react";
const Icon = () => React.createElement("span");
export const CloudRuntimeLinedIcon = Icon;
export const LocalRuntimeLinedIcon = Icon;
export const ChevronRightIcon = Icon;
export const ArrowUpRightIcon = Icon;
export const CheckIcon = Icon;
export const ChevronDownIcon = Icon;
export const ConnectorLinedIcon = Icon;
export const ZapLinedIcon = Icon;`;
const SEGMENT_BAR_STUB_URL = `data:text/javascript,
import React from "react";
export function SegmentBar({ segments, value, onValueChange, ariaLabel }){
  return React.createElement(
    "div",
    { "data-testid": "segment-bar", "data-value": value, "aria-label": ariaLabel },
    segments.map((seg) =>
      React.createElement(
        "button",
        {
          key: seg.value,
          type: "button",
          disabled: seg.disabled,
          "data-speed-option": seg.value,
          "aria-checked": String(seg.value === value),
          onClick: () => onValueChange(seg.value),
        },
        seg.label,
      ),
    ),
  );
}`;
const MISC_UI_STUB_URL = `data:text/javascript,
import React from "react";
export function OverflowTooltip({ children }){ return React.createElement(React.Fragment, null, children); }
export function QuickTooltip({ label, children }){ return React.createElement("span", { "data-tooltip": label }, children); }
export function ConfirmationDialog(){ return null; }
export function StatusBadge({ label }){ return React.createElement("span", null, label); }
export function StatusDot({ ariaLabel, tone } = {}){ return React.createElement("span", { "data-slot": "status-dot", "data-tone": tone, "aria-label": ariaLabel }); }
export function AgentAvatar(){ return React.createElement("span"); }
export function resolveAgentArtwork(){ return {}; }
export function arrangeModelSourceGroups({ groups }){ return groups; }
export function resolveModelSourceLabel(source, t){
  if (source.kind === "official_subscription") return t("common.chat.modelSource.officialLabel");
  return source.label?.trim() || source.name?.trim() || source.value || source.modelSourceId || "";
}
export function AgentApiKeyDialog(){ return null; }
export function RouterOfficialLoginDialog(){ return null; }
export function PanelLoadingSkeleton(){ return null; }`;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".css")) {
      return { url: EMPTY_MODULE_URL, shortCircuit: true };
    }
    if (specifier === "../../../i18n" || specifier.endsWith("/i18n")) {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/infra/di") {
      return { url: DI_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/sonner") {
      return { url: SONNER_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/button") {
      return { url: BUTTON_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/form-field") {
      return { url: FORM_FIELD_STUB_URL, shortCircuit: true };
    }
    if (specifier === "./AssistantModelPicker") {
      return { url: MODEL_PICKER_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../../shared/chat/ReasoningDial") {
      return { url: REASONING_PICKER_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/dropdown-menu") {
      return { url: DROPDOWN_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/components/segment-bar") {
      return { url: SEGMENT_BAR_STUB_URL, shortCircuit: true };
    }
    if (
      specifier === "@dokod/ui-system/icons/runtime-location-icons" ||
      specifier === "@dokod/ui-system/icons/linear-icons" ||
      specifier === "@dokod/ui-system/icons/system-icons"
    ) {
      return { url: ICON_STUB_URL, shortCircuit: true };
    }
    if (
      specifier === "@dokod/ui-system/components/tooltip" ||
      specifier === "@dokod/ui-system/components/confirmation-dialog" ||
      specifier === "@dokod/ui-system/components/status-badge" ||
      specifier === "@dokod/ui-system/components/status-dot" ||
      specifier === "../../../shared/chat/ChatLayout" ||
      specifier === "../../../shared/chat/ModelSourceTabs" ||
      specifier === "../../agent-management/presentation" ||
      specifier === "./RouterOfficialLoginDialog" ||
      specifier === "../../../shared/LoadingSkeleton"
    ) {
      return { url: MISC_UI_STUB_URL, shortCircuit: true };
    }
    if (specifier in resolvedVendorUrls) {
      return { url: resolvedVendorUrls[specifier]!, shortCircuit: true };
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !/\.[a-z0-9]+$/i.test(specifier) &&
      context.parentURL?.startsWith("file:")
    ) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.tsx`, `${base.href}.ts`, `${base.href}/index.tsx`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) {
          return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:") && (url.endsWith(".tsx") || url.endsWith(".ts"))) {
      const filename = fileURLToPath(url);
      const source = readFileSync(filename, "utf8");
      const transformed = esbuild.transformSync(source, {
        loader: url.endsWith(".tsx") ? "tsx" : "ts",
        format: "esm",
        jsx: "automatic",
        sourcefile: filename,
      });
      return { format: "module", source: transformed.code, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});
registerWorkbenchError();

const React = await import("react");
const { act } = React;
const { createRoot } = await import("react-dom/client");
const { proxy } = await import("valtio/vanilla");
const { DokodServerError } = await import("@dokod/sdk");
const {
  IAssistantAgentPreference,
  IAssistantRouterProfile,
  IAssistantService,
  IRouterConversations,
} = await import("../contract.ts");
const { IAgentWorkbench } = await import("../../agent/contract.ts");
const { IComputerDirectory } = await import("../../computer-directory/contract.ts");
const { AssistantRouterProfileService } = await import("../application/router-profile-service.ts");
const { AgentModelCard } = await import("./AgentModelCard.tsx");

function makeProfile(overrides: Record<string, unknown> = {}) {
  return {
    computerId: "host-1",
    agentKey: "codex",
    modelSourceId: "src-1",
    model: "gpt-5",
    reasoningEffort: "low",
    speed: "",
    compactThreshold: "0",
    backup: {
      agentKey: "claude",
      modelSourceId: "src-backup",
      model: "claude-sonnet-4",
      reasoningEffort: "low",
      speed: "",
    },
    ...overrides,
  };
}

function makeManagedAgent(
  agentKey: string,
  label: string,
  sourceId: string,
  modelId: string,
  options?: {
    speedsKnown?: boolean;
    speeds?: readonly { value: string; label: string; description?: string }[];
    defaultSpeed?: string;
    computerId?: string;
  },
) {
  return {
    ref: { computerId: options?.computerId ?? "host-1", agentKey },
    label,
    account: {
      store: proxy({ status: "signed_in" as const }),
    },
    sources: {
      store: proxy({
        sources: [{ modelSourceId: sourceId, agentKey, kind: "official_subscription", name: sourceId }],
        modelCatalogs: {
          [sourceId]: {
            models: [
              {
                id: modelId,
                name: modelId,
                reasoningKnown: true,
                reasoningEfforts: [
                  { value: "low", label: "Low" },
                  { value: "high", label: "High" },
                ],
                defaultReasoningEffort: "low",
                speedsKnown: options?.speedsKnown ?? false,
                speeds: options?.speeds ?? [],
                defaultSpeed: options?.defaultSpeed ?? "",
              },
            ],
            phase: "ready",
            refreshing: false,
            error: "",
          },
        },
        phase: "ready",
        refreshing: false,
        busy: false,
        error: "",
      }),
      refresh: async () => undefined,
      refreshModels: async () => undefined,
    },
  };
}

async function setupHarness(options?: {
  failNextSave?: () => boolean;
  initialProfile?: ReturnType<typeof makeProfile> | null;
  profileOverrides?: Record<string, unknown>;
  codexSpeeds?: readonly { value: string; label: string; description?: string }[];
  codexDefaultSpeed?: string;
  claudeSpeeds?: readonly { value: string; label: string; description?: string }[];
  claudeDefaultSpeed?: string;
  extraManaged?: ReturnType<typeof makeManagedAgent>[];
  extraComputers?: { computerId: string; name: string; kind: string; status: string; scheduledDeletion?: { reason: string } }[];
  cardProps?: Record<string, unknown>;
}) {
  toastCalls.success.length = 0;
  toastCalls.error.length = 0;
  let currentProfile: ReturnType<typeof makeProfile> | null =
    options?.initialProfile === undefined
      ? makeProfile(options?.profileOverrides)
      : options.initialProfile;

  const routerProfile = new AssistantRouterProfileService({
    get: async () => ({
      profile: currentProfile,
    }),
    save: async (input) => {
      if (options?.failNextSave?.()) {
        throw new DokodServerError("save rejected", 400, "INVALID_ARGUMENT");
      }
      currentProfile = {
        computerId: input.computerId,
        agentKey: input.agentKey,
        modelSourceId: input.modelSourceId,
        model: input.model,
        reasoningEffort: input.reasoningEffort ?? "",
        speed: input.speed ?? "",
        compactThreshold: input.compactThreshold ?? "0",
        backup: input.backup ?? null,
      };
      return {
        profile: currentProfile,
      };
    },
  });
  await routerProfile.refresh();

  const codexManaged = makeManagedAgent("codex", "Codex", "src-1", "gpt-5", {
    speedsKnown: Boolean(options?.codexSpeeds),
    speeds: options?.codexSpeeds,
    defaultSpeed: options?.codexDefaultSpeed,
  });
  const claudeManaged = makeManagedAgent("claude", "Claude", "src-backup", "claude-sonnet-4", {
    speedsKnown: Boolean(options?.claudeSpeeds),
    speeds: options?.claudeSpeeds,
    defaultSpeed: options?.claudeDefaultSpeed,
  });
  const managedList = [codexManaged, claudeManaged, ...(options?.extraManaged ?? [])];

  const managementStore = proxy({
    directory: {
      phase: "ready",
      refreshing: false,
      error: "",
      catalog: [],
    },
    agentsByComputer: {
      "host-1": {
        codex: {
          availability: "available",
          management: { state: "installed", account: "signed_in" },
          operation: { phase: "idle", kind: null },
          action: null,
          sourceSummary: [],
        },
        claude: {
          availability: "available",
          management: { state: "installed", account: "signed_in" },
          operation: { phase: "idle", kind: null },
          action: null,
          sourceSummary: [],
        },
      },
    },
  });

  const workbench = {
    store: proxy({ threadsById: {} }),
    peekLoadedThread: () => null,
    onRealtimeHint: () => () => undefined,
    management: {
      store: managementStore,
      start: async () => undefined,
      refresh: async () => undefined,
      agents: (computerId = "host-1") => managedList.filter(item => item.ref.computerId === computerId),
      selectable: (computerId = "host-1") => managedList.filter(item => item.ref.computerId === computerId),
      focus: () => undefined,
    },
  };

  const draftCalls: string[] = [];
  const draftStore = proxy({
    selection: { computerId: "", agentKey: "", modelSourceId: "", model: "" },
    computers: [] as { value: string; label: string }[],
    agents: [] as { value: string; label: string }[],
    modelGroups: [] as {
      value: string;
      label: string;
      kind?: string;
      models: { value: string; label: string }[];
      loading: boolean;
      error: string;
    }[],
    loading: false,
    error: "",
  });
  const draftService = {
    store: draftStore,
    retain: async (selection: unknown) => {
      draftCalls.push(`retain:${selection === null ? "null" : "value"}`);
    },
    refresh: async () => {
      draftCalls.push("refresh");
      draftStore.computers = [{ value: "host-1", label: "Cloud 1" }];
      draftStore.agents = [{ value: "claude", label: "Claude" }];
      draftStore.selection = { computerId: "host-1", agentKey: "claude", modelSourceId: "", model: "" };
      draftStore.modelGroups = [
        {
          value: "src-alt-claude",
          label: "official",
          kind: "official_subscription",
          models: [{ value: "model-next", label: "model-next" }],
          loading: false,
          error: "",
        },
      ];
    },
    selectTarget: async (computerId: string, agentKey: string) => {
      draftStore.selection = { computerId, agentKey, modelSourceId: "", model: "" };
    },
    selectModel: (modelSourceId: string, model: string) => {
      draftStore.selection = { ...draftStore.selection, modelSourceId, model };
    },
    openModels: async () => undefined,
    refreshModels: async () => undefined,
    openComputers: () => undefined,
  };

  const assistantService = {
    store: proxy({
      agent: { routers: [{ routerConversationId: "r-1", computerId: "host-1", modelSourceId: "src-1" }], setupAvailable: true },
      selectedRouterConversationId: "r-1",
      command: null,
    }),
    routerResources: () => null,
    syncRouterProfile: () => undefined,
    editDraftProfile: () => undefined,
    draft: draftService,
  };

  const routerConversations = {
    store: proxy({ activeTabId: "tab-1", drafts: {} }),
  };

  const computerDirectory = {
    store: proxy({
      directory: {
        phase: "ready",
        synced: true,
        refreshing: false,
        error: "",
        computers: [{ computerId: "host-1", name: "Cloud 1", kind: "cloud", status: "running" }, ...(options?.extraComputers ?? [])],
      },
    }),
  };

  const agentPreference = {
    store: proxy({ preference: { note: "" } }),
  };

  const services = (globalThis as Record<string, unknown>).__testServices as Map<unknown, unknown>;
  services.set(IAssistantService, assistantService);
  services.set(IAssistantRouterProfile, routerProfile);
  services.set(IAssistantAgentPreference, agentPreference);
  services.set(IAgentWorkbench, workbench);
  services.set(IRouterConversations, routerConversations);
  services.set(IComputerDirectory, computerDirectory);

  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(AgentModelCard, options?.cardProps ?? {}));
  });

  return {
    container,
    routerProfile,
    workbench,
    draftCalls,
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
      routerProfile.dispose();
    },
  };
}

async function click(el: Element | null) {
  assert.ok(el, "expected interactive element to exist");
  await act(async () => {
    (el as HTMLButtonElement).click();
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

describe("AgentModelCard reasoning effort save toast behavior", () => {
});

describe("AgentModelCard harness-agnostic speed selector", () => {

  it("shows speed for any harness whose model advertises 2+ speeds, saves silently, resets on model switch, and omits speed on backup", async () => {
    const twoSpeeds = [
      { value: "standard", label: "Standard" },
      { value: "fast", label: "Fast" },
    ];
    const h = await setupHarness({
      profileOverrides: {
        agentKey: "claude",
        modelSourceId: "src-backup",
        model: "claude-sonnet-4",
        compactThreshold: "64000",
        backup: {
          agentKey: "codex",
          modelSourceId: "src-1",
          model: "gpt-5",
          reasoningEffort: "low",
          speed: "",
        },
      },
      codexSpeeds: twoSpeeds,
      codexDefaultSpeed: "standard",
      claudeSpeeds: twoSpeeds,
      claudeDefaultSpeed: "standard",
    });
    try {
      const [primarySection, backupSection] = h.container.querySelectorAll("section");
      const speedField = primarySection!.querySelector('[data-field-label="assistant.settings.modelConfig.speed"]');
      assert.ok(speedField, "expected speed field for Claude primary model advertising 2 speeds");
      assert.equal(
        backupSection!.querySelector('[data-field-label="assistant.settings.modelConfig.speed"]'),
        null,
        "backup card must not render speed selector even when backup model supports fast mode",
      );

      assert.equal(primarySection!.querySelector('[data-field-label="assistant.settings.modelConfig.compactThreshold"]'), null);
      // Selecting Fast saves silently without success toast.
      await click(speedField.querySelector('[data-speed-option="fast"]'));
      assert.equal(h.routerProfile.store.profile?.speed, "fast");
      assert.equal(h.routerProfile.store.profile?.compactThreshold, "64000");
      assert.equal(toastCalls.success.length, 0);
      assert.equal(toastCalls.error.length, 0);

      // Switching primary model resets speed to empty so stale tiers never leak to another model.
      await click(primarySection!.querySelector('[data-testid="pick-model-claude"]'));
      assert.equal(h.routerProfile.store.profile?.model, "model-next");
      assert.equal(h.routerProfile.store.profile?.speed, "");
    } finally {
      await h.cleanup();
    }
  });

});

describe("AgentModelCard backup disclosure", () => {
});

describe("AgentModelCard backup on another computer", () => {
  const open = (profileOverrides?: Record<string, unknown>) => {
    const claude = makeManagedAgent("claude", "Claude", "src-claude-2", "claude-opus", { computerId: "host-2" });
    return setupHarness({
      profileOverrides,
      extraComputers: [{ computerId: "host-2", name: "Cloud 2", kind: "cloud", status: "running" }],
      extraManaged: [claude],
    });
  };
  const option = (section: Element, computerId: string, agentKey: string) =>
    Array.from(section.querySelectorAll("[data-agent-option]")).find(
      item => item.getAttribute("data-agent-option") === JSON.stringify([computerId, agentKey]),
    ) ?? null;

  it("excludes only the current primary computer and Agent as the primary selection changes", async () => {
    const h = await open();
    try {
      const [primary, backup] = h.container.querySelectorAll("section");
      assert.ok(primary && backup);
      assert.ok(!option(backup, "host-1", "codex"));
      assert.ok(option(backup, "host-1", "claude"));

      await click(option(primary, "host-1", "claude"));
      assert.ok(option(backup, "host-1", "codex"));
      assert.ok(!option(backup, "host-1", "claude"));
      assert.ok(option(backup, "host-2", "claude"));

      await click(option(primary, "host-2", "claude"));
      assert.ok(option(backup, "host-1", "claude"));
      assert.ok(!option(backup, "host-2", "claude"));
    } finally {
      await h.cleanup();
    }
  });

  it("shows no selected backup for a saved primary pair even with a different model source", async () => {
    const h = await open({
      backup: { agentKey: "codex", modelSourceId: "src-other", model: "other-model" },
    });
    try {
      const backup = h.container.querySelectorAll("section")[1]!;
      assert.ok(!option(backup, "host-1", "codex"));
      assert.equal(backup.querySelector('[data-testid="pick-model-"]')?.hasAttribute("disabled"), true);
      assert.equal(h.routerProfile.store.profile?.backup?.modelSourceId, "src-other");

      await click(option(backup, "host-2", "claude"));
      assert.ok(backup.querySelector('[data-testid="pick-model-claude"]:enabled'));
    } finally {
      await h.cleanup();
    }
  });

  it("offers Agents of every computer and saves the picked one's computer with its model", async () => {
    const h = await open();
    try {
      const backupSection = h.container.querySelectorAll("section")[1]!;
      assert.ok(option(backupSection, "host-1", "claude"));

      // The same Agent on another computer is another backup: nothing is
      // selected or saved until a model of that computer is picked.
      await click(option(backupSection, "host-2", "claude"));
      const picker = backupSection.querySelector('[data-testid="model-picker-claude"]');
      assert.equal(picker?.getAttribute("data-model"), "");
      assert.match(picker?.getAttribute("data-group-models") ?? "", /claude-opus/);
      assert.doesNotMatch(picker?.getAttribute("data-group-models") ?? "", /claude-sonnet-4/);
      assert.equal(h.routerProfile.store.profile?.backup?.modelSourceId, "src-backup");

      await click(backupSection.querySelector('[data-testid="pick-model-claude"]'));
      assert.equal(h.routerProfile.store.profile?.computerId, "host-1");
      assert.deepEqual(h.routerProfile.store.profile?.backup, {
        computerId: "host-2",
        agentKey: "claude",
        modelSourceId: "src-alt-claude",
        model: "model-next",
        reasoningEffort: "",
        speed: "",
      });
    } finally {
      await h.cleanup();
    }
  });

  it("keeps the backup's computer when only its reasoning effort changes", async () => {
    const backup = { computerId: "host-2", agentKey: "claude", modelSourceId: "src-claude-2", model: "claude-opus", reasoningEffort: "low", speed: "" };
    const h = await open({ backup });
    try {
      const backupSection = h.container.querySelectorAll("section")[1]!;
      assert.equal(backupSection.querySelector('[data-testid="model-picker-claude"]')?.getAttribute("data-model"), "claude-opus");
      await click(backupSection.querySelector('[data-testid="pick-reasoning-high"]'));
      assert.deepEqual(h.routerProfile.store.profile?.backup, { ...backup, reasoningEffort: "high" });
    } finally {
      await h.cleanup();
    }
  });
});

describe("AgentModelCard antigravity orchestrator model filtering", () => {
  it("hides antigravity orchestrator models from primary and backup Router pickers while preserving legacy label display", async () => {
    const agCatalogModels = [
      { id: "gemini-pro-orchestrator", name: "Orchestrator", reasoningKnown: true, reasoningEfforts: [], defaultReasoningEffort: "", speedsKnown: false, speeds: [], defaultSpeed: "" },
      { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)", reasoningKnown: true, reasoningEfforts: [], defaultReasoningEffort: "", speedsKnown: false, speeds: [], defaultSpeed: "" },
      { id: "orchestrator-carbon", name: "Orchestrator (Carbon)", reasoningKnown: true, reasoningEfforts: [], defaultReasoningEffort: "", speedsKnown: false, speeds: [], defaultSpeed: "" },
      { id: "gemini-4-neon", name: "Gemini 4 Neon", reasoningKnown: true, reasoningEfforts: ["low", "medium", "high"], defaultReasoningEffort: "medium", speedsKnown: false, speeds: [], defaultSpeed: "" },
      { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", reasoningKnown: true, reasoningEfforts: ["low", "medium", "high"], defaultReasoningEffort: "medium", speedsKnown: false, speeds: [], defaultSpeed: "" },
    ];
    const agManaged = makeManagedAgent("antigravity", "Antigravity", "src-ag", "gemini-4-neon");
    const backupManaged = makeManagedAgent("antigravity", "Antigravity", "src-ag-backup", "gemini-4-neon", { computerId: "host-2" });
    agManaged.sources.store.modelCatalogs["src-ag"] = {
      models: agCatalogModels,
      defaultModelId: "gemini-pro-orchestrator-neon",
      phase: "ready",
      refreshing: false,
      error: "",
    };
    backupManaged.sources.store.modelCatalogs["src-ag-backup"] = {
      models: agCatalogModels,
      defaultModelId: "gemini-pro-orchestrator",
      phase: "ready",
      refreshing: false,
      error: "",
    };

    const h = await setupHarness({
      extraComputers: [{ computerId: "host-2", name: "Cloud 2", kind: "cloud", status: "running" }],
      extraManaged: [agManaged, backupManaged],
      profileOverrides: {
        agentKey: "antigravity",
        modelSourceId: "src-ag",
        model: "gemini-pro-orchestrator-neon",
        reasoningEffort: "",
        backup: {
          computerId: "host-2",
          agentKey: "antigravity",
          modelSourceId: "src-ag-backup",
          model: "gemini-pro-orchestrator",
          reasoningEffort: "",
          speed: "",
        },
      },
    });
    try {
      const pickers = Array.from(h.container.querySelectorAll('[data-testid="model-picker-antigravity"]'));
      assert.equal(pickers.length, 2);

      // Legacy saved values still display their friendly labels
      assert.equal(pickers[0]?.getAttribute("data-model"), "gemini-pro-orchestrator-neon");
      assert.equal(pickers[0]?.getAttribute("data-model-label"), "Orchestrator (Neon)");
      assert.equal(pickers[1]?.getAttribute("data-model"), "gemini-pro-orchestrator");
      assert.equal(pickers[1]?.getAttribute("data-model-label"), "Orchestrator");

      // Dropdown groups exclude all orchestrator models and clear orchestrator defaultModelId
      for (const picker of pickers) {
        const groups = JSON.parse(picker.getAttribute("data-group-models") || "[]");
        const allModels = groups.flatMap((group: { models: string[] }) => group.models);
        assert.equal(allModels.includes("gemini-pro-orchestrator"), false);
        assert.equal(allModels.includes("gemini-pro-orchestrator-neon"), false);
        assert.equal(allModels.includes("orchestrator-carbon"), false);
        assert.equal(allModels.includes("gemini-4-neon"), true);
        assert.equal(allModels.includes("gemini-4-hydrogen"), true);
        for (const group of groups) {
          assert.equal(group.defaultModelId, "");
        }
      }
    } finally {
      await h.cleanup();
    }
  });
});

describe("AgentModelCard reasoning effort retention", () => {
  it("retains primary and backup effort when destination model confirms support and resets when unsupported", async () => {
    const h = await setupHarness({
      profileOverrides: {
        reasoningEffort: "high",
        backup: {
          agentKey: "claude",
          modelSourceId: "src-backup",
          model: "claude-sonnet-4",
          reasoningEffort: "xhigh",
          speed: "",
        },
      },
    });
    try {
      const codex = h.workbench.management.agents().find(item => item.ref.agentKey === "codex")!;
      const claude = h.workbench.management.agents().find(item => item.ref.agentKey === "claude")!;
      await act(async () => {
        // Destination for primary (pick-model-codex selects src-alt-codex / model-next) confirms "high".
        codex.sources.store.sources.push({ modelSourceId: "src-alt-codex", agentKey: "codex", kind: "api", name: "Alt Codex" });
        codex.sources.store.modelCatalogs["src-alt-codex"] = {
          models: [
            {
              id: "model-next",
              name: "Model Next",
              reasoningKnown: true,
              reasoningEfforts: [{ value: "medium", label: "Medium" }, { value: "high", label: "High" }],
              defaultReasoningEffort: "medium",
              speedsKnown: false,
              speeds: [],
              defaultSpeed: "",
            },
          ],
          phase: "ready",
          refreshing: false,
          error: "",
        };
        // Destination for backup (pick-model-claude selects src-alt-claude / model-next) does NOT support "xhigh".
        claude.sources.store.sources.push({ modelSourceId: "src-alt-claude", agentKey: "claude", kind: "api", name: "Alt Claude" });
        claude.sources.store.modelCatalogs["src-alt-claude"] = {
          models: [
            {
              id: "model-next",
              name: "Claude Next",
              reasoningKnown: true,
              reasoningEfforts: [{ value: "medium", label: "Medium" }, { value: "high", label: "High" }],
              defaultReasoningEffort: "medium",
              speedsKnown: false,
              speeds: [],
              defaultSpeed: "",
            },
          ],
          phase: "ready",
          refreshing: false,
          error: "",
        };
      });

      const pickPrimary = h.container.querySelector<HTMLButtonElement>('[data-testid="pick-model-codex"]')!;
      await click(pickPrimary);
      assert.equal(h.routerProfile.store.profile?.model, "model-next");
      assert.equal(h.routerProfile.store.profile?.reasoningEffort, "high");
      // Backup stays isolated from primary model switch.
      assert.equal(h.routerProfile.store.profile?.backup?.reasoningEffort, "xhigh");

      const pickBackup = h.container.querySelector<HTMLButtonElement>('[data-testid="pick-model-claude"]')!;
      await click(pickBackup);
      assert.equal(h.routerProfile.store.profile?.backup?.model, "model-next");
      assert.equal(h.routerProfile.store.profile?.backup?.reasoningEffort, "");
      // Primary stays isolated from backup model switch.
      assert.equal(h.routerProfile.store.profile?.reasoningEffort, "high");
    } finally {
      await h.cleanup();
    }
  });

  it("disables save while target Agent catalog is loading, resolves carried effort when ready, and survives exploratory switches", async () => {
    const h = await setupHarness({
      profileOverrides: {
        reasoningEffort: "high",
        backup: null,
      },
      extraManaged: [
        makeManagedAgent("grok", "Grok", "src-grok", "grok-4"),
      ],
    });
    try {
      const claude = h.workbench.management.agents().find(item => item.ref.agentKey === "claude")!;
      const grok = h.workbench.management.agents().find(item => item.ref.agentKey === "grok")!;
      await act(async () => {
        // Put Claude into loading state first so we verify Bug 2 (cannot save empty effort mid-load).
        claude.sources.store.phase = "loading";
        claude.sources.store.modelCatalogs["src-backup"] = {
          models: [],
          phase: "loading",
          refreshing: true,
          error: "",
        };
        // Grok supports "high".
        grok.sources.store.modelCatalogs["src-grok"] = {
          models: [
            {
              id: "grok-4",
              name: "Grok 4",
              reasoningKnown: true,
              reasoningEfforts: [{ value: "medium", label: "Medium" }, { value: "high", label: "High" }],
              defaultReasoningEffort: "medium",
              speedsKnown: false,
              speeds: [],
              defaultSpeed: "",
            },
          ],
          phase: "ready",
          refreshing: false,
          error: "",
        };
      });

      const switchToClaude = h.container.querySelector<HTMLButtonElement>(
        `[data-agent-option='${JSON.stringify(["host-1", "claude"])}']`,
      )!;
      await click(switchToClaude);
      const saveBtnDuringLoad = Array.from(h.container.querySelectorAll("button")).find(
        btn => btn.textContent?.includes("assistant.settings.modelConfig.save"),
      );
      if (saveBtnDuringLoad) {
        assert.equal(saveBtnDuringLoad.disabled, true, "save must stay disabled while awaiting carried effort catalog");
      }

      // Now Claude catalog finishes ready WITHOUT supporting "high".
      await act(async () => {
        claude.sources.store.phase = "ready";
        claude.sources.store.modelCatalogs["src-backup"] = {
          models: [
            {
              id: "claude-sonnet-4",
              name: "Claude Sonnet 4",
              reasoningKnown: true,
              reasoningEfforts: [{ value: "medium", label: "Medium" }],
              defaultReasoningEffort: "medium",
              speedsKnown: false,
              speeds: [],
              defaultSpeed: "",
            },
          ],
          phase: "ready",
          refreshing: false,
          error: "",
        };
        await new Promise(resolve => setTimeout(resolve, 10));
      });
      assert.equal(
        h.container.querySelector<HTMLElement>('[data-testid="reasoning-picker"]')?.getAttribute("data-value"),
        "",
      );

      // Exploratorily switch to Grok (which supports "high") without saving Claude: original "high" must survive.
      const switchToGrok = h.container.querySelector<HTMLButtonElement>(
        `[data-agent-option='${JSON.stringify(["host-1", "grok"])}']`,
      )!;
      await click(switchToGrok);
      assert.equal(
        h.container.querySelector<HTMLElement>('[data-testid="reasoning-picker"]')?.getAttribute("data-value"),
        "high",
      );
      const saveBtnReady = Array.from(h.container.querySelectorAll("button")).find(
        btn => btn.textContent?.includes("assistant.settings.modelConfig.save"),
      );
      assert.ok(saveBtnReady && !saveBtnReady.disabled, "save button should be enabled once catalog resolved");
      await click(saveBtnReady);
      assert.equal(h.routerProfile.store.profile?.agentKey, "grok");
      assert.equal(h.routerProfile.store.profile?.reasoningEffort, "high");
    } finally {
      await h.cleanup();
    }
  });
});

describe("AgentModelCard opened as a switch to the owner's Mac", () => {
  const open = async () => {
    const saved: unknown[] = [];
    let cancelled = 0;
    const h = await setupHarness({
      extraComputers: [{ computerId: "mac-1", name: "Studio", kind: "local", status: "ready" }],
      extraManaged: [makeManagedAgent("claude", "Claude", "src-backup", "claude-sonnet-4", { computerId: "mac-1" })],
      cardProps: {
        embedded: true,
        switchTo: { computerId: "mac-1", agentKey: "claude" },
        onSwitchCancelled: () => { cancelled += 1; },
        onPrimarySaved: (target: unknown) => saved.push(target),
      },
    });
    const button = (key: string) =>
      [...h.container.querySelectorAll("button")].find(item => item.textContent === `assistant.settings.modelConfig.${key}`) ?? null;
    return { h, saved, button, cancelled: () => cancelled };
  };

  it("preselects the Mac's Agent and changes nothing until it is saved", async () => {
    const { h, saved, button } = await open();
    try {
      assert.equal(h.routerProfile.store.profile?.computerId, "host-1");
      assert.match(h.container.textContent ?? "", /switchComputerNotice/);

      await click(button("save"));
      assert.equal(h.routerProfile.store.profile?.computerId, "mac-1");
      assert.equal(h.routerProfile.store.profile?.agentKey, "claude");
      assert.deepEqual(saved, [{ computerId: "mac-1", agentKey: "claude" }]);
      assert.deepEqual(toastCalls.success.map(call => call.message), ["common.chat.recovery.localSwitched"]);
    } finally {
      await h.cleanup();
    }
  });

});

describe("AgentModelCard cleared profile recovery with active routers", () => {
  it("renders selectable draft fields instead of unavailableSelection when active routers exist but RouterProfile was cleared", async () => {
    const h = await setupHarness({ initialProfile: null });
    try {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
      assert.equal(
        h.container.textContent?.includes("assistant.settings.modelConfig.unavailableSelection"),
        false,
        "cleared RouterProfile with active routers must not fall into the unavailableSelection dead end",
      );
      assert.equal(
        h.container.textContent?.includes("assistant.settings.modelConfig.statusPending"),
        false,
        "draft primary configuration must not render an Unsaved badge",
      );
      assert.equal(
        h.container.textContent?.includes("assistant.settings.modelConfig.reselectNeeded"),
        true,
        "reselection hint should explain that a new primary Agent and model must be chosen",
      );
      assert.deepEqual(
        h.draftCalls.slice(0, 2),
        ["retain:null", "refresh"],
        "must clear any stale retained selection before refreshing available Agents",
      );

      const pickClaudeModel = h.container.querySelector<HTMLButtonElement>('[data-testid="pick-model-claude"]');
      await click(pickClaudeModel);

      assert.equal(h.routerProfile.store.profile?.computerId, "host-1");
      assert.equal(h.routerProfile.store.profile?.agentKey, "claude");
      assert.equal(h.routerProfile.store.profile?.modelSourceId, "src-alt-claude");
      assert.equal(h.routerProfile.store.profile?.model, "model-next");
      assert.equal(
        h.container.querySelectorAll("section").length,
        2,
        "saving a new primary profile must transition directly into the full AccountRouterProfileFields view",
      );
    } finally {
      await h.cleanup();
    }
  });
});

describe("AgentModelCard header status, backup linkage, and error scoping", () => {

  it("hides stale backup unavailable status when switching backup Agent or when primary draft conflicts with backup, and clears backup on save", async () => {
    const h = await setupHarness({
      extraManaged: [makeManagedAgent("grok", "Grok", "src-grok", "grok-4")],
    });
    try {
      const [primarySection, backupSection] = h.container.querySelectorAll("section");
      assert.ok(primarySection && backupSection);

      // Default harness availability is a string ("available"), so evaluateRouterSlotAvailability reports unavailable.
      assert.equal(backupSection.textContent?.includes("assistant.settings.modelConfig.backupUnavailable"), true);

      // 1. Switching Backup Agent to Grok (uncommitted, model not yet picked) hides stale backupUnavailable status.
      const backupGrokOption = Array.from(backupSection.querySelectorAll<HTMLButtonElement>("[data-agent-option]")).find(
        (btn) => btn.getAttribute("data-agent-option") === JSON.stringify(["host-1", "grok"]),
      );
      await click(backupGrokOption ?? null);
      assert.equal(backupSection.textContent?.includes("assistant.settings.modelConfig.backupUnavailable"), false);

      // Switching back to the saved Backup Agent restores the saved backup's abnormal status.
      const backupClaudeOption = Array.from(backupSection.querySelectorAll<HTMLButtonElement>("[data-agent-option]")).find(
        (btn) => btn.getAttribute("data-agent-option") === JSON.stringify(["host-1", "claude"]),
      );
      await click(backupClaudeOption ?? null);
      assert.equal(backupSection.textContent?.includes("assistant.settings.modelConfig.backupUnavailable"), true);

      // 2. Switching Primary Agent to Claude (which auto-selects src-backup, conflicting with saved backup)
      // hides backup's stale status and disables backup controls until canceled or saved.
      const primaryClaudeOption = Array.from(primarySection.querySelectorAll<HTMLButtonElement>("[data-agent-option]")).find(
        (btn) => btn.getAttribute("data-agent-option") === JSON.stringify(["host-1", "claude"]),
      );
      await click(primaryClaudeOption ?? null);
      assert.equal(backupSection.textContent?.includes("assistant.settings.modelConfig.backupUnavailable"), false);
      const removeBtnWhileConflicting = Array.from(backupSection.querySelectorAll("button")).find(
        (btn) => btn.textContent?.trim() === "assistant.settings.modelConfig.backupClear",
      );
      assert.equal(removeBtnWhileConflicting?.disabled, true, "backup controls should lock while superseded by primary draft");

      // Canceling restores backup status and controls.
      const cancelBtn = Array.from(primarySection.querySelectorAll("button")).find(
        (btn) => btn.textContent?.trim() === "assistant.settings.modelConfig.cancel",
      );
      await click(cancelBtn ?? null);
      assert.equal(backupSection.textContent?.includes("assistant.settings.modelConfig.backupUnavailable"), true);
      const removeBtnAfterCancel = Array.from(backupSection.querySelectorAll("button")).find(
        (btn) => btn.textContent?.trim() === "assistant.settings.modelConfig.backupClear",
      );
      assert.equal(removeBtnAfterCancel?.disabled, false);

      // Saving the conflicting Primary target clears backup cleanly.
      await click(primaryClaudeOption ?? null);
      const saveBtn = Array.from(primarySection.querySelectorAll("button")).find(
        (btn) => btn.textContent?.includes("assistant.settings.modelConfig.save"),
      );
      await click(saveBtn ?? null);
      assert.equal(h.routerProfile.store.profile?.agentKey, "claude");
      assert.equal(h.routerProfile.store.profile?.backup, null);
    } finally {
      await h.cleanup();
    }
  });

});

describe("AgentModelCard computers that take no work", () => {
  const option = (section: Element, computerId: string, agentKey: string) =>
    section.querySelector<HTMLButtonElement>(`[data-agent-option='${JSON.stringify([computerId, agentKey])}']`);

  it("greys them out with the reason in both pickers, and leaves a sleeping computer choosable", async () => {
    const on = (computerId: string) => makeManagedAgent("claude", "Claude", `src-${computerId}`, "claude-opus", { computerId });
    const h = await setupHarness({
      extraComputers: [
        { computerId: "sleeping", name: "Sleeping", kind: "cloud", status: "paused" },
        { computerId: "suspended", name: "Suspended", kind: "cloud", status: "paused", scheduledDeletion: { reason: "plan_limit" } },
        { computerId: "mac", name: "Mac", kind: "local", status: "offline" },
      ],
      extraManaged: [on("sleeping"), on("suspended"), on("mac")],
    });
    try {
      const sections = h.container.querySelectorAll("section");
      assert.equal(sections.length, 2);
      for (const section of sections) {
        assert.equal(option(section, "sleeping", "claude")?.disabled, false);
        for (const [computerId, reason] of [["suspended", "suspended"], ["mac", "offline"]] as const) {
          const item = option(section, computerId, "claude")!;
          assert.equal(item.disabled, true);
          assert.equal(item.getAttribute("aria-description"), `assistant.computerUnavailable.${reason}`);
          assert.equal(item.closest("[data-tooltip]")?.getAttribute("data-tooltip"), `assistant.computerUnavailable.${reason}`);
        }
      }
    } finally {
      await h.cleanup();
    }
  });

  it("drops a refused switch's error when the switch is cancelled", async () => {
    const h = await setupHarness({ failNextSave: () => true });
    const button = (section: Element, key: string) =>
      Array.from(section.querySelectorAll("button")).find((item) => item.textContent === key) ?? null;
    try {
      const primary = h.container.querySelector("section")!;
      await click(option(primary, "host-1", "claude"));
      await click(button(primary, "assistant.settings.modelConfig.save"));
      assert.ok(primary.querySelector('[role="alert"]'));

      await click(button(primary, "assistant.settings.modelConfig.cancel"));
      assert.equal(primary.querySelector('[role="alert"]'), null);
      assert.equal(h.routerProfile.store.profile?.agentKey, "codex");
    } finally {
      await h.cleanup();
    }
  });
});
