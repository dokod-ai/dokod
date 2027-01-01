import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { proxy } from "valtio/vanilla";
import type { ConversationMessage, HistoricalAttachment, HistoricalAttachmentService, ThreadService } from "../contract";

const requireFromWeb = createRequire(new URL("../../../../../package.json", import.meta.url));
const requireFromWorkbench = createRequire(new URL("../../../../package.json", import.meta.url));
const esbuild = requireFromWeb("esbuild") as typeof import("esbuild");

const I18N_STUB_URL =
  "data:text/javascript,export function t(key, params){if(key==='agent.historicalInput.previewAria')return '预览 '+(params?.name??'');if(key==='agent.deliverables.downloadAria')return '下载 '+(params?.name??'');if(key==='agent.deliverables.download')return '下载';if(key==='agent.historicalInput.retryFetch')return '重新获取';if(key==='agent.conversation.fileFallbackName')return '文件';if(key==='agent.composer.uploading')return '上传中';if(key==='agent.composer.uploadFailed')return '上传失败';return key;} export function useDokodI18n(){return {t, locale:'zh-CN'};} export function formatLocaleDateTime(v){return String(v??'');} export async function ensureI18nNamespaces(){}";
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
const {
  clearVideoPosterCache,
  extractVideoPoster,
  storeVideoPoster,
} = await import("../../../shared/chat/videoPosterCache.ts");
const { HistoricalUserInput } = await import("./HistoricalUserInput.tsx");
const { PendingInitialDraftUserMessage, ThreadUserInput } = await import("./ThreadUserInput.tsx");

function createAttachmentService(options?: {
  items?: Record<string, HistoricalAttachment>;
  localPreviews?: Record<string, string>;
}): { service: HistoricalAttachmentService; preparedIds: string[] } {
  const preparedIds: string[] = [];
  const store = proxy<{
    items: Record<string, HistoricalAttachment>;
    localPreviews: Record<string, string>;
  }>({
    items: options?.items ?? {},
    localPreviews: options?.localPreviews ?? {},
  });
  const service: HistoricalAttachmentService = {
    store,
    setLocalPreview(id, url) {
      store.localPreviews[id] = url;
    },
    releaseLocalPreview(id) {
      delete store.localPreviews[id];
    },
    markPreviewFailed() {},
    async prepare(id) {
      preparedIds.push(id);
    },
    async prepareDetails(id) {
      preparedIds.push(id);
    },
    async resolveMany() {},
    peekContent(id) {
      const item = store.items[id];
      if (!item || item.status !== "ready" || !item.url) return null;
      return {
        url: item.url,
        fileName: item.name ?? "",
        mimeType: item.mimeType ?? "",
        width: item.width,
        height: item.height,
        durationMs: item.durationMs,
      };
    },
    async resolveDownload() { throw new Error("Unexpected download"); },
    async resolveContent(id) {
      const item = store.items[id];
      return {
        url: item?.url ?? "",
        fileName: item?.name ?? "",
        mimeType: item?.mimeType ?? "",
      };
    },
  };
  return { service, preparedIds };
}

afterEach(() => {
  clearVideoPosterCache();
});

describe("HistoricalUserInput file cards", () => {
  it("shows readable type and size or an error below the extension-preserving name, with no raw MIME or inline download button", () => {
    const mimeType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const { service, preparedIds } = createAttachmentService({
      items: {
        ready: {
          status: "ready",
          error: "",
          sizeBytes: "1536",
          mimeType,
          url: "https://cdn.test/report.docx",
        },
        failed: { status: "error", error: "网络超时", sizeBytes: "1024" },
      },
    });
    const html = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(HistoricalUserInput, {
          service,
          message: {
            role: "user",
            input: {
              content: [
                { type: "file", attachmentId: "ready", name: "示例报告.docx", mimeType },
                { type: "file", attachmentId: "failed", name: "第一版.doc", mimeType: "application/msword" },
                { type: "file", attachmentId: "unknown", name: "README", mimeType: "text/plain" },
              ],
            },
          },
        }),
      ),
    );

    const text = html.replace(/<[^>]*>/g, "");
    assert.match(text, /示例报告\.docxDOCX(?!, )/);
    assert.match(text, /第一版\.doc网络超时/);
    assert.match(text, /READMETXT/);
    assert.doesNotMatch(text, /application\/|text\/plain/);
    assert.match(html, /<bdi[^>]*dir="ltr">\.docx<\/bdi>/);
    assert.match(html, /预览 示例报告\.docx/);
    assert.equal(html.includes(">下载<"), false);
    assert.equal(html.includes("获取文件"), false);
    assert.match(html, /aria-label="重新获取"/);
    assert.deepEqual(preparedIds, []);
  });
});

describe("HistoricalUserInput video attachment poster preview", () => {
  it("renders a video poster card with play button, bounded portrait size, duration badge, and no inline download button", () => {
    storeVideoPoster(
      "https://cdn.test/portrait.mp4",
      {
        posterUrl: "data:image/jpeg;base64,PORTRAITFRAME",
        width: 1080,
        height: 1920,
        durationSec: 6,
      },
      "att-video-1",
    );
    const { service, preparedIds } = createAttachmentService({
      items: {
        "att-video-1": {
          status: "ready",
          error: "",
          name: "screen-recording.mp4",
          mimeType: "video/mp4",
          url: "https://cdn.test/portrait.mp4",
        },
      },
    });
    const message: Pick<ConversationMessage, "role" | "input"> = {
      role: "user",
      input: {
        text: "请帮我看一下这段录屏",
        content: [
          {
            type: "file",
            attachmentId: "att-video-1",
            name: "screen-recording.mp4",
            mimeType: "video/mp4",
          },
          { type: "text", text: "请帮我看一下这段录屏" },
        ],
      },
    };

    const html = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(HistoricalUserInput, { message, service }),
      ),
    );

    assert.match(html, /class="dokod-input-videos"/);
    assert.match(html, /class="dokod-historical-video"[^>]*data-loaded="true"/);
    assert.match(html, /--chat-video-thumb-width:101px;--chat-video-thumb-height:180px/);
    assert.match(
      html,
      /<img[^>]*src="data:image\/jpeg;base64,PORTRAITFRAME"[^>]*class="dokod-historical-video__poster"/,
    );
    assert.match(html, /class="dokod-historical-video__play"/);
    assert.match(html, /class="dokod-historical-video__duration"[^>]*>0:06<\/span>/);
    assert.equal(html.includes("dokod-historical-video__download"), false);
    assert.match(html, /aria-label="预览 screen-recording\.mp4"/);
    assert.equal(html.includes('class="dokod-historical-attachment"'), false);
    assert.deepEqual(preparedIds, []);
  });

  it("omits the duration badge when duration metadata is unavailable", () => {
    storeVideoPoster(
      "https://cdn.test/nodur.mov",
      {
        posterUrl: "data:image/jpeg;base64,NODUR",
        width: 1920,
        height: 1080,
      },
      "att-video-nodur",
    );
    const { service } = createAttachmentService({
      items: {
        "att-video-nodur": {
          status: "ready",
          error: "",
          name: "clip.mov",
          mimeType: "application/octet-stream",
          url: "https://cdn.test/nodur.mov",
        },
      },
    });

    const html = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(HistoricalUserInput, {
          message: {
            role: "user",
            input: {
              content: [
                {
                  type: "file",
                  attachmentId: "att-video-nodur",
                  name: "clip.mov",
                  mimeType: "",
                },
              ],
            },
          },
          service,
        }),
      ),
    );

    assert.match(html, /class="dokod-historical-video"[^>]*data-loaded="true"/);
    assert.equal(html.includes("dokod-historical-video__duration"), false);
  });

  it("falls back cleanly to the generic attachment card when loading or poster decoding fails", async () => {
    // Trigger a cached failure for this URL in headless Node (document is undefined).
    const failedUrl = "https://cdn.test/corrupt.mp4";
    assert.equal(await extractVideoPoster(failedUrl, { artifactKey: "att-failed-decode" }), null);

    const { service: decodeFailService } = createAttachmentService({
      items: {
        "att-failed-decode": {
          status: "ready",
          error: "",
          name: "corrupt.mp4",
          mimeType: "video/mp4",
          url: failedUrl,
        },
      },
    });
    const decodeFailHtml = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(HistoricalUserInput, {
          message: {
            role: "user",
            input: {
              content: [
                {
                  type: "file",
                  attachmentId: "att-failed-decode",
                  name: "corrupt.mp4",
                  mimeType: "video/mp4",
                },
              ],
            },
          },
          service: decodeFailService,
        }),
      ),
    );

    assert.match(decodeFailHtml, /class="dokod-historical-attachment"/);
    assert.match(decodeFailHtml, /aria-label="预览 corrupt\.mp4"/);
    assert.equal(decodeFailHtml.includes('aria-label="下载 corrupt.mp4"'), false);
    assert.equal(decodeFailHtml.includes("dokod-historical-video"), false);

    // Also verify service fetch error falls back cleanly with retry action.
    const { service: errorService } = createAttachmentService({
      items: {
        "att-fetch-err": {
          status: "error",
          error: "网络超时",
          name: "timeout.webm",
          mimeType: "video/webm",
        },
      },
    });
    const fetchErrorHtml = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(HistoricalUserInput, {
          message: {
            role: "user",
            input: {
              content: [
                {
                  type: "file",
                  attachmentId: "att-fetch-err",
                  name: "timeout.webm",
                  mimeType: "video/webm",
                },
              ],
            },
          },
          service: errorService,
        }),
      ),
    );

    assert.match(fetchErrorHtml, /class="dokod-historical-attachment"[^>]*data-error="true"/);
    assert.match(fetchErrorHtml, /aria-label="重新获取"/);
    assert.match(fetchErrorHtml, /网络超时/);
    assert.equal(fetchErrorHtml.includes("dokod-historical-video"), false);
  });

  it("keeps non-video files on the generic attachment card and does not eagerly prepare offscreen videos", () => {
    const { service, preparedIds } = createAttachmentService();
    const html = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(HistoricalUserInput, {
          message: {
            role: "user",
            input: {
              content: [
                {
                  type: "file",
                  attachmentId: "att-pdf",
                  name: "architecture.pdf",
                  mimeType: "application/pdf",
                },
                {
                  type: "file",
                  attachmentId: "att-offscreen-video",
                  name: "offscreen.mp4",
                  mimeType: "video/mp4",
                },
              ],
            },
          },
          service,
        }),
      ),
    );

    assert.match(html, /class="dokod-input-files"/);
    assert.match(html, /class="dokod-historical-attachment"/);
    assert.match(html, /architecture\.pdf/);
    assert.match(html, />PDF</);
    assert.equal(html.includes("下载 architecture.pdf"), false);
    assert.equal(html.includes("获取文件"), false);
    assert.match(html, /class="dokod-historical-video"[^>]*data-loaded="false"/);
    assert.deepEqual(preparedIds, []);
  });

  it("unifies all non-visual file types in a horizontal wrap cluster with readable type labels and no inline download buttons", () => {
    const { service } = createAttachmentService();
    const html = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(HistoricalUserInput, {
          message: {
            role: "user",
            input: {
              content: [
                {
                  type: "file",
                  attachmentId: "att-zip",
                  name: "Doko-IP造型优化任务交接包.zip",
                  mimeType: "application/x-zip-compressed",
                  sizeBytes: 2_516_582,
                },
                {
                  type: "file",
                  attachmentId: "att-md",
                  name: "Doko-IP造型优化任务交接文档.md",
                  mimeType: "application/octet-stream",
                  sizeBytes: 18_636,
                },
                {
                  type: "file",
                  attachmentId: "att-audio",
                  name: "interview-clip.mp3",
                  mimeType: "audio/mpeg",
                  sizeBytes: 4_299_162,
                },
                {
                  type: "file",
                  attachmentId: "att-sheet",
                  name: "metrics.xlsx",
                  mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                  sizeBytes: 860_160,
                },
                {
                  type: "file",
                  attachmentId: "att-bin",
                  name: "installer.dmg",
                  mimeType: "application/octet-stream",
                  sizeBytes: 15_728_640,
                },
                { type: "text", text: "我想让你接手这个任务" },
              ],
            },
          },
          service,
        }),
      ),
    );

    assert.match(html, /class="dokod-input-files"/);
    assert.match(html, /Doko-IP造型优化任务交接包\.zip/);
    assert.match(html, />ZIP</);
    assert.match(html, /Doko-IP造型优化任务交接文档\.md/);
    assert.match(html, />Markdown</);
    assert.match(html, /interview-clip\.mp3/);
    assert.match(html, />MP3</);
    assert.match(html, /metrics\.xlsx/);
    assert.match(html, />XLSX</);
    assert.match(html, /installer\.dmg/);
    assert.match(html, />DMG</);
    assert.equal(html.includes("application/x-zip-compressed"), false);
    assert.equal(html.includes("application/octet-stream"), false);
    assert.equal(html.includes("dokod-historical-attachment__action"), false);
    assert.equal(html.includes("·"), false);
  });
});

describe("ThreadUserInput optimistic video attachment preview", () => {
  it("renders a pending video poster card when a local video preview is available", () => {
    const localVideoUrl = "blob:local-demo-video";
    storeVideoPoster(localVideoUrl, {
      posterUrl: "data:image/jpeg;base64,OPTIMISTICFRAME",
      width: 1280,
      height: 720,
      durationSec: 14,
    });
    const { service: historicalAttachments } = createAttachmentService();
    const threadStore = proxy({
      messages: [],
      pendingInputs: [
        {
          id: "submit-video-1",
          text: "发送中",
          status: "uploading",
          error: "",
          createdAtUnixMs: 1_760_000_000_000,
          transcriptAnchorOrdinal: 1,
          attachments: [
            {
              id: "draft-v1",
              name: "demo.mp4",
              mimeType: "video/mp4",
              type: "file",
              status: "uploading",
              videoPreviewUrl: localVideoUrl,
            },
            {
              id: "draft-doc",
              name: "notes.pdf",
              mimeType: "application/pdf",
              type: "file",
              status: "uploading",
            },
          ],
        },
      ],
    });
    const threadService = {
      store: threadStore,
      historicalAttachments,
    } as unknown as ThreadService;

    const message: ConversationMessage = {
      id: "client-submit:user:submit-video-1",
      threadId: "t-1",
      runId: "r-1",
      commandId: "",
      ordinal: "0",
      version: "0",
      role: "user",
      kind: "text",
      status: "uploading",
      optimisticPrompt: true,
      input: {
        inputId: "submit-video-1",
        text: "发送中",
        content: [
          { type: "file", name: "demo.mp4" },
          { type: "file", name: "notes.pdf" },
          { type: "text", text: "发送中" },
        ],
      },
      occurredAtUnixMs: "1760000000000",
      createdAtUnixMs: "1760000000000",
    };

    const html = renderToStaticMarkup(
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

    assert.match(html, /class="dokod-historical-video dokod-pending-video"[^>]*data-loaded="true"/);
    assert.match(html, /src="data:image\/jpeg;base64,OPTIMISTICFRAME"/);
    assert.match(html, /class="dokod-historical-video__duration"[^>]*>0:14<\/span>/);
    assert.match(html, /class="dokod-historical-attachment"[^>]*data-uploading="true"/);
    assert.match(html, /class="dokod-historical-attachment__name flex"[^>]*><span class="truncate">notes<\/span><bdi[^>]*>\.pdf<\/bdi><\/strong>/);
    assert.match(html, />上传中, PDF</);
    assert.doesNotMatch(html, /dokod-artifact-card-footer|drive\.uploads\.phases\.uploading/);
  });

  it("omits synthetic filename text when sending a video-only optimistic message", () => {
    const localVideoUrl = "blob:local-only-video";
    storeVideoPoster(localVideoUrl, {
      posterUrl: "data:image/jpeg;base64,ONLYVIDEOFRAME",
      width: 1280,
      height: 720,
      durationSec: 9,
    });
    const { service: historicalAttachments } = createAttachmentService();
    const threadService = {
      store: proxy({
        messages: [],
        pendingInputs: [{
          id: "submit-video-only-1",
          text: "",
          status: "uploading",
          error: "",
          createdAtUnixMs: 1_760_000_000_000,
          transcriptAnchorOrdinal: 1,
          attachments: [{
            id: "draft-v-only",
            name: "Screen Recording 2026-12-20.mov",
            mimeType: "video/quicktime",
            type: "file",
            status: "uploading",
            videoPreviewUrl: localVideoUrl,
          }],
        }],
      }),
      historicalAttachments,
    } as unknown as ThreadService;
    const message: ConversationMessage = {
      id: "client-submit:user:submit-video-only-1",
      threadId: "t-1",
      runId: "r-1",
      commandId: "",
      ordinal: "0",
      version: "0",
      role: "user",
      kind: "text",
      status: "uploading",
      optimisticPrompt: true,
      input: {
        inputId: "submit-video-only-1",
        text: "",
        content: [{ type: "file", name: "Screen Recording 2026-12-20.mov", mimeType: "video/quicktime" }],
      },
      occurredAtUnixMs: "1760000000000",
      createdAtUnixMs: "1760000000000",
    };

    const html = renderToStaticMarkup(
      React.createElement(TooltipProvider, null, React.createElement(ThreadUserInput, { message, service: threadService, onLinkClick: () => {} })),
    );
    assert.match(html, /class="dokod-historical-video dokod-pending-video"[^>]*data-loaded="true"/);
    assert.match(html, /src="data:image\/jpeg;base64,ONLYVIDEOFRAME"/);
    assert.doesNotMatch(html, /dokod-input-text/);
    assert.doesNotMatch(html, />Screen Recording 2026-12-20\.mov</);
  });

  it("renders initial-draft optimistic videos as video poster cards and keeps viewer URL independent of draft revocation", async () => {
    const localVideoUrl = "blob:initial-draft-video";
    storeVideoPoster(localVideoUrl, {
      posterUrl: "data:image/jpeg;base64,INITIALVIDEOFRAME",
      width: 1920,
      height: 1080,
      durationSec: 21,
    });
    const videoFile = new File(["video-bytes"], "intro.mov", { type: "video/quicktime" });
    const message: ConversationMessage = {
      id: "draft-pending:user:first-1",
      threadId: "first-1",
      runId: "",
      commandId: "",
      ordinal: "1",
      version: "1",
      role: "user",
      kind: "text",
      status: "completed",
      input: { inputId: "first-1", text: "", content: [{ type: "file", name: "intro.mov" }] },
      occurredAtUnixMs: "1760000000000",
      createdAtUnixMs: "1760000000000",
    };

    const html = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(PendingInitialDraftUserMessage, {
          message,
          attachments: [{
            id: "first-v1",
            name: "intro.mov",
            mimeType: "video/quicktime",
            type: "file",
            sizeBytes: 120 * 1024 * 1024,
            videoPreviewUrl: localVideoUrl,
            file: videoFile,
          }],
        }),
      ),
    );
    assert.match(html, /class="dokod-historical-video dokod-pending-video"[^>]*data-loaded="true"/);
    assert.match(html, /src="data:image\/jpeg;base64,INITIALVIDEOFRAME"/);
    assert.match(html, /class="dokod-historical-video__duration"[^>]*>0:21<\/span>/);
    assert.doesNotMatch(html, /dokod-historical-attachment/);
    assert.doesNotMatch(html, /dokod-input-text/);

    // Clicking preview while a draft is in flight must mint a viewer-owned blob URL from File
    // so revoking the draft's videoPreviewUrl on send completion never breaks the open player.
    const { openLocalAttachmentPreview } = await import("../../../shared/chat/userAttachmentPresentation.ts");
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const revoked = new Set<string>();
    let seq = 0;
    URL.createObjectURL = () => `blob:viewer-owned-${++seq}`;
    URL.revokeObjectURL = (u: string) => { revoked.add(u); };
    try {
      let opened: { initialUrl?: string; resolver?: { resolveContent: () => Promise<{ url: string }> } } | undefined;
      openLocalAttachmentPreview(
        { openAttachment: (opts: typeof opened) => { opened = opts; } } as never,
        { id: "first-v1", name: "intro.mov", mimeType: "video/quicktime", url: localVideoUrl, file: videoFile },
      );
      URL.revokeObjectURL(localVideoUrl);
      assert.equal(opened?.initialUrl, "blob:viewer-owned-1");
      assert.equal(revoked.has(opened!.initialUrl!), false);
      const resolved = await opened!.resolver!.resolveContent();
      assert.equal(resolved.url, "blob:viewer-owned-1");
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it("renders optimistic non-image files as interactive previewable attachment cards rather than plain text", () => {
    const { service: historicalAttachments } = createAttachmentService();
    const threadStore = proxy({
      messages: [],
      pendingInputs: [
        {
          id: "submit-files-1",
          text: "我想让你接手这个任务，你先了解一下任务背景",
          status: "accepted",
          error: "",
          createdAtUnixMs: 1_760_000_000_000,
          transcriptAnchorOrdinal: 1,
          attachments: [
            {
              id: "draft-zip",
              name: "Doko-IP造型优化任务交接包.zip",
              mimeType: "application/zip",
              sizeBytes: 3_145_728,
              type: "file",
              status: "ready",
              reference: { attachmentId: "att-zip-1" },
            },
            {
              id: "draft-md",
              name: "Doko-完整对话记录.md",
              mimeType: "text/markdown",
              sizeBytes: 24_576,
              type: "file",
              status: "ready",
            },
            {
              id: "draft-img",
              name: "preview.png",
              mimeType: "image/png",
              sizeBytes: 42_000,
              type: "image",
              status: "ready",
              previewUrl: "blob:preview-png",
            },
          ],
        },
      ],
    });
    const threadService = {
      store: threadStore,
      historicalAttachments,
      localAttachmentFile: (id: string) =>
        id === "draft-md" ? ({ name: "Doko-完整对话记录.md" } as File) : undefined,
    } as unknown as ThreadService;

    const message: ConversationMessage = {
      id: "client-submit:user:submit-files-1",
      threadId: "t-1",
      runId: "r-1",
      commandId: "",
      ordinal: "0",
      version: "0",
      role: "user",
      kind: "text",
      status: "accepted",
      optimisticPrompt: true,
      input: {
        inputId: "submit-files-1",
        text: "我想让你接手这个任务，你先了解一下任务背景",
        content: [
          { type: "file", name: "Doko-IP造型优化任务交接包.zip" },
          { type: "file", name: "Doko-完整对话记录.md" },
          { type: "image", name: "preview.png" },
          { type: "text", text: "我想让你接手这个任务，你先了解一下任务背景" },
        ],
      },
      occurredAtUnixMs: "1760000000000",
      createdAtUnixMs: "1760000000000",
    };

    const html = renderToStaticMarkup(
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

    // Both files render inside the horizontal wrap cluster with preview triggers and human-readable metadata.
    assert.match(html, /class="dokod-input-files"/);
    assert.match(html, /aria-label="预览 Doko-IP造型优化任务交接包\.zip"/);
    assert.match(html, />ZIP</);
    assert.match(html, /aria-label="预览 Doko-完整对话记录\.md"/);
    assert.match(html, />Markdown</);
    assert.equal(html.includes("dokod-historical-attachment__action"), false);
    // Pending image renders as a clickable preview trigger with zoom badge and no hover filename tooltip.
    assert.match(html, /<img[^>]*alt="preview\.png"/);
    assert.match(html, /class="dokod-historical-image__zoom"/);
    const pendingImageButton = html.match(/<button[^>]*class="dokod-historical-image dokod-pending-image"[^>]*>/)?.[0] ?? "";
    assert.match(pendingImageButton, /aria-label="预览 preview\.png"/);
    assert.equal(pendingImageButton.includes('data-slot="tooltip-trigger"'), false);
    assert.equal(pendingImageButton.includes("title="), false);
    assert.equal(html.includes("<span>Doko-完整对话记录.md</span>"), false);
  });

  it("uses the decoded preview and its dimensions before the new attachment link arrives", async () => {
    const { markImageDecoded, evictDecodedImage } = await import("../../../shared/chat/imagePreloadCache");
    for (const url of ["https://example.invalid/sidebar-thumbnail.png", "blob:pending-preview"]) {
      const { service } = createAttachmentService({ localPreviews: { saved: url } });
      markImageDecoded(url, { width: 400, height: 100 });
      try {
        const message = {
          id: "confirmed", role: "user", kind: "text", status: "accepted",
          input: { inputId: "sent", text: "", content: [
            { type: "image", attachmentId: "saved", name: "image.png", mimeType: "image/png" },
          ] },
        } as ConversationMessage;
        const html = renderToStaticMarkup(
          React.createElement(TooltipProvider, null, React.createElement(HistoricalUserInput, { message, service })),
        );
        assert.ok(html.includes(`src="${url}"`));
        assert.match(html, /<img[^>]+data-loaded="true"/);
        assert.match(html, /aspect-ratio:400 \/ 100/);
      } finally {
        evictDecodedImage(url);
      }
    }
  });

  it("omits hover filename tooltip on historical user image thumbnails while keeping zoom badge and accessible labels", () => {
    const { service } = createAttachmentService({
      items: {
        "att-img-1": {
          status: "ready",
          name: "image.png",
          mimeType: "image/png",
          url: "https://example.invalid/image.png",
          previewUrl: "https://example.invalid/image-thumb.png",
        },
      },
    });
    const message: ConversationMessage = {
      id: "msg-image-tooltip-1",
      threadId: "t-1",
      runId: "r-1",
      commandId: "",
      ordinal: "1",
      version: "1",
      role: "user",
      kind: "text",
      status: "accepted",
      input: {
        inputId: "in-img-1",
        text: "请看看这张图",
        content: [
          { type: "image", attachmentId: "att-img-1", name: "image.png", mimeType: "image/png" },
          { type: "text", text: "请看看这张图" },
        ],
      },
      occurredAtUnixMs: "1760000000000",
      createdAtUnixMs: "1760000000000",
    };

    const html = renderToStaticMarkup(
      React.createElement(
        TooltipProvider,
        null,
        React.createElement(HistoricalUserInput, { message, service }),
      ),
    );

    const imageButton = html.match(/<button[^>]*class="dokod-historical-image"[^>]*>/)?.[0] ?? "";
    assert.ok(imageButton, "expected historical image button markup");
    assert.match(imageButton, /aria-label="预览 image\.png"/);
    assert.equal(imageButton.includes('data-slot="tooltip-trigger"'), false);
    assert.equal(imageButton.includes("title="), false);
    const imageTag = html.match(/<img[^>]*class="dokod-historical-image__img"[^>]*>/)?.[0] ?? "";
    assert.ok(imageTag, "expected historical image element markup");
    assert.match(imageTag, /alt="image\.png"/);
    assert.equal(imageTag.includes("title="), false);
    assert.match(html, /class="dokod-historical-image__zoom"/);
  });
});

describe("Secondary attachment entry alignment", () => {
  it("aligns SubTaskSidebarPanel, AutomationPromptEditor, and PromptEditor non-image preview aria labels", () => {
    const subTaskPanel = readFileSync(
      new URL("./SubTaskSidebarPanel.tsx", import.meta.url),
      "utf8",
    );
    const automationComposer = readFileSync(
      new URL("../../automations/presentation/AutomationPromptEditor.tsx", import.meta.url),
      "utf8",
    );
    const promptEditor = readFileSync(
      new URL("../../../shared/chat/PromptEditor.tsx", import.meta.url),
      "utf8",
    );

    assert.match(subTaskPanel, /HistoricalUserInput/);
    assert.match(subTaskPanel, /AgentMarkdownArtifactContext\.Provider/);
    assert.match(subTaskPanel, /AgentMarkdownMediaPreviewContext\.Provider/);
    assert.match(subTaskPanel, /renderUserMessage=\{handleRenderUserMessage\}/);

    assert.match(
      automationComposer,
      /resolveLocalFile:\s*\(id\)\s*=>\s*service\.localAttachmentFile\?\.\(id\)/,
    );
    assert.match(automationComposer, /canPreviewAttachment=\{canPreviewAttachment\}/);

    assert.match(
      promptEditor,
      /previewSrc\s*\?\s*t\("common\.chat\.markdown\.previewImageAria"[\s\S]*?:\s*t\("agent\.historicalInput\.previewAria"/,
    );
  });
});
