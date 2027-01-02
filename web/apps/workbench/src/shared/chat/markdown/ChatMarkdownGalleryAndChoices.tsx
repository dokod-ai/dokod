import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
} from "react";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { useDokodI18n } from "../../../i18n";
import { parseDokodArtifactMention } from "../../../modules/agent/domain/runDeliverables";
import { ChatInlineChoiceButton } from "../ChatInlineChoiceButton";
import { ChoicesVisibilityContext } from "../choicesVisibility";
import { ChatMessageScopeContext } from "../expansionState";
import { peekImageMetrics } from "../imagePreloadCache";
import type { InlineChoiceItem } from "../inlineChoices";
import { isLongImage } from "../longImage";
import { useRestingPointer } from "../../restingPointer";
import {
  createChoiceHoverIntentController,
  createChoicePointerTrail,
  distanceToCard,
  type ChoiceHoverIntentController,
} from "./choiceHoverIntent";
import { parseUnresolvedWorkspaceFileLink } from "../markdownPlugins";
import { usePreviewImage } from "../previewImages";
import type { ChatGalleryLayout } from "./mediaLayout";
import {
  AgentMarkdownArtifactContext,
  AgentMarkdownMediaPreviewContext,
  AgentMarkdownWorkspaceFileContext,
  MarkdownBlockScopeContext,
  artifactLoaderKey,
  dimensions,
  directImagePath,
  usePreviewMediaRef,
  useRunOutputState,
  type Media,
} from "./context";
import { useDeliveredFile } from "./deliveredFile";
import type { StandaloneMarkdownImageItem } from "./gallerySegments";

const INLINE_CHOICE_EXIT_MS = 300;

const PENDING_CHOICE_BADGE_EXIT_MS = 220;

/** The quote card that belongs to one of these choices, while it is open. */
function openQuoteCardOf(group: HTMLElement | null): HTMLElement | null {
  const cardId = group
    ?.querySelector(":scope > [data-quote-card-open]")
    ?.getAttribute("data-quote-card-open");
  return cardId ? document.getElementById(cardId) : null;
}

export const ChatPendingChoiceBadge = memo(function ChatPendingChoiceBadge({
  active,
  label,
}: {
  active: boolean;
  label?: string;
}) {
  const [phase, setPhase] = useState<"idle" | "exiting" | "gone">(() =>
    active ? "idle" : "gone",
  );
  const [cachedLabel, setCachedLabel] = useState(label ?? "");
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (active && label) {
      setCachedLabel(label);
    }
  }, [active, label]);

  useEffect(() => {
    if (active) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (phase !== "idle") setPhase("idle");
      return;
    }
    if (phase === "idle") {
      if (prefersReducedMotion()) {
        setPhase("gone");
        return;
      }
      setPhase("exiting");
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setPhase("gone");
      }, PENDING_CHOICE_BADGE_EXIT_MS);
    }
  }, [active, phase]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    [],
  );

  const displayLabel = label || cachedLabel;
  if (phase === "gone" || !displayLabel) return null;

  const isExiting = phase === "exiting";

  return (
    <div
      className="chat-pending-choice-badge-wrap"
      data-agent-annotation-exclude="true"
      data-search-match-exclude="true"
      data-exiting={isExiting ? "true" : undefined}
      aria-hidden={isExiting || undefined}
    >
      <span className="chat-pending-choice-badge" role="status">
        <span className="chat-pending-choice-badge__dot" aria-hidden="true" />
        <span className="chat-pending-choice-badge__label">{displayLabel}</span>
      </span>
    </div>
  );
});

export const ChatInlineChoices = memo(function ChatInlineChoices({
  choices,
  choiceItems,
  disabled,
  dismissed,
  animateEnter = true,
  waitForPointerMove = false,
  onSelectChoice,
  onEditChoice,
  onHoverChoice,
}: {
  choices: readonly string[];
  choiceItems?: readonly InlineChoiceItem[];
  disabled?: boolean;
  dismissed?: boolean;
  animateEnter?: boolean;
  /** For choices a click brings up: they answer hovering only once the pointer has moved. */
  waitForPointerMove?: boolean;
  onSelectChoice?: (choice: string) => void;
  onEditChoice?: (choice: string) => void;
  onHoverChoice?: (
    choice: InlineChoiceItem | null,
    anchorEl?: HTMLElement | null,
  ) => void;
}) {
  const { t } = useDokodI18n();
  const [phase, setPhase] = useState<"idle" | "exiting" | "gone">(() =>
    dismissed ? "gone" : "idle",
  );
  const [pickedChoice, setPickedChoice] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const onHoverChoiceRef = useRef(onHoverChoice);
  onHoverChoiceRef.current = onHoverChoice;
  const hoverControllerRef = useRef<ChoiceHoverIntentController<
    InlineChoiceItem,
    HTMLElement
  > | null>(null);
  if (hoverControllerRef.current === null) {
    hoverControllerRef.current = createChoiceHoverIntentController<
      InlineChoiceItem,
      HTMLElement
    >({
      getKey: (item) => `${item.label}\0${item.quote ?? ""}`,
      onActiveChange: (item, anchorEl) => {
        onHoverChoiceRef.current?.(item, anchorEl);
      },
    });
  }
  const hoverController = hoverControllerRef.current;
  const [pointerTrail] = useState(createChoicePointerTrail);
  const pointer = useRestingPointer(waitForPointerMove);

  const startExit = useCallback(
    (chosen: string | null) => {
      hoverController.clearImmediately({ resetWarm: true });
      setPickedChoice(chosen);
      if (prefersReducedMotion()) {
        setPhase("gone");
        return;
      }
      setPhase("exiting");
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setPhase("gone");
      }, INLINE_CHOICE_EXIT_MS);
    },
    [hoverController],
  );

  useEffect(() => {
    if (disabled || phase !== "idle") {
      hoverController.clearImmediately({ resetWarm: true });
    }
  }, [disabled, hoverController, phase]);

  const prevDismissedRef = useRef(dismissed);
  useEffect(() => {
    const wasDismissed = prevDismissedRef.current;
    prevDismissedRef.current = dismissed;
    if (dismissed && phase === "idle") {
      startExit(null);
    } else if (!dismissed && (phase === "gone" || (wasDismissed && phase === "exiting"))) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setPickedChoice(null);
      setPhase("idle");
    }
  }, [dismissed, phase, startExit]);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      hoverController.dispose();
    },
    [hoverController],
  );

  const messageId = useContext(ChatMessageScopeContext);
  const observeChoices = useContext(ChoicesVisibilityContext);
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (phase === "gone" || !messageId || !rootRef.current) return;
    return observeChoices?.(messageId, rootRef.current);
  }, [messageId, observeChoices, phase]);

  if (phase === "gone") return null;

  const isExiting = phase === "exiting";
  const isInteractive = Boolean(onSelectChoice || onEditChoice);
  const editTitle = t("common.chat.markdown.choiceEditTooltip");
  const items: readonly InlineChoiceItem[] =
    choiceItems && choiceItems.length === choices.length
      ? choiceItems
      : choices.map((label) => ({ label }));

  return (
    <div
      ref={rootRef}
      className="chat-inline-choices-wrap"
      data-agent-annotation-exclude="true"
      data-exiting={isExiting ? "true" : undefined}
      data-no-enter-animation={animateEnter ? undefined : "true"}
      aria-hidden={isExiting || undefined}
    >
      <div
        className="chat-inline-choices"
        role="group"
        onPointerMove={
          onHoverChoice
            ? (event) => {
                if (event.pointerType === "touch") return;
                const point = { x: event.clientX, y: event.clientY, at: event.timeStamp };
                const card = openQuoteCardOf(event.currentTarget);
                if (card) {
                  hoverController.pointerMove(distanceToCard(point, card.getBoundingClientRect()));
                }
                pointerTrail.add(point);
              }
            : undefined
        }
        onPointerLeave={onHoverChoice ? pointerTrail.clear : undefined}
      >
        {items.map((item, index) => {
          const choice = item.label;
          const canHighlight =
            Boolean(item.quote) && Boolean(onHoverChoice) && !disabled && !isExiting;
          return (
            <ChatInlineChoiceButton
              key={choice}
              index={index}
              label={choice}
              picked={isExiting && pickedChoice === choice}
              dismissed={isExiting && pickedChoice !== choice}
              highlightLinked={canHighlight}
              disabled={disabled || !isInteractive}
              editAriaLabel={
                onEditChoice
                  ? t("common.chat.markdown.choiceEditAria", { label: choice })
                  : undefined
              }
              editTitle={onEditChoice ? editTitle : undefined}
              sendAriaLabel={
                onEditChoice
                  ? t("common.chat.markdown.choiceSendAria", { label: choice })
                  : undefined
              }
              onPointerOver={
                canHighlight
                  ? (event) => {
                      if (event.pointerType === "touch" || !pointer.entered()) return;
                      const card = openQuoteCardOf(event.currentTarget.parentElement);
                      if (!card) {
                        hoverController.pointerEnter(item, event.currentTarget);
                        return;
                      }
                      const point = { x: event.clientX, y: event.clientY, at: event.timeStamp };
                      const cardBox = card.getBoundingClientRect();
                      hoverController.pointerEnter(item, event.currentTarget, {
                        distance: distanceToCard(point, cardBox),
                        leaving:
                          (event.relatedTarget instanceof Node && card.contains(event.relatedTarget)) ||
                          pointerTrail.isLeaving(point, cardBox),
                      });
                    }
                  : onHoverChoice
                    ? (event) => {
                        if (event.pointerType !== "touch") {
                          hoverController.clearImmediately();
                        }
                      }
                    : undefined
              }
              onPointerMove={
                canHighlight
                  ? (event) => {
                      if (event.pointerType !== "touch" && pointer.movedAfterEnter()) {
                        hoverController.pointerEnter(item, event.currentTarget);
                      }
                    }
                  : undefined
              }
              onPointerLeave={
                canHighlight
                  ? (event) => {
                      if (event.pointerType !== "touch") {
                        hoverController.pointerLeave();
                      }
                    }
                  : undefined
              }
              onPointerDown={
                canHighlight
                  ? (event) => {
                      if (event.pointerType !== "touch" && event.button === 0) {
                        hoverController.pointerDown(item);
                      }
                    }
                  : undefined
              }
              onFocus={
                canHighlight
                  ? (event) => hoverController.focus(item, event.currentTarget)
                  : onHoverChoice
                    ? () => hoverController.clearImmediately()
                    : undefined
              }
              onBlur={
                canHighlight
                  ? (event) => {
                      if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
                        return;
                      }
                      hoverController.blur();
                    }
                  : undefined
              }
              onEditClick={
                onEditChoice
                  ? () => {
                      if (disabled || !onEditChoice || isExiting) return;
                      hoverController.clearImmediately({ resetWarm: true });
                      onEditChoice(choice);
                    }
                  : undefined
              }
              onClick={() => {
                if (disabled || !onSelectChoice || isExiting) return;
                startExit(choice);
                onSelectChoice(choice);
              }}
            />
          );
        })}
      </div>
    </div>
  );
});

function GalleryOverflowMediaRegistration({
  src,
  alt,
}: {
  src: string;
  alt: string;
}) {
  const { t } = useDokodI18n();
  const files = useContext(AgentMarkdownArtifactContext);
  const media = useContext(AgentMarkdownMediaPreviewContext);
  const artifact = parseDokodArtifactMention(src);
  const workspaceFile = artifact ? null : parseUnresolvedWorkspaceFileLink(src, alt);
  const isFile = Boolean(workspaceFile && workspaceFile.entryKind === "file");
  const output = useRunOutputState(workspaceFile?.path ?? "", isFile, workspaceFile ?? undefined);
  const published = useDeliveredFile({
    path: workspaceFile?.path ?? "",
    enabled: isFile,
    target: workspaceFile ?? undefined,
    published: output.file,
    answered: output.answered,
  });
  const fallbackName = t("common.chat.markdown.imageFallback");
  const fileName = alt || fallbackName;
  const cached = usePreviewImage(src, useContext(AgentMarkdownWorkspaceFileContext)?.runId);
  const artifactId = artifact?.artifactId ?? published?.attachmentId;
  const metrics =
    dimensions(published) ??
    dimensions(cached) ??
    peekImageMetrics(
      artifactId ? undefined : src,
      artifactId ? artifactLoaderKey(artifact?.scopeId ?? files?.scopeId, artifactId) : undefined,
    );
  let entry: Omit<Media, "opener"> | null = null;
  if (artifact && files?.scopeId === artifact.scopeId) {
    entry = {
      kind: "artifact",
      artifactId: artifact.artifactId,
      scopeId: artifact.scopeId,
      fileName,
      mimeType: artifact.mimeType || "image/*",
      longImage: isLongImage(metrics, fileName, artifact.mimeType),
      conversationImage: true,
    };
  } else if (workspaceFile && published && files) {
    entry = {
      kind: "artifact",
      artifactId: published.attachmentId,
      scopeId: files.scopeId,
      fileName: alt || published.name || workspaceFile.label || fallbackName,
      mimeType: published.mimeType || "image/*",
      longImage: isLongImage(metrics, published.name, published.mimeType),
      conversationImage: true,
    };
  } else if (!artifact && !workspaceFile && src) {
    entry = {
      kind: "url",
      url: src,
      fileName,
      longImage: isLongImage(metrics, directImagePath(src)),
      conversationImage: true,
    };
  }
  const previewRef = usePreviewMediaRef(media, media ? entry : null);
  return <span ref={previewRef} className="chat-media-preload" aria-hidden="true" />;
}

export const ChatImageGallery = memo(function ChatImageGallery({
  images,
  blockScope,
  ImageComponent,
}: {
  images: readonly StandaloneMarkdownImageItem[];
  blockScope: string;
  ImageComponent: ComponentType<{
    src: string;
    alt: string;
    layout: ChatGalleryLayout;
    overflowCount: number;
  }>;
}) {
  const count = images.length;
  const layout = count === 2 ? "two" : count === 3 ? "three" : "grid";
  const visibleImages = count > 4 ? images.slice(0, 4) : images;
  const hiddenImages = count > 4 ? images.slice(4) : [];
  const overflowCount = hiddenImages.length;

  return (
    <MarkdownBlockScopeContext.Provider value={blockScope}>
      <div
        className="chat-image-gallery"
        data-layout={layout}
        data-count={count}
      >
        {visibleImages.map((img, idx) => (
          <ImageComponent
            key={`${idx}:${img.src}`}
            src={img.src}
            alt={img.alt}
            layout={layout}
            overflowCount={idx === 3 ? overflowCount : 0}
          />
        ))}
        {hiddenImages.map((img, idx) => (
          <GalleryOverflowMediaRegistration
            key={`overflow:${idx}:${img.src}`}
            src={img.src}
            alt={img.alt}
          />
        ))}
      </div>
    </MarkdownBlockScopeContext.Provider>
  );
});
