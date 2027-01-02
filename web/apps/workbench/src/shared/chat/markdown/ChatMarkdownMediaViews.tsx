import { DriveSaveAction } from "../../../modules/drive/presentation";
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { FilePreviewLoadingCard } from "@dokod/ui-system/components/file-preview-loading-card";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { toast } from "@dokod/ui-system/components/sonner";
import { ImageGenerateIcon, WebIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import {
  isValidAttachmentId,
  parseDokodArtifactMention,
} from "../../../modules/agent/domain/runDeliverables";
import { useDelayedLoading } from "../../useDelayedLoading";
import {
  artifactImageMetricsCache,
  decodedImageMetricsCache,
  isImageDecoded,
  markImageDecoded,
  peekImageMetrics,
  setBoundedMapEntry,
} from "../imagePreloadCache";
import { useLightboxOriginalPreload } from "../lightboxOriginalPreload";
import { isLongImage } from "../longImage";
import {
  isKnownNonMediaMarkdownTarget,
  parseUnresolvedWorkspaceFileLink,
  resolveMarkdownMediaKind,
  type MarkdownMediaKind,
} from "../markdownPlugins";
import { usePreviewImage } from "../previewImages";
import { afterImageDecode, useArtifactMediaLoader, type useArtifactCoverLoader } from "./artifactMediaLoader";
import { ChatMarkdownMediaPlayer, preloadWorkspaceMediaPlayer } from "./ChatMarkdownMediaPlayer";
import {
  AgentMarkdownArtifactContext,
  AgentMarkdownArtifactFooterContext,
  AgentMarkdownMediaPreviewContext,
  AgentMarkdownStaticPreviewContext,
  AgentMarkdownWorkspaceFileContext,
  ArtifactFileIcon,
  artifactLoaderKey,
  dimensions,
  directImagePath,
  usePreviewMediaRef,
  type Access,
  type MarkdownRunOutputFile,
  type Media,
} from "./context";
import { isGalleryEligibleMarkdownImage, isLikelyInlineBadgeSrc } from "./gallerySegments";
import {
  buildChatImageStyle,
  buildChatVideoLoadingStyle,
  CHAT_IMAGE_ASSUMED_SIZE,
  CHAT_INLINE_BADGE_MAX_HEIGHT_PX,
  classifyChatVideoCardWidth,
  isSmallChatImage,
  usesLongImageLayout,
  type ChatGalleryLayout,
  type MediaDimensions,
} from "./mediaLayout";

export function ArtifactCoverView({
  cover,
  fileName,
  fallback,
}: {
  cover: ReturnType<typeof useArtifactCoverLoader>;
  fileName: string;
  fallback?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const showCoverLoading = useDelayedLoading(
    Boolean(
      cover.resolvingFallback ||
        (cover.canLoad && !cover.failed && !(cover.displayUrl && cover.isReady)),
    ),
    150,
  );

  if (cover.resolvingFallback) {
    return (
      <span ref={cover.fallbackAttachRef} className="chat-html-cover__frame">
        {showCoverLoading ? (
          <FilePreviewLoadingCard
            fileName={fileName}
            kind="website"
            label={t("common.chat.markdown.previewLoading")}
            hideMeta
            className="chat-html-cover__loading"
          />
        ) : null}
      </span>
    );
  }

  if (cover.canLoad && !cover.failed) {
    return (
      <span ref={cover.attachRef} className="chat-html-cover__frame">
        {cover.displayUrl && cover.isReady ? (
          <img
            alt={fileName}
            src={cover.displayUrl}
            referrerPolicy="no-referrer"
            onError={() => {
              cover.evictCached();
              cover.handleMediaError();
            }}
          />
        ) : (
          <>
            {showCoverLoading ? (
              <FilePreviewLoadingCard
                fileName={fileName}
                kind="website"
                label={t("common.chat.markdown.previewLoading")}
                hideMeta
                className="chat-html-cover__loading"
              />
            ) : null}
            {cover.displayUrl ? (
              <img
                ref={(el) => {
                  if (el && el.complete && el.naturalWidth > 0) {
                    cover.markLoaded(el);
                  }
                }}
                src={cover.displayUrl}
                alt=""
                aria-hidden="true"
                className="chat-media-preload"
                referrerPolicy="no-referrer"
                onLoad={(event) => cover.markLoaded(event.currentTarget)}
                onError={() => {
                  cover.evictCached();
                  cover.handleMediaError();
                }}
              />
            ) : null}
          </>
        )}
      </span>
    );
  }
  if (fallback) {
    return <>{fallback}</>;
  }
  return (
    <span className="chat-html-cover__placeholder">
      <WebIcon size={36} aria-hidden />
      {t("common.chat.markdown.webpageScreenshot")}
    </span>
  );
}

export function renderImagePlaceholder({
  artifactId, metrics, layout, overflowCount = 0, attachRef, children, footer, long = false,
}: {
  artifactId?: string;
  metrics: MediaDimensions | null;
  long?: boolean;
  layout?: ChatGalleryLayout;
  overflowCount?: number;
  attachRef?: (el: HTMLElement | null) => void;
  children?: ReactNode;
  footer?: ReactNode;
}) {
  const galleryTile = Boolean(layout);
  const style = buildChatImageStyle(metrics, layout, long);
  const placeholder = (
    <span ref={footer ? undefined : attachRef} className="chat-media-loading" data-media-kind="image"
      data-image-artifact={footer ? undefined : artifactId}
      data-sized={style && !galleryTile ? "true" : undefined}
      style={footer ? (!galleryTile && style ? { width: "100%", height: "100%" } : undefined) : style}>
      <span className="chat-image-placeholder">
        <ImageGenerateIcon aria-hidden size={16} />
      </span>
      {children}
      {galleryOverflow(galleryTile, overflowCount)}
    </span>
  );
  if (!footer) return placeholder;
  return (
    <span ref={attachRef} className="chat-image-card chat-image-card--loading"
      data-media-kind="image" data-image-artifact={artifactId} data-gallery-tile={galleryTile ? "true" : undefined}
      data-small={!galleryTile && !long && isSmallChatImage(metrics) ? "true" : undefined}
      style={style}>
      {placeholder}
      {footer}
    </span>
  );
}

function LongImageTag() {
  const { t } = useDokodI18n();
  return (
    <span className="chat-image-long-tag" aria-hidden="true">
      {t("common.chat.markdown.longImage")}
    </span>
  );
}

function galleryOverflow(galleryTile: boolean, overflowCount: number) {
  return galleryTile && overflowCount > 0 ? (
    <span className="chat-image-gallery__more" aria-hidden="true">
      +<RollingNumber value={overflowCount} />
    </span>
  ) : null;
}

export function renderArtifactMediaLoadingCard({
  kind,
  fileName,
  label,
  metrics = null,
  galleryTile = false,
  showSilhouette = true,
  attachRef,
  footer,
}: {
  kind: "audio" | "video";
  fileName: string;
  label: string;
  metrics?: MediaDimensions | null;
  galleryTile?: boolean;
  showSilhouette?: boolean;
  attachRef?: (element: HTMLElement | null) => void;
  footer?: ReactNode;
}) {
  const video = kind === "video" ? buildChatVideoLoadingStyle(metrics, galleryTile) : undefined;
  const skeleton = showSilhouette ? (
    <FilePreviewLoadingCard fileName={fileName} kind={kind} label={label} hideMeta />
  ) : null;
  return (
    <span
      ref={attachRef}
      className="chat-media-card"
      data-media-kind={kind}
      data-gallery-tile={galleryTile ? "true" : undefined}
      style={video?.cardStyle}
    >
      {footer}
      <span
        className="chat-media-loading"
        data-media-kind={kind}
        data-sized={video ? "true" : undefined}
      >
        {video ? (
          <span className="chat-media-loading__video-stage" style={video.stageStyle}>{skeleton}</span>
        ) : skeleton}
      </span>
    </span>
  );
}

export type RenderMediaFallbackLink = (
  href: string,
  label: string,
  artifact?: {
    artifactId: string;
    scopeId: string;
    iconName?: string;
    mimeType?: string;
    sizeBytes?: string;
    screenshotId?: string;
  },
) => ReactNode;

export function ArtifactMedia({
  published,
  uploadedId,
  src,
  alt,
  artifactId,
  scopeId,
  mimeType,
  renderFallbackLink,
  layout,
  overflowCount = 0,
}: {
  published?: MarkdownRunOutputFile;
  /** The upload the card's actions work on, when `artifactId` is this Mac's copy; null while there is none. */
  uploadedId?: string | null;
  src: string;
  alt: string;
  artifactId: string;
  scopeId: string;
  mimeType?: string;
  renderFallbackLink: RenderMediaFallbackLink;
  layout?: ChatGalleryLayout;
  overflowCount?: number;
}) {
  const galleryTile = Boolean(layout);
  const { t } = useDokodI18n();
  const files = useContext(AgentMarkdownArtifactContext);
  const media = useContext(AgentMarkdownMediaPreviewContext);
  const footer = useContext(AgentMarkdownArtifactFooterContext);
  const { content, failed, attachRef, handleMediaError, retry, canLoad } =
    useArtifactMediaLoader({ id: artifactId, scope: scopeId });
  const lightboxOriginal = useLightboxOriginalPreload();
  const artifactKey = artifactLoaderKey(scopeId, artifactId);
  const actionsId = uploadedId === undefined ? artifactId : (uploadedId ?? undefined);
  const thumbnailUrl = content?.previewUrl ?? content?.url;
  const [loadedMediaUrl, setLoadedMediaUrl] = useState("");
  const [imageMetrics, setImageMetrics] = useState<{
    url: string;
    width: number;
    height: number;
  } | null>(null);

  const imageFallback = t("common.chat.markdown.imageFallback");
  const cachedMeta = files?.peekContent?.({ artifactId, scopeId });
  const resolvedMime = content?.mimeType || mimeType || cachedMeta?.mimeType;
  const resolvedKind: MarkdownMediaKind | null = content
    ? resolveMarkdownMediaKind(content.fileName || alt, resolvedMime)
    : resolveMarkdownMediaKind(cachedMeta?.fileName || published?.name || alt, resolvedMime);
  useEffect(() => {
    if (canLoad && (resolvedKind === "video" || resolvedKind === "audio")) {
      preloadWorkspaceMediaPlayer();
    }
  }, [canLoad, resolvedKind]);
  const resolvedFileName = content?.fileName || cachedMeta?.fileName || published?.name || alt || imageFallback;
  const resolvedSizeBytes = content?.sizeBytes || cachedMeta?.sizeBytes || published?.sizeBytes;
  const isImageArtifact = Boolean(
    canLoad &&
      !failed &&
      content &&
      resolvedKind === "image",
  );
  const metadata = dimensions(content) ?? dimensions(published);
  const measured = imageMetrics?.url === thumbnailUrl
    ? imageMetrics
    : peekImageMetrics(thumbnailUrl, artifactKey);
  const metrics = metadata ?? measured;
  const cached = usePreviewImage(
    resolvedKind === "image" || (!content && !resolvedKind) ? src : "",
    useContext(AgentMarkdownWorkspaceFileContext)?.runId,
    metrics?.width, metrics?.height, resolvedSizeBytes,
  );
  const showMediaLoadingCard = useDelayedLoading(Boolean(canLoad && !failed && !content), 150);
  const knownMetrics = metrics ?? dimensions(cached);
  const longImage = isLongImage(knownMetrics, resolvedFileName, resolvedMime);
  const long = longImage && usesLongImageLayout(layout);
  const placeholderMetrics =
    knownMetrics ?? (!galleryTile && resolvedKind === "image" ? CHAT_IMAGE_ASSUMED_SIZE : null);
  const previewButtonRef = usePreviewMediaRef(
    media,
    media && isImageArtifact && content
      ? {
          kind: "artifact",
          artifactId,
          scopeId,
          url: content.url,
          fileName: resolvedFileName,
          mimeType: resolvedMime,
          longImage,
          conversationImage: true,
        }
      : null,
  );
  if (!canLoad || !files) {
    return renderFallbackLink(src, alt || imageFallback);
  }

  if (failed) {
    const openInSidePanel = isValidAttachmentId(artifactId)
      ? (opener: HTMLElement) => {
          void files.open({
            artifactId,
            scopeId,
            fileName: resolvedFileName,
            mimeType: resolvedMime,
            sizeBytes: resolvedSizeBytes,
            opener,
          }).catch(() => toast.error(t("common.chat.markdown.openAttachmentFailed")));
        }
      : undefined;
    const fileFooter = !overflowCount ? footer?.({
      artifactId: actionsId,
      local: uploadedId === null,
      fileName: resolvedFileName,
      mimeType: resolvedMime,
      sizeBytes: resolvedSizeBytes,
      deferMetadata: true,
      onOpenInSidebar: openInSidePanel,
    }) : null;
    const isImageCard = resolvedKind === "image";
    const errorEl = (
      <span role="status" className="chat-media-error">
        {!fileFooter && (
          <span className="chat-media-error__file">
            <span className="chat-media-error__icon" aria-hidden="true">
              <ArtifactFileIcon name={resolvedFileName} mimeType={resolvedMime} size={14} />
            </span>
            {openInSidePanel ? (
              <button
                type="button"
                className="chat-media-error__open"
                aria-label={t("common.chat.markdown.previewInSidePanelAria", { label: resolvedFileName })}
                onClick={(e) => openInSidePanel(e.currentTarget)}
              >
                <span className="chat-media-error__name">{resolvedFileName}</span>
              </button>
            ) : (
              <span className="chat-media-error__name">{resolvedFileName}</span>
            )}
          </span>
        )}
        <span className="chat-media-error__status">
          <span>{t("common.chat.markdown.previewLoadFailed")}</span>
          <button type="button" onClick={retry}>
            {t("common.actions.retry")}
          </button>
        </span>
      </span>
    );
    return (
      <span
        ref={attachRef}
        className={isImageCard ? "chat-image-card" : "chat-media-card"}
        data-failed="true"
        data-media-kind={resolvedKind || "image"}
        data-image-artifact={!resolvedKind || resolvedKind === "image" ? artifactId : undefined}
        data-gallery-tile={galleryTile ? "true" : undefined}
        style={isImageCard && galleryTile ? buildChatImageStyle(knownMetrics, layout, long) : undefined}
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

  const openImageId = uploadedId ?? artifactId;
  const openImageInSidePanel =
    media && resolvedKind === "image" && isValidAttachmentId(openImageId)
      ? (opener: HTMLElement) => {
          void files.open({
            artifactId: openImageId,
            scopeId,
            fileName: resolvedFileName,
            mimeType: resolvedMime,
            sizeBytes: resolvedSizeBytes,
            opener,
          }).catch(() => toast.error(t("common.chat.markdown.openAttachmentFailed")));
        }
      : undefined;
  const mediaFooterNode = !overflowCount ? footer?.({
    artifactId: actionsId,
    previewArtifactId: openImageId,
    local: uploadedId === null,
    fileName: resolvedFileName,
    mimeType: resolvedMime,
    sizeBytes: resolvedSizeBytes,
    deferMetadata: true,
    onOpenInSidebar: openImageInSidePanel,
  }) : null;
  if (!content) {
    if (!resolvedKind || resolvedKind === "image") {
      return renderImagePlaceholder({
        artifactId, attachRef, layout, overflowCount, metrics: placeholderMetrics, long,
        footer: mediaFooterNode,
      });
    }
    return renderArtifactMediaLoadingCard({
      kind: resolvedKind,
      fileName: resolvedFileName,
      label: t("common.chat.markdown.previewLoading"),
      metrics: artifactImageMetricsCache.get(artifactKey),
      galleryTile,
      showSilhouette: showMediaLoadingCard,
      attachRef,
      footer: mediaFooterNode,
    });
  }

  if (resolvedKind === "video" || resolvedKind === "audio") {
    const recordVideoMetrics = (video: HTMLVideoElement) => {
      if (video.videoWidth > 0 && video.videoHeight > 0) {
        const metrics = { width: video.videoWidth, height: video.videoHeight };
        setBoundedMapEntry(decodedImageMetricsCache, content.url, metrics);
        if (artifactKey) {
          setBoundedMapEntry(artifactImageMetricsCache, artifactKey, metrics);
        }
        setImageMetrics((prev) =>
          prev &&
          prev.url === content.url &&
          prev.width === metrics.width &&
          prev.height === metrics.height
            ? prev
            : { url: content.url, ...metrics },
        );
      }
    };
    const videoMetrics =
      resolvedKind === "video"
        ? imageMetrics && imageMetrics.url === content.url
          ? { width: imageMetrics.width, height: imageMetrics.height }
          : (decodedImageMetricsCache.get(content.url) ??
              artifactImageMetricsCache.get(artifactKey) ??
              (content.width && content.height
                ? { width: content.width, height: content.height }
                : null))
        : null;
    const mediaCardStyle =
      resolvedKind === "video"
        ? {
            ["--chat-card-width" as string]: `${classifyChatVideoCardWidth(videoMetrics)}px`,
          }
        : undefined;
    return (
      <span
        ref={attachRef}
        className="chat-media-card"
        data-media-kind={resolvedKind}
        style={mediaCardStyle}
      >
        {mediaFooterNode}
        <ChatMarkdownMediaPlayer
          kind={resolvedKind}
          mediaMenuItems={actionsId ? <DriveSaveAction variant="menu" input={{ kind: "attachment", id: actionsId }} /> : null}
          onDownload={() => files.download({ artifactId: actionsId ?? artifactId, fileName: resolvedFileName })}
          src={content.url}
          alt={alt || resolvedFileName}
          fileName={resolvedFileName}
          width={videoMetrics?.width}
          height={videoMetrics?.height}
          onLoadedMetadata={resolvedKind === "video" ? recordVideoMetrics : undefined}
          onLoadedData={resolvedKind === "video" ? recordVideoMetrics : undefined}
          onError={handleMediaError}
        />
      </span>
    );
  }

  if (resolvedKind !== "image") {
    return renderFallbackLink(src, resolvedFileName, {
      artifactId,
      scopeId,
      iconName: content.fileName || resolvedFileName,
      mimeType: resolvedMime,
      sizeBytes: content.sizeBytes,
    });
  }

  const displayUrl = (long && content.topPreviewUrl) || thumbnailUrl || content.url;
  const isImageReady =
    loadedMediaUrl === displayUrl || isImageDecoded(displayUrl);
  const recordImageMetrics = (img: HTMLImageElement) => {
    const metrics = dimensions({ width: img.naturalWidth, height: img.naturalHeight });
    // The top of a long image must not replace the size of the whole one.
    markImageDecoded(displayUrl, metrics, displayUrl === thumbnailUrl ? artifactKey || undefined : undefined);
    if (metrics) setImageMetrics({ url: displayUrl, ...metrics });
    setLoadedMediaUrl(displayUrl);
  };
  if (!isImageReady) {
    const finishImageLoad = (img: HTMLImageElement) => afterImageDecode(img, () => recordImageMetrics(img));
    return renderImagePlaceholder({
      artifactId, attachRef, layout, overflowCount, metrics: placeholderMetrics, long,
      footer: mediaFooterNode,
      children: (
        <img
          ref={(el) => {
            if (el && el.complete && el.naturalWidth > 0) {
              finishImageLoad(el);
            }
          }}
          src={displayUrl}
          alt=""
          aria-hidden="true"
          className="chat-media-preload"
          referrerPolicy="no-referrer"
          onLoad={(event) => finishImageLoad(event.currentTarget)}
          onError={handleMediaError}
        />
      ),
    });
  }
  const cardStyle = buildChatImageStyle(knownMetrics, layout, long);
  const mediaRequest: Media = {
    kind: "artifact",
    artifactId,
    scopeId,
    url: content.url,
    fileName: resolvedFileName,
    mimeType: resolvedMime,
    longImage,
    conversationImage: true,
  };
  const imageActive = Boolean(media?.isImageActive?.(mediaRequest));
  const imageEl = (
    <img
      src={displayUrl}
      alt={alt || resolvedFileName}
      width={knownMetrics?.width}
      height={knownMetrics?.height}
      referrerPolicy="no-referrer"
      onLoad={(event) => recordImageMetrics(event.currentTarget)}
      onError={() => {
        decodedImageMetricsCache.delete(displayUrl);
        handleMediaError();
      }}
    />
  );

  const longTag = long ? <LongImageTag /> : null;
  const overflowOverlay = galleryOverflow(galleryTile, overflowCount);

  const warmImageOpen = () => {
    files.preloadPreview?.("lightbox");
    files.preloadPreview?.("attachment");
  };

  const previewAriaName =
    overflowCount > 0 ? `${resolvedFileName} (+${overflowCount})` : resolvedFileName;

  const preview = media ? (
    <button
      ref={previewButtonRef}
      type="button"
      data-active={imageActive ? "true" : undefined}
      aria-label={t("common.chat.markdown.previewImageAria", {
        name: previewAriaName,
      })}
      onPointerEnter={(e) => {
        if (e.pointerType !== "mouse") return;
        warmImageOpen();
        lightboxOriginal.hover({ ...content, sizeBytes: resolvedSizeBytes });
      }}
      onPointerLeave={lightboxOriginal.leave}
      onFocus={warmImageOpen}
      onClick={(e) => {
        lightboxOriginal.open();
        media.openImage({
          ...mediaRequest,
          opener: e.currentTarget,
        });
      }}
    >
      {imageEl}
      {longTag}
      {overflowOverlay}
    </button>
  ) : (
    <span className="chat-image-preview__static">
      {imageEl}
      {longTag}
      {overflowOverlay}
    </span>
  );

  return (
    <span
      ref={attachRef}
      className="chat-image-card"
      data-image-artifact={artifactId}
      data-image-shape={long ? "long" : undefined}
      data-small={!galleryTile && !long && isSmallChatImage(knownMetrics) ? "true" : undefined}
      data-gallery-tile={galleryTile ? "true" : undefined}
      data-has-overflow={overflowCount > 0 ? "true" : undefined}
      style={cardStyle}
    >
      <span className="chat-image-preview">{preview}</span>
      {mediaFooterNode}
    </span>
  );
}

export interface MarkdownImageProps {
  src?: string;
  alt?: string;
  layout?: ChatGalleryLayout;
  overflowCount?: number;
}

export function MarkdownImage({
  src = "",
  alt = "",
  layout,
  overflowCount = 0,
  galleryImageLinks,
  renderFallbackLink,
  renderInlineHtml,
  WorkspaceFileMention,
}: MarkdownImageProps & {
  galleryImageLinks: Parameters<typeof isGalleryEligibleMarkdownImage>[2];
  renderFallbackLink: RenderMediaFallbackLink;
  renderInlineHtml: (
    artifact: NonNullable<ReturnType<typeof parseDokodArtifactMention>>,
    files: Access | null,
    alt: string,
  ) => ReactNode;
  WorkspaceFileMention: ComponentType<{
    parsed: NonNullable<ReturnType<typeof parseUnresolvedWorkspaceFileLink>>;
    image: { src: string; alt: string };
    layout?: ChatGalleryLayout;
    overflowCount: number;
    renderFallbackLink: RenderMediaFallbackLink;
  }>;
}) {
  const galleryTile = Boolean(layout);
  const { t } = useDokodI18n();
  const files = useContext(AgentMarkdownArtifactContext);
  const media = useContext(AgentMarkdownMediaPreviewContext);
  const staticPreview = useContext(AgentMarkdownStaticPreviewContext);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [unloadedSrc, setUnloadedSrc] = useState<string | null>(null);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(() =>
    src && decodedImageMetricsCache.has(src) ? src : null,
  );
  const [directMetrics, setDirectMetrics] = useState<{
    src: string;
    width: number;
    height: number;
  } | null>(() => {
    const cached = src ? decodedImageMetricsCache.get(src) : undefined;
    return cached ? { src, ...cached } : null;
  });
  const artifact = parseDokodArtifactMention(src);
  const workspaceFileMention = artifact ? null : parseUnresolvedWorkspaceFileLink(src, alt);
  const directKind = !artifact && !workspaceFileMention && src ? resolveMarkdownMediaKind(src) : null;
  const imageFallback = t("common.chat.markdown.imageFallback");
  const fileName = alt || imageFallback;
  const isDirectMarkdownImage = Boolean(
    !staticPreview &&
      !artifact &&
      !workspaceFileMention &&
      src &&
      directKind !== "video" &&
      directKind !== "audio" &&
      unloadedSrc !== src,
  );
  useLayoutEffect(() => {
    if (!isDirectMarkdownImage || !src) return;
    const el = imgRef.current;
    if (!el || !el.complete || el.naturalWidth <= 0) return;
    const metrics = { width: el.naturalWidth, height: el.naturalHeight };
    setBoundedMapEntry(decodedImageMetricsCache, src, metrics);
    setDirectMetrics((prev) =>
      prev && prev.src === src && prev.width === metrics.width && prev.height === metrics.height
        ? prev
        : { src, ...metrics },
    );
    setLoadedSrc((prev) => (prev === src ? prev : src));
  }, [isDirectMarkdownImage, src]);

  const measured = directMetrics?.src === src ? directMetrics : null;
  const needsOwnPreviewImage = Boolean(
    src &&
      (staticPreview
        ? artifact || workspaceFileMention || (directKind !== "video" && directKind !== "audio")
        : !artifact && !workspaceFileMention && directKind !== "video" && directKind !== "audio"),
  );
  const cached = usePreviewImage(
    needsOwnPreviewImage ? src : "",
    useContext(AgentMarkdownWorkspaceFileContext)?.runId,
    isDirectMarkdownImage ? measured?.width : undefined,
    isDirectMarkdownImage ? measured?.height : undefined,
  );
  const activeDirectMetrics = measured ?? decodedImageMetricsCache.get(src) ?? dimensions(cached);
  const longImage = isDirectMarkdownImage && isLongImage(activeDirectMetrics, directImagePath(src));
  const buttonRef = usePreviewMediaRef(
    media,
    media && isDirectMarkdownImage
      ? { kind: "url", url: src, fileName, longImage, conversationImage: true }
      : null,
  );
  if (staticPreview && (artifact || workspaceFileMention)) {
    const galleryEligible = isGalleryEligibleMarkdownImage(src, alt, galleryImageLinks);
    if (
      cached || galleryEligible ||
      (artifact && !isKnownNonMediaMarkdownTarget(alt, artifact.mimeType) && !resolveMarkdownMediaKind(alt, artifact.mimeType))
    ) {
      const cachedMetrics = dimensions(cached);
      return renderImagePlaceholder({
        metrics: galleryTile ? cachedMetrics : (cachedMetrics ?? (galleryEligible ? CHAT_IMAGE_ASSUMED_SIZE : null)),
        long: isLongImage(cachedMetrics, fileName, artifact?.mimeType) && usesLongImageLayout(layout),
        layout, overflowCount,
      });
    }
  }
  if (staticPreview && (artifact || workspaceFileMention || !src || directKind === "video" || directKind === "audio")) {
    return (
      <span className="dokod-preview-attachment-chip" data-static-preview-media="true">
        <ImageGenerateIcon aria-hidden size={13} className="shrink-0 text-[var(--text-tertiary)]" />
        <span className="truncate">{fileName}</span>
      </span>
    );
  }

  if (artifact) {
    const inlineHtml = renderInlineHtml(artifact, files, alt);
    if (inlineHtml) return inlineHtml;
    if (isKnownNonMediaMarkdownTarget(alt, artifact.mimeType)) {
      const cachedName = files?.peekContent?.({
        artifactId: artifact.artifactId,
        scopeId: artifact.scopeId,
      })?.fileName;
      const linkLabel = alt.trim() || cachedName || artifact.artifactId;
      if (files && files.scopeId === artifact.scopeId) {
        return renderFallbackLink(src, linkLabel, {
          artifactId: artifact.artifactId,
          scopeId: artifact.scopeId,
          mimeType: artifact.mimeType,
          screenshotId: artifact.screenshotId,
        });
      }
      return renderFallbackLink(src, linkLabel);
    }
    return (
      <ArtifactMedia
        src={src}
        alt={alt}
        artifactId={artifact.artifactId}
        scopeId={artifact.scopeId}
        mimeType={artifact.mimeType}
        renderFallbackLink={renderFallbackLink}
        layout={layout}
        overflowCount={overflowCount}
      />
    );
  }

  if (workspaceFileMention) {
    return (
      <WorkspaceFileMention
        parsed={workspaceFileMention}
        renderFallbackLink={renderFallbackLink}
        image={{ src, alt }}
        layout={layout}
        overflowCount={overflowCount}
      />
    );
  }

  if (!src) {
    return renderFallbackLink(src, alt || imageFallback);
  }

  if (directKind === "video" || directKind === "audio") {
    return <ChatMarkdownMediaPlayer kind={directKind} src={src} alt={alt} />;
  }

  if (unloadedSrc === src) {
    return (
      <span role="status" className="chat-media-error">
        {alt || t("common.chat.markdown.mediaUnavailable")}
      </span>
    );
  }

  const isInlineBadge = galleryTile
    ? false
    : activeDirectMetrics
      ? activeDirectMetrics.height <= CHAT_INLINE_BADGE_MAX_HEIGHT_PX
      : isLikelyInlineBadgeSrc(src);
  const isStandaloneDirectImage = Boolean(
    activeDirectMetrics && activeDirectMetrics.height > CHAT_INLINE_BADGE_MAX_HEIGHT_PX,
  );
  const long = longImage && usesLongImageLayout(layout);
  const directThumbStyle = buildChatImageStyle(activeDirectMetrics, layout, long);
  const isLoaded = !staticPreview && (loadedSrc === src || isImageDecoded(src));
  const overflowOverlay = galleryOverflow(galleryTile, overflowCount);
  const previewAriaName =
    overflowCount > 0 ? `${fileName} (+${overflowCount})` : fileName;

  const image = staticPreview ? null : (
    <img
      ref={imgRef}
      loading={isLoaded ? "eager" : "lazy"}
      decoding="async"
      src={src}
      alt={alt}
      width={isStandaloneDirectImage ? activeDirectMetrics?.width : undefined}
      height={isStandaloneDirectImage ? activeDirectMetrics?.height : undefined}
      className="chat-markdown-img"
      data-loaded={isLoaded ? "true" : "false"}
      referrerPolicy="no-referrer"
      onLoad={(event) => {
        const el = event.currentTarget;
        const nextMetrics =
          el.naturalWidth > 0 && el.naturalHeight > 0
            ? { width: el.naturalWidth, height: el.naturalHeight }
            : null;
        const finish = () => {
          if (nextMetrics) {
            setBoundedMapEntry(decodedImageMetricsCache, src, nextMetrics);
            setDirectMetrics({ src, ...nextMetrics });
          }
          setLoadedSrc(src);
        };
        afterImageDecode(el, finish);
      }}
      onError={() => setUnloadedSrc(src)}
    />
  );

  const warmDirectImageOpen = () => {
    files?.preloadPreview?.("lightbox");
    files?.preloadPreview?.("attachment");
  };

  return media && !staticPreview ? (
    <button
      ref={buttonRef}
      type="button"
      className="chat-image-thumb"
      data-loaded={isLoaded ? "true" : "false"}
      data-badge={isInlineBadge ? "true" : undefined}
      data-known-size={activeDirectMetrics ? "true" : undefined}
      data-image-shape={long ? "long" : undefined}
      data-gallery-tile={galleryTile ? "true" : undefined}
      data-has-overflow={overflowCount > 0 ? "true" : undefined}
      style={directThumbStyle}
      aria-label={t("common.chat.markdown.previewImageAria", {
        name: previewAriaName,
      })}
      onPointerEnter={(e) => {
        if (e.pointerType === "mouse") warmDirectImageOpen();
      }}
      onFocus={warmDirectImageOpen}
      onClick={(e) =>
        media.openImage({
          kind: "url",
          url: src,
          fileName,
          longImage,
          conversationImage: true,
          opener: e.currentTarget,
        })
      }
    >
      {image}
      {long ? <LongImageTag /> : null}
      {overflowOverlay}
    </button>
  ) : (
    <span
      className="chat-image-thumb chat-image-thumb--static"
      data-loaded={isLoaded ? "true" : "false"}
      data-badge={isInlineBadge ? "true" : undefined}
      data-known-size={activeDirectMetrics ? "true" : undefined}
      data-image-shape={long ? "long" : undefined}
      data-gallery-tile={galleryTile ? "true" : undefined}
      data-has-overflow={overflowCount > 0 ? "true" : undefined}
      style={directThumbStyle}
    >
      {image}
      {long ? <LongImageTag /> : null}
      {overflowOverlay}
    </span>
  );
}
