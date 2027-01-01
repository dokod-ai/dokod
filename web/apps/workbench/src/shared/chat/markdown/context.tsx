import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ContextType,
  type ReactNode,
} from "react";
import type { InlineHtmlReplyResult } from "@dokod/html-preview";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import { FolderIcon } from "@dokod/ui-system/icons/system-icons";
import type { InlineHtmlDocumentHeight } from "../inlineHtml/inlineHtmlLayout";
import type { PendingArtifactStatus } from "../inlineHtml/inlineHtmlPlaceholderState";
import { fileExtensionFromPath, resolveMarkdownMediaKind } from "../markdownPlugins";
import type { MarkdownPullRequestContext } from "../MarkdownPullRequestContext";
import type { StreamingSyncHandover } from "../markdownStreaming";
import type { MediaDimensions } from "./mediaLayout";

export { isHtmlArtifact } from "./gallerySegments";

export type Attachment = {
  artifactId: string;
  scopeId: string;
  fileName: string;
  mimeType?: string;
  sizeBytes?: string;
  opener?: HTMLElement | null;
};
export type Content = {
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes?: string;
  resourceId?: string;
  previewUrl?: string;
  topPreviewUrl?: string;
  screenshotAttachmentId?: string;
  width?: number;
  height?: number;
  durationMs?: number;
  documentHeights?: readonly InlineHtmlDocumentHeight[];
};
export type Access = {
  scopeId: string;
  open(a: Attachment): Promise<void>;
  download(a: Pick<Attachment, "artifactId" | "fileName">): void;
  peekContent?(a: Pick<Attachment, "artifactId" | "scopeId">): Content | null;
  markPreviewFailed?(a: Pick<Attachment, "artifactId" | "scopeId">): void;
  resolveContent(
    a: Pick<Attachment, "artifactId" | "scopeId"> & {
      signal: AbortSignal;
      forceRefresh?: boolean;
    },
  ): Promise<Content>;
  preloadPreview?(
    kind: "attachment" | "website" | "lightbox",
    options?: { readonly includeDocumentViewer?: boolean },
  ): void;
  /** The files Runs published, by the Workspace path a reply cites. */
  runOutputs?: MarkdownRunOutputs;
  /** The files replies delivered from this Mac, shown in place of their uploads. */
  localFiles?: MarkdownLocalFiles;
  /** The computer whose Workspace the Run worked in. */
  runComputerId?(runId: string): string | undefined;
};
export type MarkdownLocalFiles = {
  file(threadId: string, messageId: string, path: string): MarkdownRunOutputFile | null;
  subscribe(listener: () => void): () => void;
  watch(threadId: string, messageId: string, path: string): () => void;
  link(
    upload: MarkdownRunOutputFile,
    at: { computerId: string; threadId: string; messageId: string; path: string },
  ): void;
  holdUpload(uploadId: string): () => void;
  refuseUpload(uploadId: string): void;
};
/** A Workspace file a Run published. */
export type MarkdownRunOutputFile = {
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly width?: number;
  readonly height?: number;
  readonly sizeBytes?: string;
  readonly sha256?: string;
  readonly screenshotAttachmentId?: string;
  readonly documentHeights?: readonly InlineHtmlDocumentHeight[];
};
export type MarkdownRunOutputResolution =
  | { readonly status: "published"; readonly file: MarkdownRunOutputFile }
  | { readonly status: PendingArtifactStatus };
export type MarkdownRunOutputs = {
  file(threadId: string, runId: string, path: string): MarkdownRunOutputFile | null;
  status(threadId: string, runId: string, path: string): MarkdownRunOutputResolution["status"];
  /** Whether it is known by now which files the Run published, or that this cannot be read. */
  answered(threadId: string, runId: string): boolean;
  subscribe(listener: () => void): () => void;
  watch(threadId: string, runId: string): () => void;
  retry(threadId: string, runId: string): void;
  resolve(
    threadId: string,
    runId: string,
    path: string,
    signal: AbortSignal,
    options?: { readonly forceRefresh?: boolean },
  ): Promise<MarkdownRunOutputResolution>;
};
/** The Run whose reply is rendered: its file:// links resolve to its outputs. */
export type MarkdownWorkspaceFileContext = {
  readonly threadId: string;
  readonly runId?: string;
};
export type Media = {
  kind: "artifact" | "url";
  artifactId?: string;
  scopeId?: string;
  url?: string;
  fileName: string;
  mimeType?: string;
  /** Opens filled along its short side and scrollable instead of shrunk to fit. */
  longImage?: boolean;
  /** An image shown bare in the conversation; its file name appears in the viewer. */
  conversationImage?: boolean;
  opener?: HTMLElement | null;
};

/** Marks a text as sent by a click in an inline HTML page, which waits for the outcome. */
export interface InlineHtmlSend {
  /** Runs once when the send ends; the conversation has already shown a failure. */
  readonly onSettled: (result: InlineHtmlReplyResult) => void;
}

/** What a click in an inline HTML page may do. False means the conversation takes nothing now. */
export interface InlineHtmlReplyHandlers {
  readonly send?: (text: string, page: InlineHtmlSend) => boolean;
  readonly prefill?: (text: string) => boolean;
}

export const AgentMarkdownInlineHtmlReplyContext =
  createContext<InlineHtmlReplyHandlers | null>(null);

export const AgentMarkdownArtifactContext = createContext<Access | null>(null);
export const AgentMarkdownWorkspaceFileContext =
  createContext<MarkdownWorkspaceFileContext | null>(null);
export const AgentMarkdownArtifactFooterContext = createContext<
  | ((a: Pick<Attachment, "fileName" | "mimeType" | "sizeBytes"> & {
      artifactId?: string;
      /** Attachment ID opened when clicking the card, including local Mac copies without an upload. */
      previewArtifactId?: string;
      publishing?: boolean;
      /** The card shows a file of this Mac that has no upload to act on. */
      local?: boolean;
      deferMetadata?: boolean;
      onOpen?: (opener: HTMLElement) => void;
      onWarm?: (priority: "high" | "intent") => void;
      onOpenInSidebar?: (opener: HTMLElement) => void;
      sidebarActive?: boolean;
      hideFileMeta?: boolean;
      onCollapse?: () => void;
    }) => ReactNode)
  | null
>(null);
export const AgentMarkdownArtifactCardContext = createContext<
  | ((a: Pick<Attachment, "artifactId" | "fileName" | "mimeType"> & { title?: string } & (
      | {
          inlineTrigger: ReactNode;
          /** Where the file is in its workspace, for a file cited by path. */
          path?: string;
        }
      | {
          iconName?: string;
          sizeBytes?: string;
          /** A file of this Mac that has no upload to act on. */
          local?: boolean;
          onOpen: (opener: HTMLElement) => void;
        }
    )) => ReactNode)
  | null
>(null);
export const AgentMarkdownPendingArtifactCardContext = createContext<
  | ((a: {
      fileName: string;
      iconName?: string;
      status: PendingArtifactStatus;
      opening?: boolean;
      notice?: string;
      onOpen: (opener: HTMLElement) => void;
      onRetry?: () => void;
    }) => ReactNode)
  | null
>(null);
export const AgentMarkdownMediaPreviewContext = createContext<{
  openImage(m: Media): void;
  isImageActive?(m: Media): boolean;
  registerImage?(element: HTMLElement, m: Omit<Media, "opener">): () => void;
} | null>(null);

/**
 * When true, Markdown renders in pure static read-only preview mode:
 * - External/artifact images & media do not issue network requests (rendered as inert placeholders).
 * - Internal `dokod:` action links and GitHub PR drawer triggers are neutralized.
 */
export const AgentMarkdownStaticPreviewContext = createContext<boolean>(false);

export function usePreviewMediaRef(
  context: {
    registerImage?(element: HTMLElement, m: Omit<Media, "opener">): () => void;
  } | null,
  entry: Omit<Media, "opener"> | null,
): (element: HTMLElement | null) => void {
  const elementRef = useRef<HTMLElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const registerImage = context?.registerImage;
  const kind = entry?.kind;
  const artifactId = entry?.artifactId;
  const scopeId = entry?.scopeId;
  const url = entry?.url;
  const fileName = entry?.fileName;
  const mimeType = entry?.mimeType;
  const longImage = entry?.longImage;
  const conversationImage = entry?.conversationImage;

  const sync = useCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    const el = elementRef.current;
    if (!registerImage || !el || !kind || !fileName) return;
    cleanupRef.current = registerImage(el, {
      kind,
      artifactId,
      scopeId,
      url,
      fileName,
      mimeType,
      longImage,
      conversationImage,
    });
  }, [registerImage, kind, artifactId, scopeId, url, fileName, mimeType, longImage, conversationImage]);

  useEffect(() => {
    sync();
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, [sync]);

  return useCallback(
    (el: HTMLElement | null) => {
      if (elementRef.current === el) return;
      elementRef.current = el;
      sync();
    },
    [sync],
  );
}
export const MarkdownContext = createContext<{
  onLinkClick?: (href: string) => void;
  pullRequestBridge?: ContextType<typeof MarkdownPullRequestContext>;
  collapsible: boolean;
  plainFormatting?: boolean;
}>({ collapsible: true });

export const MarkdownStreamingContext = createContext<boolean>(false);
export const MarkdownBlockScopeContext = createContext<string>("");
export const MarkdownStandaloneLinkContext = createContext<boolean>(false);
export const MarkdownInsideListItemContext = createContext<boolean>(false);

export const MarkdownContainerRefContext = createContext<
  ((node: HTMLDivElement | null) => void) | null
>(null);

export const MarkdownPartCommitContext = createContext<(() => void) | null>(null);
export interface ChatReplyCollapseControl {
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  readonly maxCollapsedHeight?: number;
  readonly minOverflowHeight?: number;
  readonly collapsedClues?: ReactNode;
}

export interface ChatCollapsibleMotionBridge {
  /** Detach auto-follow / stabilization when the user toggles reply expand/collapse. */
  readonly onUserToggleStart?: () => void;
  /** Sync scroll-host geometry after programmatic scrollTop writes. */
  readonly syncProgrammaticScroll?: (viewport: HTMLElement) => void;
}

export const ChatCollapsibleMotionContext =
  createContext<ChatCollapsibleMotionBridge | null>(null);
const DEFAULT_STREAMING_SYNC: StreamingSyncHandover = {
  revision: 0,
  silent: false,
};

export const StreamingSyncContext = createContext<StreamingSyncHandover>(
  DEFAULT_STREAMING_SYNC,
);

export function useRunOutputState(
  path: string,
  enabled: boolean,
  target?: { readonly threadId?: string; readonly runId?: string },
): {
  file: MarkdownRunOutputFile | null;
  status: MarkdownRunOutputResolution["status"];
  answered: boolean;
} {
  const at = useContext(AgentMarkdownWorkspaceFileContext);
  const outputs = useContext(AgentMarkdownArtifactContext)?.runOutputs;
  const hasExplicitTarget = Boolean(target?.threadId && target?.runId);
  const threadId = hasExplicitTarget ? target?.threadId : at?.threadId;
  const runId = hasExplicitTarget ? target?.runId : at?.runId;
  const subscribe = useCallback(
    (listener: () => void) => (enabled && outputs ? outputs.subscribe(listener) : () => {}),
    [enabled, outputs],
  );
  const file = useSyncExternalStore(subscribe, () =>
    enabled && outputs && threadId && runId ? outputs.file(threadId, runId, path) : null,
  );
  const status = useSyncExternalStore(subscribe, () =>
    enabled && outputs && threadId && runId
      ? outputs.status(threadId, runId, path)
      : "unavailable",
  );
  const answered = useSyncExternalStore(subscribe, () =>
    enabled && outputs && threadId && runId ? outputs.answered(threadId, runId) : true,
  );
  const shouldWatch = enabled && !file;
  useEffect(() => {
    if (!shouldWatch || !outputs || !threadId || !runId) return undefined;
    return outputs.watch(threadId, runId);
  }, [shouldWatch, outputs, threadId, runId]);
  return { file, status: file ? "published" : status, answered };
}

export function dimensions(value?: { width?: number; height?: number } | null): MediaDimensions | null {
  const { width = 0, height = 0 } = value ?? {};
  return width > 0 && height > 0 ? { width, height } : null;
}

export function directImagePath(src: string): string {
  return src.split(/[?#]/, 1)[0] ?? "";
}

export function artifactLoaderKey(scope?: string, id?: string): string {
  return scope && id ? `${scope}:${id}` : "";
}

const CODE_EXTENSIONS = new Set([
  "js",
  "jsx",
  "ts",
  "tsx",
  "mjs",
  "cjs",
  "py",
  "go",
  "rs",
  "java",
  "kt",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "cs",
  "rb",
  "php",
  "sh",
  "bash",
  "zsh",
  "sql",
  "json",
  "yaml",
  "yml",
  "toml",
  "xml",
  "css",
  "scss",
  "less",
  "proto",
]);

const ARCHIVE_EXTENSIONS = new Set(["zip", "tar", "gz", "tgz", "rar", "7z", "bz2", "xz"]);
const SPREADSHEET_EXTENSIONS = new Set(["xls", "xlsx", "csv", "tsv", "numbers", "ods"]);
const PRESENTATION_EXTENSIONS = new Set(["ppt", "pptx", "key", "odp"]);
const WORD_EXTENSIONS = new Set(["doc", "docx", "rtf", "pages", "odt"]);
const MARKDOWN_EXTENSIONS = new Set(["md", "markdown", "mdx"]);
const HTML_EXTENSIONS = new Set(["html", "htm"]);

const NON_INLINE_IMAGE_ICON_EXTENSIONS = new Set(["avif", "heic", "heif", "tif", "tiff"]);

function resolveSolidArtifactIconKey(
  name: string,
  mimeType?: string,
): keyof typeof bootstrapArtifactIconUrls {
  const mime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  const ext = fileExtensionFromPath(name);
  const mediaKind =
    resolveMarkdownMediaKind(name, mime) ??
    (mime === "application/octet-stream" ? resolveMarkdownMediaKind(name) : null);
  if (mediaKind === "image" || NON_INLINE_IMAGE_ICON_EXTENSIONS.has(ext)) return "image";
  if (mediaKind === "video") return "video";
  if (mediaKind === "audio") return "audio";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (mime === "text/html" || HTML_EXTENSIONS.has(ext)) return "html";
  if (
    mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    mime === "application/vnd.ms-excel" ||
    mime === "text/csv" ||
    SPREADSHEET_EXTENSIONS.has(ext)
  ) {
    return "spreadsheet";
  }
  if (
    mime ===
      "application/vnd.openxmlformats-officedocument.presentationml.presentation" ||
    mime === "application/vnd.ms-powerpoint" ||
    PRESENTATION_EXTENSIONS.has(ext)
  ) {
    return "presentation";
  }
  if (
    mime ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    mime === "application/msword" ||
    WORD_EXTENSIONS.has(ext)
  ) {
    return "word";
  }
  if (mime === "text/markdown" || MARKDOWN_EXTENSIONS.has(ext)) return "markdown";
  if (ARCHIVE_EXTENSIONS.has(ext) || mime === "application/zip") return "archive";
  if (CODE_EXTENSIONS.has(ext)) return "code";
  return "document";
}

export function ArtifactFileIcon({
  name,
  mimeType,
  entryKind = "file",
  size = 16,
}: {
  name: string;
  mimeType?: string;
  entryKind?: "file" | "directory";
  size?: number;
}) {
  if (entryKind === "directory") return <FolderIcon size={size} aria-hidden />;
  const iconKey = resolveSolidArtifactIconKey(name, mimeType);
  return (
    <img
      alt=""
      aria-hidden="true"
      draggable={false}
      src={bootstrapArtifactIconUrls[iconKey]}
      width={size}
      height={size}
      style={{ width: size, height: size, objectFit: "contain", flexShrink: 0 }}
    />
  );
}
