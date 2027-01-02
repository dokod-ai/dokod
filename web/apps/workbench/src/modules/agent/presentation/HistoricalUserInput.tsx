import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { toast } from "@dokod/ui-system/components/sonner";
import { ChevronDownIcon, ChevronUpIcon, PlayIcon, ZoomInIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { copyImageUrlToClipboard } from "../../../shared/copyImage";
import { errorMessage } from "../../../shared/errors";
import { UserFileAttachmentCard } from "../../../shared/chat/UserFileAttachmentCard";
import { useService } from "@dokod/infra/di";
import { ConversationImageContextMenu } from "../../../shared/chat/ConversationMessages";
import { useSnapshot } from "valtio";
import {
  AgentMarkdownArtifactContext,
  AgentMarkdownMediaPreviewContext,
  AgentMessageMarkdown,
  usePreviewMediaRef,
} from "../../../shared/chat/ChatMarkdown";
import {
  prefetchFileContent,
  resourceContentCacheKey,
} from "../../../shared/fileContentPreloadCache";
import { warmFileViewerForResource } from "../../../shared/fileViewerCatalog";
import {
  evictDecodedImage,
  isImageDecoded,
  markImageDecoded,
  peekImageMetrics,
  preloadChatImageUrl,
} from "../../../shared/chat/imagePreloadCache";
import { useLightboxOriginalPreload } from "../../../shared/chat/lightboxOriginalPreload";
import { isLongImage } from "../../../shared/chat/longImage";
import {
  computeVideoPosterSize,
  evictVideoPoster,
  extractVideoPoster,
  formatVideoDuration,
  hasFailedVideoPoster,
  isPreviewableVideoAttachment,
  peekVideoPoster,
  type VideoPosterData,
} from "../../../shared/chat/videoPosterCache";
import { preloadDriveItemViewerDialog } from "../../drive/presentation";
import {
  hasTruncatedMentionLink,
  shouldCollapseUserText,
  truncateCollapsedUserText,
} from "../../../shared/chat/textPreview";
import { useChatExpandedState } from "../../../shared/chat/expansionState";
import type {
  HistoricalAttachment,
  HistoricalAttachmentService,
  ConversationMessage,
} from "../contract";
import { IDriveItemViewer, type DriveViewerEntry } from "../../drive/contract";
import { historicalInput } from "../domain/historicalInput";
import { regionImageNames } from "../domain/inputMentions";
import { splitLeadingMessageQuoteMentions } from "../domain/messageQuoteMentions";
import { InputMentionsContext } from "./inputMentionsContext";
import { LeadingMessageQuotes } from "./ReplyQuote";
import {
  WebsiteCommentImagesContext,
  type WebsiteCommentImageSource,
} from "./websiteCommentImagesContext";

function truncateCollapsedUserMarkdown(content: string): string {
  const preview = truncateCollapsedUserText(content);
  // Close an unclosed fenced code block so collapsed preview markdown stays balanced.
  let openFence: { marker: string; length: number } | null = null;
  for (const line of preview.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = line.trimStart();
    const marker = trimmed[0];
    if (marker !== "`" && marker !== "~") continue;
    let length = 0;
    while (trimmed[length] === marker) length += 1;
    if (length < 3) continue;
    const suffix = trimmed.slice(length).trim();
    if (!openFence) {
      openFence = { marker, length };
    } else if (
      suffix === "" &&
      marker === openFence.marker &&
      length >= openFence.length
    ) {
      openFence = null;
    }
  }
  return openFence
    ? `${preview}\n${openFence.marker.repeat(openFence.length)}`
    : preview;
}

/**
 * Renders user message markdown with default folding for long inputs.
 * While collapsed, only a bounded prefix is handed to the Markdown parser;
 * expanding parses the full text on demand.
 */
export function CollapsibleUserMarkdown({
  content,
  documentCacheKey,
  onLinkClick,
  disableQuoteJump = false,
  collapsible = true,
  bodyTruncated = false,
  bodyBytes,
  onLoadFull,
}: {
  content: string;
  documentCacheKey?: string;
  onLinkClick?: (href: string) => void;
  disableQuoteJump?: boolean;
  collapsible?: boolean;
  bodyTruncated?: boolean;
  bodyBytes?: number;
  onLoadFull?: () => Promise<void>;
}) {
  const { t } = useDokodI18n();
  const mentions = useContext(InputMentionsContext);
  const collapseKey = documentCacheKey?.trim() || "content";
  const [isExpanded, setExpanded] = useChatExpandedState(`user-input:${collapseKey}`);
  const [loadingFull, setLoadingFull] = useState(false);
  const onLoadFullRef = useRef(onLoadFull);
  onLoadFullRef.current = onLoadFull;
  const autoHydratedKeyRef = useRef("");
  const { quotes: leadingQuotes, body: bodyContent } = useMemo(
    () => splitLeadingMessageQuoteMentions(content, mentions ?? undefined),
    [content, mentions],
  );
  const shouldAutoHydrateMention =
    bodyTruncated &&
    Boolean(onLoadFull) &&
    (!bodyBytes || bodyBytes <= 128 * 1024) &&
    (hasTruncatedMentionLink(content) ||
      (content.includes("](mention://") && !shouldCollapseUserText(content)));

  useEffect(() => {
    if (!shouldAutoHydrateMention) return;
    const loadFull = onLoadFullRef.current;
    if (!loadFull || autoHydratedKeyRef.current === collapseKey) return;
    autoHydratedKeyRef.current = collapseKey;
    let active = true;
    setLoadingFull(true);
    void loadFull()
      .catch((error) => {
        if (!active) return;
        toast.error(
          errorMessage(error, t("agent.historicalInput.loadFullFailed")),
        );
      })
      .finally(() => {
        if (active) setLoadingFull(false);
      });
    return () => {
      active = false;
    };
  }, [collapseKey, shouldAutoHydrateMention, t]);

  const hasBody = bodyContent.trim().length > 0;
  const shouldCollapse =
    collapsible && (bodyTruncated || (hasBody && shouldCollapseUserText(bodyContent)));
  const isCollapsed = shouldCollapse && (!isExpanded || bodyTruncated);
  const renderedContent = useMemo(
    () => (isCollapsed ? truncateCollapsedUserMarkdown(bodyContent) : bodyContent),
    [bodyContent, isCollapsed],
  );
  const cacheKey = documentCacheKey
    ? isCollapsed
      ? `${documentCacheKey}:collapsed`
      : documentCacheKey
    : undefined;
  const leadingQuotesNode =
    leadingQuotes.length > 0 ? (
      <LeadingMessageQuotes
        quotes={leadingQuotes}
        hasBody={hasBody}
        onLinkClick={disableQuoteJump ? undefined : onLinkClick}
      />
    ) : null;

  if (!shouldCollapse) {
    return (
      <>
        {leadingQuotesNode}
        {hasBody ? (
          <AgentMessageMarkdown
            content={bodyContent}
            plainFormatting
            documentCacheKey={cacheKey}
            onLinkClick={onLinkClick}
          />
        ) : null}
      </>
    );
  }

  const handleToggle = async () => {
    if (isExpanded && !bodyTruncated) {
      setExpanded(false);
      return;
    }
    if (bodyTruncated && onLoadFull) {
      if (loadingFull) return;
      setLoadingFull(true);
      try {
        await onLoadFull();
        setExpanded(true);
      } catch (error) {
        toast.error(errorMessage(error, t("agent.historicalInput.loadFullFailed")));
      } finally {
        setLoadingFull(false);
      }
      return;
    }
    setExpanded(true);
  };

  const expandLabel = loadingFull
    ? t("agent.historicalInput.loadingFull")
    : bodyTruncated && bodyBytes
      ? t("agent.historicalInput.expandWithSize", {
          size: Math.max(1, Math.ceil(bodyBytes / 1024)),
        })
      : t("agent.historicalInput.expand");

  return (
    <>
      {leadingQuotesNode}
      <div
        className="chat-user-collapsible"
        data-collapsed={isCollapsed ? "true" : "false"}
      >
        <div className="chat-user-collapsible__viewport">
          {hasBody ? (
            <AgentMessageMarkdown
              content={renderedContent}
              plainFormatting
              documentCacheKey={cacheKey}
              onLinkClick={onLinkClick}
            />
          ) : null}
        </div>
        {isCollapsed ? (
          <button
            type="button"
            className="chat-markdown-collapsible__fade-button chat-user-collapsible__fade-button"
            data-agent-annotation-exclude="true"
            data-agent-transcript-scroll-away-intent
            disabled={loadingFull}
            aria-expanded={false}
            onClick={() => void handleToggle()}
          >
            <span className="chat-markdown-collapsible__label">
              <span>{expandLabel}</span>
              {!loadingFull ? (
                <ChevronDownIcon
                  size={12}
                  className="chat-markdown-collapsible__chevron"
                  aria-hidden="true"
                />
              ) : null}
            </span>
          </button>
        ) : (
          <div
            className="chat-markdown-collapsible__toggle-row"
            data-agent-annotation-exclude="true"
          >
            <button
              type="button"
              className="chat-markdown-collapsible__toggle chat-user-collapsible__toggle"
              data-agent-transcript-scroll-away-intent
              disabled={loadingFull}
              aria-expanded={true}
              onClick={() => void handleToggle()}
            >
              <span>{t("agent.historicalInput.collapse")}</span>
              <ChevronUpIcon
                size={12}
                className="chat-markdown-collapsible__chevron"
                aria-hidden="true"
              />
            </button>
          </div>
        )}
      </div>
    </>
  );
}

export interface AttachmentPreviewIntent {
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType?: string;
  readonly previewUrl?: string;
  readonly longImage?: boolean;
  readonly opener?: HTMLElement | null;
}

type InputBlockGroup<T> =
  | { kind: "images"; index: number; images: T[] }
  | { kind: "videos"; index: number; videos: T[] }
  | { kind: "files"; index: number; files: T[] }
  | { kind: "block"; index: number; block: T };

export function groupInputBlocks<T extends { type: string }>(
  blocks: readonly T[],
  isVideoBlock?: (block: T) => boolean,
): InputBlockGroup<T>[] {
  const groups: InputBlockGroup<T>[] = [];
  for (const [index, block] of blocks.entries()) {
    const previous = groups.at(-1);
    if (block.type === "image") {
      if (previous?.kind === "images") {
        previous.images.push(block);
      } else {
        groups.push({ kind: "images", index, images: [block] });
      }
      continue;
    }
    if (block.type === "file") {
      if (isVideoBlock?.(block)) {
        if (previous?.kind === "videos") {
          previous.videos.push(block);
        } else {
          groups.push({ kind: "videos", index, videos: [block] });
        }
      } else if (previous?.kind === "files") {
        previous.files.push(block);
      } else {
        groups.push({ kind: "files", index, files: [block] });
      }
      continue;
    }
    groups.push({ kind: "block", index, block });
  }
  return groups;
}

export function HistoricalUserInput({
  message,
  service,
  documentCacheKey,
  onLinkClick,
  disableQuoteJump = false,
  bodyTruncated = false,
  bodyBytes,
  onLoadFull,
  quoteNode,
  footer,
}: {
  message: Pick<ConversationMessage, "role" | "input">;
  service: HistoricalAttachmentService;
  documentCacheKey?: string;
  onLinkClick?: (href: string) => void;
  disableQuoteJump?: boolean;
  bodyTruncated?: boolean;
  bodyBytes?: number;
  onLoadFull?: () => Promise<void>;
  quoteNode?: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const state = useSnapshot(service.store),
    blocks = historicalInput(message);
  const driveViewer = useService(IDriveItemViewer);
  const artifactContext = useContext(AgentMarkdownArtifactContext);
  const mediaPreview = useContext(AgentMarkdownMediaPreviewContext);
  const referencedWebsiteImages = useMemo(() => {
    const names = regionImageNames("", message.input);
    if (!blocks) return names;
    for (const block of blocks) {
      if (block.type !== "text") continue;
      for (const name of regionImageNames(block.text)) {
        names.add(name);
      }
    }
    return names;
  }, [blocks, message.input]);
  const websiteCommentImageSources = useMemo(() => {
    const map = new Map<string, WebsiteCommentImageSource>();
    if (!blocks || !referencedWebsiteImages.size) return map;
    for (const block of blocks) {
      if (block.type !== "image") continue;
      if (referencedWebsiteImages.has(block.name)) {
        map.set(block.name, {
          kind: "attachment",
          attachmentId: block.attachmentId,
          service,
        });
      }
    }
    return map;
  }, [blocks, referencedWebsiteImages, service]);
  // Order attachments cleanly into [images, videos, files, other, text] so mixed
  // uploads stay grouped into consistent visual rows across optimistic and canonical states.
  const orderedBlocks = useMemo(() => {
    if (!blocks?.length) return [];
    const images: typeof blocks = [];
    const videos: typeof blocks = [];
    const files: typeof blocks = [];
    const others: typeof blocks = [];
    const texts: typeof blocks = [];
    for (const block of blocks) {
      if (block.type === "text") {
        texts.push(block);
      } else if (block.type === "image") {
        images.push(block);
      } else if (block.type === "file") {
        const access = state.items[block.attachmentId];
        if (
          isPreviewableVideoAttachment(
            access?.name || block.name,
            access?.mimeType || block.mimeType,
          )
        ) {
          videos.push(block);
        } else {
          files.push(block);
        }
      } else {
        others.push(block);
      }
    }
    return [...images, ...videos, ...files, ...others, ...texts];
  }, [blocks, state.items]);
  const attachmentEntries = useMemo<DriveViewerEntry[]>(() => {
    const entries: DriveViewerEntry[] = [];
    for (const block of orderedBlocks) {
      if (block.type !== "image" && block.type !== "file") continue;
      const access = state.items[block.attachmentId];
      const name = access?.name || block.name;
      if (
        block.type === "image" &&
        (referencedWebsiteImages.has(block.name) || referencedWebsiteImages.has(name))
      ) {
        continue;
      }
      const preview = state.localPreviews[block.attachmentId];
      entries.push({
        kind: "attachment",
        input: {
          attachmentId: block.attachmentId,
          name,
          mimeType: access?.mimeType || block.mimeType || (block.type === "image" ? "image/*" : undefined),
          initialUrl:
            block.type === "image" ||
            isPreviewableVideoAttachment(name, access?.mimeType || block.mimeType)
              ? (preview?.startsWith("blob:") && preview) ||
                (access?.status === "ready" ? access.url : undefined)
              : undefined,
          longImage: isLongAttachment(access, block),
          showImageName: true,
          resolver: service,
        },
      });
    }
    return entries;
  }, [orderedBlocks, referencedWebsiteImages, service, state.items, state.localPreviews]);
  const handleDownloadAttachment = useAttachmentDownload(service);
  const handleCopyImage = async (attachmentId: string) => {
    try {
      const copied = await copyImageUrlToClipboard(
        async () => (await service.resolveContent(attachmentId, new AbortController().signal)).url,
      );
      if (copied) toast.success(t("drive.preview.imageCopied"));
      else toast.error(t("drive.preview.copyImageFailed"));
    } catch {
      toast.error(t("drive.preview.copyImageFailed"));
    }
  };
  const openPreview = (intent: AttachmentPreviewIntent) => {
    const isImageIntent = Boolean(intent.mimeType?.startsWith("image/"));
    if (isImageIntent && mediaPreview) {
      mediaPreview.openImage({
        kind: "artifact",
        artifactId: intent.attachmentId,
        url: intent.previewUrl,
        fileName: intent.name,
        mimeType: intent.mimeType || "image/*",
        longImage: intent.longImage,
        conversationImage: true,
        opener: intent.opener,
      });
      return;
    }
    const index = attachmentEntries.findIndex(
      (entry) =>
        entry.kind === "attachment" &&
        entry.input.attachmentId === intent.attachmentId,
    );
    if (attachmentEntries.length > 1 && index >= 0) {
      driveViewer.openGallery(attachmentEntries, index);
      return;
    }
    driveViewer.openAttachment({
      attachmentId: intent.attachmentId,
      name: intent.name,
      mimeType: intent.mimeType,
      initialUrl: intent.previewUrl,
      longImage: intent.longImage,
      showImageName: true,
      resolver: service,
    });
  };
  const groupedBlocks = useMemo(
    () =>
      groupInputBlocks(orderedBlocks, (block) => {
        if (block.type !== "file") return false;
        const access = state.items[block.attachmentId];
        return isPreviewableVideoAttachment(
          access?.name || block.name,
          access?.mimeType || block.mimeType,
        );
      }),
    [orderedBlocks, state.items],
  );
  const lastTextGroupIndex = useMemo(() => {
    if (!footer) return -1;
    for (let i = groupedBlocks.length - 1; i >= 0; i -= 1) {
      const group = groupedBlocks[i];
      if (group?.kind === "block" && group.block.type === "text" && group.block.text.trim().length > 0) {
        return group.index;
      }
    }
    return -1;
  }, [footer, groupedBlocks]);
  return (
    <WebsiteCommentImagesContext.Provider value={websiteCommentImageSources.size ? websiteCommentImageSources : null}>
    <div className="dokod-historical-input">
      {(() => {
        let quoteRendered = false;
        return groupedBlocks.map(group => {
        const { index } = group;
        if (group.kind === "images") {
          const images = group.images.map((image, offset) => {
            if (image.type !== "image") return null;
            const access = state.items[image.attachmentId];
            const name = access?.name || image.name;
            if (referencedWebsiteImages.has(image.name) || referencedWebsiteImages.has(name)) return null;
            return (
              <HistoricalImage
                key={offset}
                attachmentId={image.attachmentId}
                name={name}
                mimeType={access?.mimeType || image.mimeType}
                service={service}
                onCopy={() => void handleCopyImage(image.attachmentId)}
                onDownload={() => void handleDownloadAttachment(image.attachmentId, name)}
                onOpen={openPreview}
              />
            );
          }).filter(Boolean);
          return images.length ? (
            <div className="dokod-input-attachments" key={index} data-agent-annotation-exclude="true">
              {images}
            </div>
          ) : null;
        }
        const renderFileBlock = (
          block: Extract<(typeof orderedBlocks)[number], { attachmentId: string }>,
          key: string | number,
        ) => {
          const access = state.items[block.attachmentId];
          const attachmentName = access?.name || block.name;
          const attachmentMime = access?.mimeType || block.mimeType;
          const warmAttachment = (priority: "high" | "intent") => {
            artifactContext?.preloadPreview?.("attachment");
            preloadDriveItemViewerDialog({ includeDocumentViewer: true });
            warmFileViewerForResource(attachmentName, attachmentMime);
            const prefetchResolved = () => {
              const resolved = service.peekContent(block.attachmentId);
              if (!resolved?.url) return;
              warmFileViewerForResource(
                resolved.fileName || attachmentName,
                resolved.mimeType || attachmentMime,
              );
              void prefetchFileContent({
                url: resolved.url,
                cacheKey:
                  resourceContentCacheKey(resolved.resourceId) ??
                  `attachment:${block.attachmentId}`,
                fileName: resolved.fileName || attachmentName,
                mimeType: resolved.mimeType || attachmentMime,
                sizeBytes: resolved.sizeBytes,
                priority,
              });
            };
            if (service.peekContent(block.attachmentId)) {
              prefetchResolved();
            } else {
              void service.prepare(block.attachmentId).then(prefetchResolved).catch(() => {});
            }
          };
          const openFileAttachment = (opener: HTMLElement | null) => {
            const name = access?.name || block.name;
            const mimeType = access?.mimeType || block.mimeType;
            const previewUrl =
              state.localPreviews[block.attachmentId] ||
              (access?.status === "ready" ? access.url : undefined) ||
              service.peekContent(block.attachmentId)?.url;
            if (artifactContext) {
              void artifactContext.open({
                artifactId: block.attachmentId,
                scopeId: artifactContext.scopeId,
                fileName: name,
                mimeType,
                opener,
              });
              return;
            }
            openPreview({
              attachmentId: block.attachmentId,
              name,
              mimeType,
              previewUrl,
              opener,
            });
          };
          const renderGenericAttachmentCard = () => (
            <UserFileAttachmentCard
              attachmentId={block.attachmentId}
              key={key}
              name={attachmentName}
              mimeType={attachmentMime}
              status={
                access?.status === "error"
                  ? "error"
                  : access?.status === "loading"
                    ? "loading"
                    : "ready"
              }
              error={access?.status === "error" ? access.error : undefined}
              onWarm={warmAttachment}
              onPreview={openFileAttachment}
              onDownload={
                access?.status === "error"
                  ? undefined
                  : () => void handleDownloadAttachment(block.attachmentId, attachmentName)
              }
              onRetry={
                access?.status === "error"
                  ? () => void service.prepare(block.attachmentId, { forceRefresh: true })
                  : undefined
              }
            />
          );
          if (isPreviewableVideoAttachment(attachmentName, attachmentMime)) {
            return (
              <HistoricalVideoAttachment
                key={key}
                attachmentId={block.attachmentId}
                name={attachmentName}
                mimeType={attachmentMime}
                service={service}
                access={access}
                localPreview={state.localPreviews[block.attachmentId] ?? ""}
                onWarm={warmAttachment}
                onOpen={openFileAttachment}
                renderFallback={renderGenericAttachmentCard}
              />
            );
          }
          return renderGenericAttachmentCard();
        };
        if (group.kind === "videos") {
          return (
            <div className="dokod-input-videos" key={index} data-agent-annotation-exclude="true">
              {group.videos.map((block, offset) =>
                block.type === "file" ? renderFileBlock(block, `${index}:v:${offset}`) : null,
              )}
            </div>
          );
        }
        if (group.kind === "files") {
          return (
            <div className="dokod-input-files" key={index} data-agent-annotation-exclude="true">
              {group.files.map((block, offset) =>
                block.type === "file" ? renderFileBlock(block, `${index}:f:${offset}`) : null,
              )}
            </div>
          );
        }
        const { block } = group;
        if (block.type === "text") {
          const leadingQuote = quoteNode && !quoteRendered ? quoteNode : null;
          if (leadingQuote) quoteRendered = true;
          const textBubble = (
            <div className="dokod-input-text" key={index}>
              {leadingQuote}
              <CollapsibleUserMarkdown
                content={block.text}
                documentCacheKey={
                  documentCacheKey ? `${documentCacheKey}:block:${index}` : undefined
                }
                onLinkClick={onLinkClick}
                disableQuoteJump={disableQuoteJump}
                bodyTruncated={bodyTruncated}
                bodyBytes={bodyBytes}
                onLoadFull={onLoadFull}
              />
            </div>
          );
          if (footer && index === lastTextGroupIndex) {
            return (
              <div className="dokod-input-text-anchor" key={index}>
                {textBubble}
                {footer}
              </div>
            );
          }
          return textBubble;
        }
        if (block.type === "unsupported")
          return (
            <p role="status" key={index}>
              {block.label}
            </p>
          );
        if (block.type === "file") {
          return renderFileBlock(block, index);
        }
        return null;
      });
      })()}
    </div>
    </WebsiteCommentImagesContext.Provider>
  );
}

/** Context menu download for the images and file cards in user messages. */
export function useAttachmentDownload(service: HistoricalAttachmentService) {
  const { t } = useDokodI18n();
  const driveViewer = useService(IDriveItemViewer);
  return async (attachmentId: string, name: string) => {
    try {
      const result = await driveViewer.downloadAttachmentInput({ attachmentId, name, resolver: service });
      if (result === "started") toast.success(t("agent.deliverables.downloadStarted", { name }));
    } catch (error) {
      toast.error(errorMessage(error, t("agent.deliverables.downloadFailed")), { description: name });
    }
  };
}

function isLongAttachment(
  access: { name?: string; mimeType?: string; width?: number; height?: number } | undefined,
  fallback: { name: string; mimeType?: string },
): boolean {
  return isLongImage(
    access?.width && access.height ? { width: access.width, height: access.height } : null,
    access?.name || fallback.name,
    access?.mimeType || fallback.mimeType,
  );
}

const LONE_IMAGE_MAX_WIDTH_PX = 400;
const LONE_IMAGE_MAX_HEIGHT_PX = 192;

export function loneImageSize(
  natural: { width: number; height: number } | null | undefined,
): CSSProperties | undefined {
  if (!natural || natural.width <= 0 || natural.height <= 0) return undefined;
  const scale = Math.min(
    1,
    LONE_IMAGE_MAX_WIDTH_PX / natural.width,
    LONE_IMAGE_MAX_HEIGHT_PX / natural.height,
  );
  return {
    "--chat-lone-image-width": `${Math.round(natural.width * scale)}px`,
    "--chat-lone-image-height": "auto",
    aspectRatio: `${natural.width} / ${natural.height}`,
  } as CSSProperties;
}

/**
 * Signs its own link on display. The service retires links before they expire;
 * the loaded image stays on screen and is re-signed only if it fails to load.
 */
function HistoricalImage({
  onCopy,
  onDownload,
  attachmentId,
  name,
  mimeType,
  service,
  onOpen,
}: {
  attachmentId: string;
  name: string;
  mimeType?: string;
  service: HistoricalAttachmentService;
  onCopy: () => void;
  onDownload: () => void;
  onOpen: (intent: AttachmentPreviewIntent) => void;
}) {
  const { t } = useDokodI18n();
  const media = useContext(AgentMarkdownMediaPreviewContext);
  const state = useSnapshot(service.store);
  const access = state.items[attachmentId];
  const localPreview = state.localPreviews[attachmentId] ?? "";
  const originalUrl = access?.status === "ready" ? (access.url ?? "") : "";
  const candidatePreviewUrl =
    access?.status === "ready" && !access.previewFailed ? (access.previewUrl ?? "") : "";
  const imagePreviewUrl =
    candidatePreviewUrl && candidatePreviewUrl !== originalUrl ? candidatePreviewUrl : "";
  const preferredEntry: { url: string; kind: "local" | "preview" | "original" | "" } = localPreview
    ? { url: localPreview, kind: "local" }
    : imagePreviewUrl
      ? { url: imagePreviewUrl, kind: "preview" }
      : originalUrl
        ? { url: originalUrl, kind: "original" }
        : { url: "", kind: "" };
  const artifactKey = `dokod:${attachmentId}`;
  const lightboxOriginal = useLightboxOriginalPreload();
  const [shown, setShown] = useState(() => preferredEntry);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [loadedUrl, setLoadedUrl] = useState(() =>
    preferredEntry.url && isImageDecoded(preferredEntry.url) ? preferredEntry.url : "",
  );
  // Read once: a size that arrives later must not change the row height.
  const [loneSize] = useState(() =>
    loneImageSize(
      (localPreview && peekImageMetrics(localPreview)) ||
        (access?.width && access.height
          ? { width: access.width, height: access.height }
          : peekImageMetrics(preferredEntry.url, artifactKey)),
    ),
  );
  // Unmounting keeps the local preview: the message may mount again before the server's copy has loaded.
  // It is released once that copy is on screen, or by the service's own limits.
  // One automatic re-sign after a load failure; further retries are the user's.
  const [failed, setFailed] = useState(false);
  const [retryFailed, setRetryFailed] = useState(false);
  useEffect(() => {
    if (!shown.url && preferredEntry.url && !retryFailed) setShown(preferredEntry);
  }, [preferredEntry.kind, preferredEntry.url, retryFailed, shown.url]);
  useEffect(() => {
    if ((!shown.url || shown.kind === "local") && !access && !failed) {
      void service.prepare(attachmentId);
    }
  }, [access, attachmentId, failed, service, shown]);
  const remoteUrl = imagePreviewUrl || originalUrl;
  const rejectedRemote = useRef("");
  useEffect(() => {
    if (shown.kind !== "local" || !remoteUrl || rejectedRemote.current === remoteUrl) return;
    const next = new Image();
    next.referrerPolicy = "no-referrer";
    let canceled = false;
    const ready = () => {
      if (canceled) return;
      markImageDecoded(remoteUrl, { width: next.naturalWidth, height: next.naturalHeight }, artifactKey);
      setLoadedUrl(remoteUrl);
      setShown({ url: remoteUrl, kind: imagePreviewUrl ? "preview" : "original" });
    };
    const failedDecode = () => {
      if (!canceled && imagePreviewUrl) service.markPreviewFailed(attachmentId);
    };
    if (typeof next.decode === "function") {
      next.src = remoteUrl;
      void next.decode().then(ready, failedDecode);
    } else {
      next.onload = ready;
      next.onerror = failedDecode;
      next.src = remoteUrl;
    }
    return () => {
      canceled = true;
      next.removeAttribute("src");
    };
  }, [artifactKey, attachmentId, imagePreviewUrl, remoteUrl, service, shown.kind]);
  useLayoutEffect(() => {
    if (!shown.url) return;
    const el = imgRef.current;
    if (!el || !el.complete || el.naturalWidth <= 0) return;
    const nextMetrics = { width: el.naturalWidth, height: el.naturalHeight };
    markImageDecoded(shown.url, nextMetrics, artifactKey);
    setLoadedUrl((prev) => (prev === shown.url ? prev : shown.url));
  }, [artifactKey, shown.url]);
  const restorePreview = () => {
    if (shown.kind === "local" || !localPreview || localPreview === shown.url ||
        service.store.localPreviews[attachmentId] !== localPreview) return false;
    rejectedRemote.current = shown.url;
    if (shown.kind === "preview") service.markPreviewFailed(attachmentId);
    setLoadedUrl(localPreview);
    setShown({ url: localPreview, kind: "local" });
    return true;
  };
  // Never leak a transformed preview URL into download, copy, or lightbox actions.
  const originalActionUrl = originalUrl || (localPreview.startsWith("blob:") ? localPreview : "");
  const longImage = isLongAttachment(access, { name, mimeType });
  const previewButtonRef = usePreviewMediaRef(
    media,
    media && shown.url
      ? {
          kind: "artifact",
          artifactId: attachmentId,
          url: originalActionUrl || undefined,
          fileName: name,
          mimeType: mimeType || "image/*",
          longImage,
          conversationImage: true,
        }
      : null,
  );
  const retry = () => {
    setFailed(false);
    setRetryFailed(false);
    void service.prepare(attachmentId, { forceRefresh: true });
  };
  if (!shown.url && (access?.status === "error" || retryFailed)) {
    const retryLabel = t("agent.historicalInput.imageLoadFailedRetry", { name });
    return (
      <ConversationImageContextMenu attachmentId={attachmentId} asChild>
        <button
          type="button"
          className="dokod-historical-image-retry"
          aria-label={retryLabel}
          onClick={retry}
        >
          <span className="dokod-historical-image-retry__label">{retryLabel}</span>
        </button>
      </ConversationImageContextMenu>
    );
  }
  const isLoaded = Boolean(
    shown.url && (loadedUrl === shown.url || isImageDecoded(shown.url)),
  );
  const warmImageOpen = (priority: "high" | "intent" = "intent") => {
    preloadDriveItemViewerDialog({ includeDocumentViewer: false });
    const targetUrl = imagePreviewUrl || originalActionUrl;
    if (targetUrl) {
      void preloadChatImageUrl(targetUrl, {
        artifactKey,
        priority,
      });
    } else if (!access) {
      void service.prepare(attachmentId).then(() => {
        const resolved = service.peekContent(attachmentId);
        const url = resolved?.previewUrl || resolved?.url;
        if (url) {
          void preloadChatImageUrl(url, {
            artifactKey,
            priority,
          });
        }
      });
    }
  };
  const trigger = (
    <button
      ref={previewButtonRef}
      type="button"
      className="dokod-historical-image"
      style={loneSize}
      data-loaded={isLoaded ? "true" : "false"}
      aria-label={t("agent.historicalInput.previewAria", { name })}
      onPointerEnter={(event) => {
        if (event.pointerType !== "mouse") return;
        warmImageOpen("intent");
        lightboxOriginal.hover({
          url: originalUrl,
          previewUrl: imagePreviewUrl,
          sizeBytes: access?.sizeBytes,
        });
      }}
      onPointerLeave={lightboxOriginal.leave}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        warmImageOpen("high");
      }}
      onFocus={() => warmImageOpen("intent")}
      onClick={(event) => {
        lightboxOriginal.open();
        onOpen({
          attachmentId,
          name,
          mimeType: mimeType || "image/*",
          previewUrl: originalActionUrl || undefined,
          longImage,
          opener: event.currentTarget,
        });
      }}
    >
      {!isLoaded ? (
        <span role="status" className="sr-only">
          {name}
        </span>
      ) : null}
      {shown.url ? (
        <>
          <img
            ref={imgRef}
            src={shown.url}
            alt={name}
            className="dokod-historical-image__img"
            data-loaded={isLoaded ? "true" : "false"}
            referrerPolicy="no-referrer"
            onError={() => {
              evictDecodedImage(shown.url);
              if (restorePreview()) return;
              setLoadedUrl("");
              if (shown.kind === "local") {
                service.releaseLocalPreview(attachmentId);
                if (imagePreviewUrl) {
                  setShown({ url: imagePreviewUrl, kind: "preview" });
                  return;
                }
                if (originalUrl) {
                  setShown({ url: originalUrl, kind: "original" });
                  return;
                }
                setShown({ url: "", kind: "" });
                void service.prepare(attachmentId, { forceRefresh: true });
                return;
              }
              if (shown.kind === "preview") {
                service.markPreviewFailed(attachmentId);
                if (originalUrl) {
                  setShown({ url: originalUrl, kind: "original" });
                  return;
                }
                setShown({ url: "", kind: "" });
                void service.prepare(attachmentId, { forceRefresh: true });
                return;
              }
              setShown({ url: "", kind: "" });
              if (failed) {
                setRetryFailed(true);
                return;
              }
              setFailed(true);
              void service.prepare(attachmentId, { forceRefresh: true });
            }}
            onLoad={(event) => {
              const el = event.currentTarget;
              const targetUrl = shown.url;
              const nextMetrics =
                el.naturalWidth > 0 && el.naturalHeight > 0
                  ? { width: el.naturalWidth, height: el.naturalHeight }
                  : null;
              const finish = () => {
                if (imgRef.current !== el || el.getAttribute("src") !== targetUrl) return;
                markImageDecoded(targetUrl, nextMetrics, artifactKey);
                setFailed(false);
                setLoadedUrl(targetUrl);
                if (localPreview && shown.kind !== "local" && service.store.localPreviews[attachmentId] === localPreview) {
                  service.releaseLocalPreview(attachmentId);
                }
              };
              if (typeof el.decode === "function") {
                void el.decode().then(finish, () => {
                  if (imgRef.current !== el || el.getAttribute("src") !== targetUrl) return;
                  if (!restorePreview() && el.naturalWidth > 0) setLoadedUrl(targetUrl);
                });
              } else {
                finish();
              }
            }}
          />
          <span aria-hidden="true" className="dokod-historical-image__zoom">
            <span className="dokod-historical-image__zoom-badge">
              <ZoomInIcon size={14} aria-hidden="true" />
            </span>
          </span>
        </>
      ) : null}
    </button>
  );
  return (
    <ConversationImageContextMenu
      attachmentId={attachmentId}
      onCopy={shown.url ? onCopy : undefined}
      onDownload={shown.url ? onDownload : undefined}
      asChild
    >
      {trigger}
    </ConversationImageContextMenu>
  );
}

/**
 * Viewport-gated video attachment poster card. Prepares remote URLs only once
 * scrolled near the viewport (or immediately when a local preview or cached
 * content URL already exists), caches compact first-frame posters in a bounded
 * LRU store, and falls back to the generic file attachment card if decoding fails.
 */
function HistoricalVideoAttachment({
  attachmentId,
  name,
  service,
  access,
  localPreview,
  onWarm,
  onOpen,
  renderFallback,
}: {
  attachmentId: string;
  name: string;
  mimeType?: string;
  service: HistoricalAttachmentService;
  access: HistoricalAttachment | undefined;
  localPreview: string;
  onWarm: (priority: "high" | "intent") => void;
  onOpen: (opener: HTMLElement | null) => void;
  renderFallback: () => ReactNode;
}) {
  const { t } = useDokodI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const retriedRef = useRef(false);
  const peeked = service.peekContent(attachmentId);
  const resolvedUrl =
    localPreview ||
    (access?.status === "ready" ? (access.url ?? "") : "") ||
    peeked?.url ||
    "";

  const initialPoster = peekVideoPoster(resolvedUrl, attachmentId);
  const [poster, setPoster] = useState<VideoPosterData | null>(() => initialPoster);
  const [failed, setFailed] = useState<boolean>(
    () =>
      !initialPoster &&
      (access?.status === "error" ||
        (Boolean(resolvedUrl) && hasFailedVideoPoster(resolvedUrl))),
  );
  const [inView, setInView] = useState<boolean>(() =>
    Boolean(initialPoster || localPreview || peeked?.url || access?.status === "ready"),
  );

  useEffect(() => () => service.releaseLocalPreview(attachmentId), [attachmentId, service]);

  useEffect(() => {
    if (inView || failed) return;
    if (localPreview || peeked?.url || access?.status === "ready") {
      setInView(true);
      return;
    }
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: "120px 0px" },
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [access?.status, failed, inView, localPreview, peeked?.url]);

  useEffect(() => {
    if (poster || failed) return;
    if (access?.status === "error" && !localPreview) {
      setFailed(true);
      return;
    }
    if (!inView) return;
    if (!resolvedUrl && !access) {
      void service.prepare(attachmentId);
    }
  }, [access, attachmentId, failed, inView, localPreview, poster, resolvedUrl, service]);

  useEffect(() => {
    if (!inView || poster || failed || !resolvedUrl) return;
    const cached = peekVideoPoster(resolvedUrl, attachmentId);
    if (cached) {
      setPoster(cached);
      return;
    }
    let active = true;
    const controller = new AbortController();
    void extractVideoPoster(resolvedUrl, {
      artifactKey: attachmentId,
      signal: controller.signal,
    }).then((result) => {
      if (!active || controller.signal.aborted) return;
      if (result) {
        setPoster(result);
        return;
      }
      if (!retriedRef.current && !localPreview && access?.status === "ready") {
        retriedRef.current = true;
        const failedUrl = resolvedUrl;
        void service
          .prepare(attachmentId, { forceRefresh: true })
          .then(() => {
            if (!active) return;
            const refreshedUrl = service.peekContent(attachmentId)?.url ?? "";
            if (!refreshedUrl || refreshedUrl === failedUrl) {
              setFailed(true);
            }
          })
          .catch(() => {
            if (active) setFailed(true);
          });
        return;
      }
      setFailed(true);
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [access?.status, attachmentId, failed, inView, localPreview, poster, resolvedUrl, service]);

  if (failed) {
    return <>{renderFallback()}</>;
  }

  const naturalWidth = poster?.width ?? access?.width ?? peeked?.width;
  const naturalHeight = poster?.height ?? access?.height ?? peeked?.height;
  const displaySize = computeVideoPosterSize(naturalWidth, naturalHeight);
  const durationSec =
    poster?.durationSec ??
    (typeof access?.durationMs === "number" && access.durationMs > 0
      ? access.durationMs / 1000
      : typeof peeked?.durationMs === "number" && peeked.durationMs > 0
        ? peeked.durationMs / 1000
        : undefined);
  const durationLabel = formatVideoDuration(durationSec);
  const isLoaded = Boolean(poster?.posterUrl);
  const stageStyle = {
    aspectRatio: `${displaySize.width} / ${displaySize.height}`,
    "--chat-video-thumb-width": `${displaySize.width}px`,
    "--chat-video-thumb-height": `${displaySize.height}px`,
  } as CSSProperties;

  return (
    <div
      ref={containerRef}
      className="dokod-historical-video"
      data-loaded={isLoaded ? "true" : "false"}
      data-agent-annotation-exclude="true"
      style={stageStyle}
    >
      <QuickTooltip label={name}>
        <button
          type="button"
          className="dokod-historical-video__trigger"
          aria-label={t("agent.historicalInput.previewAria", { name })}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") onWarm("intent");
          }}
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) return;
            onWarm("high");
          }}
          onFocus={() => onWarm("intent")}
          onClick={(event) => onOpen(event.currentTarget)}
        >
          {!isLoaded ? (
            <span role="status" className="sr-only">
              {name}
            </span>
          ) : null}
          {poster?.posterUrl ? (
            <img
              src={poster.posterUrl}
              alt={name}
              className="dokod-historical-video__poster"
              data-loaded="true"
              draggable={false}
              onError={() => {
                evictVideoPoster(resolvedUrl, attachmentId);
                setPoster(null);
                setFailed(true);
              }}
            />
          ) : null}
          <span className="dokod-historical-video__scrim" aria-hidden="true" />
          <span className="dokod-historical-video__play" aria-hidden="true">
            <PlayIcon size={16} className="dokod-historical-video__play-icon" aria-hidden="true" />
          </span>
          {durationLabel ? (
            <span className="dokod-historical-video__duration" aria-hidden="true">
              {durationLabel}
            </span>
          ) : null}
        </button>
      </QuickTooltip>
    </div>
  );
}
