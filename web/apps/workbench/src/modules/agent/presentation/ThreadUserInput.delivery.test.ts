import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import type { ConversationMessage, HistoricalAttachmentService, PendingInput, ThreadService } from "../contract";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){if(key==='agent.composer.recovery.unconfirmedBadge')return '未确认送达';if(key==='agent.composer.queue.guidanceWaiting')return '等待读取';return key;} export function useDokodI18n(){return {t, locale:'zh-CN'};} export function formatLocaleDateTime(v){return String(v??'');} export async function ensureI18nNamespaces(){}";
const SOUND_STUB_URL = "data:text/javascript,export function playUiSound(){}";
const DI_STUB_URL = `data:text/javascript,${encodeURIComponent(`
  import { proxy } from "${import.meta.resolve("valtio/vanilla")}";
  const viewer = { store: proxy({ downloadingIds: {} }), openGallery() {}, openAttachment() {} };
  export function useService() { return viewer; }
  export function createServiceIdentifier(id) { return id; }
  export function createDecorator(id) { return id; }
`)}`;
const SDK_STUB_URL =
  "data:text/javascript,export const dokodRequestTimeoutMs = 10000; export class DokodClientError extends Error {} export class DokodServerError extends Error {} export class UploadVerificationError extends Error {} export const planLimitOf = () => null; export const planRefusalOf = () => null; export class DriveLinkValidationError extends Error {} export async function downloadFileContent(){return new ArrayBuffer(0);}";
const DRIVE_PRES_STUB_URL =
  "data:text/javascript,export function preloadDriveItemViewerDialog(){} export function DriveSaveAction(){return null}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/ui-system/sound") {
      return { url: SOUND_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/infra/di") {
      return { url: DI_STUB_URL, shortCircuit: true };
    }
    if (specifier === "@dokod/sdk" || specifier.startsWith("@dokod/sdk/")) {
      return { url: SDK_STUB_URL, shortCircuit: true };
    }
    if (specifier === "../../drive/presentation") {
      return { url: DRIVE_PRES_STUB_URL, shortCircuit: true };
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
      if (parsed.pathname.endsWith("/shared/chat/ConversationMessages.tsx")) {
        return {
          format: "module",
          source: "export function ConversationImageContextMenu({ children }){ return children; }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/shared/chat/ChatMarkdown.tsx")) {
        return {
          format: "module",
          source:
            "import { createContext, createElement } from 'react'; export const AgentMarkdownArtifactContext = createContext(null); export const AgentMarkdownMediaPreviewContext = createContext(null); export function AgentMessageMarkdown({ content }){ return createElement('p', null, content); } export function usePreviewMediaRef(){ return null; }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/modules/agent/presentation/ReplyQuote.tsx")) {
        return {
          format: "module",
          source:
            "export function LeadingMessageQuotes(){ return null; } export function ReplyQuote(){ return null; }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith("/modules/agent/presentation/AutomationUserBubble.tsx")) {
        return {
          format: "module",
          source: "export function AutomationUserBubble(){ return null; }",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith(".css")) {
        return {
          format: "module",
          source: "export default '';",
          shortCircuit: true,
        };
      }
      if (parsed.pathname.endsWith(".svg")) {
        return {
          format: "module",
          source: "export default 'data:image/svg+xml,<svg/>';",
          shortCircuit: true,
        };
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
        return {
          format: "module",
          source: transformed.code,
          shortCircuit: true,
        };
      }
    }
    return nextLoad(url, context);
  },
});

const React = requireFromWorkbench("react") as typeof import("react");
const { renderToStaticMarkup } = requireFromWorkbench("react-dom/server") as typeof import("react-dom/server");
const { TooltipProvider } = (await import(
  "@dokod/ui-system/components/tooltip"
)) as typeof import("@dokod/ui-system/components/tooltip");
const { ThreadUserInput } = await import("./ThreadUserInput.tsx");

function renderOptimisticBubble(pending: PendingInput): string {
  const historicalAttachments = {
    store: proxy({ items: {}, localPreviews: {} }),
    peekContent() {
      return undefined;
    },
  } as unknown as HistoricalAttachmentService;

  const threadService = {
    store: proxy({
      messages: [],
      pendingInputs: [pending],
    }),
    historicalAttachments,
  } as unknown as ThreadService;

  const message: ConversationMessage = {
    id: `client-submit:user:${pending.id}`,
    threadId: "t-delivery-1",
    runId: "client-submit:run:1",
    commandId: "",
    ordinal: "0",
    version: "0",
    role: "user",
    kind: "text",
    status: pending.status,
    optimisticPrompt: true,
    input: {
      inputId: pending.id,
      text: pending.text,
      content: [{ type: "text", text: pending.text }],
    },
    occurredAtUnixMs: String(pending.createdAtUnixMs),
    createdAtUnixMs: String(pending.createdAtUnixMs),
  };

  return renderToStaticMarkup(
    React.createElement(
      TooltipProvider,
      null,
      React.createElement(ThreadUserInput, {
        message,
        service: threadService,
        onLinkClick: () => {},
      }),
    ),
  );
}

describe("ThreadUserInput delivery status presentation", () => {
  it("suppresses the red unconfirmed badge and unconfirmed bubble state while automatic reconciliation is in flight", () => {
    const html = renderOptimisticBubble({
      id: "input-reconciling-1",
      text: "自动补查中",
      status: "unconfirmed",
      reconciling: true,
      error: "network timeout",
      createdAtUnixMs: 1_760_000_000_000,
      transcriptAnchorOrdinal: 1,
      attachments: [],
    });

    assert.doesNotMatch(html, /data-delivery-state="unconfirmed"/);
    assert.doesNotMatch(html, /dokod-user-delivery-status/);
    assert.doesNotMatch(html, /未确认送达/);
  });

  it("renders the red unconfirmed badge and unconfirmed bubble state after automatic reconciliation fails", () => {
    const html = renderOptimisticBubble({
      id: "input-unconfirmed-1",
      text: "补查失败后",
      status: "unconfirmed",
      reconciling: false,
      error: "network timeout",
      createdAtUnixMs: 1_760_000_000_000,
      transcriptAnchorOrdinal: 1,
      attachments: [],
    });

    assert.match(html, /class="thread-user-message chat-input-bubble"[^>]*data-delivery-state="unconfirmed"/);
    assert.match(html, /class="dokod-user-delivery-status"[^>]*role="status"/);
    assert.match(html, /<svg\b/);
    assert.match(html, /未确认送达/);
  });

  it("renders the red unconfirmed badge fail-safely when reconciling is omitted", () => {
    const html = renderOptimisticBubble({
      id: "input-unconfirmed-legacy-1",
      text: "旧状态对象",
      status: "unconfirmed",
      error: "network timeout",
      createdAtUnixMs: 1_760_000_000_000,
      transcriptAnchorOrdinal: 1,
      attachments: [],
    });

    assert.match(html, /class="thread-user-message chat-input-bubble"[^>]*data-delivery-state="unconfirmed"/);
    assert.match(html, /class="dokod-user-delivery-status"[^>]*role="status"/);
    assert.match(html, /未确认送达/);
  });

  it("renders a waiting status on unread guidance and hides it once delivered", () => {
    const unreadHtml = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ThreadUserInput, {
          message: {
            id: "msg-guidance-1",
            threadId: "t-delivery-1",
            runId: "run-1",
            commandId: "steer:ps:g-1",
            ordinal: "2",
            version: "2",
            role: "user",
            kind: "text",
            status: "completed",
            guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_UNSPECIFIED" },
            input: {
              inputId: "g-1",
              text: "回复11",
              content: [{ type: "text", text: "回复11" }],
            },
            occurredAtUnixMs: "1760000000000",
            createdAtUnixMs: "1760000000000",
          },
          service: {
            store: proxy({
              pendingInputs: [],
              messages: [],
              runs: [],
              thread: { id: "t-delivery-1", origin: "task", status: "open" },
            }),
            historicalAttachments: {} as never,
            localAttachmentFile: () => undefined,
          } as unknown as ThreadService,
          onLinkClick: () => {},
        }),
      ),
    );
    assert.match(unreadHtml, /class="dokod-user-guidance-status"[^>]*role="status"/);
    assert.match(unreadHtml, /等待读取/);

    const deliveredHtml = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(ThreadUserInput, {
          message: {
            id: "msg-guidance-1",
            threadId: "t-delivery-1",
            runId: "run-1",
            commandId: "steer:ps:g-1",
            ordinal: "4",
            version: "4",
            role: "user",
            kind: "text",
            status: "completed",
            guidance: { outcome: "CONVERSATION_GUIDANCE_OUTCOME_DELIVERED" },
            input: {
              inputId: "g-1",
              text: "回复11",
              content: [{ type: "text", text: "回复11" }],
            },
            occurredAtUnixMs: "1760000000000",
            createdAtUnixMs: "1760000000000",
          },
          service: {
            store: proxy({
              pendingInputs: [],
              messages: [],
              runs: [],
              thread: { id: "t-delivery-1", origin: "task", status: "open" },
            }),
            historicalAttachments: {} as never,
            localAttachmentFile: () => undefined,
          } as unknown as ThreadService,
          onLinkClick: () => {},
        }),
      ),
    );
    assert.doesNotMatch(deliveredHtml, /dokod-user-guidance-status/);
    assert.doesNotMatch(deliveredHtml, /等待读取/);
  });
});
