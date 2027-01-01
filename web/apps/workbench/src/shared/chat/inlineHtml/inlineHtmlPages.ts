import type { InlineHtmlColorScheme, InlineHtmlTheme } from "@dokod/html-preview";
import {
  awaitInFlightFileContent,
  peekCachedFileContent,
  storeCachedFileContent,
} from "../../fileContentPreloadCache";
import {
  HtmlPreviewError,
  MAX_INLINE_HTML_BYTES,
  prepareInlineHtml,
  resolveHtmlPreviewEndpoint,
  validateHtmlPreviewTarget,
} from "../../htmlPreview";

/** One inline HTML attachment, ready to render in any number of frames. */
export type InlineHtmlPage = {
  readonly html: string;
  readonly colorScheme: InlineHtmlColorScheme;
  readonly endpoint: string;
  readonly previewId: string;
};

const LOAD_TIMEOUT_MS = 15_000;
// Prepared pages are up to 2 MiB each; keep the few most recently shown.
const MAX_CACHED_PAGES = 6;

const pages = new Map<string, Promise<InlineHtmlPage>>();

function remember<V>(map: Map<string, V>, key: string, value: V, limit: number): void {
  map.delete(key);
  map.set(key, value);
  while (map.size > limit) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

async function readBytesWithin(response: Response, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  const tooLarge = () =>
    new HtmlPreviewError("HTML_PREVIEW_BUDGET_EXCEEDED", "Inline HTML exceeds its size limit");
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge();
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > maxBytes) throw tooLarge();
    return new Uint8Array(buffer);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      void reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function load(request: InlineHtmlPageRequest): Promise<InlineHtmlPage> {
  const signal = AbortSignal.timeout(LOAD_TIMEOUT_MS);
  const previewId = crypto.randomUUID();
  const resolved = await request.resolveUrl(signal);
  const url = typeof resolved === "string" ? resolved : resolved.url;
  const cacheKey =
    (typeof resolved === "string" ? request.cacheKey : resolved.cacheKey ?? request.cacheKey) ??
    `attachment:${request.artifactId}`;
  const endpoint = await resolveHtmlPreviewEndpoint(signal);
  validateHtmlPreviewTarget(endpoint, url);

  let source: string;
  const cachedBuffer =
    peekCachedFileContent(url, cacheKey) ??
    (await awaitInFlightFileContent(url, signal, cacheKey));
  if (cachedBuffer) {
    source = new TextDecoder().decode(cachedBuffer);
  } else {
    const response = await fetch(url, { signal, credentials: "omit" });
    if (!response.ok) throw new Error(`Inline HTML download failed with HTTP ${response.status}`);
    const bytes = await readBytesWithin(response, MAX_INLINE_HTML_BYTES);
    storeCachedFileContent({ url, cacheKey, bytes });
    source = new TextDecoder().decode(bytes);
  }

  const prepared = await prepareInlineHtml(
    source,
    previewId,
    signal,
    request.fileName,
    request.theme,
  );
  return { ...prepared, endpoint, previewId };
}

export type InlineHtmlResolvedSource =
  | string
  | { readonly url: string; readonly cacheKey?: string };

export type InlineHtmlPageRequest = {
  readonly artifactId: string;
  readonly cacheKey?: string;
  readonly fileName: string;
  /** The first-frame theme for a page that supports both. */
  readonly theme: InlineHtmlTheme;
  /** Signs a short-lived download URL (and optional stable cache key) for the attachment. */
  resolveUrl(signal: AbortSignal): Promise<InlineHtmlResolvedSource>;
};

/**
 * Loads an inline HTML attachment once and shares it between frames and
 * remounts (the conversation list unmounts replies scrolled out of view). A
 * failed load is forgotten so the next mount tries again. Loads run to their
 * own deadline, independent of the component that asked.
 */
export function loadInlineHtmlPage(request: InlineHtmlPageRequest): Promise<InlineHtmlPage> {
  const cached = pages.get(request.artifactId);
  if (cached) {
    remember(pages, request.artifactId, cached, MAX_CACHED_PAGES);
    return cached;
  }
  const loading = load(request);
  remember(pages, request.artifactId, loading, MAX_CACHED_PAGES);
  loading.catch(() => {
    if (pages.get(request.artifactId) === loading) pages.delete(request.artifactId);
  });
  return loading;
}

export {
  rememberInlineHtmlHeight,
  rememberedInlineHtmlHeight,
} from "./inlineHtmlLayout";
