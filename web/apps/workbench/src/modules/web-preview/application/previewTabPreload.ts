import { isWorkspaceHtmlFile } from "@dokod/file-viewer/core";
import { isDocumentDarkTheme } from "@dokod/ui-system/document-theme";
import {
  driveRevisionContentCacheKey,
  isPrefetchableDocumentContent,
  peekCachedFileContent,
  prefetchFileContent,
  resourceContentCacheKey,
} from "../../../shared/fileContentPreloadCache";
import { warmFileViewerForResource } from "../../../shared/fileViewerCatalog";
import { prepareStandaloneHtmlPreview } from "../../../shared/htmlPreview";
import type { IDriveItemViewer } from "../../drive/contract";
import {
  annotationContextFromScopeKey,
  DRIVE_ITEM_SIDEBAR_KIND,
  WEBSITE_SIDEBAR_KIND,
  type IWebPreview,
  type PreviewTab,
} from "../contract";

interface PreparedTab {
  readonly url: string;
  readonly name: string;
  readonly source: string;
  readonly dark: boolean;
  readonly annotated: boolean;
  readonly previewId: string;
  readonly document: Awaited<ReturnType<typeof prepareStandaloneHtmlPreview>>;
}

// One small, inert document per account. The viewer still validates the URL and reads the
// actual bytes. A reload, changed content or different theme must never reuse prepared HTML.
const prepared = new WeakMap<IWebPreview, PreparedTab>();

export function peekPreparedTab(owner: IWebPreview, url: string) {
  const entry = prepared.get(owner);
  return entry?.url === url && entry.dark === isDocumentDarkTheme() ? entry : undefined;
}

export function takePreparedTab(owner: IWebPreview, previewId: string, source: string, name: string, annotated: boolean) {
  const entry = prepared.get(owner);
  if (!entry || entry.previewId !== previewId) return;
  prepared.delete(owner);
  if (entry.source === source && entry.name === name && entry.annotated === annotated && entry.dark === isDocumentDarkTheme()) {
    return entry.document;
  }
}

export async function preloadTabFile(
  owner: IWebPreview,
  drive: Pick<IDriveItemViewer, "prefetchItemPreview" | "peekItemPreview">,
  tab: PreviewTab,
  scopeKey: string,
  preparationSignal: AbortSignal,
) {
  if (tab.kind === WEBSITE_SIDEBAR_KIND) return;
  warmFileViewerForResource(tab.name, tab.mimeType);
  let url: string;
  let name: string;
  let mimeType: string;
  let cacheKey: string | undefined;
  if (tab.kind === DRIVE_ITEM_SIDEBAR_KIND) {
    await drive.prefetchItemPreview(tab.id, { priority: "intent" });
    const item = drive.peekItemPreview?.(tab.id);
    if (!item) return;
    ({ url, name, mimeType } = item);
    cacheKey = driveRevisionContentCacheKey(tab.id, item.revisionId);
  } else {
    if (tab.name && !isPrefetchableDocumentContent(tab.name, tab.mimeType)) return;
    const file = await owner.prefetchTabAttachment(tab.id);
    if (!file) return;
    url = file.url;
    name = file.fileName || tab.name;
    mimeType = file.mimeType || tab.mimeType;
    cacheKey = resourceContentCacheKey(file.resourceId) ?? `attachment:${tab.id}`;
    // A click ends hover but joins the shared download. Cancel only the speculative HTML work.
    const ready = await prefetchFileContent({
      url, cacheKey, fileName: name, mimeType, sizeBytes: file.sizeBytes, priority: "intent",
    });
    if (!ready) return;
  }
  if (preparationSignal.aborted || !isWorkspaceHtmlFile(name, mimeType)) return;
  const bytes = peekCachedFileContent(url, cacheKey);
  if (!bytes || bytes.byteLength > 256 * 1024) return;
  const source = new TextDecoder().decode(bytes);
  const context = tab.annotationContext === undefined ? annotationContextFromScopeKey(scopeKey) : tab.annotationContext;
  const annotated = Boolean(context?.threadId);
  const cached = peekPreparedTab(owner, url);
  if (cached?.name === name && cached.annotated === annotated && cached.source === source) return;
  const previewId = crypto.randomUUID();
  const dark = isDocumentDarkTheme();
  const document = await prepareStandaloneHtmlPreview(source, previewId, preparationSignal, name, {
    includeAnnotationBridge: annotated,
    hostBridge: true,
  });
  if (!preparationSignal.aborted) prepared.set(owner, { url, name, source, annotated, dark, previewId, document });
}
