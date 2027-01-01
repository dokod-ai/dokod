import assert from "node:assert/strict";
import { createRequire, registerHooks } from "node:module";
import { after, afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { Interaction, ReplyQuote } from "../domain/models";

const { JSDOM } = await import("jsdom");
const { window } = new JSDOM("<!doctype html><body></body>", {
  url: "https://example.test/workbench/",
  pretendToBeVisual: true,
});
for (const key of [
  "window", "document", "navigator", "localStorage", "Node", "NodeFilter", "HTMLElement", "HTMLInputElement",
  "HTMLButtonElement", "SVGElement", "Element", "Event", "MouseEvent", "KeyboardEvent", "DocumentFragment",
  "MutationObserver", "getComputedStyle", "requestAnimationFrame", "cancelAnimationFrame",
]) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: key === "window" ? window : (window as unknown as Record<string, unknown>)[key],
  });
}
const host = { services: new Map<unknown, unknown>() };
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, __conversationCardsTestHost: host });

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { proxy } = await import("valtio");
const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))("esbuild");
const resolveDir = fileURLToPath(new URL(".", import.meta.url));

const fixtures: Record<string, string> = {
  "@dokod/infra/di": `
    export const createDecorator = (id) => Symbol.for(id);
    export const useService = (token) => globalThis.__conversationCardsTestHost.services.get(token);
  `,
  "../../../shared/QuickTooltip": `export const QuickTooltip = ({ children }) => children;`,
  "../QuickTooltip": `export const QuickTooltip = ({ children }) => children;`,
  "./MessageActionTooltip": `export const MessageActionTooltip = ({ children }) => children;
    export const messageCopyFeedback = {};`,
};
const built = await esbuild.build({
  stdin: {
    contents: `
      export { InteractionCard } from "./ThreadInlineViews";
      export { EnvironmentVariableRequestCard } from "../../environment-variables/presentation/EnvironmentVariableCards";
      export { IEnvironmentVariable } from "../../environment-variables/contract";
      export { BrowserSignInRequestCard } from "../../browser/presentation/BrowserSignInRequestCard";
      export { IBrowserSignIns, ICloudBrowser } from "../../browser/contract";
      export { ICompanionSidebar } from "../../companion-sidebar/contract";
    `,
    resolveDir,
  },
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  jsx: "automatic",
  external: ["react", "react-dom", "valtio", "valtio/vanilla"],
  banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
  loader: { ".css": "empty", ".svg": "empty", ".gif": "empty" },
  plugins: [{
    name: "fixtures",
    setup(build: import("esbuild").PluginBuild) {
      build.onResolve({ filter: /.*/ }, ({ path }) =>
        Object.hasOwn(fixtures, path) ? { path, namespace: "fixture" } : null);
      build.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
        contents: fixtures[path]!, loader: "jsx", resolveDir,
      }));
    },
  }],
});
const entry = new URL("./test-conversation-cards.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve: (specifier, context, next) =>
    specifier === entry ? { url: entry, shortCircuit: true } : next(specifier, context),
  load: (url, context, next) =>
    url === entry ? { format: "module", source: built.outputFiles[0].text, shortCircuit: true } : next(url, context),
});
after(() => hooks.deregister());
const {
  InteractionCard, EnvironmentVariableRequestCard, IEnvironmentVariable,
  BrowserSignInRequestCard, IBrowserSignIns, ICloudBrowser, ICompanionSidebar,
} = await import(entry);

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  host.services.clear();
});

function render(element: import("react").ReactElement): HTMLElement {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(element));
  cleanups.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return container;
}

// Without a loaded locale, copy renders as its key.
const replyButton = (container: HTMLElement) =>
  [...container.querySelectorAll("button")].find((node) =>
    node.getAttribute("aria-label") === "common.handoffs.replyAction");

function click(node: Element | null | undefined) {
  assert.ok(node);
  act(() => node.dispatchEvent(new window.MouseEvent("click", { bubbles: true, cancelable: true })));
}

function interaction(overrides: Partial<Interaction> = {}): Interaction {
  return {
    id: "ask-1", threadId: "t", runId: "r", requestId: "q", status: "pending", openedAtUnixMs: "1",
    form: {
      kind: "INTERACTION_KIND_QUESTION", title: "", options: [], plan: "",
      questions: [{
        id: "q1", title: "Which window?", header: "", multiple: false, allowFreeText: false,
        options: [
          { id: "day", label: "Daytime", description: "Everyone is online" },
          { id: "night", label: "Night", description: "" },
        ],
      }],
    },
    ...overrides,
  };
}

function threadService(thread: Record<string, unknown> = {}) {
  const quotes: ReplyQuote[] = [];
  const answers: unknown[] = [];
  return {
    quotes,
    answers,
    store: proxy({ thread: { id: "t", status: "open", readOnlyReason: "", ...thread }, command: "" }),
    selectReplyQuote: (quote: ReplyQuote) => void quotes.push(quote),
    answer: async (_: unknown, value: unknown) => void answers.push(value),
  };
}

describe("Agent question card", () => {
  const answered = () => interaction({
    status: "answered",
    answer: { id: "a", answer: { questions: { byQuestionId: { q1: { optionIds: ["night"], text: "" } } } } },
  });

  it("quotes the question with its answer, pointing back at the card", () => {
    const service = threadService();
    const view = render(h(InteractionCard, { interaction: answered(), service }));
    click(replyButton(view));
    assert.equal(service.quotes.length, 1);
    assert.equal(service.quotes[0]?.target.messageId, "interaction:ask-1");
    assert.equal(service.quotes[0]?.excerpt, "Which window?\nNight");
    assert.deepEqual(service.answers, []);
  });

  it("submits the picked option of an open question", async () => {
    const service = threadService();
    const view = render(h(InteractionCard, { interaction: interaction(), service }));
    click(view.querySelectorAll('input[type="radio"]')[1]);
    await act(async () => view.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());
    assert.deepEqual(service.answers, [{ questions: { byQuestionId: { q1: { optionIds: ["night"], text: "" } } } }]);
  });

});

describe("environment variable card", () => {
  function environment(state: string, continuationError = "") {
    host.services.set(IEnvironmentVariable, {
      store: proxy({
        forms: {
          env: {
            request: {
              id: "env", state, continuationError, acceptedInputId: "input",
              fields: [{ name: "RELEASE_TOKEN", description: "Publishes the build" }],
            },
            values: { RELEASE_TOKEN: "typed-value" }, shown: { RELEASE_TOKEN: true },
            pending: false, error: "", note: "",
          },
        },
        loadingIds: {}, loadErrors: {}, dismissingIds: {},
      }),
      ensureRequest() {},
      emptyFields: () => [],
    });
  }

  for (const state of ["pending", "provided"]) {
    it(`quotes names and descriptions but never the typed value (${state})`, () => {
      environment(state);
      const quotes: ReplyQuote[] = [];
      const view = render(h(EnvironmentVariableRequestCard, {
        requestId: "env", cardId: "request-card:environment_variable:env", readOnly: false,
        onReply: (quote: ReplyQuote) => quotes.push(quote),
      }));
      click(replyButton(view));
      assert.match(quotes[0]?.excerpt ?? "", /RELEASE_TOKEN: Publishes the build/);
      assert.doesNotMatch(JSON.stringify(quotes), /typed-value/);
    });
  }

  it("expands a saved request to the names it asked for, without their values", () => {
    environment("provided");
    const view = render(h(EnvironmentVariableRequestCard, { requestId: "env", readOnly: false }));
    click(view.querySelector("[aria-expanded]"));
    assert.equal(view.querySelector("[aria-expanded]")?.getAttribute("aria-expanded"), "true");
    assert.match(view.textContent ?? "", /RELEASE_TOKEN/);
    assert.doesNotMatch(view.innerHTML, /typed-value/);
  });

  it("shows an open request without a form in a read-only conversation", () => {
    environment("pending");
    const view = render(h(EnvironmentVariableRequestCard, { requestId: "env", readOnly: true }));
    assert.match(view.textContent ?? "", /RELEASE_TOKEN/);
    assert.equal(view.querySelectorAll('input, button[type="submit"]').length, 0);
  });
});

describe("browser sign-in card", () => {
  type Tab = { tabId: string; ownerKind: string; isEphemeral?: boolean };

  /** Shows the card in the desktop client when there is a `bridge`, and records what it did. */
  async function signIn(request: Record<string, unknown>, options: {
    cloudTabs?: Tab[]; localTabs?: Tab[]; known?: boolean; imports?: boolean; readOnly?: boolean; web?: boolean;
  } = {}) {
    const did: unknown[] = [];
    const service = {
      store: proxy({
        requests: {
          ask: {
            id: "ask", local: false, tabId: "tab", contextId: "ctx", url: "https://github.com/login", reason: "To read your issues",
            state: "pending", continuation: "", ...request,
          },
        },
        loadingIds: {}, loadErrors: {}, answeringIds: {}, answerErrors: {},
      }),
      ensureRequest() {},
      refreshRequest: async () => void did.push("refresh"),
      answer: async (_: string, outcome: string) => (did.push(outcome), true),
    };
    host.services.set(IBrowserSignIns, service);
    host.services.set(ICloudBrowser, {
      store: proxy({ tabs: options.cloudTabs ?? [], running: true }),
      wantControl: (tab: string) => did.push(["want", tab]),
      handBack: async (tab: string) => (did.push(["back", tab]), "continued"),
    });
    host.services.set(ICompanionSidebar, { store: { scopeKey: "scope" }, open: (_: string, content: { kind: string }) => did.push(["open", content.kind]) });
    if (!options.web) {
      Object.assign(window, { dokodDesktop: { browserPanel: {
        setBounds() {},
        tabsState: async () => ({ tabs: options.localTabs ?? [], activeTabId: null }),
        signInSource: async () => (options.known === false ? null : { browser: "Chrome", site: "github.com" }),
        importSignIn: async (_: unknown, tab: unknown) => (did.push(["import", tab]), options.imports !== false),
        selectTab: async () => true,
        takeover: async (tab: string) => (did.push(["take", tab]), true),
        handback: async (tab: string) => (did.push(["back", tab]), { ok: true }),
      } } });
    }
    cleanups.push(() => void delete (window as { dokodDesktop?: unknown }).dokodDesktop);
    const view = render(h(BrowserSignInRequestCard, { requestId: "ask", readOnly: Boolean(options.readOnly) }));
    await act(async () => {});
    const buttons = () => [...view.querySelectorAll("button")].map((button) => button.textContent!).filter((text) => text.startsWith("common.browserSignIn."));
    const press = (name: string) => act(async () =>
      [...view.querySelectorAll("button")].find((button) => button.textContent === `common.browserSignIn.${name}`)!.click());
    return { view, did, buttons, press };
  }
  const names = (...keys: string[]) => keys.map((key) => `common.browserSignIn.${key}`);

  it("imports into the cloud Browser under the request, and leaves the answer to the client", async () => {
    const card = await signIn({});
    assert.deepEqual(card.buttons(), names("decline", "manual", "import"));
    await card.press("import");
    assert.deepEqual(card.did, [["import", { tabId: "tab", url: "https://github.com/login", cloudRequestId: "ask" }], "refresh"]);
  });

  it("imports into the browser of this Mac, then answers", async () => {
    const localTabs = [{ tabId: "tab", ownerKind: "agent" }];
    const card = await signIn({ local: true }, { localTabs });
    await card.press("import");
    assert.deepEqual(card.did, [["import", { tabId: "tab", url: "https://github.com/login" }], "imported"]);
    const closed = await signIn({ local: true }, { localTabs, imports: false });
    await closed.press("import");
    assert.equal(closed.did.length, 1, "the user closed the dialog");
  });

  it("offers an import only where it can help", async () => {
    assert.deepEqual((await signIn({}, { known: false })).buttons(), names("decline", "manual"));
    assert.deepEqual((await signIn({}, { web: true })).buttons(), names("decline", "manual"));
    const secret = [{ tabId: "tab", ownerKind: "agent", isEphemeral: true }];
    assert.deepEqual((await signIn({}, { cloudTabs: secret })).buttons(), names("decline", "manual"));
  });

  it("gives the user the tab to sign in by hand, and hands it back", async () => {
    const local = await signIn({ local: true }, { localTabs: [{ tabId: "tab", ownerKind: "agent" }] });
    await local.press("manual");
    assert.deepEqual(local.did, [["take", "tab"], ["open", "desktop-browser"]]);
    const cloud = await signIn({}, { web: true });
    await cloud.press("manual");
    assert.deepEqual(cloud.did[0], ["want", "tab"]);
    const held = await signIn({}, { cloudTabs: [{ tabId: "tab", ownerKind: "human" }] });
    assert.deepEqual(held.buttons(), names("decline", "manual", "done"));
    await held.press("done");
    assert.deepEqual(held.did, [["back", "tab"], "refresh"]);
  });

  it("declines, and folds once it is settled", async () => {
    const card = await signIn({});
    await card.press("decline");
    assert.deepEqual(card.did, ["declined"]);
    const done = await signIn({ state: "imported", continuation: "accepted" });
    assert.deepEqual(done.view.querySelectorAll("button").length, 1);
    assert.match(done.view.textContent!, /common\.browserSignIn\.imported/);
    const stuck = await signIn({ state: "declined" });
    await act(async () => [...stuck.view.querySelectorAll("button")].find((button) => button.textContent === "common.environment.continueTask")!.click());
    assert.deepEqual(stuck.did, ["declined"]);
    assert.deepEqual((await signIn({}, { readOnly: true })).buttons(), []);
  });
});
