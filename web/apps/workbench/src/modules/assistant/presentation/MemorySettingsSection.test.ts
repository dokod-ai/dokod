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
  "NodeFilter",
  "HTMLInputElement",
  "HTMLFormElement",
  "HTMLTextAreaElement",
  "PointerEvent",
] as const) {
  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: (window as unknown as Record<string, unknown>)[key],
  });
}
window.HTMLElement.prototype.scrollIntoView = () => {};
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

const I18N_STUB_URL = `data:text/javascript,
export function formatLocaleDateTime(value){return String(value)}
export async function ensureI18nNamespaces(){}
export function t(key){ return key; }
export function useDokodI18n(){ return { t, locale: "zh-CN" }; }
export function formatLocaleNumber(n){ return String(n); }`;
const DI_STUB_URL = `data:text/javascript,
export function createDecorator(id){ return id; }
export function useService(token){
  if (token === "agent-workbench") return globalThis.__testWorkbench;
  return globalThis.__services?.[token] ?? globalThis.__testDocumentsService;
}`;
const AGENT_CONTRACT_STUB_URL =
  'data:text/javascript,export const IAgentWorkbench = "agent-workbench";';
const SOUND_STUB_URL =
  "data:text/javascript,export function playUiSound(){} export function parseUiSoundAttribute(){return null;}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/infra/di") {
      return { url: DI_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../agent/contract") {
      return { url: AGENT_CONTRACT_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound" || specifier === "#sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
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
      if (parsed.pathname.endsWith(".css") || parsed.pathname.endsWith(".svg")) {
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
const { act } = React;
const { proxy } = await import("valtio/vanilla");
const { createRoot } = requireFromWorkbench("react-dom/client") as typeof import("react-dom/client");
const { AssistantDocumentsService } = await import("../application/documents-service.ts");
const { MemorySettingsSection } = await import("./MemorySettingsSection.tsx");

async function mount(element: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const commits: string[] = [];
  await act(async () => {
    root.render(React.createElement(React.Profiler, {
      id: "settings",
      onRender: () => commits.push(document.body.textContent ?? ""),
    }, element));
  });
  return {
    container,
    commits,
    async flush() {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    },
    async unmount() {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    },
  };
}

function createHarness(
  initialFiles: Record<string, string>,
  overrides?: {
    readFile?: (path: string) => { path: string; content: string; size: number; sha256: string };
    startMemoryEdit?: (input: { scope: string; projectKey?: string; instruction: string }) => Promise<never>;
  },
) {
  const reads: string[][] = [];
  const files = new Map(Object.entries(initialFiles));
  const startedEdits: Array<{ scope: string; projectKey?: string; instruction: string }> = [];
  const reverted: Array<{ revision: number; paths?: readonly string[] }> = [];

  const service = new AssistantDocumentsService({
    async listMemoryFiles() {
      return {
        revision: 1,
        updatedAt: "2026-12-18T00:00:00Z",
        files: [...files.entries()].map(([path, content]) => ({
          path,
          sha256: `sha-${path}`,
          size: content.length,
        })),
      };
    },
    async readMemoryFiles(paths) {
      reads.push([...paths]);
      return paths.map((path) => {
        if (overrides?.readFile) return overrides.readFile(path);
        const content = files.get(path) ?? "";
        return { path, content, sha256: content ? `sha-${path}` : "", size: content.length };
      });
    },
    async readMemorySnapshot(paths) {
      return {
        files: paths.map((path) => {
          const content = files.get(path) ?? "";
          return { path, content, sha256: content ? `sha-${path}` : "", size: content.length };
        }),
        manifestFiles: [...files.entries()].map(([path, content]) => ({
          path,
          sha256: `sha-${path}`,
          size: content.length,
        })),
      };
    },
    async startMemoryEdit(input) {
      startedEdits.push(input);
      if (overrides?.startMemoryEdit) {
        return overrides.startMemoryEdit(input);
      }
      return {
        id: "med-1",
        scope: input.scope,
        projectKey: input.projectKey ?? "",
        status: "running",
        errorCode: "",
        errorMessage: "",
        resultRevision: 0,
        changedPaths: [],
        createdAt: "2026-12-18T09:00:00Z",
        finishedAt: "",
      };
    },
    async getMemoryEdit(id) {
      return {
        id,
        scope: "personal",
        projectKey: "",
        status: "completed",
        errorCode: "",
        errorMessage: "",
        resultRevision: 5,
        changedPaths: ["user/profile.md"],
        createdAt: "2026-12-18T09:00:00Z",
        finishedAt: "2026-12-18T09:00:10Z",
      };
    },
    async listActiveMemoryEdits() {
      return [];
    },
    async revertMemoryRevision(revision, paths) {
      reverted.push({ revision, paths });
      return {
        revision: revision + 1,
        changedPaths: [...(paths ?? [])],
        updatedAt: "2026-12-18T09:01:00Z",
        files: [],
      };
    },
  });

  (globalThis as Record<string, unknown>).__testDocumentsService = service;
  const agent = proxy({
    mainRouterConversationId: "main",
    routers: [{ routerConversationId: "main", setupState: "ready", computerId: "cloud", agentKey: "codex", modelSourceId: "api", model: "gpt" }],
  });
  (globalThis as Record<string, unknown>).__services = {
    "personal-assistant": { store: proxy({ agent }) },
  };
  (globalThis as Record<string, unknown>).__testWorkbench = {
    onRealtimeHint: () => () => {},
    computers: { store: proxy({ directory: { computers: [{ computerId: "cloud", status: "running" }] } }) },
    management: {
      agents: () => [],
      store: proxy({
        directory: { phase: "ready" },
        agentsByComputer: { cloud: { codex: {
          management: { state: "installed", account: "signed_out" },
          availability: { status: "available" },
          sourceSummary: [{ modelSourceId: "api", kind: "api" }],
        } } },
      }),
    },
  };

  return { service, startedEdits, reverted, reads, agent };
}

describe("MemorySettingsSection redesign", () => {
  it("keeps the personal draft across setup and sends once the main Agent and model are ready", async () => {
    const h = createHarness({});
    h.agent.mainRouterConversationId = "";
    let opened = 0;
    const openPersonal = () => mount(React.createElement(MemorySettingsSection, {
      initialPath: "user/profile.md",
      onConfigureAssistant: path => { assert.equal(path, "user/profile.md"); opened++; },
    }));
    let view = await openPersonal();
    const input = () => view.container.querySelector<HTMLTextAreaElement>("textarea")!;
    const submit = () => view.container.querySelector<HTMLButtonElement>('[data-testid="memory-edit-submit"]')!;
    const enter = () => input().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    const draft = "  称呼我小李\n我在东京工作  ";
    try {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), draft);
        input().dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => { enter(); });
      assert.deepEqual(h.startedEdits, []);
      assert.equal(opened, 1);
      assert.equal(input().value, draft);
      await view.unmount();
      h.agent.mainRouterConversationId = "main";
      h.agent.routers[0]!.model = "";
      view = await openPersonal();
      assert.equal(input().value, draft);
      await act(async () => submit().click());
      assert.equal(opened, 2);
      assert.deepEqual(h.startedEdits, []);
      assert.deepEqual(h.service.store.lastSubmittedInstruction, {});
      assert.equal(view.container.querySelector('[data-testid="memory-edit-error-banner"]'), null);
      assert.match(view.container.textContent!, /common.chat.composer.setupRequired/);
      await act(async () => {
        h.agent.routers[0]!.model = "gpt";
        h.agent.routers[0]!.setupState = "setup_unusable";
      });
      await act(async () => { enter(); });
      assert.equal(opened, 3);
      assert.deepEqual(h.startedEdits, []);
      await act(async () => { h.agent.routers[0]!.setupState = "unchecked"; });
      assert.doesNotMatch(view.container.textContent!, /common.chat.composer.setupRequired/);
      assert.equal(input().value, draft);
      await act(async () => { enter(); });
      assert.deepEqual(h.startedEdits, [{ scope: "personal", instruction: draft.trim() }]);
      assert.equal(input().value, "");
    } finally {
      await view.unmount();
      h.service.dispose();
    }
  });

  it("retries a failed project preload when the stored body has an older SHA", async () => {
    const path = "projects/example/PROJECT.md";
    let calls = 0;
    const h = createHarness({ [path]: "new" }, {
      readFile(path) {
        if (++calls === 2) throw new Error("offline");
        if (calls === 1) return { path, content: "old", sha256: "old", size: 3 };
        return { path, content: "new", sha256: `sha-${path}`, size: 3 };
      },
    });
    try {
      await h.service.loadMemoryFiles([path]);
      await h.service.refresh();
      const warm = h.service.ensureMemoryFiles([path], true);
      const open = h.service.ensureMemoryFiles([path]);
      await Promise.all([warm, open]);
      assert.equal(calls, 3);
      assert.equal(h.service.store.fileDrafts[path]?.base?.content, "new");
    } finally { h.service.dispose(); }
  });

  it("shows Configure button opening assistant settings when memory edit fails with host_not_ready", async () => {
    const { DokodServerError } = await import("@dokod/sdk");
    const h = createHarness(
      { "user/profile.md": "- Prefer Go\n" },
      {
        async startMemoryEdit() {
          throw new DokodServerError("host not ready", 200, "FAILED_PRECONDITION");
        },
      },
    );
    let configureCalls = 0;

    const view = await mount(
      React.createElement(MemorySettingsSection, {
        initialPath: "user/profile.md",
        onConfigureAssistant: () => {
          configureCalls += 1;
        },
      }),
    );
    await view.flush();

    await act(async () => {
      await h.service.submitMemoryEdit("personal", "记住我喜欢用 Go");
    });
    await view.flush();

    const errorBanner = view.container.querySelector('[data-testid="memory-edit-error-banner"]');
    assert.ok(errorBanner);
    const configureBtn = errorBanner.querySelector<HTMLButtonElement>(
      '[data-testid="memory-edit-configure-button"]',
    );
    assert.ok(configureBtn, "Expected Configure button for host_not_ready error");
    assert.equal(configureBtn.textContent, "assistant.documents.edit.configure");

    await act(async () => {
      configureBtn.click();
    });
    assert.equal(configureCalls, 1);

    await view.unmount();
    h.service.dispose();
  });

});
