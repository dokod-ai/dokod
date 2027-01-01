import type { PreparedFileViewerHtml } from "@dokod/file-viewer/react";
import { isDocumentDarkTheme } from "@dokod/ui-system/document-theme";
import { workbenchBase } from "./workbenchBase.ts";
import type {
  HtmlPreviewHeadScript,
  InlineHtmlColorScheme,
  InlineHtmlTheme,
  WorkspaceStaticResourceContext,
  WorkspaceStaticResourceResolver,
} from "@dokod/html-preview";
import { isLocalFileContent } from "./fileContentPreloadCache";
import { loadWebConfig, peekWebConfig } from "./webConfig";
import { t } from "../i18n";

const textEncoder = new TextEncoder();

function exceedsUtf8ByteBudget(value: string, maxBytes: number): boolean {
  if (value.length > maxBytes) return true;
  if (value.length * 3 <= maxBytes) return false;
  return textEncoder.encode(value).byteLength > maxBytes;
}

let htmlPreviewModule: Promise<typeof import("@dokod/html-preview")> | null = null;
function loadHtmlPreviewModule() {
  return (htmlPreviewModule ??= import("@dokod/html-preview"));
}

export const MAX_HTML_PREVIEW_BYTES = 64 * 1024 * 1024;
const MAX_HTML_PREVIEW_BIGINT = BigInt(MAX_HTML_PREVIEW_BYTES);
export const STANDALONE_HTML_CAPTURE_URL = `${workbenchBase}annotation-assets/capture.html`;
const ANNOTATION_BRIDGE_URL = `${workbenchBase}annotation-assets/bridge.js`;

let annotationBridgeCache: Promise<string | null> | null = null;

function normalizeHtmlPagePath(fileName: string): string {
  const safeName = fileName.replace(/^\/+/, "") || "document.html";
  const encoded = safeName
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/${encoded || "document.html"}`;
}

export function standaloneHtmlLogicalUrl(
  fileName: string,
  origin: string = window.location.origin,
): string {
  return new URL(normalizeHtmlPagePath(fileName), origin).href;
}

function isSupportedBridgeParentOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    const local =
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    return url.origin === origin && (url.protocol === "https:" || local);
  } catch {
    return false;
  }
}

function loadAnnotationBridgeScript(signal: AbortSignal): Promise<string | null> {
  if (!isSupportedBridgeParentOrigin(window.location.origin)) {
    return Promise.resolve(null);
  }
  if (!annotationBridgeCache) {
    const url = new URL(ANNOTATION_BRIDGE_URL, window.location.origin).href;
    annotationBridgeCache = fetch(url, { credentials: "same-origin" })
      .then((response) => {
        const contentType = response.headers.get("content-type") ?? "";
        if (!response.ok || !/javascript/iu.test(contentType)) return null;
        return response.text();
      })
      .catch(() => null)
      .then((text) => {
        if (!text || /^\s*</u.test(text)) {
          annotationBridgeCache = null;
          return null;
        }
        return text;
      });
  }
  const pending = annotationBridgeCache;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise<string | null>((resolve) => {
    const onAbort = () => resolve(null);
    signal.addEventListener("abort", onAbort, { once: true });
    void pending.then((value) => {
      signal.removeEventListener("abort", onAbort);
      resolve(signal.aborted ? null : value);
    });
  });
}

function createAnnotationBridgeHeadScript(
  bridgeScript: string,
  parentOrigin: string,
  pagePath: string,
): HtmlPreviewHeadScript {
  return {
    attributes: [
      { name: "data-cloud-parent-origin", value: parentOrigin },
      { name: "data-cloud-page-path", value: pagePath },
    ],
    body: bridgeScript,
  };
}

export type HtmlPreviewErrorCode =
  | "HTML_PREVIEW_BUDGET_EXCEEDED"
  | "HTML_PREVIEW_UNAVAILABLE"
  | "HTML_PREVIEW_FAILED";

export class HtmlPreviewError extends Error {
  constructor(
    readonly code: HtmlPreviewErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "HtmlPreviewError";
  }
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function computeHtmlPreviewEndpointFromConfig(config: Record<string, unknown>): string {
  const configured = asString(config.filePreviewOrigin);
  if (!configured) {
    return new URL(`${workbenchBase}file-preview.html`, window.location.origin).href;
  }
  let origin: URL;
  try {
    origin = new URL(configured);
  } catch {
    throw new HtmlPreviewError(
      "HTML_PREVIEW_UNAVAILABLE",
      t("common.htmlPreviewErrors.invalidOriginConfig"),
    );
  }
  if (
    (origin.protocol !== "https:" &&
      !(
        origin.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(origin.hostname)
      )) ||
    origin.origin === window.location.origin ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password
  ) {
    throw new HtmlPreviewError(
      "HTML_PREVIEW_UNAVAILABLE",
      t("common.htmlPreviewErrors.notConfigured"),
    );
  }
  return origin.origin + "/file-previews/html";
}

/**
 * Synchronously resolves the HTML preview endpoint when `web-config` is already
 * inlined or cached, eliminating a render-blocking effect cycle on HTML open.
 */
export function peekHtmlPreviewEndpoint(): string | null {
  const config = peekWebConfig();
  if (!config) return null;
  try {
    return computeHtmlPreviewEndpointFromConfig(config);
  } catch {
    return null;
  }
}

/** Preloads `@dokod/html-preview` and `web-config` (and `bridge.js` when requested) ahead of click. */
export function warmHtmlPreviewRuntime(options?: {
  readonly includeAnnotationBridge?: boolean;
}): void {
  if (typeof window === "undefined") return;
  const controller = new AbortController();
  void loadHtmlPreviewModule().catch(() => undefined);
  if (options?.includeAnnotationBridge) {
    void loadAnnotationBridgeScript(controller.signal).catch(() => undefined);
  }
  void loadWebConfig(controller.signal).catch(() => undefined);
}

/**
 * Resolves the isolated HTML preview bootstrap endpoint used by WorkspaceHtmlPreview:
 * either the configured cross-origin `filePreviewOrigin` or the sandboxed
 * `file-preview.html` bootstrap page.
 */
export async function resolveHtmlPreviewEndpoint(
  signal: AbortSignal,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const config = await loadWebConfig(signal, fetcher);
  return computeHtmlPreviewEndpointFromConfig(config);
}

function parseByteSize(sizeBytes?: string | number | bigint): bigint | null {
  if (typeof sizeBytes === "bigint") return sizeBytes >= 0n ? sizeBytes : null;
  if (typeof sizeBytes === "number") {
    return Number.isFinite(sizeBytes) && sizeBytes >= 0
      ? BigInt(Math.floor(sizeBytes))
      : null;
  }
  if (typeof sizeBytes === "string") {
    const trimmed = sizeBytes.trim();
    if (/^\d+$/.test(trimmed)) return BigInt(trimmed);
  }
  return null;
}

function isLocalHtmlPreviewBootstrap(endpointUrl: URL): boolean {
  return (
    endpointUrl.origin === window.location.origin &&
    endpointUrl.pathname === `${workbenchBase}file-preview.html` &&
    !endpointUrl.search &&
    !endpointUrl.hash
  );
}

/** Enforces the 64 MiB preview budget and preview-origin vs storage-origin isolation. */
export function validateHtmlPreviewTarget(
  endpoint: string,
  sourceUrl: string,
  sizeBytes?: string | number | bigint,
): void {
  const bytes = parseByteSize(sizeBytes);
  if (bytes !== null && bytes > MAX_HTML_PREVIEW_BIGINT) {
    throw new HtmlPreviewError(
      "HTML_PREVIEW_BUDGET_EXCEEDED",
      t("common.htmlPreviewErrors.sizeExceeded"),
    );
  }
  // The viewer hands a file read from this Mac to the isolated page as text; nothing loads its address.
  if (isLocalFileContent(sourceUrl)) return;
  let endpointUrl: URL;
  let source: URL;
  try {
    endpointUrl = new URL(endpoint, window.location.href);
    source = new URL(sourceUrl, window.location.href);
  } catch {
    throw new HtmlPreviewError(
      "HTML_PREVIEW_UNAVAILABLE",
      t("common.htmlPreviewErrors.invalidUrl"),
    );
  }
  // Local composer/draft File previews use blob: URLs whose WHATWG URL origin matches
  // window.location.origin; /file-preview.html renders inside a sandboxed opaque origin.
  if (isLocalHtmlPreviewBootstrap(endpointUrl) && source.protocol === "blob:") {
    return;
  }
  if (endpointUrl.origin === source.origin) {
    throw new HtmlPreviewError(
      "HTML_PREVIEW_UNAVAILABLE",
      t("common.htmlPreviewErrors.sameOrigin"),
    );
  }
}

function createStandaloneStaticResourceResolver(
  isWorkspaceRelativeResource: (url: string) => boolean,
): WorkspaceStaticResourceResolver {
  return {
    readText: async () => {
      throw new HtmlPreviewError(
        "HTML_PREVIEW_FAILED",
        t("common.htmlPreviewErrors.relativeResourceUnsupported"),
      );
    },
    resolveUrl: async (url) => {
      if (
        isWorkspaceRelativeResource(url) ||
        /^(?:javascript|file|vbscript|blob):/iu.test(url.trim())
      ) {
        return "data:,";
      }
      return url;
    },
    resolveResource: async () => null,
  };
}

function createStandaloneResourceContext(
  previewId: string,
  fileName: string,
): WorkspaceStaticResourceContext {
  return {
    sourceItemId: previewId,
    sourceRevisionId: "1",
    sourceContextVersion: "1",
    baseItemId: previewId,
    baseRevisionId: "1",
    baseContextVersion: "1",
    path: `/${fileName}`,
  };
}

function assertWithinBudget(html: string, maxBytes: number): string {
  if (exceedsUtf8ByteBudget(html, maxBytes)) {
    throw new HtmlPreviewError(
      "HTML_PREVIEW_BUDGET_EXCEEDED",
      t("common.htmlPreviewErrors.sizeExceeded"),
    );
  }
  return html;
}

export interface StandaloneHtmlPreviewOptions {
  /** Only inject `bridge.js` when the host attaches website annotations to this frame. */
  readonly includeAnnotationBridge?: boolean;
  /** Hands links, downloads and Escape to the host; requires `onHtmlHostRequest` on the viewer. */
  readonly hostBridge?: boolean;
}

/**
 * Prepares a standalone HTML attachment for WorkspaceHtmlPreview in a single
 * parse5 AST pass: checks the 64 MiB budget before and after rewriting,
 * neutralizes dangerous/relative URLs, injects the isolated preview runtime
 * bootstrap and, only when requested, the annotation and host bridges.
 */
export async function prepareStandaloneHtmlPreview(
  sourceHtml: string,
  previewId: string,
  signal: AbortSignal,
  fileName = "document.html",
  options?: StandaloneHtmlPreviewOptions,
): Promise<PreparedFileViewerHtml> {
  assertWithinBudget(sourceHtml, MAX_HTML_PREVIEW_BYTES);
  const safeName = fileName.replace(/^\/+/, "") || "document.html";
  const includeAnnotationBridge = Boolean(options?.includeAnnotationBridge);
  const [module, bridgeScript] = await Promise.all([
    loadHtmlPreviewModule(),
    includeAnnotationBridge ? loadAnnotationBridgeScript(signal) : Promise.resolve(null),
  ]);
  const {
    HtmlPreviewDocumentService,
    HtmlPreviewResourceError,
    HtmlPreviewRuntimeAdapter,
    isWorkspaceRelativeResource,
    standaloneHtmlBridgeScript,
  } = module;
  const appendHeadScripts: HtmlPreviewHeadScript[] = [];
  if (options?.hostBridge) appendHeadScripts.push(standaloneHtmlBridgeScript(previewId));
  if (bridgeScript) {
    appendHeadScripts.push(
      createAnnotationBridgeHeadScript(
        bridgeScript,
        window.location.origin,
        normalizeHtmlPagePath(safeName),
      ),
    );
  }
  const document = await new HtmlPreviewDocumentService(
    createStandaloneStaticResourceResolver(isWorkspaceRelativeResource),
    new HtmlPreviewRuntimeAdapter(() => previewId),
  )
    .prepare(
      sourceHtml,
      createStandaloneResourceContext(previewId, safeName),
      signal,
      { appendHeadScripts, theme: isDocumentDarkTheme() ? "dark" : "light" },
    )
    .catch((error) => {
      if (error instanceof HtmlPreviewResourceError) {
        throw new HtmlPreviewError(
          "HTML_PREVIEW_BUDGET_EXCEEDED",
          t("common.htmlPreviewErrors.budgetExceeded"),
        );
      }
      throw error;
    });
  return {
    html: assertWithinBudget(document.html, MAX_HTML_PREVIEW_BYTES),
    followTheme: document.followTheme,
  };
}

/** Inline HTML renders in the message flow, so it gets a much smaller budget. */
export const MAX_INLINE_HTML_BYTES = 2 * 1024 * 1024;

export type PreparedInlineHtml = {
  readonly html: string;
  readonly colorScheme: InlineHtmlColorScheme;
};

/**
 * Prepares an inline HTML attachment for InlineHtmlFrame in a single parse5 AST
 * pass: rewrites static resources, reads `<meta name="color-scheme">`, injects
 * the preview runtime bootstrap, the inline HTML theme stylesheet (a page's own
 * copy, placed later, takes precedence), the base style and the inline HTML
 * bridge. A page that supports only one theme always starts in it; otherwise it
 * starts in `theme`.
 */
export async function prepareInlineHtml(
  sourceHtml: string,
  previewId: string,
  signal: AbortSignal,
  fileName: string,
  theme: InlineHtmlTheme,
): Promise<PreparedInlineHtml> {
  assertWithinBudget(sourceHtml, MAX_INLINE_HTML_BYTES);
  const safeName = fileName.replace(/^\/+/, "") || "document.html";
  const [themeCss, module] = await Promise.all([
    import("@dokod/ui-system/inline-html-theme.css?raw").then((m) => m.default),
    loadHtmlPreviewModule(),
  ]);
  const {
    HtmlPreviewDocumentService,
    HtmlPreviewResourceError,
    HtmlPreviewRuntimeAdapter,
    isWorkspaceRelativeResource,
  } = module;
  const document = await new HtmlPreviewDocumentService(
    createStandaloneStaticResourceResolver(isWorkspaceRelativeResource),
    new HtmlPreviewRuntimeAdapter(() => previewId),
  )
    .prepareInline(
      sourceHtml,
      createStandaloneResourceContext(previewId, safeName),
      signal,
      { themeCss, theme },
    )
    .catch((error) => {
      if (error instanceof HtmlPreviewResourceError) {
        throw new HtmlPreviewError(
          "HTML_PREVIEW_BUDGET_EXCEEDED",
          t("common.htmlPreviewErrors.budgetExceeded"),
        );
      }
      throw error;
    });
  return {
    html: assertWithinBudget(document.html, MAX_INLINE_HTML_BYTES),
    colorScheme: document.colorScheme,
  };
}
