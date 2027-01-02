import {
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { FilePreviewLoadingCard } from "@dokod/ui-system/components/file-preview-loading-card";
import { toast } from "@dokod/ui-system/components/sonner";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { playUiSound } from "@dokod/ui-system/sound";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../QuickTooltip";
import { HoverCopyBar } from "../HoverCopyBar";
import { openExternalWebUrl } from "../openExternalWebUrl";
import { SlashWrapText } from "../SlashWrapText";
import { isDesktopShell } from "../../desktopShell";
import { preloadableLazy } from "../../preloadableLazy";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import {
  OpenLinkLinedIcon,
  WebIcon,
} from "@dokod/ui-system/icons/system-icons";
import { desktopBrowserBridge, type DeliveredPage } from "../../../modules/browser/contract";
import type { parseDokodArtifactMention } from "../../../modules/agent/domain/runDeliverables";
import { desktopRunFilesBridge } from "../../desktopRunFiles";
import {
  isLocalFileContent,
  prefetchFileContent,
  resourceContentCacheKey,
} from "../../fileContentPreloadCache";
import { warmFileViewerForResource } from "../../fileViewerCatalog";
import { MAX_INLINE_HTML_BYTES, warmHtmlPreviewRuntime } from "../../htmlPreview";
import { warmWebsiteOrigin } from "../../websitePreconnect";
import type {
  InlineHtmlEmbedPhase,
  InlineHtmlEmbedProps,
} from "../inlineHtml/InlineHtmlEmbed";
import { InlineHtmlLoadingPlaceholder } from "../inlineHtml/InlineHtmlLoadingPlaceholder";
import {
  resolveInlineHtmlMentionPlaceholderStatus,
  resolvePendingArtifactStatusPresentation,
  type ArtifactPublishStatus,
  type PendingArtifactStatus,
} from "../inlineHtml/inlineHtmlPlaceholderState";
import type { HtmlCoverFallbackProps } from "../inlineHtml/HtmlCoverFallback";
import {
  INLINE_HTML_DEFAULT_WIDTH,
  INLINE_HTML_INITIAL_HEIGHT,
  rememberedInlineHtmlChromeHeight,
  rememberedInlineHtmlExpanded,
  rememberedInlineHtmlHeight,
  resolveInlineHtmlMeasuredHeight,
  resolveInlineHtmlSurfaceHeight,
} from "../inlineHtml/inlineHtmlLayout";
import { usePaneVisibility } from "../../useVisibleSnapshot";
import { usePreviewImage } from "../previewImages";
import { WorkspaceNameContext } from "../workspaceNameContext";
import { useViewportRange } from "../useViewportRange";
import { useDokodI18n } from "../../../i18n";
import { isLongImage } from "../longImage";
import { useDelayedLoading } from "../../useDelayedLoading";
import {
  isInlineVisualMediaKind,
  resolveMarkdownMediaKind,
} from "../markdownPlugins";
import { useDeliveredFile } from "./deliveredFile";
import {
  AgentMarkdownArtifactCardContext,
  AgentMarkdownArtifactContext,
  AgentMarkdownArtifactFooterContext,
  AgentMarkdownInlineHtmlReplyContext,
  AgentMarkdownMediaPreviewContext,
  AgentMarkdownPendingArtifactCardContext,
  AgentMarkdownStaticPreviewContext,
  AgentMarkdownWorkspaceFileContext,
  ArtifactFileIcon,
  MarkdownContext,
  artifactLoaderKey,
  dimensions,
  isHtmlArtifact,
  useRunOutputState,
  type Access,
  type Attachment,
  type Content,
  type MarkdownRunOutputFile,
  type MarkdownRunOutputs,
} from "./context";
import {
  useArtifactCoverLoader,
  useArtifactMediaLoader,
  usePreloadedCoverImage,
} from "./artifactMediaLoader";
import {
  ArtifactCoverView,
  ArtifactMedia,
  renderArtifactMediaLoadingCard,
  renderImagePlaceholder,
  type RenderMediaFallbackLink,
} from "./ChatMarkdownMediaViews";
import {
  CHAT_IMAGE_ASSUMED_SIZE,
  classifyChatCoverCardLayout,
  usesLongImageLayout,
  type ChatGalleryLayout,
} from "./mediaLayout";

function warmArtifactContent(
  files: Access,
  { artifactId, scopeId, fileName, mimeType, sizeBytes }: Attachment,
  priority: "high" | "intent",
  { viewerName = fileName, includeAnnotationBridge = false } = {},
): void {
  files.preloadPreview?.("attachment");
  if (includeAnnotationBridge) {
    warmHtmlPreviewRuntime({ includeAnnotationBridge: true });
  } else if (isHtmlArtifact(viewerName, mimeType)) {
    warmHtmlPreviewRuntime();
  }
  warmFileViewerForResource(viewerName, mimeType);

  const prefetch = (content: Content) =>
    prefetchFileContent({
      url: content.url,
      cacheKey: resourceContentCacheKey(content.resourceId) ?? `attachment:${artifactId}`,
      fileName: content.fileName || fileName,
      mimeType: content.mimeType || mimeType,
      sizeBytes: content.sizeBytes || sizeBytes,
      priority,
    });
  const cached = files.peekContent?.({ artifactId, scopeId });
  if (cached) {
    void prefetch(cached);
    return;
  }
  void files
    .resolveContent({ artifactId, scopeId, signal: new AbortController().signal })
    .then((resolved) => { void prefetch(resolved); })
    .catch(() => undefined);
}

function HtmlArtifactCard({
  artifactId,
  openId = artifactId,
  scopeId,
  fileName,
  mimeType,
  sizeBytes,
  screenshotId,
  title,
  files,
  footer,
  allowIframeFallback = true,
}: {
  artifactId: string;
  /** What the card opens, when its cover is drawn from this Mac's copy. */
  openId?: string;
  scopeId: string;
  fileName: string;
  mimeType?: string;
  sizeBytes?: string;
  screenshotId?: string;
  title?: string;
  files: Access;
  footer:
    | ((
        a: Pick<Attachment, "artifactId" | "fileName" | "mimeType" | "sizeBytes"> & {
          previewArtifactId?: string;
          onOpen?: (opener: HTMLElement) => void;
          onWarm?: (priority: "high" | "intent") => void;
        },
      ) => ReactNode)
    | null;
  allowIframeFallback?: boolean;
}) {
  const { t } = useDokodI18n();
  const cover = useArtifactCoverLoader({
    id: screenshotId,
    artifactId,
    scope: scopeId,
  });
  const coverLayout = classifyChatCoverCardLayout(cover.metrics, "html");
  const cardStyle = {
    ["--chat-card-width" as string]: `${coverLayout.cardWidth}px`,
    ["--chat-cover-aspect" as string]: coverLayout.coverAspect,
  };
  const info = { artifactId, scopeId, fileName, mimeType, sizeBytes };
  const warmHtmlArtifact = (priority: "high" | "intent") =>
    warmArtifactContent(files, info, priority, { includeAnnotationBridge: true });
  const openHtmlArtifact = (opener: HTMLElement) => {
    void files
      .open({ ...info, artifactId: openId, opener })
      .catch(() =>
        toast.error(t("common.chat.markdown.openAttachmentFailed")),
      );
  };

  const cachedMeta = files.peekContent?.({ artifactId, scopeId });
  const effectiveSizeBytes =
    sizeBytes ?? cover.fallbackSizeBytes ?? cachedMeta?.sizeBytes;
  const placeholder = (
    <span className="chat-html-cover__placeholder">
      <WebIcon size={36} aria-hidden />
      {t("common.chat.markdown.webpageScreenshot")}
    </span>
  );
  const coverFallback =
    allowIframeFallback && !cover.fallbackFailed ? (
      <Suspense fallback={placeholder}>
        <HtmlCoverFallback
          key={artifactId}
          artifactId={artifactId}
          fileName={fileName}
          sizeBytes={effectiveSizeBytes}
          placeholder={placeholder}
          resolveUrl={async (signal) => {
            const resolved = await files.resolveContent({
              artifactId,
              scopeId,
              signal,
            });
            return {
              url: resolved.url,
              cacheKey:
                resourceContentCacheKey(resolved.resourceId) ??
                `attachment:${artifactId}`,
            };
          }}
        />
      </Suspense>
    ) : undefined;

  return (
    <span className="chat-html-card" style={cardStyle}>
      {footer?.({
        ...info,
        previewArtifactId: openId,
        onOpen: openHtmlArtifact,
        onWarm: warmHtmlArtifact,
      }) ?? (
        <OverflowTooltip label={fileName}>
          <button
            type="button"
            className="chat-html-title chat-html-title--interactive"
            aria-label={t("common.chat.markdown.previewInSidePanelAria", {
              label: fileName,
            })}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") warmHtmlArtifact("intent");
            }}
            onPointerDown={(e) => {
              if (e.pointerType === "mouse" && e.button !== 0) return;
              warmHtmlArtifact("high");
            }}
            onFocus={() => warmHtmlArtifact("intent")}
            onClick={(e) => openHtmlArtifact(e.currentTarget)}
          >
            {fileName}
          </button>
        </OverflowTooltip>
      )}
      <QuickTooltip label={title && title !== fileName ? title : undefined}>
        <span className="chat-html-cover">
          <span className="chat-html-cover__visual" inert>
            <ArtifactCoverView
              cover={cover}
              fileName={fileName}
              fallback={coverFallback}
            />
          </span>
          <button
            type="button"
            className="chat-html-cover__trigger"
            aria-label={t("common.chat.markdown.previewInSidePanelAria", {
              label: fileName,
            })}
            onPointerEnter={() => warmHtmlArtifact("intent")}
            onPointerDown={(e) => {
              if (e.pointerType === "mouse" && e.button !== 0) return;
              warmHtmlArtifact("high");
            }}
            onFocus={() => warmHtmlArtifact("intent")}
            onClick={(e) => openHtmlArtifact(e.currentTarget)}
          />
        </span>
      </QuickTooltip>
    </span>
  );
}

export function ArtifactLinkCard({
  artifactId,
  uploadedId,
  scopeId,
  fileName,
  iconName,
  mimeType,
  sizeBytes,
  screenshotId,
  title,
  path,
  standalone = false,
  children,
}: {
  artifactId: string;
  /** The upload the card's actions work on, when `artifactId` is this Mac's copy; null while there is none. */
  uploadedId?: string | null;
  scopeId: string;
  fileName: string;
  iconName?: string;
  mimeType?: string;
  sizeBytes?: string;
  screenshotId?: string;
  title?: string;
  /** Where the file is in its workspace, for a file cited by path. */
  path?: string;
  standalone?: boolean;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const files = useContext(AgentMarkdownArtifactContext);
  const footer = useContext(AgentMarkdownArtifactFooterContext);
  const renderCard = useContext(AgentMarkdownArtifactCardContext);
  const staticPreview = useContext(AgentMarkdownStaticPreviewContext);
  if (!files || files.scopeId !== scopeId) return null;

  const local = uploadedId === null;
  const openId = uploadedId ?? artifactId;
  const info = { artifactId: openId, scopeId, fileName, mimeType, sizeBytes };
  const cachedContent = files.peekContent?.({ artifactId, scopeId });
  const effectiveIconName = iconName || cachedContent?.fileName || fileName;
  const effectiveMime = mimeType || cachedContent?.mimeType;

  // A file of this Mac has no type yet, and the label may leave out the extension.
  if (standalone && isHtmlArtifact(effectiveMime ? fileName : effectiveIconName, effectiveMime)) {
    const card = (
      <HtmlArtifactCard
        artifactId={artifactId}
        openId={openId}
        scopeId={scopeId}
        fileName={fileName}
        mimeType={effectiveMime}
        sizeBytes={sizeBytes}
        screenshotId={screenshotId}
        title={title}
        files={files}
        footer={footer && ((file) => footer({ ...file, artifactId: local ? undefined : openId, local }))}
      />
    );
    // Only the desktop client reads files from this Mac, and never for a guest conversation.
    if (staticPreview || !files.localFiles || !desktopRunFilesBridge()) return card;
    // A page known to be too large to show inline is not read only to find that out.
    if (Number(sizeBytes) > MAX_INLINE_HTML_BYTES) return card;
    return (
      <LocalHtmlArtifact
        key={artifactId}
        file={{
          attachmentId: artifactId,
          name: fileName,
          mimeType: effectiveMime || "text/html",
          sizeBytes: sizeBytes ?? cachedContent?.sizeBytes,
          screenshotAttachmentId: screenshotId,
          documentHeights: cachedContent?.documentHeights,
        }}
        uploadedId={uploadedId}
        files={files}
        card={card}
      />
    );
  }

  if (standalone && renderCard) {
    return (
      <span className="chat-artifact-card-host">
        {renderCard({
          artifactId: openId,
          fileName,
          iconName,
          mimeType: effectiveMime,
          sizeBytes,
          title,
          local,
          onOpen: (opener) => {
            void files
              .open({ ...info, opener })
              .catch(() =>
                toast.error(t("common.chat.markdown.openAttachmentFailed")),
              );
          },
        })}
      </span>
    );
  }

  const warmFileArtifact = (priority: "high" | "intent") =>
    warmArtifactContent(files, { ...info, mimeType: effectiveMime }, priority, { viewerName: effectiveIconName });
  const chip = (
    <button
      type="button"
      className="chat-artifact-chip"
      data-artifact-inline-chip="true"
      aria-label={t("common.chat.markdown.previewInSidePanelAria", {
        label: fileName,
      })}
      onPointerEnter={() => warmFileArtifact("intent")}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        warmFileArtifact("high");
      }}
      onFocus={() => warmFileArtifact("intent")}
      onClick={(e) => {
        void files
          .open({ ...info, opener: e.currentTarget })
          .catch(() =>
            toast.error(t("common.chat.markdown.openAttachmentFailed")),
          );
      }}
    >
      <span className="chat-artifact-chip__icon" aria-hidden="true">
        <ArtifactFileIcon name={effectiveIconName} mimeType={effectiveMime} size={14} />
      </span>
      <span className="chat-artifact-chip__name">{children}</span>
    </button>
  );
  // Its menu holds nothing but what an upload allows.
  if (renderCard && !local) {
    return renderCard({
      artifactId: openId,
      title: fileName === effectiveIconName ? undefined : title || effectiveIconName,
      path,
      fileName: effectiveIconName,
      mimeType: effectiveMime,
      inlineTrigger: chip,
    });
  }
  if (path) {
    return <HoverCopyBar value={path} kind="path" content={path}>{chip}</HoverCopyBar>;
  }
  return (
    <OverflowTooltip
      label={title || fileName}
      targetSelector=".chat-artifact-chip__name"
      alwaysShow={Boolean(title && title !== fileName)}
    >
      {chip}
    </OverflowTooltip>
  );
}

function CitedWorkspaceFileCard({
  path,
  label,
  threadId,
  runId,
  files,
  outputs,
  status,
  image,
  layout,
  overflowCount,
  standalone = false,
  children,
}: {
  path: string;
  label: string;
  threadId: string;
  runId: string;
  files: Access;
  outputs: MarkdownRunOutputs;
  status: PendingArtifactStatus;
  image?: { readonly src: string; readonly alt: string };
  layout?: ChatGalleryLayout;
  overflowCount?: number;
  standalone?: boolean;
  children: ReactNode;
}) {
  const { t } = useDokodI18n();
  const footer = useContext(AgentMarkdownArtifactFooterContext);
  const renderPendingCard = useContext(AgentMarkdownPendingArtifactCardContext);
  const cached = usePreviewImage(image?.src ?? "", useContext(AgentMarkdownWorkspaceFileContext)?.runId);
  const [opening, setOpening] = useState(false);
  const [storedNotice, setNotice] = useState("");
  const notice = t(storedNotice);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    setNotice("");
    setOpening(false);
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [threadId, runId, path]);
  useEffect(() => {
    setNotice("");
  }, [status]);
  const pathFileName = path.slice(path.lastIndexOf("/") + 1) || label;
  const displayName = label || pathFileName;
  const presentation = resolvePendingArtifactStatusPresentation(status);
  const spinning = opening || presentation.spinning;
  const terminal = !presentation.spinning && !presentation.showRetry;
  const retryRead = () => {
    setNotice("");
    outputs.retry(threadId, runId);
  };
  const open = (opener: HTMLElement) => {
    pending.current?.abort();
    const abort = new AbortController();
    pending.current = abort;
    setNotice("");
    setOpening(true);
    void outputs
      .resolve(threadId, runId, path, abort.signal, {
        forceRefresh: status !== "pending",
      })
      .then(async (found) => {
        if (found.status === "published") {
          await files.open({
            artifactId: found.file.attachmentId,
            scopeId: files.scopeId,
            fileName: label || found.file.name,
            mimeType: found.file.mimeType,
            opener,
          });
          return;
        }
        setNotice(
          t(
            found.status === "pending"
              ? "common.chat.markdown.workspaceFilePublishing"
              : resolvePendingArtifactStatusPresentation(found.status).labelKey,
          ),
        );
      })
      .catch(() => {
        if (!abort.signal.aborted) setNotice(t("common.chat.markdown.openAttachmentFailed"));
      })
      .finally(() => {
        if (pending.current !== abort) return;
        pending.current = null;
        setOpening(false);
      });
  };

  if (image) {
    const galleryTile = Boolean(layout);
    const mediaKind = resolveMarkdownMediaKind(pathFileName);
    const loadingKind = mediaKind ?? "image";
    if (spinning) {
      const fileFooter = !overflowCount ? footer?.({ fileName: displayName, publishing: true }) : null;
      if (loadingKind === "image") {
        const cachedMetrics = dimensions(cached);
        const long = isLongImage(cachedMetrics, pathFileName) && usesLongImageLayout(layout);
        return renderImagePlaceholder({
          metrics: galleryTile ? cachedMetrics : (cachedMetrics ?? CHAT_IMAGE_ASSUMED_SIZE),
          long,
          layout, overflowCount, footer: fileFooter,
        });
      }
      return renderArtifactMediaLoadingCard({
        kind: loadingKind,
        fileName: displayName,
        label: t("common.chat.markdown.artifactPublishing"),
        galleryTile,
        footer: fileFooter,
      });
    }
    const fileFooter = !overflowCount ? footer?.({ fileName: displayName }) : null;
    const isImageCard = loadingKind === "image";
    const errorEl = (
      <span role="status" className="chat-media-error">
        {!fileFooter && (
          <span className="chat-media-error__file">
            <span className="chat-media-error__icon" aria-hidden="true">
              <ArtifactFileIcon name={pathFileName} size={14} />
            </span>
            <span className="chat-media-error__name">{displayName}</span>
          </span>
        )}
        <span className="chat-media-error__status">
          <span>{notice || t(presentation.labelKey)}</span>
          {presentation.showRetry && (
            <button type="button" disabled={opening} onClick={retryRead}>
              {t("common.actions.retry")}
            </button>
          )}
        </span>
      </span>
    );
    return (
      <span
        className={isImageCard ? "chat-image-card" : "chat-media-card"}
        data-failed="true"
        data-media-kind={loadingKind}
        data-gallery-tile={galleryTile ? "true" : undefined}
      >
        {isImageCard ? (
          <>
            {errorEl}
            {fileFooter}
          </>
        ) : (
          <>
            {fileFooter}
            {errorEl}
          </>
        )}
      </span>
    );
  }

  if (standalone && isHtmlArtifact(pathFileName)) {
    const statusRow = spinning ? (
      <span className="chat-html-meta chat-html-meta--loading">
        <Spinner size={11} className="shrink-0" aria-hidden />
        <span className="truncate">{notice || t("common.chat.markdown.artifactPublishing")}</span>
      </span>
    ) : (
      <span className="flex w-full min-w-0 items-center justify-between gap-2">
        <span className="chat-html-meta">
          {notice || t(presentation.labelKey)}
        </span>
        {presentation.showRetry && (
          <button
            type="button"
            disabled={opening}
            className="shrink-0 cursor-pointer type-meta font-medium text-[var(--text-link)] hover:underline disabled:opacity-50"
            onClick={retryRead}
          >
            {t("common.actions.retry")}
          </button>
        )}
      </span>
    );
    return (
      <span className="chat-html-card">
        {footer ? (
          footer({
            fileName: displayName,
            publishing: spinning || undefined,
            onOpen: spinning && !opening && !terminal ? open : undefined,
          })
        ) : (
          <span className="chat-html-footer">
            <OverflowTooltip label={displayName}>
              <span className="chat-html-title">{displayName}</span>
            </OverflowTooltip>
            {statusRow}
          </span>
        )}
        <QuickTooltip label={path}>
          <button
            type="button"
            className="chat-html-cover"
            aria-busy={spinning || undefined}
            disabled={opening || terminal}
            aria-label={t("common.chat.markdown.previewInSidePanelAria", { label: displayName })}
            onClick={(e) => open(e.currentTarget)}
          >
            {spinning ? (
              <span className="chat-html-cover__frame">
                <FilePreviewLoadingCard
                  fileName={displayName}
                  kind="website"
                  label={t("common.chat.markdown.artifactPublishing")}
                  hideMeta
                  className="chat-html-cover__loading"
                />
              </span>
            ) : (
              <span className="chat-html-cover__placeholder">
                <WebIcon size={36} aria-hidden />
                {t("common.chat.markdown.webpageScreenshot")}
              </span>
            )}
          </button>
        </QuickTooltip>
        {!spinning && footer ? (
          <span className="chat-html-footer">
            {statusRow}
          </span>
        ) : null}
      </span>
    );
  }

  if (standalone && renderPendingCard) {
    return (
      <span className="chat-artifact-card-host">
        {renderPendingCard({
          fileName: displayName,
          iconName: pathFileName,
          status,
          opening,
          notice: notice || undefined,
          onOpen: open,
          onRetry: presentation.showRetry ? retryRead : undefined,
        })}
      </span>
    );
  }

  return (
    <span className="chat-artifact-link">
      <HoverCopyBar value={path} kind="path" content={path}>
        <button
          type="button"
          className="chat-artifact-chip"
          data-artifact-inline-chip="true"
          aria-busy={spinning || undefined}
          disabled={opening || terminal}
          aria-label={t("common.chat.markdown.previewInSidePanelAria", { label: displayName })}
          onClick={(e) => open(e.currentTarget)}
        >
          <span className="chat-artifact-chip__icon" aria-hidden="true">
            <ArtifactFileIcon name={pathFileName} size={14} />
          </span>
          <span className="chat-artifact-chip__name">{children}</span>
        </button>
      </HoverCopyBar>
      <small role="status">
        {opening ? t("common.chat.markdown.artifactPublishing") : notice || t(presentation.labelKey)}
      </small>
      {!opening && presentation.showRetry && (
        <button
          type="button"
          className="chat-artifact-link__retry"
          disabled={opening}
          onClick={retryRead}
        >
          {t("common.actions.retry")}
        </button>
      )}
    </span>
  );
}

function InlineHtmlEmbedFailed({ onPhaseChange }: InlineHtmlEmbedProps) {
  useEffect(() => {
    onPhaseChange("failed");
  }, [onPhaseChange]);
  return null;
}

const inlineHtmlEmbed = preloadableLazy<ComponentType<InlineHtmlEmbedProps>>(() =>
  import("../inlineHtml/InlineHtmlEmbed").catch(() => ({
    default: InlineHtmlEmbedFailed,
  })),
);
const InlineHtmlEmbed = inlineHtmlEmbed.Component;

const htmlCoverFallback = preloadableLazy<ComponentType<HtmlCoverFallbackProps>>(() =>
  import("../inlineHtml/HtmlCoverFallback").catch(() => ({
    default: ({ placeholder }: HtmlCoverFallbackProps) => <>{placeholder}</>,
  })),
);
const HtmlCoverFallback = htmlCoverFallback.Component;

const INLINE_HTML_VIEWPORT_ROOT_MARGIN = "150% 0px";
const INLINE_HTML_FADE_OUT_MS = 180;

/** Whether this Mac holds the HTML small enough to show inline; null until it was looked for. */
function isLocalInlineHtml(content: Content | null | undefined): boolean | null {
  if (!content) return null;
  return isLocalFileContent(content.url) && !(Number(content.sizeBytes) > MAX_INLINE_HTML_BYTES);
}

/**
 * An HTML card in the desktop client: the live page when the file is on this Mac, the card
 * with its cover otherwise. Decided once, as the card comes near the view.
 */
function LocalHtmlArtifact({
  file,
  uploadedId,
  files,
  card,
}: {
  file: MarkdownRunOutputFile;
  uploadedId?: string | null;
  files: Access;
  card: ReactNode;
}) {
  const containerRef = useRef<HTMLSpanElement>(null);
  const paneVisible = usePaneVisibility();
  const { attachmentId: artifactId } = file;
  const { scopeId, resolveContent } = files;
  const [local, setLocal] = useState<boolean | null>(() =>
    isLocalInlineHtml(files.peekContent?.({ artifactId, scopeId })),
  );
  const near = useViewportRange(containerRef, {
    rootMargin: INLINE_HTML_VIEWPORT_ROOT_MARGIN,
    enabled: paneVisible && local === null,
  });
  useEffect(() => {
    if (!near || local !== null) return undefined;
    const abort = new AbortController();
    resolveContent({ artifactId, scopeId, signal: abort.signal }).then(
      (content) => {
        if (!abort.signal.aborted) setLocal(isLocalInlineHtml(content));
      },
      () => {
        if (!abort.signal.aborted) setLocal(false);
      },
    );
    return () => abort.abort();
  }, [artifactId, local, near, resolveContent, scopeId]);

  if (local === null) {
    return (
      <span ref={containerRef} className="relative my-2 flex w-full flex-col">
        <InlineHtmlLoadingPlaceholder title={file.name} />
      </span>
    );
  }
  if (!local) return card;
  return (
    <InlineHtmlMention
      file={file}
      uploadedId={uploadedId}
      files={files}
      title={file.name}
      failedCard={card}
    />
  );
}

/**
 * An HTML file cited with `render=inline`, or one on this Mac: holds one persistent container and
 * loading placeholder across pending Run publication, lazy chunk/HTML loading,
 * and initial frame sizing so the embed transitions smoothly without remounting
 * or jumping from a generic file card.
 */
export function InlineHtmlMention({
  file,
  uploadedId,
  publishStatus,
  onRetryPublish,
  files,
  title,
  failedCard,
}: {
  file: MarkdownRunOutputFile | null;
  /** The upload the actions work on, when `file` is this Mac's copy; null while there is none. */
  uploadedId?: string | null;
  publishStatus?: ArtifactPublishStatus;
  onRetryPublish?: () => void;
  files: Access;
  title: string;
  /** Shown when the page cannot be, instead of a card without a live cover. */
  failedCard?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const media = useContext(AgentMarkdownMediaPreviewContext);
  const footer = useContext(AgentMarkdownArtifactFooterContext);
  const inlineHtmlReplyHandlers = useContext(AgentMarkdownInlineHtmlReplyContext);
  const paneVisible = usePaneVisibility();
  const containerRef = useRef<HTMLSpanElement>(null);
  const artifactId = file?.attachmentId ?? null;
  const actionsId = uploadedId === undefined ? file?.attachmentId : (uploadedId ?? undefined);
  const inViewportRange = useViewportRange(containerRef, {
    rootMargin: INLINE_HTML_VIEWPORT_ROOT_MARGIN,
    enabled: paneVisible,
    resetKey: artifactId,
  });
  const [enteredViewFor, setEnteredViewFor] = useState<string | null>(() =>
    inViewportRange && artifactId ? artifactId : null,
  );
  useEffect(() => {
    if (inViewportRange && artifactId && enteredViewFor !== artifactId) {
      setEnteredViewFor(artifactId);
    }
  }, [artifactId, enteredViewFor, inViewportRange]);
  const hasEnteredView = artifactId !== null && enteredViewFor === artifactId;
  const shouldLoad = hasEnteredView || inViewportRange;
  const placeholderStatus = resolveInlineHtmlMentionPlaceholderStatus({
    hasFile: file !== null,
    publishStatus,
  });
  const [containerWidth, setContainerWidth] = useState<number>(INLINE_HTML_DEFAULT_WIDTH);
  const documentHeights = file?.documentHeights;
  const hasPreMeasuredHeights = Boolean(documentHeights && documentHeights.length > 0);
  const initialExpanded = useMemo(
    () => (artifactId ? rememberedInlineHtmlExpanded(artifactId) : false),
    [artifactId],
  );
  const chromeHeight = useMemo(
    () => (artifactId ? rememberedInlineHtmlChromeHeight(artifactId) : 0),
    [artifactId],
  );
  const [embedState, setEmbedState] = useState<{
    readonly artifactId: string | null;
    readonly phase: InlineHtmlEmbedPhase;
  }>({ artifactId, phase: "loading" });
  const [placeholderHiddenFor, setPlaceholderHiddenFor] = useState<string | null>(null);
  const [retriedFor, setRetriedFor] = useState<string | null>(null);
  const retried = artifactId !== null && retriedFor === artifactId;
  const [error, setError] = useState("");
  const [canCollapse, setCanCollapse] = useState(false);
  const collapseRef = useRef<(() => void) | null>(null);
  const handleCollapse = useCallback(() => {
    collapseRef.current?.();
  }, []);

  useEffect(() => {
    setEmbedState({ artifactId, phase: "loading" });
    setPlaceholderHiddenFor(null);
    setError("");
    setCanCollapse(false);
    collapseRef.current = null;
  }, [artifactId]);

  useEffect(() => {
    if (shouldLoad && !file && placeholderStatus === "publishing") {
      void inlineHtmlEmbed.preload().catch(() => undefined);
    }
  }, [file, placeholderStatus, shouldLoad]);

  const phase: InlineHtmlEmbedPhase =
    artifactId !== null && embedState.artifactId === artifactId
      ? embedState.phase
      : "loading";
  const hasFrame = file !== null && (phase === "framing" || phase === "ready");
  const isReady = file !== null && phase === "ready";

  useLayoutEffect(() => {
    const node = containerRef.current;
    if (!node || !hasPreMeasuredHeights || isReady) return undefined;
    const syncWidth = () => {
      const width = Math.round(node.clientWidth);
      if (width > 0) {
        setContainerWidth((prev) => (Math.abs(prev - width) >= 1 ? width : prev));
      }
    };
    syncWidth();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(node);
    return () => observer.disconnect();
  }, [artifactId, hasPreMeasuredHeights, isReady]);

  const initialHeight = useMemo(
    () =>
      (artifactId
        ? rememberedInlineHtmlHeight(artifactId, hasPreMeasuredHeights ? containerWidth : undefined)
        : undefined) ??
      resolveInlineHtmlMeasuredHeight(documentHeights, containerWidth) ??
      (artifactId ? rememberedInlineHtmlHeight(artifactId) : undefined),
    [artifactId, containerWidth, documentHeights, hasPreMeasuredHeights],
  );

  useEffect(() => {
    if (!isReady || !artifactId) return undefined;
    const timeout = setTimeout(() => setPlaceholderHiddenFor(artifactId), INLINE_HTML_FADE_OUT_MS);
    return () => clearTimeout(timeout);
  }, [artifactId, isReady]);

  const { localFiles } = files;
  const handlePhaseChange = useCallback(
    (reported: InlineHtmlEmbedPhase) => {
      if (!artifactId) return;
      let nextPhase = reported;
      if (reported === "failed" && !retried && desktopRunFilesBridge()) {
        // The desktop client tries once more, from the upload if there is one.
        if (actionsId) localFiles?.refuseUpload(actionsId);
        setRetriedFor(artifactId);
        nextPhase = "loading";
      }
      setEmbedState((prev) =>
        prev.artifactId === artifactId && prev.phase === nextPhase
          ? prev
          : { artifactId, phase: nextPhase },
      );
    },
    [actionsId, artifactId, localFiles, retried],
  );

  const failed = phase === "failed";
  useEffect(() => {
    // The card shown instead opens the upload, not the copy that failed.
    if (failed && actionsId) localFiles?.refuseUpload(actionsId);
  }, [actionsId, failed, localFiles]);

  if (file && failed) {
    if (failedCard) return failedCard;
    return (
      <HtmlArtifactCard
        artifactId={actionsId ?? file.attachmentId}
        scopeId={files.scopeId}
        fileName={file.name}
        mimeType={file.mimeType}
        sizeBytes={file.sizeBytes}
        screenshotId={file.screenshotAttachmentId}
        title={title}
        files={files}
        footer={footer && ((info) => footer({ ...info, artifactId: actionsId, local: uploadedId === null }))}
        allowIframeFallback={false}
      />
    );
  }

  const placeholderHeight =
    resolveInlineHtmlSurfaceHeight(
      initialHeight ?? INLINE_HTML_INITIAL_HEIGHT,
      initialExpanded,
    ) + chromeHeight;
  const showPlaceholder = !(isReady && placeholderHiddenFor === artifactId);

  const openId = file ? (actionsId ?? file.attachmentId) : undefined;
  const openFileInSidePanel = file && openId
    ? (opener: HTMLElement) => {
        setError("");
        void files
          .open({
            artifactId: openId,
            scopeId: files.scopeId,
            fileName: file.name,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            opener,
          })
          .catch(() => setError(t("common.chat.markdown.openAttachmentFailed")));
      }
    : undefined;
  const warmFileInSidePanel = file
    ? (priority: "high" | "intent") => {
        warmArtifactContent(
          files,
          {
            artifactId: file.attachmentId,
            scopeId: files.scopeId,
            fileName: file.name,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
          },
          priority,
          { includeAnnotationBridge: true },
        );
      }
    : undefined;

  return (
    // Spans: the embed sits where the reply cited it, often inside a paragraph.
    <span
      ref={containerRef}
      className="relative my-2 flex w-full flex-col"
      data-inline-html-file={file ? "true" : undefined}
      data-inline-html=""
    >
      {footer && (
        <span className="chat-inline-html-file-footer">
          {footer({
            artifactId: actionsId,
            previewArtifactId: openId,
            local: uploadedId === null,
            fileName: file?.name || title,
            mimeType: file?.mimeType,
            sizeBytes: file?.sizeBytes,
            deferMetadata: true,
            onOpen: openFileInSidePanel,
            onWarm: warmFileInSidePanel,
            onCollapse: canCollapse ? handleCollapse : undefined,
          })}
        </span>
      )}
      <span className="relative grid w-full grid-cols-[minmax(0,1fr)]">
        {file && shouldLoad ? (
          <Suspense fallback={null}>
            <InlineHtmlEmbed
              key={`${file.attachmentId}:${retried}`}
              artifactId={file.attachmentId}
              fileName={file.name}
              title={title}
              containerRef={containerRef}
              near={shouldLoad}
              visible={inViewportRange}
              initialHeight={initialHeight}
              resolveUrl={async (signal) => {
                const resolved = await files.resolveContent({
                  artifactId: file.attachmentId,
                  scopeId: files.scopeId,
                  signal,
                });
                return {
                  url: resolved.url,
                  cacheKey:
                    resourceContentCacheKey(resolved.resourceId) ??
                    `attachment:${file.attachmentId}`,
                };
              }}
              onWarmSidePanel={() => {
                files.preloadPreview?.("attachment");
                warmHtmlPreviewRuntime({ includeAnnotationBridge: true });
                warmFileViewerForResource(file.name, file.mimeType);
              }}
              openImage={(image) =>
                media?.openImage({ kind: "url", url: image.src, fileName: image.name || title })
              }
              openInSidePanel={(opener) => openFileInSidePanel?.(opener)}
              replyHandlers={inlineHtmlReplyHandlers ?? undefined}
              collapseInHeader={Boolean(footer)}
              onCanCollapseChange={setCanCollapse}
              collapseRef={collapseRef}
              onPhaseChange={handlePhaseChange}
            />
          </Suspense>
        ) : null}
        {showPlaceholder ? (
          <InlineHtmlLoadingPlaceholder
            title={title}
            height={placeholderHeight}
            status={placeholderStatus}
            onRetry={file ? undefined : onRetryPublish}
            overlay={hasFrame}
            fading={isReady}
          />
        ) : null}
      </span>
      {error && (
        <small role="alert" className="mt-1">
          {t(error)}
        </small>
      )}
    </span>
  );
}

export function WorkspaceFileMention({
  parsed,
  href,
  image,
  layout,
  overflowCount,
  standalone = false,
  children,
  renderFallbackLink,
}: {
  parsed: {
    readonly label: string;
    readonly path: string;
    readonly entryKind: "file" | "directory";
    readonly renderInline: boolean;
    readonly threadId?: string;
    readonly runId?: string;
  };
  href?: string;
  image?: { readonly src: string; readonly alt: string };
  layout?: ChatGalleryLayout;
  overflowCount?: number;
  standalone?: boolean;
  children?: ReactNode;
  renderFallbackLink: RenderMediaFallbackLink;
}) {
  const { collapsible } = useContext(MarkdownContext);
  const files = useContext(AgentMarkdownArtifactContext);
  const at = useContext(AgentMarkdownWorkspaceFileContext);
  const staticPreview = useContext(AgentMarkdownStaticPreviewContext);
  const hasExplicitTarget = Boolean(parsed.threadId && parsed.runId);
  const effectiveThreadId = hasExplicitTarget ? parsed.threadId : at?.threadId;
  const effectiveRunId = hasExplicitTarget ? parsed.runId : at?.runId;
  const { file: published, status, answered } = useRunOutputState(
    parsed.path,
    parsed.entryKind === "file",
    parsed,
  );
  const shown = useDeliveredFile({
    path: parsed.path,
    enabled: parsed.entryKind === "file",
    target: parsed,
    published,
    answered,
  });
  const uploadedId = shown && shown !== published ? (published?.attachmentId ?? null) : undefined;
  const outputs = files?.runOutputs;
  const canWaitForRunOutput =
    files && outputs && effectiveThreadId && effectiveRunId && parsed.entryKind === "file";
  const allowInlineLinkVisualMedia = Boolean(
    !image &&
      collapsible &&
      !standalone &&
      !staticPreview &&
      parsed.entryKind === "file",
  );
  const isInlineHtml =
    parsed.renderInline &&
    parsed.entryKind === "file" &&
    (shown
      ? isHtmlArtifact(shown.name, shown.mimeType)
      : isHtmlArtifact(parsed.path));
  const inlineHtmlTitle =
    (image ? (image.alt.trim() ? parsed.label : "") : parsed.label) ||
    shown?.name ||
    parsed.label;

  if (
    isInlineHtml &&
    files &&
    (shown || canWaitForRunOutput)
  ) {
    return (
      <InlineHtmlMention
        file={shown}
        uploadedId={uploadedId}
        publishStatus={shown ? "published" : status}
        onRetryPublish={
          !shown && canWaitForRunOutput
            ? () => outputs.retry(effectiveThreadId, effectiveRunId)
            : undefined
        }
        files={files}
        title={inlineHtmlTitle}
      />
    );
  }
  const shownMediaKind =
    shown && (image || allowInlineLinkVisualMedia)
      ? resolveMarkdownMediaKind(shown.name || parsed.path, shown.mimeType)
      : null;
  const renderAsMedia = image
    ? shownMediaKind !== null
    : allowInlineLinkVisualMedia && isInlineVisualMediaKind(shownMediaKind);
  if (shown && files && renderAsMedia) {
    return (
      <ArtifactMedia
        src={image?.src ?? href ?? parsed.path}
        published={shown}
        uploadedId={uploadedId}
        alt={image ? (image.alt || shown.name || parsed.label) : (parsed.label || shown.name)}
        artifactId={shown.attachmentId}
        scopeId={files.scopeId}
        mimeType={shown.mimeType}
        renderFallbackLink={renderFallbackLink}
        layout={layout}
        overflowCount={overflowCount}
      />
    );
  }
  if (shown && files) {
    return (
      <ArtifactLinkCard
        artifactId={shown.attachmentId}
        uploadedId={uploadedId}
        scopeId={files.scopeId}
        fileName={parsed.label || shown.name}
        iconName={shown.name}
        mimeType={(published ?? shown).mimeType}
        sizeBytes={shown.sizeBytes}
        screenshotId={shown.screenshotAttachmentId}
        title={standalone ? undefined : parsed.path}
        path={parsed.path}
        standalone={standalone}
      >
        {children ?? parsed.label}
      </ArtifactLinkCard>
    );
  }
  if (canWaitForRunOutput) {
    const pendingMediaKind =
      image || allowInlineLinkVisualMedia
        ? resolveMarkdownMediaKind(parsed.path)
        : null;
    const pendingImage = image
      ? pendingMediaKind !== null
        ? image
        : undefined
      : allowInlineLinkVisualMedia && isInlineVisualMediaKind(pendingMediaKind)
        ? { src: href ?? parsed.path, alt: parsed.label }
        : undefined;
    return (
      <CitedWorkspaceFileCard
        path={parsed.path}
        label={parsed.label}
        threadId={effectiveThreadId}
        runId={effectiveRunId}
        files={files}
        outputs={outputs}
        status={status === "published" ? "pending" : status}
        image={pendingImage}
        layout={layout}
        overflowCount={overflowCount}
        standalone={standalone}
      >
        {children ?? parsed.label}
      </CitedWorkspaceFileCard>
    );
  }
  const mention = (
    <span
      className="chat-file-mention"
      data-workspace-file-mention="true"
    >
      <ArtifactFileIcon
        name={parsed.path}
        entryKind={parsed.entryKind}
        size={14}
      />
      <span>{parsed.label}</span>
    </span>
  );
  return staticPreview ? (
    <QuickTooltip label={parsed.path}>{mention}</QuickTooltip>
  ) : (
    <HoverCopyBar value={parsed.path} kind="path" content={parsed.path}>{mention}</HoverCopyBar>
  );
}

/** A page that an Agent left for the user, which its address alone would not show. */
export function DeliveredPageCard({
  page,
  href,
  label,
  onOpen,
}: {
  page: DeliveredPage;
  href: string;
  label: string;
  onOpen?: (href: string) => void;
}) {
  const { t } = useDokodI18n();
  const staticPreview = useContext(AgentMarkdownStaticPreviewContext);
  const workspace = useContext(WorkspaceNameContext)(page.workspaceId);
  const { host } = new URL(page.url);
  const domains = t("common.chat.markdown.deliveredPage.domains", { domains: page.domains.join(", ") });
  const openDeliveredPage = () => {
    if (onOpen) onOpen(href);
    else window.open(href, "_blank", "noopener,noreferrer");
  };
  const card = (
    <button
      type="button"
      className="chat-web-preview-card__button"
      onClick={openDeliveredPage}
    >
      <span className="chat-web-preview-card__footer chat-delivered-page-card__content">
        <span className="chat-web-preview-card__icon" aria-hidden>
          <img
            alt=""
            draggable={false}
            src={bootstrapArtifactIconUrls.website}
            width={20}
            height={20}
          />
        </span>
        <span className="chat-web-preview-card__body">
          <span className="chat-web-preview-card__title">{label && !URL.canParse(label) ? label : host}</span>
          <span className="chat-web-preview-card__meta">{page.url}</span>
          <span className="chat-web-preview-card__meta">
            {workspace
              ? t("common.chat.markdown.deliveredPage.through", { workspace })
              : t("common.chat.markdown.deliveredPage.throughWorkspace")}
          </span>
        </span>
        <span className="chat-delivered-page-card__action">
          {t(`common.chat.markdown.deliveredPage.${desktopBrowserBridge()?.openDeliveredPage ? "openHere" : "openCloud"}`)}
        </span>
      </span>
    </button>
  );
  return (
    <span className="chat-web-preview-card" data-delivered-page-card="true">
      {staticPreview ? (
        <QuickTooltip label={domains}>{card}</QuickTooltip>
      ) : (
        <HoverCopyBar
          value={page.url}
          onOpen={() => {
            // Only the cloud tab behind `href` can show the page; its own address needs the Workspace proxy.
            if (isDesktopShell()) openDeliveredPage();
            else openExternalWebUrl(new URL(href, window.location.origin).href);
          }}
          content={
            <>
              <SlashWrapText text={page.url} className="text-[var(--text-primary)]" />
              <span>{domains}</span>
            </>
          }
        >
          {card}
        </HoverCopyBar>
      )}
    </span>
  );
}

export function WebPreviewLinkCard({
  href,
  url,
  host,
  title,
  screenshotId,
  onOpen,
}: {
  href: string;
  url: string;
  host: string;
  title: string;
  screenshotId?: string;
  onOpen?: (href: string) => void;
}) {
  const { t } = useDokodI18n();
  const staticPreview = useContext(AgentMarkdownStaticPreviewContext);
  const files = useContext(AgentMarkdownArtifactContext);
  const { content, failed, attachRef, handleMediaError, canLoad } =
    useArtifactMediaLoader({
      id: screenshotId,
      scope: screenshotId ? "dokod" : undefined,
      requireImage: true,
    });
  const screenshotKey = artifactLoaderKey(
    screenshotId ? "dokod" : undefined,
    screenshotId,
  );
  const displayUrl = content ? (content.previewUrl ?? content.url) : undefined;
  const { isReady, metrics, markLoaded, evictCached } = usePreloadedCoverImage(
    displayUrl,
    {
      artifactKey: screenshotKey,
      fallbackMetrics: dimensions(content),
    },
  );
  const showCoverLoadingCard = useDelayedLoading(Boolean(canLoad && !failed && !isReady), 150);
  const coverLayout = canLoad ? classifyChatCoverCardLayout(metrics, "web") : null;
  const cardStyle = coverLayout
    ? {
        ["--chat-card-width" as string]: `${coverLayout.cardWidth}px`,
        ["--chat-cover-aspect" as string]: coverLayout.coverAspect,
      }
    : undefined;
  const openInSidebar = () => {
    if (onOpen) onOpen(href);
    else window.open(url, "_blank", "noopener,noreferrer");
  };

  const card = (
    <button
      type="button"
      className="chat-web-preview-card__button"
      onPointerEnter={() => {
        warmWebsiteOrigin(url);
        files?.preloadPreview?.("website");
      }}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        warmWebsiteOrigin(url);
        files?.preloadPreview?.("website");
      }}
      onFocus={() => {
        warmWebsiteOrigin(url);
        files?.preloadPreview?.("website");
      }}
      onClick={openInSidebar}
    >
      {canLoad ? (
        <span
          ref={failed ? undefined : attachRef}
          className="chat-web-preview-card__cover"
        >
          {!failed && displayUrl && isReady ? (
            <img
              src={displayUrl}
              alt={title}
              referrerPolicy="no-referrer"
              className="chat-web-preview-card__image"
              onError={() => {
                evictCached();
                handleMediaError();
              }}
            />
          ) : !failed ? (
            <>
              {showCoverLoadingCard ? (
                <FilePreviewLoadingCard
                  fileName={title}
                  kind="website"
                  label={t("common.chat.markdown.previewLoading")}
                  hideMeta
                  className="chat-web-preview-card__loading"
                />
              ) : null}
              {displayUrl ? (
                <img
                  ref={(el) => {
                    if (el && el.complete && el.naturalWidth > 0) {
                      markLoaded(el);
                    }
                  }}
                  src={displayUrl}
                  alt=""
                  aria-hidden="true"
                  className="chat-media-preload"
                  referrerPolicy="no-referrer"
                  onLoad={(event) => markLoaded(event.currentTarget)}
                  onError={() => {
                    evictCached();
                    handleMediaError();
                  }}
                />
              ) : null}
            </>
          ) : (
            <span className="chat-web-preview-card__placeholder">
              <WebIcon size={20} aria-hidden />
            </span>
          )}
        </span>
      ) : null}
      <span className="chat-web-preview-card__footer">
        <span className="chat-web-preview-card__icon" aria-hidden>
          <img
            alt=""
            draggable={false}
            src={bootstrapArtifactIconUrls.website}
            width={20}
            height={20}
            style={{ width: 20, height: 20, objectFit: "contain" }}
          />
        </span>
        <span className="chat-web-preview-card__body">
          <span className="chat-web-preview-card__title">{title}</span>
          <span className="chat-web-preview-card__meta">{host}</span>
        </span>
      </span>
    </button>
  );
  return (
    <span
      className="chat-web-preview-card"
      data-agent-custom-mention="true"
      data-web-preview-card="true"
      style={cardStyle}
    >
      {staticPreview ? (
        <QuickTooltip label={url}>{card}</QuickTooltip>
      ) : (
        <HoverCopyBar value={url} content={url}>
          {card}
        </HoverCopyBar>
      )}
      <QuickTooltip label={t("agent.deliverables.openInNewWindow")}>
        <button
          type="button"
          className="chat-web-preview-card__external"
          aria-label={t("agent.deliverables.openInNewWindowAria")}
          onClick={(e) => {
            e.stopPropagation();
            playUiSound("tick", { event: e });
            window.open(url, "_blank", "noopener,noreferrer");
          }}
        >
          <OpenLinkLinedIcon size={14} aria-hidden />
        </button>
      </QuickTooltip>
    </span>
  );
}

export function resolveInlineHtmlArtifact(
  artifact: NonNullable<ReturnType<typeof parseDokodArtifactMention>>,
  files: Access | null,
  rawLabel: string,
): { readonly file: MarkdownRunOutputFile; readonly title: string } | null {
  if (!artifact.renderInline || !files || files.scopeId !== artifact.scopeId) return null;
  const cached = files.peekContent?.({
    artifactId: artifact.artifactId,
    scopeId: artifact.scopeId,
  });
  const cleanLabel = rawLabel.trim().replace(/^@+/u, "").trim();
  const candidateName = cleanLabel || cached?.fileName || "";
  const candidateMime = artifact.mimeType || cached?.mimeType || "";
  if (!isHtmlArtifact(candidateName, candidateMime)) return null;
  return {
    file: {
      attachmentId: artifact.artifactId,
      name: cached?.fileName || candidateName || `${artifact.artifactId}.html`,
      mimeType: candidateMime || "text/html",
      sizeBytes: cached?.sizeBytes,
      screenshotAttachmentId: artifact.screenshotId ?? cached?.screenshotAttachmentId,
      ...(cached?.documentHeights?.length ? { documentHeights: cached.documentHeights } : {}),
    },
    title: cleanLabel || cached?.fileName || artifact.artifactId,
  };
}
