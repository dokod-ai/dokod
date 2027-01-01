import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { after, beforeEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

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
  "HTMLInputElement",
  "HTMLTextAreaElement",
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
  "localStorage",
  "sessionStorage",
  "DocumentFragment",
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: (window as unknown as Record<string, unknown>)[key],
  });
}
window.matchMedia = () =>
  ({
    matches: true,
    addEventListener() {},
    removeEventListener() {},
  }) as unknown as MediaQueryList;
globalThis.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
window.HTMLElement.prototype.scrollTo = () => {};
window.HTMLElement.prototype.scrollIntoView = () => {};
(globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))(
  "esbuild",
);

const toastCalls: Array<{ kind: string; msg: string }> = [];
const computerServices = { toastCalls, draftFocusCalls: 0 };
(globalThis as unknown as Record<string, unknown>).__onboardingTestHost = computerServices;

const fixtures: Record<string, string> = {
  "@dokod/ui-system/components/sonner": `
    export const toast = {
      info: (msg) => globalThis.__onboardingTestHost.toastCalls.push({ kind: "info", msg: String(msg) }),
      success: (msg) => globalThis.__onboardingTestHost.toastCalls.push({ kind: "success", msg: String(msg) }),
      error: (msg) => globalThis.__onboardingTestHost.toastCalls.push({ kind: "error", msg: String(msg) }),
    };
  `,
  "@dokod/ui-system/sound": `
    export const playUiSound = () => {};
  `,
  "../../../i18n": `
    export const t = (key, vars) => (vars ? key + ":" + JSON.stringify(vars) : key);
    export const useDokodI18n = () => ({ t, locale: "zh-CN" });
    export const formatLocaleDateTime = (v) => String(v ?? "");
    export const formatLocaleNumber = (v) => String(v ?? "");
    export const ensureI18nNamespaces = async () => {};
  `,
  "../../i18n": `
    export const t = (key, vars) => (vars ? key + ":" + JSON.stringify(vars) : key);
    export const useDokodI18n = () => ({ t, locale: "zh-CN" });
    export const formatLocaleDateTime = (v) => String(v ?? "");
  `,
  "../../../host/bootLoader": `export const signalBootReady = () => {};`,
  "./AssistantAvatar": `export const AssistantProfileAvatar = () => null;`,
  "./AssistantHomeLayout": `
    export const readAssistantPanelTab = () => "tasks";
    export const writeAssistantPanelTab = () => {};
    export const AssistantHomeLayout = ({ hideRightRail, children }) => <div data-testid="home-layout" data-hide-right-rail={hideRightRail ? "true" : undefined}>{children}</div>;
  `,
  "../../../shared/chat/quickPromptLibraryLazy": `
    export const preloadQuickPromptLibraryModal = () => {};
    export const LazyQuickPromptLibraryModal = () => null;
  `,
  "./InboxPanel": `export const InboxEmptyState = () => null;`,
  "../../../shared/chat/ChatLayout": `
    export const AgentAvatar = ({ label }) => <span data-avatar={label} />;
    export const AgentTileAvatar = ({ label }) => <span data-avatar={label} />;
    export const AgentComposerDock = ({ children }) => <div data-testid="composer-dock">{children}</div>;
    export const AgentTimelineViewport = ({ children }) => <div data-testid="timeline-viewport">{children}</div>;
    export const resolveAgentArtwork = () => ({ url: "" });
    export const syncChatComposerDockHeight = () => {};
  `,
  "./ChatLayout": `
    export const syncChatComposerDockHeight = () => {};
    export const resolveAgentArtwork = () => ({ url: "" });
  `,
  "../../../shared/QuickTooltip": `
    export const QuickTooltip = ({ label, children }) => (
      <span data-tooltip-label={typeof label === "string" ? label : ""}>{children}</span>
    );
  `,
  "../QuickTooltip": `
    export const QuickTooltip = ({ label, children }) => (
      <span data-tooltip-label={typeof label === "string" ? label : ""}>{children}</span>
    );
  `,
  "./DraftInput": `
    import { forwardRef, useImperativeHandle, useRef } from "react";
    export const DraftInput = forwardRef(({ value, placeholder, onChange, onKeyDown }, ref) => {
      const textareaRef = useRef(null);
      useImperativeHandle(ref, () => ({
        focus: () => {
          globalThis.__onboardingTestHost.draftFocusCalls += 1;
          textareaRef.current?.focus();
        },
        blur: () => textareaRef.current?.blur(),
        insert: () => {},
        readTriggerContext: () => ({ beforeCursor: "", token: "", replaceLength: 0 }),
        applyTriggerEdit: () => {},
        getValue: () => textareaRef.current?.value ?? value ?? "",
        whenDictated: (action) => action(),
        clear: () => onChange?.(""),
      }), [onChange, value]);
      return (
        <textarea
          ref={textareaRef}
          data-testid="draft-textarea"
          placeholder={placeholder}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
        />
      );
    });
  `,
  "./usePromptPalettes": `
    export const usePromptPalettes = () => ({
      activePalette: null,
      render: () => null,
      onFocusChange: () => {},
      onKeyDown: () => false,
      onCursor: () => {},
      openFromButton: () => {},
    });
  `,
};

const result = await esbuild.build({
  stdin: {
    contents: `
      export { SignedOutAssistantPage } from "./SignedOutAssistantPage";
      export { t as testTranslate } from "../../../i18n";
      export { AgentPromptComposer } from "../../../shared/chat/PromptEditor";
      export {
        SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY,
        peekSignedOutAssistantDraft,
        clearSignedOutAssistantDraft,
      } from "../../../shared/signedOutAssistantDraft";
    `,
    resolveDir: fileURLToPath(new URL(".", import.meta.url)),
  },
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  define: { "import.meta.env.BASE_URL": '"/workbench/"' },
  external: ["react", "react-dom", "valtio", "valtio/vanilla", "@dokod/sdk"],
  banner: {
    js: 'import { createRequire as __dokodTestRequire } from "node:module"; const require = __dokodTestRequire(import.meta.url);',
  },
  loader: { ".css": "empty", ".gif": "empty", ".svg": "empty" },
  plugins: [
    {
      name: "fixtures",
      setup(build) {
        build.onResolve({ filter: /.*/ }, ({ path }) =>
          Object.hasOwn(fixtures, path) ? { path, namespace: "fixture" } : null,
        );
        build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
          contents: fixtures[path],
          loader: "jsx",
        }));
      },
    },
  ],
});

const entry = new URL("./test-onboarding-activation.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve: (id, ctx, next) =>
    id === entry ? { url: entry, shortCircuit: true } : next(id, ctx),
  load: (url, ctx, next) =>
    url === entry
      ? { format: "module", source: result.outputFiles[0].text, shortCircuit: true }
      : next(url, ctx),
});
const {
  SignedOutAssistantPage,
  testTranslate,
  AgentPromptComposer,
  SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY,
  peekSignedOutAssistantDraft,
  clearSignedOutAssistantDraft,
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

describe("Workbench onboarding P0 activation (Items 1–2)", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    toastCalls.length = 0;
    computerServices.draftFocusCalls = 0;
  });

  after(() => {
    dom.window.close();
  });

  it("Item 1 + I3: SignedOutAssistantPage stages live draft before sign-in, syncs edits after canceling sign-in, and reports false when sessionStorage write fails", async () => {
    let signInPrompts = 0;
    const stagedStates: boolean[] = [];
    const stageDraftRef = { current: () => false };
    const view = await mount(
      h(SignedOutAssistantPage, {
        onRequireSignIn: () => {
          signInPrompts += 1;
        },
        onDraftStagedChange: (staged: boolean) => {
          stagedStates.push(staged);
        },
        stageDraftRef,
      }),
    );

    try {
      const textarea = view.container.querySelector<HTMLTextAreaElement>(
        '[data-testid="draft-textarea"]',
      );
      assert.ok(textarea);
      assert.equal(
        view.container.querySelector('[data-testid="home-layout"]')?.getAttribute("data-hide-right-rail"),
        "true",
        "SignedOutAssistantPage hides the right companion rail while signed out",
      );
      assert.equal(
        view.container.querySelector('[data-testid="assistant-empty-settings-trigger"]'),
        null,
        "SignedOutAssistantPage hides doko settings chip when no Agent is installed",
      );

      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      await act(async () => {
        setter?.call(textarea, "草稿内容 A");
        textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      assert.equal(textarea.value, "草稿内容 A");

      const setupChoice = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="assistant-opening-choice-setup-agent"]',
      );
      assert.ok(setupChoice);
      await act(async () => {
        setupChoice.click();
      });

      assert.equal(signInPrompts, 1);
      assert.equal(peekSignedOutAssistantDraft(), "草稿内容 A");
      assert.equal(stagedStates.at(-1), true);
      // Canceling the sign-in modal keeps the signed-out composer text intact and keeps the starter pill available.
      assert.equal(textarea.value, "草稿内容 A");
      assert.ok(
        view.container.querySelector('[data-testid="assistant-opening-choice-setup-agent"]'),
      );

      // I3: Editing to new content B after canceling sign-in syncs storage so reload never restores stale A.
      await act(async () => {
        setter?.call(textarea, "修改后的草稿 B");
        textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      assert.equal(peekSignedOutAssistantDraft(), "修改后的草稿 B");
      assert.equal(stagedStates.at(-1), true);

      // I3: When sessionStorage.setItem fails, staging returns false, reports staged=false, and clears stale entry.
      const prevSession = globalThis.sessionStorage;
      Object.defineProperty(globalThis, "sessionStorage", {
        configurable: true,
        value: {
          getItem: (k: string) => prevSession.getItem(k),
          setItem: () => {
            throw new Error("QuotaExceededError");
          },
          removeItem: (k: string) => prevSession.removeItem(k),
        },
      });
      try {
        await act(async () => {
          setupChoice.click();
        });
        assert.equal(stageDraftRef.current(), false);
        assert.equal(stagedStates.at(-1), false);
        assert.equal(prevSession.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
      } finally {
        Object.defineProperty(globalThis, "sessionStorage", {
          configurable: true,
          value: prevSession,
        });
      }

      // Clearing input erases staged sessionStorage draft.
      await act(async () => {
        setter?.call(textarea, "");
        textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      assert.equal(window.sessionStorage.getItem(SIGNED_OUT_ASSISTANT_DRAFT_STORAGE_KEY), null);
      clearSignedOutAssistantDraft();
    } finally {
      await view.unmount();
    }
  });

  it("SignedOutAssistantPage mirrors signed-in AssistantEmptyOpening and light-trial conversation flow", async () => {
    let signInPrompts = 0;
    const stageDraftRef = { current: () => false };
    const view = await mount(
      h(SignedOutAssistantPage, {
        onRequireSignIn: () => {
          signInPrompts += 1;
        },
        stageDraftRef,
      }),
    );

    try {
      // Matches signed-in 0-computer opening: greeting + focused experience/setup pills (no GitHub opening pill).
      assert.ok(view.container.querySelector('[data-testid="assistant-empty-opening"]'));
      assert.equal(view.container.querySelector(".dokod-assistant-empty"), null);
      assert.equal(view.container.querySelector(".dokod-assistant-empty-avatar"), null);

      const casualBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="assistant-opening-choice-casual-chat"]',
      );
      const githubBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="assistant-opening-choice-github-repo"]',
      );
      const setupBtn = view.container.querySelector<HTMLButtonElement>(
        '[data-testid="assistant-opening-choice-setup-agent"]',
      );
      assert.ok(casualBtn && setupBtn);
      assert.equal(githubBtn, null);

      // Clicking casual-chat enters light trial in-stream without forcing sign-in and hides setup-agent too
      // (the light-trial reply renders its own setup CTA below).
      await act(async () => {
        casualBtn.click();
      });
      assert.equal(signInPrompts, 0);
      assert.equal(
        view.container.querySelector('[data-testid="assistant-opening-choice-casual-chat"]'),
        null,
      );
      assert.equal(
        view.container.querySelector('[data-testid="assistant-opening-choice-setup-agent"]'),
        null,
      );
      assert.equal(
        view.container.querySelector('[data-testid="assistant-empty-ideas"]'),
        null,
      );
      assert.ok(view.container.querySelector('[data-testid="assistant-light-trial"]'));
      // Casual chat alone should not stage a fake task draft on sign-in.
      assert.equal(stageDraftRef.current(), false);
      assert.equal(peekSignedOutAssistantDraft(), null);

      // Sending a manual substantive prompt enters light trial, clears the composer, and preserves the prompt for sign-in.
      const textarea = view.container.querySelector<HTMLTextAreaElement>(
        '[data-testid="draft-textarea"]',
      )!;
      // Signed-out composer has no workspace picker or @// triggers, so it must not advertise them (#10).
      assert.equal(textarea.getAttribute("placeholder"), "assistant.composer.signedOutPlaceholder");
      const sendBtn = view.container.querySelector<HTMLButtonElement>("button.chat-send")!;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      await act(async () => {
        setter?.call(textarea, "帮我排查登录接口报错");
        textarea.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
      await act(async () => {
        sendBtn.click();
      });
      assert.equal(signInPrompts, 0);
      assert.equal(textarea.value, "");
      assert.equal(view.container.querySelectorAll('[data-testid^="assistant-light-trial-turn-"]').length, 2);
      assert.equal(stageDraftRef.current(), true);
      assert.equal(peekSignedOutAssistantDraft(), "帮我排查登录接口报错");
      clearSignedOutAssistantDraft();
    } finally {
      await view.unmount();
    }
  });

});
