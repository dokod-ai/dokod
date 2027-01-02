import { registerWorkbenchError } from "../../../../scripts/resolveWorkbenchError.mjs";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const esbuild = createRequire(new URL("../../../../../package.json", import.meta.url))("esbuild") as typeof import("esbuild");
const { JSDOM } = createRequire(new URL("../../../../package.json", import.meta.url))("jsdom") as typeof import("jsdom");
const REACT_URL = import.meta.resolve("react");

const STUBS: Record<string, string> = {
  "@dokod/infra/di": "export function createDecorator(id){return {id};} export function useService(tok){return globalThis.__testServices?.get(tok);}",
  "@dokod/ui-system/components/sonner": "export const toastCalls=[]; export const toast={error(m){toastCalls.push(['error',String(m)]);},success(m){toastCalls.push(['success',String(m)]);}};",
  "@dokod/ui-system/components/button": `import React from '${REACT_URL}'; export const Button=({children,...p})=>React.createElement('button',p,children);`,
  "@dokod/ui-system/components/bare-icon-button": `import React from '${REACT_URL}'; export const BareIconButton=({children,...p})=>React.createElement('button',p,children);`,
  "@dokod/ui-system/components/content-loading-skeleton": "export const ContentLoadingSkeleton=()=>null;",
  "@dokod/ui-system/components/skeleton": "export const Skeleton=()=>null;",
  "@dokod/ui-system/components/status-dot": "export const StatusDot=()=>null;",
  "@dokod/ui-system/icons/system-icons": "export const ArrowLeftIcon=()=>null,ArrowRightIcon=()=>null,CollapseLinedIcon=()=>null,DashboardIcon=()=>null,FileIcon=()=>null,MaximizeIcon=()=>null,ReplyIcon=()=>null,RestoreIcon=()=>null,TaskIcon=()=>null;",
};
const SUFFIX_STUBS: Array<[string, string]> = [
  ["/i18n", "export const t=k=>k,useDokodI18n=()=>({t,locale:'en'}),formatLocaleDateTime=v=>String(v??''),formatLocaleNumber=String,getDokodLocale=()=>'en';"],
  ["/SubTaskSidebarConfig", "export const preloadSubTaskSidebar=()=>{};"],
  ["/ChatLayout", `import React from '${REACT_URL}'; export const AgentAvatar=()=>null,AgentTimelineViewport=({children})=>React.createElement('div',null,children);`],
  ["/ChatMarkdown", `import React from '${REACT_URL}'; export const AgentMarkdownArtifactContext=React.createContext(null),AgentMarkdownArtifactFooterContext=React.createContext(null),AgentMarkdownMediaPreviewContext=React.createContext(null);`],
  ["/ConversationMessages", "export const AgentConversationFlow=()=>null,AgentTranscriptSkeleton=()=>null;"],
  ["/chat/conversation", "export const projectDokodConversation=()=>({items:[]}),conversationMessageText=()=>'';"],
  ["/RunDeliverableCards", "export const ArtifactCardFooter=()=>null;"],
  ["/HistoricalUserInput", "export const HistoricalUserInput=()=>null;"],
  ["/drive/presentation", "export const preloadDriveItemViewerDialog=()=>{},DriveSaveAction=()=>null;"],
  ["/web-preview/presentation", "export const preloadAttachmentPreviewPanel=()=>{};"],
  ["/CompanionPanelHeader", `import React from '${REACT_URL}'; export const CompanionPanelHeader=({actions})=>React.createElement('header',null,actions);`],
  ["/PanelPinButton", "export const PanelPinButton=()=>null;"],
  ["/AssistantMessageFooter", "export const AssistantMessageFooter=()=>null;"],
  ["/MessageActionTooltip", "export const messageCopyFeedback=()=>({});"],
  ["/useCopyFeedback", "export const useCopyFeedback=()=>({copied:false,copy(){}});"],
  ["/QuickTooltip", `import React from '${REACT_URL}'; export const QuickTooltip=({children})=>React.createElement(React.Fragment,null,children);`],
];

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in STUBS) return { url: `data:text/javascript,${encodeURIComponent(STUBS[specifier]!)}`, shortCircuit: true };
    const suffix = SUFFIX_STUBS.find(([end]) => specifier.endsWith(end));
    if (suffix) return { url: `data:text/javascript,${encodeURIComponent(suffix[1])}`, shortCircuit: true };
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\.[a-z0-9]+$/i.test(specifier) && context.parentURL?.startsWith("file:")) {
      const base = new URL(specifier, context.parentURL);
      for (const candidate of [`${base.href}.ts`, `${base.href}.tsx`, `${base.href}/index.ts`]) {
        if (existsSync(fileURLToPath(candidate))) return { url: pathToFileURL(fileURLToPath(candidate)).href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const p = new URL(url).pathname;
      if ((p.endsWith(".ts") || p.endsWith(".tsx")) && !p.includes("/node_modules/")) {
        const filePath = fileURLToPath(url);
        const { code } = esbuild.transformSync(readFileSync(filePath, "utf8"), {
          loader: p.endsWith(".tsx") ? "tsx" : "ts", format: "esm", jsx: "automatic", sourcefile: filePath, target: "es2022",
        });
        return { format: "module", source: code, shortCircuit: true };
      }
    }
    return nextLoad(url, context);
  },
});
registerWorkbenchError();

const React = await import("react");
const { createRoot } = await import("react-dom/client");
const { IAgentWorkbench } = await import("../contract.ts");
const { IDriveItemViewer } = await import("../../drive/contract.ts");
const { IWebPreview } = await import("../../web-preview/contract.ts");
const { SubTaskCard } = await import("./SubTaskCard.tsx");
const { SubTaskSidebarPanel } = await import("./SubTaskSidebarPanel.tsx");
const sonnerStub = (await import("@dokod/ui-system/components/sonner" as string)) as { toastCalls: Array<[string, string]> };

async function assertStopSurvivesUnmount(childId: string, render: () => React.ReactElement) {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", { url: "https://workbench.example/" });
  const prev = { window: globalThis.window, document: globalThis.document, HTMLElement: globalThis.HTMLElement, Node: globalThis.Node, IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT };
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  sonnerStub.toastCalls.length = 0;

  const running = { childThreadId: childId, title: "Task", state: "running", agentKey: "codex", conversation: { messages: [], runs: [], hasMore: false, nextHistoryCursor: "" }, files: [] };
  const readGate = Promise.withResolvers<typeof running>();
  const stopGate = Promise.withResolvers<typeof running>();
  const stopSignals: AbortSignal[] = [];

  (globalThis as Record<string, unknown>).__testServices = new Map<unknown, unknown>([
    [IAgentWorkbench, {
      onRealtimeHint: () => () => undefined,
      previewAttachments: { peekContent: () => null, resolveContent: async () => null, markPreviewFailed: () => undefined },
      subTask: () => readGate.promise,
      stopSubTask: (_root: string, _child: string, signal: AbortSignal) => { stopSignals.push(signal); return stopGate.promise; },
    }],
    [IWebPreview, { openAttachment: () => undefined }],
    [IDriveItemViewer, { downloadAttachmentInput: async () => undefined, openAttachment: () => undefined, openImageUrl: () => undefined }],
  ]);

  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  try {
    await React.act(async () => { root.render(render()); });
    await React.act(async () => { readGate.resolve(running); await readGate.promise; });

    const stopBtn = [...container.querySelectorAll("button")].find(b => b.textContent?.includes("agent.conversation.taskTrace.stopTask"));
    assert.ok(stopBtn);
    await React.act(async () => { stopBtn.click(); });
    assert.equal(stopSignals.length, 1);

    await React.act(async () => { root.unmount(); });
    assert.equal(stopSignals[0]?.aborted, false);

    stopGate.resolve({ ...running, state: "cancel_requested" });
    await stopGate.promise;
    await new Promise<void>(r => setImmediate(r));
    assert.deepEqual(sonnerStub.toastCalls, []);
  } finally {
    delete (globalThis as Record<string, unknown>).__testServices;
    dom.window.close();
    Object.assign(globalThis, prev);
  }
}

describe("SubTask stop write abort isolation", () => {
  it("SubTaskCard unmount keeps stopSubTask alive and suppresses post-unmount toasts", () =>
    assertStopSurvivesUnmount("child-1", () =>
      React.createElement(SubTaskCard, { rootThreadId: "root-1", childId: "child-1", readOnly: false, onOpen: () => undefined })));

  it("SubTaskSidebarPanel unmount keeps stopSubTask alive and suppresses post-unmount toasts", () =>
    assertStopSurvivesUnmount("child-2", () =>
      React.createElement(SubTaskSidebarPanel, {
        scopeKey: "home", rootThreadId: "root-1", childId: "child-2", compact: false, maximized: false,
        onToggleMaximized: () => undefined, onBack: () => undefined, onOpenSubTask: () => undefined,
      })));
});
