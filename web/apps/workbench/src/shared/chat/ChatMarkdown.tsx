import {
  memo,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { TextMessagePartProvider, useMessagePartText } from "@assistant-ui/react";
import { MarkdownTextPrimitive } from "@assistant-ui/react-markdown";
import { MarkdownParagraphBody, markdownInlineEdgeAttributes } from "./markdownParagraph";
import remarkGfm from "remark-gfm";
import {
  getSkillChipCatalogVersion,
  subscribeSkillChipCatalog,
} from "./skillChipCatalog";
import { MarkdownPullRequestContext } from "./MarkdownPullRequestContext";
import { preloadableLazy } from "../preloadableLazy";
import { FallbackErrorBoundary } from "../SurfaceErrorBoundary";
import { sanitizeSettledMarkdownTail } from "./textPreview";
import {
  remarkCjkStrong,
  remarkLiteralAutolinkBoundary,
  remarkPlainTextFormatting,
  remarkSkillMentions,
  remarkUnresolvedWebCitations,
} from "./markdownPlugins";
import {
  createStreamingTextReveal,
  stabilizeStreamingMarkdownTail,
  useSmoothedStreamingContent,
  type StreamingTextRevealController,
} from "./markdownStreaming";
import {
  splitSafeMarkdownBlocksIncremental,
  type StreamingMarkdownBlockCache,
} from "./markdownBlockSplit";
import {
  extractRenderableInlineChoices,
  type InlineChoiceItem,
} from "./inlineChoices";
import {
  CodeBlock,
  MarkdownInlineCode,
  MarkdownTable,
} from "./markdown/ChatMarkdownCodeAndDiagrams";
import {
  ChatImageGallery,
  ChatInlineChoices,
  ChatPendingChoiceBadge,
} from "./markdown/ChatMarkdownGalleryAndChoices";
import {
  AgentMarkdownInlineHtmlReplyContext,
  MarkdownBlockScopeContext,
  MarkdownContainerRefContext,
  MarkdownContext,
  MarkdownInsideListItemContext,
  MarkdownPartCommitContext,
  MarkdownStandaloneLinkContext,
  MarkdownStreamingContext,
  StreamingSyncContext,
  type ChatReplyCollapseControl,
  type InlineHtmlReplyHandlers,
  type InlineHtmlSend,
} from "./markdown/context";
import { buildMarkdownRenderSegments } from "./markdown/gallerySegments";
import { CollapsibleMarkdownBody } from "./markdown/ChatMarkdownCollapsible";
import {
  MarkdownImage,
  MarkdownLink,
  galleryImageLinks,
  transformMarkdownUrl,
  useMarkdownParagraphLinkLayout,
} from "./markdown/ChatMarkdownLink";

export { InlineHtmlMention } from "./markdown/ChatMarkdownArtifactCards";
export { useArtifactMediaLoader } from "./markdown/artifactMediaLoader";
export { ChatMarkdownMediaPlayer, preloadWorkspaceMediaPlayer } from "./markdown/ChatMarkdownMediaPlayer";
export {
  AgentMarkdownArtifactCardContext,
  AgentMarkdownArtifactContext,
  AgentMarkdownArtifactFooterContext,
  AgentMarkdownMediaPreviewContext,
  AgentMarkdownPendingArtifactCardContext,
  AgentMarkdownStaticPreviewContext,
  AgentMarkdownWorkspaceFileContext,
  ChatCollapsibleMotionContext,
  StreamingSyncContext,
  isHtmlArtifact,
  usePreviewMediaRef,
  type ChatCollapsibleMotionBridge,
  type ChatReplyCollapseControl,
  type InlineHtmlSend,
  type MarkdownRunOutputFile,
  type MarkdownRunOutputResolution,
  type MarkdownRunOutputs,
  type MarkdownWorkspaceFileContext,
} from "./markdown/context";

// Mounts only for a reply whose choices quote it, so it is loaded before a pointer reaches one.
const choiceHighlightOverlay = preloadableLazy(async () => ({
  default: (await import("./markdown/ChatChoiceHighlightOverlay")).ChatChoiceHighlightOverlay,
}));

function MarkdownParagraph({
  node,
  children,
  ...props
}: ComponentProps<"p"> & { node?: unknown }) {
  const { standalone, hasInlineVisualMedia } = useMarkdownParagraphLinkLayout(node);
  return (
    <MarkdownStandaloneLinkContext.Provider value={standalone}>
      <MarkdownParagraphBody node={node} hasMedia={hasInlineVisualMedia} {...props}>
        {children}
      </MarkdownParagraphBody>
    </MarkdownStandaloneLinkContext.Provider>
  );
}

function MarkdownListItem({
  node,
  children,
  ...props
}: ComponentProps<"li"> & { node?: unknown }) {
  return (
    <MarkdownInsideListItemContext.Provider value={true}>
      <li {...markdownInlineEdgeAttributes(node)} {...props}>{children}</li>
    </MarkdownInsideListItemContext.Provider>
  );
}

const components = {
  p: MarkdownParagraph,
  li: MarkdownListItem,
  a: MarkdownLink,
  code: MarkdownInlineCode,
  img: ({ src, alt }: ComponentProps<"img">) => (
    <MarkdownImage src={typeof src === "string" ? src : undefined} alt={alt} />
  ),
  table: MarkdownTable,
  SyntaxHighlighter: CodeBlock,
};

const settledPlugins = [
  remarkGfm,
  remarkCjkStrong,
  remarkLiteralAutolinkBoundary,
  remarkSkillMentions,
  [remarkUnresolvedWebCitations, { streaming: false }] as const,
];
const streamingPlugins = [
  remarkGfm,
  remarkCjkStrong,
  remarkLiteralAutolinkBoundary,
  remarkSkillMentions,
  [remarkUnresolvedWebCitations, { streaming: true }] as const,
];

function useMarkdownRemarkPlugins(text: string, streaming: boolean) {
  const { plainFormatting } = useContext(MarkdownContext);
  const catalogVersion = useSyncExternalStore(
    subscribeSkillChipCatalog,
    getSkillChipCatalogVersion,
    getSkillChipCatalogVersion,
  );
  const effectiveVersion =
    text.includes("/") || text.includes("$") ? catalogVersion : 0;
  return useMemo(
    () => {
      const plugins = effectiveVersion === 0
        ? streaming
          ? streamingPlugins
          : settledPlugins
        : [
            remarkGfm,
            remarkCjkStrong,
            remarkLiteralAutolinkBoundary,
            [remarkSkillMentions, { catalogVersion: effectiveVersion }] as const,
            [remarkUnresolvedWebCitations, { streaming }] as const,
          ];
      return (
        plainFormatting ? [...plugins, remarkPlainTextFormatting] : plugins
      ) as ComponentProps<typeof MarkdownTextPrimitive>["remarkPlugins"];
    },
    [effectiveVersion, plainFormatting, streaming],
  );
}

function MarkdownPartCommitNotifier() {
  const part = useMessagePartText();
  const onPartCommit = useContext(MarkdownPartCommitContext);
  useLayoutEffect(() => {
    onPartCommit?.();
  }, [onPartCommit, part.text, part.status.type]);
  return null;
}

function MarkdownContainer(props: ComponentProps<"div">) {
  const setRef = useContext(MarkdownContainerRefContext);
  return <div {...props} ref={setRef} />;
}

const MemoizedMarkdownBlock = memo(function MemoizedMarkdownBlock({
  text,
  streaming,
  blockScope,
  syncKey,
}: {
  text: string;
  streaming: boolean;
  blockScope: string;
  syncKey?: number;
}) {
  const remarkPlugins = useMarkdownRemarkPlugins(text, streaming);
  return (
    <MarkdownBlockScopeContext.Provider value={blockScope}>
      <MarkdownStreamingContext.Provider value={streaming}>
        <TextMessagePartProvider key={syncKey} text={text} isRunning={streaming}>
          <MarkdownTextPrimitive
            defer={!streaming}
            smooth={false}
            components={components}
            remarkPlugins={remarkPlugins}
            urlTransform={transformMarkdownUrl}
            className="chat-markdown-block"
            data-stream-block-sig={!streaming ? `${text.length}` : undefined}
          />
          <MarkdownPartCommitNotifier />
        </TextMessagePartProvider>
      </MarkdownStreamingContext.Provider>
    </MarkdownBlockScopeContext.Provider>
  );
});

const MemoizedInlineMarkdown = memo(function MemoizedInlineMarkdown({
  text,
  streaming,
  className,
  syncKey,
}: {
  text: string;
  streaming: boolean;
  className: string;
  syncKey?: number;
}) {
  const remarkPlugins = useMarkdownRemarkPlugins(text, streaming);
  return (
    <MarkdownStreamingContext.Provider value={streaming}>
      <TextMessagePartProvider key={syncKey} text={text} isRunning={streaming}>
        <MarkdownTextPrimitive
          defer={!streaming}
          smooth={false}
          containerComponent={MarkdownContainer}
          components={components}
          remarkPlugins={remarkPlugins}
          urlTransform={transformMarkdownUrl}
          data-scope-agent-markdown="true"
          className={className}
        />
        <MarkdownPartCommitNotifier />
      </TextMessagePartProvider>
    </MarkdownStreamingContext.Provider>
  );
});

const MemoizedMarkdownBlocks = memo(function MemoizedMarkdownBlocks({
  text,
  streaming,
  scopePrefix = "",
  syncKey,
}: {
  text: string;
  streaming: boolean;
  scopePrefix?: string;
  syncKey?: number;
}) {
  const blockCacheRef = useRef<StreamingMarkdownBlockCache | null>(null);
  const stabilized = useMemo(
    () =>
      streaming
        ? stabilizeStreamingMarkdownTail(text, { streaming: true }).content
        : sanitizeSettledMarkdownTail(text),
    [streaming, text],
  );
  const segments = useMemo(() => {
    const scan = splitSafeMarkdownBlocksIncremental(
      stabilized,
      streaming ? blockCacheRef.current : null,
      { streaming },
    );
    blockCacheRef.current = streaming ? scan.nextCache : null;
    return buildMarkdownRenderSegments(stabilized, galleryImageLinks, scan);
  }, [stabilized, streaming]);
  return (
    <>
      {segments.map((segment, index) => {
        const blockScope = scopePrefix ? `${scopePrefix}:b${index}` : `b${index}`;
        if (segment.kind === "gallery") {
          return (
            <ChatImageGallery
              key={index}
              images={segment.images}
              blockScope={blockScope}
              ImageComponent={MarkdownImage}
            />
          );
        }
        return (
          <MemoizedMarkdownBlock
            key={index}
            text={segment.text}
            streaming={streaming && index === segments.length - 1}
            blockScope={blockScope}
            syncKey={syncKey}
          />
        );
      })}
    </>
  );
});

const REVEAL_FLUSH_DELAY_MS = 300;
const EMPTY_INLINE_CHOICES: readonly string[] = [];
const EMPTY_INLINE_CHOICE_ITEMS: readonly InlineChoiceItem[] = [];

type ChatTextPartCommonProps = {
  onLinkClick?: (href: string) => void;
  inline?: boolean;
  /** Show headings, bold, and italics as body text. */
  plainFormatting?: boolean;
  className?: string;
  extractChoices?: boolean;
  staticChoices?: readonly string[];
  onSelectChoice?: (choice: string, page?: InlineHtmlSend) => boolean | void;
  onEditChoice?: (choice: string) => boolean | void;
  choicesDisabled?: boolean;
  choicesDismissed?: boolean;
  choicesAnimateEnter?: boolean;
  pendingConfirmation?: boolean;
  pendingConfirmationLabel?: string;
  header?: ReactNode;
  footer?: ReactNode;
  collapseControl?: ChatReplyCollapseControl;
  animateOnMount?: boolean;
  streamKey?: string;
};

function ChatTextPartBody({
  text,
  sourceStreaming,
  onLinkClick,
  inline,
  plainFormatting,
  className,
  extractChoices,
  staticChoices,
  onSelectChoice,
  onEditChoice,
  choicesDisabled,
  choicesDismissed,
  choicesAnimateEnter = true,
  pendingConfirmation,
  pendingConfirmationLabel,
  header,
  footer,
  collapseControl,
  animateOnMount = false,
  streamKey,
}: ChatTextPartCommonProps & {
  text: string;
  sourceStreaming: boolean;
}) {
  const streamingSync = useContext(StreamingSyncContext);
  const {
    content: coalesced,
    streaming,
    resumed,
    revealOnMount,
    silentHandover,
  } = useSmoothedStreamingContent(
    text,
    sourceStreaming,
    animateOnMount,
    streamKey,
    streamingSync,
  );
  const { body, choices, choiceItems } = useMemo(() => {
    if (staticChoices && staticChoices.length > 0) {
      return {
        body: coalesced,
        choices: staticChoices,
        choiceItems: EMPTY_INLINE_CHOICE_ITEMS,
      };
    }
    const mayHaveChoiceFence =
      Boolean(extractChoices) &&
      (coalesced.includes("```") || coalesced.includes("~~~"));
    if (!mayHaveChoiceFence) {
      return {
        body: coalesced,
        choices: EMPTY_INLINE_CHOICES,
        choiceItems: EMPTY_INLINE_CHOICE_ITEMS,
      };
    }
    const extracted = extractRenderableInlineChoices(coalesced, streaming);
    return extracted.choices.length === 0
      ? {
          body: extracted.body,
          choices: EMPTY_INLINE_CHOICES,
          choiceItems: EMPTY_INLINE_CHOICE_ITEMS,
        }
      : extracted;
  }, [coalesced, extractChoices, staticChoices, streaming]);

  const [hoveredChoiceQuote, setHoveredChoiceQuote] = useState<string | null>(
    null,
  );
  // Two choices may quote the same sentence, so the quote alone does not tell them apart.
  const [hoveredChoiceLabel, setHoveredChoiceLabel] = useState<string | null>(null);
  const hoveredChoiceAnchorRef = useRef<HTMLElement | null>(null);
  const [highlightResetKey, setHighlightResetKey] = useState(0);
  const handleHoverChoice = useCallback(
    (item: InlineChoiceItem | null, anchorEl?: HTMLElement | null) => {
      const next = item?.quote?.trim() || null;
      hoveredChoiceAnchorRef.current = next ? (anchorEl ?? null) : null;
      setHoveredChoiceQuote((prev) => (prev === next ? prev : next));
      setHoveredChoiceLabel(next ? (item?.label ?? null) : null);
    },
    [],
  );
  const handleSelectChoice = useCallback(
    (choice: string) => {
      hoveredChoiceAnchorRef.current = null;
      setHoveredChoiceQuote(null);
      setHoveredChoiceLabel(null);
      setHighlightResetKey((seq) => seq + 1);
      onSelectChoice?.(choice);
    },
    [onSelectChoice],
  );
  const handleEditChoice = useCallback(
    (choice: string) => {
      hoveredChoiceAnchorRef.current = null;
      setHoveredChoiceQuote(null);
      setHoveredChoiceLabel(null);
      setHighlightResetKey((seq) => seq + 1);
      onEditChoice?.(choice);
    },
    [onEditChoice],
  );
  const canSendInlineHtmlReply = Boolean(onSelectChoice && !choicesDisabled);
  const canPrefillInlineHtmlReply = Boolean(onEditChoice && !choicesDisabled);
  const inlineHtmlReplyHandlers = useMemo<InlineHtmlReplyHandlers | null>(() => {
    if (!canSendInlineHtmlReply && !canPrefillInlineHtmlReply) return null;
    return {
      ...(canSendInlineHtmlReply
        ? { send: (text, page) => onSelectChoice?.(text, page) !== false }
        : {}),
      ...(canPrefillInlineHtmlReply ? { prefill: (text) => onEditChoice?.(text) !== false } : {}),
    };
  }, [canPrefillInlineHtmlReply, canSendInlineHtmlReply, onEditChoice, onSelectChoice]);

  const hasQuoteLinkedChoices =
    !inline &&
    !streaming &&
    !choicesDismissed &&
    choiceItems.some((item) => Boolean(item.quote));
  useEffect(() => {
    if (hasQuoteLinkedChoices) return;
    hoveredChoiceAnchorRef.current = null;
    setHoveredChoiceQuote(null);
    setHoveredChoiceLabel(null);
  }, [hasQuoteLinkedChoices]);

  const inlineStabilized = useMemo(() => {
    if (!inline) return "";
    return streaming
      ? stabilizeStreamingMarkdownTail(body, { streaming: true }).content
      : body;
  }, [body, inline, streaming]);

  const committedBodyRef = useRef(body);
  const committedStreamingRef = useRef(streaming);
  const committedBlockSyncGenRef = useRef(0);
  // TextMessagePartProvider commits prop updates inside its layout effect
  // (one render behind), and MarkdownTextPrimitive uses useDeferredValue when
  // settled. Remounting the inner part provider ONLY for messages whose body or
  // streaming status actually changed on a silent reconnect handover ensures
  // Commit-1 DOM height and reveal snapshots match the caught-up text without
  // touching unchanged settled messages.
  const needsImmediateBlockSync =
    silentHandover &&
    (body !== committedBodyRef.current ||
      streaming !== committedStreamingRef.current);
  const blockSyncKey = needsImmediateBlockSync
    ? committedBlockSyncGenRef.current + 1
    : committedBlockSyncGenRef.current;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const markdownRootRef = useRef<HTMLDivElement | null>(null);
  const hasCollapseControlRef = useRef(Boolean(collapseControl));
  hasCollapseControlRef.current = Boolean(collapseControl);
  const setContainerRef = useCallback((node: HTMLDivElement | null) => {
    containerRef.current = node;
  }, []);
  const setMarkdownRootRef = useCallback((node: HTMLDivElement | null) => {
    markdownRootRef.current = node;
    if (!hasCollapseControlRef.current) {
      containerRef.current = node;
    }
  }, []);
  const revealRef = useRef<StreamingTextRevealController | null>(null);
  const revealFlushTimerRef = useRef<number | null>(null);
  const wasStreamingRef = useRef(false);
  const silentHandoverRef = useRef(silentHandover);
  silentHandoverRef.current = silentHandover;
  const handlePartDomCommitted = useCallback(() => {
    if (silentHandoverRef.current) return;
    const markdownRoot = containerRef.current;
    if (!markdownRoot || !revealRef.current) return;
    revealRef.current.commit(markdownRoot);
  }, []);

  const revealedOnMountRef = useRef(false);

  useLayoutEffect(() => {
    committedBodyRef.current = body;
    committedStreamingRef.current = streaming;
    committedBlockSyncGenRef.current = blockSyncKey;
    const markdownRoot = containerRef.current;
    if (!markdownRoot) return;
    if (silentHandover) {
      if (revealFlushTimerRef.current !== null) {
        window.clearTimeout(revealFlushTimerRef.current);
        revealFlushTimerRef.current = null;
      }
      revealRef.current?.flush();
      revealRef.current = null;
      revealedOnMountRef.current = true;
      if (streaming) {
        wasStreamingRef.current = true;
        revealRef.current = createStreamingTextReveal({
          skipInitialSnapshot: true,
        });
        revealRef.current.commit(markdownRoot);
      } else {
        wasStreamingRef.current = false;
      }
      return;
    }
    if (streaming) {
      if (revealFlushTimerRef.current !== null) {
        window.clearTimeout(revealFlushTimerRef.current);
        revealFlushTimerRef.current = null;
      }
      wasStreamingRef.current = true;
      (revealRef.current ??= createStreamingTextReveal({
        skipInitialSnapshot: resumed || !animateOnMount,
      })).commit(markdownRoot);
      return;
    }
    function scheduleRevealFlush() {
      if (revealFlushTimerRef.current !== null) {
        window.clearTimeout(revealFlushTimerRef.current);
      }
      revealFlushTimerRef.current = window.setTimeout(() => {
        revealFlushTimerRef.current = null;
        revealRef.current?.flush();
        revealRef.current = null;
      }, REVEAL_FLUSH_DELAY_MS);
    }
    if (revealOnMount && !revealedOnMountRef.current) {
      revealedOnMountRef.current = true;
      (revealRef.current ??= createStreamingTextReveal({
        skipInitialSnapshot: false,
      })).commit(markdownRoot);
      scheduleRevealFlush();
      return;
    }
    if (wasStreamingRef.current) {
      wasStreamingRef.current = false;
      revealRef.current?.commit(markdownRoot);
      scheduleRevealFlush();
    }
  }, [animateOnMount, blockSyncKey, body, streaming, resumed, revealOnMount, silentHandover]);

  useLayoutEffect(
    () => () => {
      if (revealFlushTimerRef.current !== null) {
        window.clearTimeout(revealFlushTimerRef.current);
        revealFlushTimerRef.current = null;
      }
      revealRef.current?.flush();
      revealRef.current = null;
      wasStreamingRef.current = false;
    },
    [],
  );

  const onLinkClickRef = useRef(onLinkClick);
  onLinkClickRef.current = onLinkClick;
  const hasOnLinkClick = Boolean(onLinkClick);
  const pullRequestBridge = useContext(MarkdownPullRequestContext);
  const stableOnLinkClick = useCallback((href: string) => {
    onLinkClickRef.current?.(href);
  }, []);
  const markdownContext = useMemo(
    () => ({ onLinkClick: hasOnLinkClick ? stableOnLinkClick : undefined, pullRequestBridge, collapsible: !inline, plainFormatting }),
    [hasOnLinkClick, inline, plainFormatting, pullRequestBridge, stableOnLinkClick],
  );
  const settledFooter = !streaming ? footer : null;
  const collapseContentSignature = String(body.length);

  const rootClassName = ["chat-markdown", inline && "chat-inline", className]
    .filter(Boolean)
    .join(" ");

  const renderedBlocks = inline ? null : (
    <MemoizedMarkdownBlocks
      text={body}
      streaming={streaming}
      scopePrefix="s0"
      syncKey={blockSyncKey}
    />
  );

  const inlineChoicesNode =
    !streaming &&
    choices.length > 0 &&
    (Boolean(onSelectChoice) || Boolean(onEditChoice) || Boolean(staticChoices?.length)) ? (
      <ChatInlineChoices
        key={choices.join("\0")}
        choices={choices}
        choiceItems={choiceItems.length > 0 ? choiceItems : undefined}
        disabled={choicesDisabled || (!onSelectChoice && !onEditChoice)}
        dismissed={choicesDismissed}
        animateEnter={choicesAnimateEnter}
        onSelectChoice={onSelectChoice ? handleSelectChoice : undefined}
        onEditChoice={onEditChoice ? handleEditChoice : undefined}
        onHoverChoice={hasQuoteLinkedChoices ? handleHoverChoice : undefined}
      />
    ) : null;

  const pendingChoiceBadgeNode =
    !inline && pendingConfirmationLabel ? (
      <ChatPendingChoiceBadge
        active={Boolean(!streaming && pendingConfirmation)}
        label={pendingConfirmationLabel}
      />
    ) : null;

  const contentNode = collapseControl ? (
    <CollapsibleMarkdownBody
      control={collapseControl}
      contentSignature={collapseContentSignature}
      streaming={streaming}
      contentContainerRef={setContainerRef}
    >
      {renderedBlocks}
    </CollapsibleMarkdownBody>
  ) : (
    renderedBlocks
  );
  const hasEdgeChrome = Boolean(header || settledFooter);

  return (
    <AgentMarkdownInlineHtmlReplyContext.Provider value={inlineHtmlReplyHandlers}>
    <MarkdownContext.Provider value={markdownContext}>
      <MarkdownPartCommitContext.Provider value={handlePartDomCommitted}>
      <MarkdownContainerRefContext.Provider value={setContainerRef}>
        {!inline ? (
          <div
            ref={setMarkdownRootRef}
            data-scope-agent-markdown="true"
            className={rootClassName}
          >
            {pendingChoiceBadgeNode}
            {header}
            {hasEdgeChrome ? (
              <div className="chat-markdown-body">
                {contentNode}
              </div>
            ) : (
              contentNode
            )}
            {settledFooter}
            {hasQuoteLinkedChoices ? (
              <FallbackErrorBoundary fallback={null}>
                <Suspense fallback={null}>
                  <choiceHighlightOverlay.Component
                    hostRef={markdownRootRef}
                    anchorRef={hoveredChoiceAnchorRef}
                    activeQuote={hoveredChoiceQuote}
                    activeChoice={hoveredChoiceLabel}
                    syncKey={blockSyncKey}
                    resetKey={highlightResetKey}
                  />
                </Suspense>
              </FallbackErrorBoundary>
            ) : null}
          </div>
        ) : (
          <MemoizedInlineMarkdown
            text={inlineStabilized}
            streaming={streaming}
            className={rootClassName}
            syncKey={blockSyncKey}
          />
        )}
        {inlineChoicesNode}
      </MarkdownContainerRefContext.Provider>
      </MarkdownPartCommitContext.Provider>
    </MarkdownContext.Provider>
    </AgentMarkdownInlineHtmlReplyContext.Provider>
  );
}

export const AgentMessageMarkdown = memo(function AgentMessageMarkdown({
  content,
  documentCacheKey: _documentCacheKey,
  streaming,
  ...props
}: ChatTextPartCommonProps & {
  content: string;
  documentCacheKey?: string;
  streaming?: boolean;
}) {
  return <ChatTextPartBody {...props} text={content} sourceStreaming={Boolean(streaming)} />;
});
