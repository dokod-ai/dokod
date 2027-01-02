import { createDecorator } from "@dokod/infra/di";
import type { CompanionSidebarContent, CompanionSidebarScopeKey } from "../companion-sidebar/contract";
import type {
  WebsiteArtifact,
  WebsiteCommentDraftHost,
  WebsiteCommentRect,
  WebsiteCommentSource,
  WebsiteCommentViewport,
} from "./domain/annotations";

export type {
  WebsiteArtifact,
  WebsiteCommentDraft,
  WebsiteCommentRect,
  WebsiteCommentSource,
  WebsiteDOMContext,
} from "./domain/annotations";
export {
  isSameWebsiteArtifact,
  MAX_WEBSITE_COMMENTS,
  websiteCommentTextError,
} from "./domain/annotations";
export { classifyWebsiteEmbedPolicy } from "./domain/embedPolicy";

export type WebsitePreviewContext = {
  readonly kind: "assistant" | "thread";
  readonly threadId: string;
};

export function annotationContextFromScopeKey(scopeKey?: string): WebsitePreviewContext | null {
  if (!scopeKey) return null;
  if (scopeKey.startsWith("assistant:")) {
    const threadId = scopeKey.slice("assistant:".length).trim();
    return threadId ? { kind: "assistant", threadId } : null;
  }
  if (scopeKey.startsWith("thread:")) {
    const threadId = scopeKey.slice("thread:".length).trim();
    return threadId ? { kind: "thread", threadId } : null;
  }
  return null;
}

export interface WebsiteAnnotationsSnapshot {
  phase: "detached" | "connecting" | "ready" | "unavailable";
  mode: "element" | "rectangle" | null;
  canComment: boolean;
  attachableThreadIds: string[];
  error: string;
  viewport: WebsiteCommentViewport | null;
  frame: { frameId: string; documentId: string } | null;
  markers: { id: string; number: number; rect: WebsiteCommentRect; threadId: string }[];
  hover: { rect: WebsiteCommentRect } | null;
  capturing: { rect: WebsiteCommentRect; type: "element" | "rectangle" } | null;
}

export interface WebsiteAnnotationFrame {
  readonly frame: HTMLIFrameElement;
  readonly frameId: string;
  readonly logicalUrl: string;
  readonly opaqueOrigin?: boolean;
  readonly rendererUrl?: string;
  readonly context: WebsitePreviewContext;
  /** Set when the frame renders a saved HTML file. */
  readonly artifact?: WebsiteArtifact;
}

export interface IWebsiteAnnotations {
  readonly _serviceBrand: undefined;
  readonly store: WebsiteAnnotationsSnapshot;
  bindDraft(host: WebsiteCommentDraftHost): () => void;
  canAttachFiles(threadId: string): boolean;
  attachFiles(threadId: string, files: File[]): boolean;
  attach(frame: WebsiteAnnotationFrame): () => void;
  setMode(mode: "element" | "rectangle" | null): void;
  hoverElement(point: { x: number; y: number } | null): void;
  selectElement(point: { x: number; y: number }): Promise<void>;
  selectRectangle(rect: WebsiteCommentRect): Promise<void>;
  cancel(): void;
  reselect(id: string, threadId?: string): void;
  release(sources: readonly WebsiteCommentSource[]): void;
}

export const IWebsiteAnnotations = createDecorator<IWebsiteAnnotations>("website-annotations");

export const NEW_TAB_SIDEBAR_KIND = "new-tab" as const;
export const WEBSITE_SIDEBAR_KIND = "website" as const;
export const ATTACHMENT_SIDEBAR_KIND = "attachment" as const;
export const DRIVE_ITEM_SIDEBAR_KIND = "drive-item" as const;
export const IMAGE_URL_SIDEBAR_KIND = "image-url" as const;

export interface WebsiteSidebarPayload {
  readonly url: string;
  readonly logicalUrl: string;
  readonly frameVersion: number;
  /** `null` turns annotations off; `undefined` leaves the choice to the panel. */
  readonly annotationContext?: WebsitePreviewContext | null;
}

export interface PreviewTextLocate {
  readonly text: string;
  readonly location?: string;
  readonly revision: number;
}

export interface PreviewQuotePayload {
  readonly text: string;
  readonly scope: "excerpt";
  readonly origin: {
    readonly title: string;
    readonly location?: string;
    readonly url: string;
  };
}

export interface PreviewSaveInboxExcerptInput {
  readonly text: string;
  readonly title: string;
  readonly location?: string;
  readonly artifact?: Pick<WebsiteArtifact, "kind" | "id">;
  readonly name: string;
  readonly resourceId?: string;
}

export interface PreviewSelectionHost {
  canQuoteIn(scopeKey: CompanionSidebarScopeKey): boolean;
  insertQuoteIn(
    scopeKey: CompanionSidebarScopeKey,
    payload: PreviewQuotePayload,
    options?: { readonly label?: string },
  ): boolean;
  saveExcerptToInbox?(input: PreviewSaveInboxExcerptInput): boolean | void;
}

export interface AttachmentSidebarPayload {
  readonly bindingId: number;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly logicalUrl: string;
  readonly canCite: boolean;
  /** `false` for a file the Server has no attachment of. */
  readonly canSaveToDrive?: boolean;
  /** `null` turns annotations off; `undefined` leaves the choice to the panel. */
  readonly annotationContext?: WebsitePreviewContext | null;
  readonly locate?: PreviewTextLocate;
}

export interface DriveItemSidebarPayload {
  readonly itemId: string;
  readonly name: string;
  readonly mimeType: string;
  /** `null` turns annotations off; `undefined` leaves the choice to the panel. */
  readonly annotationContext?: WebsitePreviewContext | null;
  readonly locate?: PreviewTextLocate;
}

export interface ImageUrlSidebarPayload {
  readonly bindingId: number;
  readonly url: string;
  readonly name: string;
  readonly canCite: boolean;
  /** `null` turns annotations off; `undefined` leaves the choice to the panel. */
  readonly annotationContext?: WebsitePreviewContext | null;
}

/** A file or page the user opened: enough to open it again, also after a page load. */
export interface PreviewTab {
  readonly kind: typeof WEBSITE_SIDEBAR_KIND | typeof ATTACHMENT_SIDEBAR_KIND | typeof DRIVE_ITEM_SIDEBAR_KIND
    | typeof IMAGE_URL_SIDEBAR_KIND | typeof NEW_TAB_SIDEBAR_KIND;
  /** Insertion point of a filled blank: "start", "end", or the preceding browser tab key. */
  readonly afterBrowser?: string;
  readonly openedAtMs?: number;
  /** Attachment ID, Drive item ID, or address. */
  readonly id: string;
  /** Empty while nothing told the name of the file; an address needs none. */
  readonly name: string;
  readonly mimeType: string;
  /** What the document calls itself. */
  readonly title?: string;
  readonly canCite?: boolean;
  readonly canSaveToDrive?: boolean;
  readonly annotationContext?: WebsitePreviewContext | null;
}

/** What the content of a tab turned out to be once it was read. */
export type PreviewTabFacts = Pick<PreviewTab, "name" | "mimeType" | "title">;

export interface NewTabDestination {
  readonly blankKey?: string;
  readonly afterBrowser: string;
}

export interface PreviewTabsSnapshot {
  /** By sidebar scope, oldest first. */
  scopes: Record<string, { tabs: PreviewTab[]; selected: string }>;
  /** Last visit to each browser tab in this session, without storing its URL. */
  browserOpenedAt: Record<string, number>;
  /** Session-only verified absolute paths on this Mac for opened attachments. */
  verifiedMacPaths: Record<string, string>;
}

export function previewTabKey(tab: Pick<PreviewTab, "kind" | "id">): string {
  return `${tab.kind}:${tab.id}`;
}

/** The key of the tab that a sidebar content belongs to; empty for content without a tab. */
export function previewTabKeyOf(
  content: { readonly kind: string; readonly payload: unknown } | null | undefined,
): string {
  if (content?.kind === NEW_TAB_SIDEBAR_KIND) {
    return previewTabKey({ kind: content.kind, id: content.payload as string });
  }
  if (content?.kind === IMAGE_URL_SIDEBAR_KIND) {
    return previewTabKey({ kind: content.kind, id: (content.payload as ImageUrlSidebarPayload).url });
  }
  if (content?.kind === WEBSITE_SIDEBAR_KIND) {
    return previewTabKey({ kind: WEBSITE_SIDEBAR_KIND, id: (content.payload as WebsiteSidebarPayload).url });
  }
  const artifact = sidebarArtifact(content);
  return artifact ? previewTabKey(artifact) : "";
}

/** What reads the files of tabs and takes their citations, whichever conversation they are in. */
export interface PreviewTabFiles {
  readonly resolver: SidebarAttachmentResolver & {
    prefetchContent(id: string): Promise<ReturnType<SidebarAttachmentResolver["peekContent"]>>;
  };
  /** Already-verified absolute path on this Mac for an attachment in this session. */
  verifiedMacPathOf?(attachmentId: string): string | undefined;
  /** Checks once per session whether an attachment's delivered file is still present on this Mac. */
  verifyMacPath?(attachmentId: string, options?: { readonly forceRefresh?: boolean }): Promise<string | null>;
  /** Whether an attachment originated on a cloud computer (`true`) or local computer (`false`), or `undefined` when unknown. */
  sourceIsCloudOf?(attachmentId: string, threadId?: string): boolean | undefined;
  /** The way to cite in a sidebar scope; `undefined` when its conversation takes no input. */
  citeIn(scopeKey: CompanionSidebarScopeKey): ((target: SidebarCiteTarget) => void) | undefined;
}

/** Name of the file or page a sidebar content shows; empty for content of other panels. */
export function previewContentName(content: CompanionSidebarContent | null): string {
  switch (content?.kind) {
    case ATTACHMENT_SIDEBAR_KIND:
    case DRIVE_ITEM_SIDEBAR_KIND:
    case IMAGE_URL_SIDEBAR_KIND:
      return (content.payload as { readonly name: string }).name;
    case WEBSITE_SIDEBAR_KIND:
      return new URL((content.payload as WebsiteSidebarPayload).url).host;
    default:
      return "";
  }
}

export type SidebarCiteTarget =
  | {
      readonly kind: "attachment";
      readonly attachmentId: string;
      readonly name: string;
      readonly mimeType?: string;
    }
  | {
      readonly kind: "image-url";
      readonly url: string;
      readonly name: string;
    };

export interface SidebarAttachmentState {
  readonly status: "loading" | "ready" | "error";
  readonly error: string;
  readonly name?: string;
  readonly mimeType?: string;
  readonly sizeBytes?: string | number;
  readonly resourceId?: string;
  readonly threadId?: string;
  readonly url?: string;
  readonly previewUrl?: string;
  readonly previewFailed?: boolean;
  readonly width?: number;
  readonly height?: number;
  readonly durationMs?: number;
  readonly documentTitle?: string;
}

export interface SidebarAttachmentResolver {
  readonly store: {
    readonly items: Readonly<Record<string, SidebarAttachmentState>>;
    readonly localPreviews: Readonly<Record<string, string>>;
  };
  prepare(id: string, options?: { forceRefresh?: boolean }): Promise<void>;
  peekContent(
    id: string,
  ): {
    url: string;
    previewUrl?: string;
    fileName: string;
    mimeType: string;
    sizeBytes?: string;
    resourceId?: string;
    threadId?: string;
    width?: number;
    height?: number;
    durationMs?: number;
    documentTitle?: string;
  } | null;
  resolveDownload(id: string, signal: AbortSignal): Promise<{ url: string; fileName: string }>;
  resolveContent(
    id: string,
    signal: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<{
    url: string;
    previewUrl?: string;
    fileName: string;
    mimeType: string;
    resourceId?: string;
    width?: number;
    height?: number;
    durationMs?: number;
  }>;
}

/** The saved file a sidebar entry shows; `null` for a website, an image address or no entry. */
export function sidebarArtifact(
  content: { readonly kind: string; readonly payload: unknown } | null | undefined,
): Pick<WebsiteArtifact, "kind" | "id"> | null {
  if (content?.kind === ATTACHMENT_SIDEBAR_KIND) {
    return { kind: "attachment", id: (content.payload as AttachmentSidebarPayload).attachmentId };
  }
  if (content?.kind === DRIVE_ITEM_SIDEBAR_KIND) {
    return { kind: "drive-item", id: (content.payload as DriveItemSidebarPayload).itemId };
  }
  return null;
}

export interface IWebPreview {
  readonly _serviceBrand: undefined;
  readonly tabs: PreviewTabsSnapshot;
  bindTabFiles(files: PreviewTabFiles): void;
  bindSelectionHost(host: PreviewSelectionHost | null): void;
  canQuoteIn(scopeKey: CompanionSidebarScopeKey): boolean;
  insertQuoteIn(
    scopeKey: CompanionSidebarScopeKey,
    payload: PreviewQuotePayload,
    options?: { readonly label?: string },
  ): boolean;
  canSaveExcerptToInbox(): boolean;
  saveExcerptToInbox(input: PreviewSaveInboxExcerptInput): boolean;
  prefetchTabAttachment(id: string): Promise<ReturnType<SidebarAttachmentResolver["peekContent"]>>;
  newTab(scopeKey: string): void;
  /** Open a catalog entry or address in the current blank slot. */
  fillTab(destination: NewTabDestination, open: () => void): void;
  openTab(scopeKey: CompanionSidebarScopeKey, key: string, options?: { opener?: HTMLElement | null }): void;
  /** Closes a tab. The one next to it takes its place on screen, or `fallback` after the last one. */
  closeTab(scopeKey: CompanionSidebarScopeKey, key: string, fallback?: CompanionSidebarContent | null): void;
  describeTab(scopeKey: CompanionSidebarScopeKey, key: string, facts: PreviewTabFacts): void;
  /** Verifies once on file open whether an attachment's local copy still exists on this Mac. */
  verifyTabMacPath?(attachmentId: string, options?: { readonly forceRefresh?: boolean }): void;
  /** Whether an attachment originated on a cloud computer (`true`) or local computer (`false`), or `undefined` when unknown. */
  attachmentSourceIsCloud?(attachmentId: string, threadId?: string): boolean | undefined;
  /** Switches between the opened content and what the sidebar covers. `fallback` shows without tabs. */
  toggleOpened(
    scopeKey: CompanionSidebarScopeKey,
    options?: { opener?: HTMLElement | null; fallback?: CompanionSidebarContent | null },
  ): void;
  attachmentResolverFor(bindingId: number): SidebarAttachmentResolver | null;
  open(
    url: string,
    scopeKey: CompanionSidebarScopeKey,
    options?: { annotationContext?: WebsitePreviewContext | null; opener?: HTMLElement | null },
  ): string | null;
  openAttachment(input: {
    scopeKey: CompanionSidebarScopeKey;
    attachmentId: string;
    name: string;
    mimeType?: string;
    resolver: SidebarAttachmentResolver;
    opener?: HTMLElement | null;
    onCite?: (target: SidebarCiteTarget) => void;
    canSaveToDrive?: boolean;
    annotationContext?: WebsitePreviewContext | null;
    locate?: { readonly text: string; readonly location?: string };
  }): void;
  openDriveItem(input: {
    scopeKey: CompanionSidebarScopeKey;
    itemId: string;
    name: string;
    mimeType?: string;
    opener?: HTMLElement | null;
    annotationContext?: WebsitePreviewContext | null;
    locate?: { readonly text: string; readonly location?: string };
  }): void;
  /** Opens a previously quoted attachment or Drive file in the active sidebar scope and optionally locates text. */
  openArtifactOrigin(input: {
    readonly kind: "attachment" | "drive-item";
    readonly id: string;
    readonly name?: string;
    readonly mimeType?: string;
    readonly locate?: { readonly text: string; readonly location?: string };
  }): boolean;
  openImageUrl(input: {
    scopeKey: CompanionSidebarScopeKey;
    url: string;
    name: string;
    opener?: HTMLElement | null;
    onCite?: (target: SidebarCiteTarget) => void;
    annotationContext?: WebsitePreviewContext | null;
  }): void;
  cite(overrides?: { name?: string; mimeType?: string }): boolean;
  reload(): void;
  /** The version the frame of a website entry renders; entries of one address in a scope share it. */
  frameVersion(scopeKey: CompanionSidebarScopeKey, payload: WebsiteSidebarPayload): number;
}

export const IWebPreview = createDecorator<IWebPreview>("web-preview");
