import { DriveSaveAction } from "../../drive/presentation";
import { Spinner } from "@dokod/ui-system/components/spinner";
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useService } from "@dokod/infra/di";
import { evictDecodedImage, markImageDecoded, peekImageMetrics } from "../../../shared/chat/imagePreloadCache";
import { splitLeadingMessageQuoteMentions } from "../domain/messageQuoteMentions";
import { messageReply } from "../domain/replies";
import { ReplyQuote, type ReplyQuotePreviewContext } from "./ReplyQuote";
import { getVersion, subscribe, useSnapshot } from "valtio";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import { useDokodI18n } from "../../../i18n";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import {
  AgentMarkdownArtifactContext,
  AgentMarkdownMediaPreviewContext,
  AgentMessageMarkdown,
} from "../../../shared/chat/ChatMarkdown";
import { QuoteSource } from "../../../shared/chat/QuoteSource";
import { conversationMessageText, copyableMessageText } from "../../../shared/chat/conversation";
import { parseMessageTimestampMs } from "../../../shared/chat/messageTimestamp";
import {
  openLocalAttachmentPreview,
  preloadLocalAttachmentPreview,
} from "../../../shared/chat/userAttachmentPresentation";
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
import { PlayIcon, RecentLinedIcon, WarningLinedIcon, ZoomInIcon } from "@dokod/ui-system/icons/system-icons";
import { IDriveItemViewer } from "../../drive/contract";
import { preloadDriveItemViewerDialog } from "../../drive/presentation";
import { warmFileViewerForResource } from "../../../shared/fileViewerCatalog";
import type { ConversationMessage, ThreadService } from "../contract";
import { historicalInput, type HistoricalInputBlock } from "../domain/historicalInput";
import { regionImageNames } from "../domain/inputMentions";
import { isAutomationInputMessage } from "../domain/taskContext";
import { UserFileAttachmentCard } from "../../../shared/chat/UserFileAttachmentCard";
import { AutomationSilentReceipt } from "./AutomationSilentReceipt";
import { AutomationUserBubble } from "./AutomationUserBubble";
import {
  CollapsibleUserMarkdown,
  groupInputBlocks,
  HistoricalUserInput,
  loneImageSize,
} from "./HistoricalUserInput";
import { channelPresentation, inputOriginPresentation, markedInputOrigin, type MarkedInputOrigin } from "../../../shared/channelPresentation";
import {
  WebsiteCommentImagesContext,
  type WebsiteCommentImageSource,
} from "./websiteCommentImagesContext";

function PendingAttachmentImage({
  src,
  fallbackSrc,
  alt,
  ...button
}: ComponentPropsWithoutRef<"button"> & {
  src: string;
  fallbackSrc?: string;
  alt: string;
}) {
  const [failedSrc, setFailedSrc] = useState("");
  const activeSrc = fallbackSrc && failedSrc === src ? fallbackSrc : src;
  const [size, setSize] = useState(() => loneImageSize(peekImageMetrics(activeSrc)));
  return (
    <button
      {...button}
      type="button"
      className="dokod-historical-image dokod-pending-image"
      data-loaded="true"
      style={size}
    >
      <img
        src={activeSrc}
        alt={alt}
        referrerPolicy="no-referrer"
        onLoad={({ currentTarget }) => {
          const metrics = { width: currentTarget.naturalWidth, height: currentTarget.naturalHeight };
          markImageDecoded(activeSrc, metrics);
          setSize(loneImageSize(metrics));
        }}
        onError={() => {
          evictDecodedImage(activeSrc);
          if (fallbackSrc && activeSrc !== fallbackSrc) setFailedSrc(src);
        }}
      />
      <span aria-hidden="true" className="dokod-historical-image__zoom">
        <span className="dokod-historical-image__zoom-badge">
          <ZoomInIcon size={14} aria-hidden="true" />
        </span>
      </span>
    </button>
  );
}

function PendingAttachmentVideo({
  src,
  artifactKey,
  name,
  onWarm,
  onOpen,
  renderFallback,
}: {
  src?: string;
  artifactKey?: string;
  name: string;
  onWarm?: (priority: "high" | "intent") => void;
  onOpen?: (opener: HTMLElement | null) => void;
  renderFallback: () => ReactNode;
}) {
  const { t } = useDokodI18n();
  const initialPoster = peekVideoPoster(src, artifactKey);
  const [poster, setPoster] = useState<VideoPosterData | null>(() => initialPoster);
  const [failed, setFailed] = useState<boolean>(
    () => !initialPoster && (!src || hasFailedVideoPoster(src)),
  );

  useEffect(() => {
    if (poster || failed || !src) return;
    const cached = peekVideoPoster(src, artifactKey);
    if (cached) {
      setPoster(cached);
      return;
    }
    let active = true;
    const controller = new AbortController();
    void extractVideoPoster(src, {
      artifactKey,
      signal: controller.signal,
    }).then((result) => {
      if (!active || controller.signal.aborted) return;
      if (result) {
        setPoster(result);
      } else {
        setFailed(true);
      }
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [artifactKey, failed, poster, src]);

  if (failed) {
    return <>{renderFallback()}</>;
  }

  const displaySize = computeVideoPosterSize(poster?.width, poster?.height);
  const durationLabel = formatVideoDuration(poster?.durationSec);
  const isLoaded = Boolean(poster?.posterUrl);
  const stageStyle = {
    aspectRatio: `${displaySize.width} / ${displaySize.height}`,
    "--chat-video-thumb-width": `${displaySize.width}px`,
    "--chat-video-thumb-height": `${displaySize.height}px`,
  } as CSSProperties;

  const content = (
    <>
      {poster?.posterUrl ? (
        <img
          src={poster.posterUrl}
          alt={name}
          className="dokod-historical-video__poster"
          data-loaded="true"
          draggable={false}
          onError={() => {
            evictVideoPoster(src, artifactKey);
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
    </>
  );

  return (
    <div
      className="dokod-historical-video dokod-pending-video"
      data-loaded={isLoaded ? "true" : "false"}
      data-agent-annotation-exclude="true"
      style={stageStyle}
    >
      {artifactKey ? <DriveSaveAction input={{ kind: "attachment", id: artifactKey }} className="absolute right-1 top-1 z-10 bg-[var(--surface-1)]" /> : null}
      {onOpen ? (
        <QuickTooltip label={name}>
          <button
            type="button"
            className="dokod-historical-video__trigger"
            aria-label={t("agent.historicalInput.previewAria", { name })}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") onWarm?.("intent");
            }}
            onPointerDown={(event) => {
              if (event.pointerType === "mouse" && event.button !== 0) return;
              onWarm?.("high");
            }}
            onFocus={() => onWarm?.("intent")}
            onClick={(event) => onOpen(event.currentTarget)}
          >
            {content}
          </button>
        </QuickTooltip>
      ) : (
        <div className="dokod-historical-video__stage" aria-label={name}>
          {content}
        </div>
      )}
    </div>
  );
}

function shouldSeatFooterInHistoricalText(
  blocks: readonly HistoricalInputBlock[] | null,
  input: ConversationMessage["input"],
  footer: ReactNode,
): boolean {
  if (!footer || !blocks) return false;
  const referencedWebsiteImages = regionImageNames("", input);
  for (const block of blocks) {
    if (block.type !== "text") continue;
    for (const name of regionImageNames(block.text)) {
      referencedWebsiteImages.add(name);
    }
  }
  const hasVisibleAttachments = blocks.some(
    block =>
      block.type === "file" ||
      (block.type === "image" && !referencedWebsiteImages.has(block.name)),
  );
  if (!hasVisibleAttachments) return false;
  return blocks.some(block => block.type === "text" && block.text.trim().length > 0);
}

function resolveReplyQuotePreview(
  messages: readonly ConversationMessage[] | undefined,
  targetMessageId: string,
): ReplyQuotePreviewContext | undefined {
  if (!messages) return undefined;
  const target = messages.find((item) => item.id === targetMessageId);
  if (!target) return undefined;
  const fullText = conversationMessageText(target)?.trim() || undefined;
  const createdAtMs =
    parseMessageTimestampMs(target.occurredAtUnixMs || target.createdAtUnixMs) ||
    undefined;
  return fullText || createdAtMs ? { fullText, createdAtMs } : undefined;
}

function sameReplyQuotePreview(
  prev: ReplyQuotePreviewContext | undefined,
  next: ReplyQuotePreviewContext | undefined,
): boolean {
  if (prev === next) return true;
  if (!prev || !next) return false;
  return (
    prev.fullText === next.fullText &&
    prev.createdAtMs === next.createdAtMs &&
    prev.taskTitle === next.taskTitle
  );
}

/**
 * Subscribes a quoted user message directly to its target message inside
 * `service.store.messages` so backfilling older history or expanding a
 * truncated target updates the preview without re-rendering sibling rows.
 * Freezes subscriptions while the pane is hidden via `usePaneVisibility()`.
 */
function useReplyQuotePreview(
  service: ThreadService,
  targetMessageId: string,
): ReplyQuotePreviewContext | undefined {
  const visible = usePaneVisibility();
  const cacheRef = useRef<{
    initialized: boolean;
    service: ThreadService | null;
    targetMessageId: string;
    messagesRef: readonly ConversationMessage[] | undefined;
    messagesVersion: number | undefined;
    value: ReplyQuotePreviewContext | undefined;
  }>({
    initialized: false,
    service: null,
    targetMessageId: "",
    messagesRef: undefined,
    messagesVersion: undefined,
    value: undefined,
  });

  const getSnapshot = useCallback((): ReplyQuotePreviewContext | undefined => {
    const cache = cacheRef.current;
    const keyChanged =
      !cache.initialized ||
      cache.service !== service ||
      cache.targetMessageId !== targetMessageId;
    if (!visible && !keyChanged) {
      return cache.value;
    }
    const messages = service.store.messages;
    const messagesVersion = messages ? getVersion(messages) : undefined;
    if (
      !keyChanged &&
      cache.messagesRef === messages &&
      messagesVersion !== undefined &&
      cache.messagesVersion === messagesVersion
    ) {
      return cache.value;
    }
    const next = resolveReplyQuotePreview(messages, targetMessageId);
    cache.initialized = true;
    cache.service = service;
    cache.targetMessageId = targetMessageId;
    cache.messagesRef = messages;
    cache.messagesVersion = messagesVersion;
    if (sameReplyQuotePreview(cache.value, next)) {
      return cache.value;
    }
    cache.value = next;
    return next;
  }, [service, targetMessageId, visible]);

  const subscribeToStore = useCallback(
    (onStoreChange: () => void) => {
      if (!visible) return () => {};
      const store = service.store;
      if (!store || typeof store !== "object" || getVersion(store) === undefined) {
        return () => {};
      }
      return subscribe(store, () => {
        onStoreChange();
      });
    },
    [service, visible],
  );

  return useSyncExternalStore(subscribeToStore, getSnapshot, getSnapshot);
}

function jumpToMessage(
  service: ThreadService,
  messageId: string,
  onJumpToQuote?: (messageId: string) => void,
): void {
  if (onJumpToQuote) {
    onJumpToQuote(messageId);
  } else if (service.store.messages.some((item) => item.id === messageId)) {
    service.revealMessage(messageId);
  } else {
    void service.locateMessage(messageId);
  }
}

const ThreadReplyQuote = memo(function ThreadReplyQuote({
  quote,
  service,
  onJumpToQuote,
  disableJump = false,
}: {
  quote: NonNullable<ReturnType<typeof messageReply>>;
  service: ThreadService;
  onJumpToQuote?: (messageId: string) => void;
  disableJump?: boolean;
}) {
  const preview = useReplyQuotePreview(service, quote.target.messageId);
  const handleJump = useCallback(
    () => jumpToMessage(service, quote.target.messageId, onJumpToQuote),
    [onJumpToQuote, quote.target.messageId, service],
  );
  return <ReplyQuote quote={quote} preview={preview} onJump={disableJump ? undefined : handleJump} />;
});

/** Renders the host's input receipt alongside the original user content. */
export const ThreadUserInput = memo(function ThreadUserInput({ message, service, onLinkClick, onJumpToQuote, disableReplyQuoteJump = false, hideGuidanceWaitingStatus = false, inputOrigin, silentlyCompleted, locatingSource = false, onLocateSource, footer }: {
  inputOrigin?: MarkedInputOrigin;
  /** An automation input whose Run completed with nothing shown after it. */
  silentlyCompleted?: boolean;
  locatingSource?: boolean;
  /** Opens the Router message that sent this input. */
  onLocateSource?(inputId: string): void;
  message: ConversationMessage;
  service: ThreadService;
  onLinkClick(href: string): void;
  onJumpToQuote?(messageId: string): void;
  disableReplyQuoteJump?: boolean;
  /** Leaves out the "waiting to be read" line; delivery failures still show. */
  hideGuidanceWaitingStatus?: boolean;
  footer?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const marked = markedInputOrigin(inputOrigin);
  const fromPage = marked === "inline_html";
  const reply = messageReply(message);
  // What a page sent stands on its own; its marker leads back to the page instead of a quote.
  const quote = fromPage ? undefined : reply;
  const pageMessageId = fromPage
    ? (reply?.target.messageId ?? message.input?.messageQuotes?.[0]?.messageId)
    : undefined;
  const text =
    message.optimisticPrompt === true
      ? (copyableMessageText(message) ?? "")
      : (conversationMessageText(message) ?? "");
  const body = fromPage ? splitLeadingMessageQuoteMentions(text).body : text;
  const seenChannels = new Set<string>();
  const channels = Array.isArray(message.input?.inputChannels)
    ? message.input.inputChannels.flatMap((channel) => {
        const item = channelPresentation(channel);
        if (!item || seenChannels.has(item.label)) return [];
        seenChannels.add(item.label);
        return [item];
      })
    : [];
  const isAutomation = isAutomationInputMessage(message);
  const effectiveMarked = marked ?? (isAutomation ? "automation" : undefined);
  const origins =
    channels.length > 0
      ? channels
      : effectiveMarked
        ? [inputOriginPresentation(effectiveMarked)]
        : [];
  const bodyTruncated = message.bodyTruncated === true;
  const bodyBytes =
    typeof message.bodyBytes === "number" ? message.bodyBytes : undefined;
  const detailVersion =
    typeof message.detailVersion === "string" && message.detailVersion
      ? message.detailVersion
      : message.version;
  const onLoadFull = bodyTruncated
    ? async () => {
        await service.loadMessageBody(message.id, detailVersion);
      }
    : undefined;
  const quoteNode = quote ? (
    <ThreadReplyQuote
      quote={quote}
      service={service}
      onJumpToQuote={onJumpToQuote}
      disableJump={disableReplyQuoteJump}
    />
  ) : null;
  const historicalBlocks = message.optimisticPrompt === true ? null : historicalInput(message);
  const historicalHasAttachments = Boolean(
    historicalBlocks?.some(block => block.type !== "text"),
  );
  const historicalHasText = Boolean(
    historicalBlocks?.some(block => block.type === "text"),
  );
  const seatQuoteInHistoricalText = Boolean(
    quoteNode && historicalBlocks && historicalHasAttachments && historicalHasText,
  );
  const seatFooterInHistoricalText = useMemo(
    () => shouldSeatFooterInHistoricalText(historicalBlocks, message.input, footer),
    [footer, historicalBlocks, message.input],
  );
  const optimisticQuotesInside = Boolean(
    quoteNode && message.optimisticPrompt === true && body.trim().length > 0,
  );
  const automationTitle =
    isAutomation && message.optimisticPrompt !== true && !historicalBlocks
      ? message.input?.inputTitle?.trim() || ""
      : "";
  const sourceInputId =
    effectiveMarked === "assistant" && message.optimisticPrompt !== true && onLocateSource
      ? message.input?.inputId
      : undefined;
  const openOrigin = sourceInputId
    ? () => onLocateSource?.(sourceInputId)
    : pageMessageId
      ? () => jumpToMessage(service, pageMessageId, onJumpToQuote)
      : undefined;
  const originHint = (label: string) =>
    fromPage ? label : t(openOrigin ? "agent.conversation.openOrigin" : "agent.conversation.fromOrigin", { label });
  const markersNode = effectiveMarked && origins.length > 0 ? (
    <span className="dokod-user-message-markers" data-agent-annotation-exclude="true">
      {origins.map(({ label, icon: OriginIcon }) => openOrigin ? (
        <QuickTooltip key={label} label={originHint(label)} side="top">
          <button
            type="button"
            className="dokod-user-message-marker"
            aria-label={originHint(label)}
            aria-busy={locatingSource}
            disabled={locatingSource}
            onClick={openOrigin}
          >
            {locatingSource ? <Spinner size={12} /> : <OriginIcon size={12} aria-hidden />}
          </button>
        </QuickTooltip>
      ) : (
        <QuickTooltip key={label} label={originHint(label)} side="top">
          <span className="dokod-user-message-marker" role="img" aria-label={originHint(label)}>
            <OriginIcon size={12} aria-hidden />
          </span>
        </QuickTooltip>
      ))}
    </span>
  ) : null;
  if (message.optimisticPrompt === true) {
    return (
      <OptimisticUserInputShell
        message={message}
        service={service}
        body={body}
        onLinkClick={onLinkClick}
        disableReplyQuoteJump={disableReplyQuoteJump}
        hideGuidanceWaitingStatus={hideGuidanceWaitingStatus}
        bodyTruncated={bodyTruncated}
        bodyBytes={bodyBytes}
        onLoadFull={onLoadFull}
        quoteNode={quoteNode}
        optimisticQuotesInside={optimisticQuotesInside}
        markersNode={markersNode}
        footer={footer}
      />
    );
  }
  const isUnreadGuidance =
    !hideGuidanceWaitingStatus &&
    message.guidance?.outcome === "CONVERSATION_GUIDANCE_OUTCOME_UNSPECIFIED";
  const receipt = silentlyCompleted ? <AutomationSilentReceipt message={message} /> : null;
  const guidanceStatus = isUnreadGuidance ? <GuidanceWaitingStatus label={t("agent.composer.queue.guidanceWaiting")} /> : null;
  if (automationTitle) {
    return (
      <AutomationUserBubble
        messageId={message.id}
        title={automationTitle}
        fullText={body.trim()}
        origins={origins}
        quoteNode={quoteNode}
        bodyTruncated={bodyTruncated}
        onLoadFull={onLoadFull}
        footer={<>{receipt}{footer}</>}
      />
    );
  }
  return (
    <>
      <div className="thread-user-message chat-input-bubble">
        {markersNode}
        {quoteNode && !seatQuoteInHistoricalText ? quoteNode : null}
        <QuoteSource className="contents" sourceId={message.id} role="user" selectable={!bodyTruncated}>
          {historicalBlocks ? (
            <HistoricalUserInput
              message={message}
              service={service.historicalAttachments}
              documentCacheKey={message.id}
              onLinkClick={onLinkClick}
              disableQuoteJump={disableReplyQuoteJump}
              bodyTruncated={bodyTruncated}
              bodyBytes={bodyBytes}
              onLoadFull={onLoadFull}
              quoteNode={seatQuoteInHistoricalText ? quoteNode : null}
              footer={seatFooterInHistoricalText ? footer : undefined}
            />
          ) : (
            <CollapsibleUserMarkdown
              content={body}
              documentCacheKey={message.id}
              onLinkClick={onLinkClick}
              disableQuoteJump={disableReplyQuoteJump}
              bodyTruncated={bodyTruncated}
              bodyBytes={bodyBytes}
              onLoadFull={onLoadFull}
            />
          )}
        </QuoteSource>
      </div>
      {guidanceStatus}
      {receipt}
      {!seatFooterInHistoricalText ? footer : null}
    </>
  );
});

/** Subscribes to service.store.pendingInputs only for optimistic (in-flight) user messages. */
function OptimisticUserInputShell({
  message,
  service,
  body,
  onLinkClick,
  disableReplyQuoteJump,
  hideGuidanceWaitingStatus,
  bodyTruncated,
  bodyBytes,
  onLoadFull,
  quoteNode,
  optimisticQuotesInside,
  markersNode,
  footer,
}: {
  message: ConversationMessage;
  service: ThreadService;
  body: string;
  onLinkClick(href: string): void;
  disableReplyQuoteJump: boolean;
  hideGuidanceWaitingStatus: boolean;
  bodyTruncated: boolean;
  bodyBytes?: number;
  onLoadFull?: () => Promise<void>;
  quoteNode?: ReactNode;
  optimisticQuotesInside: boolean;
  markersNode: ReactNode;
  footer?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const driveViewer = useService(IDriveItemViewer);
  const artifactContext = useContext(AgentMarkdownArtifactContext);
  const mediaPreview = useContext(AgentMarkdownMediaPreviewContext);
  const pendingInputs = useSnapshot(service.store.pendingInputs);
  const pending = pendingInputs.find(input => input.id === message.input?.inputId);
  const attachments = pending?.attachments ?? [];
  const referencedWebsiteImages = useMemo(
    () => regionImageNames(body, message.input),
    [body, message.input],
  );
  const { visiblePendingAttachments, pendingWebsiteImageSources } = useMemo(() => {
    const images: Array<(typeof attachments)[number]> = [];
    const videos: Array<(typeof attachments)[number]> = [];
    const files: Array<(typeof attachments)[number]> = [];
    const sources = new Map<string, WebsiteCommentImageSource>();
    for (const item of attachments) {
      if (item.type === "image" && referencedWebsiteImages.has(item.name)) {
        if (item.previewUrl) {
          sources.set(item.name, { kind: "url", url: item.previewUrl });
        }
        continue;
      }
      if (item.type === "image" && item.previewUrl) {
        images.push(item);
      } else if (item.type === "file" && isPreviewableVideoAttachment(item.name, item.mimeType)) {
        videos.push(item);
      } else {
        files.push(item);
      }
    }
    return {
      visiblePendingAttachments: [...images, ...videos, ...files],
      pendingWebsiteImageSources: sources,
    };
  }, [attachments, referencedWebsiteImages]);

  if (!pending) {
    const fallbackBlocks = historicalInput(message);
    const seatFooter = shouldSeatFooterInHistoricalText(fallbackBlocks, message.input, footer);
    const waitingGuidance =
      !hideGuidanceWaitingStatus &&
      message.guidance?.outcome === "CONVERSATION_GUIDANCE_OUTCOME_UNSPECIFIED";
    return (
      <>
        <div className="thread-user-message chat-input-bubble">
          {markersNode}
          {quoteNode && !optimisticQuotesInside ? quoteNode : null}
          <QuoteSource className="contents" sourceId={message.id} role="user" selectable={!bodyTruncated}>
            {fallbackBlocks ? (
              <HistoricalUserInput
                message={message}
                service={service.historicalAttachments}
                documentCacheKey={message.id}
                onLinkClick={onLinkClick}
                disableQuoteJump={disableReplyQuoteJump}
                bodyTruncated={bodyTruncated}
                bodyBytes={bodyBytes}
                onLoadFull={onLoadFull}
                quoteNode={optimisticQuotesInside ? quoteNode : null}
                footer={seatFooter ? footer : undefined}
              />
            ) : (
              <>
                {optimisticQuotesInside ? quoteNode : null}
                <CollapsibleUserMarkdown
                  content={body}
                  documentCacheKey={message.id}
                  onLinkClick={onLinkClick}
                  disableQuoteJump={disableReplyQuoteJump}
                  bodyTruncated={bodyTruncated}
                  bodyBytes={bodyBytes}
                  onLoadFull={onLoadFull}
                />
              </>
            )}
          </QuoteSource>
        </div>
        {waitingGuidance ? <GuidanceWaitingStatus label={t("agent.composer.queue.guidanceWaiting")} /> : null}
        {!seatFooter ? footer : null}
      </>
    );
  }

  const hasText = body.trim().length > 0;
  const seatFooterInText = Boolean(footer && visiblePendingAttachments.length > 0 && hasText);
  const accepted = pending.status === "accepted";
  const isUnconfirmed = pending.status === "unconfirmed" && !pending.reconciling;
  const isWaitingGuidance =
    !hideGuidanceWaitingStatus &&
    !isUnconfirmed &&
    (message.guidance?.outcome === "CONVERSATION_GUIDANCE_OUTCOME_UNSPECIFIED" ||
      (pending.queuedInput?.state === "queued" &&
        Boolean(pending.queuedInput.steerTargetRunId || pending.queuedInput.steerTargetInputId)));

  const createPendingFileHandlers = (item: (typeof visiblePendingAttachments)[number]) => {
    const attachmentId = item.reference?.attachmentId;
    const isError = item.status === "failed" || Boolean(item.error);
    const isUploading = !isError && item.status === "uploading";
    const localFile = service.localAttachmentFile?.(item.id);
    const canPreview =
      !isError &&
      Boolean(attachmentId || item.videoPreviewUrl || localFile);
    const onWarm = canPreview
      ? () => {
          if (attachmentId) {
            artifactContext?.preloadPreview?.("attachment");
            preloadDriveItemViewerDialog({ includeDocumentViewer: true });
            warmFileViewerForResource(item.name, item.mimeType);
            if (!service.historicalAttachments.peekContent(attachmentId)) {
              void service.historicalAttachments.prepare(attachmentId).catch(() => {});
            }
            return;
          }
          preloadLocalAttachmentPreview(item.name, item.mimeType);
        }
      : undefined;
    const onPreview = canPreview
      ? (opener: HTMLElement | null) => {
          if (attachmentId) {
            if (accepted && artifactContext) {
              void artifactContext.open({
                artifactId: attachmentId,
                scopeId: artifactContext.scopeId,
                fileName: item.name,
                mimeType: item.mimeType,
                opener,
              });
              return;
            }
            driveViewer.openAttachment({
              canSaveToDrive: accepted,
              attachmentId,
              name: item.name,
              mimeType: item.mimeType,
              resolver: service.historicalAttachments,
            });
            return;
          }
          if (!item.videoPreviewUrl && !localFile) return;
          openLocalAttachmentPreview(driveViewer, {
            id: item.id,
            name: item.name,
            url: item.videoPreviewUrl,
            file: localFile,
            mimeType: item.mimeType,
            sizeBytes: item.sizeBytes,
          });
        }
      : undefined;
    const renderCard = () => (
      <UserFileAttachmentCard
        attachmentId={!accepted || isUploading || isError ? undefined : attachmentId}
        key={item.id}
        name={item.name}
        mimeType={item.mimeType}
        status={isError ? "error" : isUploading ? "uploading" : "ready"}
        error={item.error}
        onWarm={onWarm}
        onPreview={onPreview}
      />
    );
    return { attachmentId, onWarm, onPreview, renderCard };
  };

  return (
    <>
      <div
        className="thread-user-message chat-input-bubble"
        data-delivery-state={isUnconfirmed ? "unconfirmed" : undefined}
      >
        {markersNode}
        {quoteNode && !optimisticQuotesInside ? quoteNode : null}
        <QuoteSource className="contents" sourceId={message.id} role="user" selectable={!bodyTruncated}>
          <WebsiteCommentImagesContext.Provider value={pendingWebsiteImageSources.size ? pendingWebsiteImageSources : null}>
            {visiblePendingAttachments.length > 0 ? (
              <div className="dokod-historical-input">
                {groupInputBlocks(visiblePendingAttachments, (item) => {
                  if (item.type !== "file" || !isPreviewableVideoAttachment(item.name, item.mimeType)) {
                    return false;
                  }
                  const attachmentId = item.reference?.attachmentId;
                  const videoSourceUrl =
                    item.videoPreviewUrl ||
                    (attachmentId
                      ? service.historicalAttachments.store.localPreviews[attachmentId] ||
                        service.historicalAttachments.peekContent(attachmentId)?.url
                      : undefined);
                  return Boolean(videoSourceUrl || peekVideoPoster(videoSourceUrl, attachmentId));
                }).map(group => {
                  if (group.kind === "images") {
                    return (
                      <div className="dokod-input-attachments" key={group.index} data-agent-annotation-exclude="true">
                        {group.images.map(item => {
                          if (!item.previewUrl) return createPendingFileHandlers(item).renderCard();
                          const attachmentId = item.reference?.attachmentId;
                          const imageUrl = item.previewFallbackUrl || item.previewUrl;
                          return (
                            <div key={item.id} className="relative">
                              {attachmentId && accepted ? <DriveSaveAction input={{ kind: "attachment", id: attachmentId }} className="absolute right-1 top-1 z-10 bg-[var(--surface-1)]" /> : null}
                              <PendingAttachmentImage
                                src={item.previewUrl}
                                fallbackSrc={item.previewFallbackUrl}
                                alt={item.name}
                                aria-label={t("agent.historicalInput.previewAria", { name: item.name })}
                                onPointerEnter={(event) => {
                                  if (event.pointerType === "mouse") {
                                    preloadDriveItemViewerDialog({ includeDocumentViewer: false });
                                  }
                                }}
                                onFocus={() => preloadDriveItemViewerDialog({ includeDocumentViewer: false })}
                                onClick={(event) => {
                                  if (accepted && mediaPreview && attachmentId) {
                                    mediaPreview.openImage({
                                      kind: "artifact",
                                      artifactId: attachmentId,
                                      url: imageUrl,
                                      fileName: item.name,
                                      mimeType: item.mimeType || "image/*",
                                      conversationImage: true,
                                      opener: event.currentTarget,
                                    });
                                    return;
                                  }
                                  if (attachmentId && accepted) {
                                    driveViewer.openAttachment({ attachmentId, name: item.name, mimeType: item.mimeType, resolver: service.historicalAttachments });
                                    return;
                                  }
                                  driveViewer.openImageUrl({ url: imageUrl, name: item.name, showImageName: true });
                                }}
                              />
                            </div>
                          );
                        })}
                      </div>
                    );
                  }
                  if (group.kind === "videos") {
                    return (
                      <div className="dokod-input-videos" key={group.index} data-agent-annotation-exclude="true">
                        {group.videos.map((item) => {
                          const { attachmentId, onWarm, onPreview, renderCard } = createPendingFileHandlers(item);
                          const videoSourceUrl =
                            item.videoPreviewUrl ||
                            (attachmentId
                              ? service.historicalAttachments.store.localPreviews[attachmentId] ||
                                service.historicalAttachments.peekContent(attachmentId)?.url
                              : undefined);
                          return (
                            <PendingAttachmentVideo
                              key={item.id}
                              src={videoSourceUrl}
                              artifactKey={accepted ? attachmentId : undefined}
                              name={item.name}
                              onWarm={onWarm}
                              onOpen={onPreview}
                              renderFallback={renderCard}
                            />
                          );
                        })}
                      </div>
                    );
                  }
                  if (group.kind === "files") {
                    return (
                      <div className="dokod-input-files" key={group.index} data-agent-annotation-exclude="true">
                        {group.files.map((item) => createPendingFileHandlers(item).renderCard())}
                      </div>
                    );
                  }
                  return createPendingFileHandlers(group.block).renderCard();
                })}
                {body ? (
                  seatFooterInText ? (
                    <div className="dokod-input-text-anchor">
                      <div className="dokod-input-text">
                        {optimisticQuotesInside ? quoteNode : null}
                        <CollapsibleUserMarkdown content={body} documentCacheKey={message.id} onLinkClick={onLinkClick} disableQuoteJump={disableReplyQuoteJump} />
                      </div>
                      {footer}
                    </div>
                  ) : (
                    <div className="dokod-input-text">
                      {optimisticQuotesInside ? quoteNode : null}
                      <CollapsibleUserMarkdown content={body} documentCacheKey={message.id} onLinkClick={onLinkClick} disableQuoteJump={disableReplyQuoteJump} />
                    </div>
                  )
                ) : null}
              </div>
            ) : (
              body ? (
                <>
                  {optimisticQuotesInside ? quoteNode : null}
                  <CollapsibleUserMarkdown content={body} documentCacheKey={message.id} onLinkClick={onLinkClick} disableQuoteJump={disableReplyQuoteJump} />
                </>
              ) : null
            )}
          </WebsiteCommentImagesContext.Provider>
        </QuoteSource>
      </div>
      {isUnconfirmed ? (
        <div
          className="dokod-user-delivery-status"
          role="status"
          data-agent-annotation-exclude="true"
        >
          <WarningLinedIcon size={12} aria-hidden />
          <span>{t("agent.composer.recovery.unconfirmedBadge")}</span>
        </div>
      ) : isWaitingGuidance ? (
        <GuidanceWaitingStatus label={t("agent.composer.queue.guidanceWaiting")} />
      ) : null}
      {!seatFooterInText ? footer : null}
    </>
  );
}

/** Renders the user turn for a brand-new conversation's initial draft while the host initializes. */
export function PendingInitialDraftUserMessage({
  message,
  attachments,
  footer,
}: {
  message: ConversationMessage;
  attachments: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly type: "image" | "file";
    readonly mimeType?: string;
    readonly sizeBytes?: number;
    readonly previewUrl?: string;
    readonly videoPreviewUrl?: string;
    readonly file?: File;
  }>;
  footer?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const driveViewer = useService(IDriveItemViewer);
  const isPendingVideo = (item: (typeof attachments)[number]) =>
    item.type === "file" &&
    isPreviewableVideoAttachment(item.name, item.mimeType) &&
    Boolean(item.videoPreviewUrl);
  const imageItems = attachments.filter((item) => item.type === "image" && item.previewUrl);
  const videoItems = attachments.filter(isPendingVideo);
  const fileItems = attachments.filter(
    (item) => !(item.type === "image" && item.previewUrl) && !isPendingVideo(item),
  );
  const text = message.input?.text?.trim() ?? "";

  const createInitialFileHandlers = (item: (typeof attachments)[number]) => {
    const canPreview = Boolean(item.file || item.videoPreviewUrl);
    const onWarm = canPreview
      ? () => preloadLocalAttachmentPreview(item.name, item.mimeType)
      : undefined;
    const onPreview = canPreview
      ? () => {
          openLocalAttachmentPreview(driveViewer, {
            id: item.id,
            name: item.name,
            url: item.videoPreviewUrl,
            file: item.file,
            mimeType: item.mimeType,
            sizeBytes: item.sizeBytes,
          });
        }
      : undefined;
    const renderCard = () => (
      <UserFileAttachmentCard
        key={item.id}
        name={item.name}
        mimeType={item.mimeType}
        status="uploading"
        onWarm={onWarm}
        onPreview={onPreview}
      />
    );
    return { onWarm, onPreview, renderCard };
  };

  return (
    <>
      <div className="thread-user-message chat-input-bubble">
        <div className="dokod-historical-input">
          {imageItems.length > 0 ? (
            <div className="dokod-input-attachments" data-agent-annotation-exclude="true">
              {imageItems.map((item) => (
                <PendingAttachmentImage
                  key={item.id}
                  src={item.previewUrl!}
                  alt={item.name}
                  aria-label={t("agent.historicalInput.previewAria", { name: item.name })}
                  onPointerEnter={(event) => {
                    if (event.pointerType === "mouse") {
                      preloadDriveItemViewerDialog({ includeDocumentViewer: false });
                    }
                  }}
                  onFocus={() => preloadDriveItemViewerDialog({ includeDocumentViewer: false })}
                  onClick={() => {
                    openLocalAttachmentPreview(driveViewer, {
                      id: item.id,
                      name: item.name,
                      url: item.previewUrl,
                      file: item.file,
                      mimeType: item.mimeType || "image/*",
                      sizeBytes: item.sizeBytes,
                    });
                  }}
                />
              ))}
            </div>
          ) : null}
          {videoItems.length > 0 ? (
            <div className="dokod-input-videos" data-agent-annotation-exclude="true">
              {videoItems.map((item) => {
                const { onWarm, onPreview, renderCard } = createInitialFileHandlers(item);
                return (
                  <PendingAttachmentVideo
                    key={item.id}
                    src={item.videoPreviewUrl}
                    name={item.name}
                    onWarm={onWarm}
                    onOpen={onPreview}
                    renderFallback={renderCard}
                  />
                );
              })}
            </div>
          ) : null}
          {fileItems.length > 0 ? (
            <div className="dokod-input-files" data-agent-annotation-exclude="true">
              {fileItems.map((item) => createInitialFileHandlers(item).renderCard())}
            </div>
          ) : null}
          {text ? (
            <div className="dokod-input-text">
              <AgentMessageMarkdown content={text} plainFormatting documentCacheKey={message.id} />
            </div>
          ) : null}
        </div>
      </div>
      {footer}
    </>
  );
}

function GuidanceWaitingStatus({ label }: { readonly label: string }) {
  return (
    <div
      className="dokod-user-guidance-status"
      role="status"
      data-agent-annotation-exclude="true"
    >
      <RecentLinedIcon size={12} aria-hidden />
      <span>{label}</span>
    </div>
  );
}
