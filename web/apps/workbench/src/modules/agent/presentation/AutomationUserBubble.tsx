import { HOVER_OPEN_DELAY_MS, HOVER_OPEN_STYLE } from "@dokod/ui-system/hover-timing";
import "./automationBubble.css";
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@dokod/ui-system/components/popover";
import { toast } from "@dokod/ui-system/components/sonner";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { playUiSound } from "@dokod/ui-system/sound";
import { ClockPlusLinedIcon } from "@dokod/ui-system/icons";
import { CheckIcon, CopyIcon } from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";
import { QuoteSource } from "../../../shared/chat/QuoteSource";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";

/** Opening the bubble can load the full message, so it keeps its longer rest. */
const BUBBLE_HOVER_OPEN_DELAY_MS = 180;
const HOVER_CLOSE_DELAY_MS = 160;

export interface BubbleOriginMark {
  readonly label: string;
  readonly icon: ComponentType<{ size?: number; "aria-hidden"?: boolean }>;
}

/**
 * Renders a compacted automation-triggered user bubble (automation title) paired
 * with an interactive hover popover that exposes the complete original
 * automation prompt for scrolling and copying.
 */
export function AutomationUserBubble({
  messageId,
  title,
  fullText,
  origins,
  quoteNode,
  bodyTruncated,
  onLoadFull,
  footer,
}: {
  messageId: string;
  title: string;
  fullText: string;
  origins: readonly BubbleOriginMark[];
  quoteNode?: ReactNode;
  bodyTruncated: boolean;
  onLoadFull?: () => Promise<void>;
  footer?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const popoverOwnerId = useId();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const { copied, copy: copyWithFeedback } = useCopyFeedback({
    failedLabel: t("agent.conversation.copyFailed"),
  });
  const [loadingFull, setLoadingFull] = useState(false);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const hydratedRef = useRef(false);
  const onLoadFullRef = useRef(onLoadFull);
  onLoadFullRef.current = onLoadFull;

  const clearHoverTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearHoverTimers();
    };
  }, [clearHoverTimers]);

  // If the server truncated a very large automation prompt on the wire, hydrate
  // the full body automatically the first time the hover popover opens.
  useEffect(() => {
    if (!popoverOpen || !bodyTruncated || hydratedRef.current) return;
    const loadFull = onLoadFullRef.current;
    if (!loadFull) return;
    hydratedRef.current = true;
    let active = true;
    setLoadingFull(true);
    void loadFull()
      .catch((error) => {
        if (!active) return;
        hydratedRef.current = false;
        toast.error(errorMessage(error, t("agent.historicalInput.loadFullFailed")));
      })
      .finally(() => {
        if (active) setLoadingFull(false);
      });
    return () => {
      active = false;
    };
  }, [bodyTruncated, popoverOpen, t]);

  const scheduleOpen = useCallback((delayMs: number) => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (popoverOpen) return;
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
    }
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      setPopoverOpen(true);
    }, delayMs);
  }, [popoverOpen]);

  const scheduleClose = useCallback(
    (relatedTarget?: EventTarget | null) => {
      const relatedEl = relatedTarget instanceof Element ? relatedTarget : null;
      if (
        relatedEl?.closest(
          `[data-automation-popover-owner="${popoverOwnerId}"]`,
        )
      ) {
        return;
      }
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
      closeTimerRef.current = window.setTimeout(() => {
        closeTimerRef.current = null;
        setPopoverOpen(false);
      }, HOVER_CLOSE_DELAY_MS);
    },
    [popoverOwnerId],
  );

  const handleCopyFullPrompt = useCallback(
    async (anchor: HTMLElement | null) => {
      if (!fullText) return;
      await copyWithFeedback(fullText, { anchor });
    },
    [copyWithFeedback, fullText],
  );

  const effectiveOrigins: readonly BubbleOriginMark[] =
    origins.length > 0
      ? origins
      : [{ label: t("common.channels.automation"), icon: ClockPlusLinedIcon }];

  const viewFullAria = t("agent.conversation.automationPrompt.viewFullAria");
  const fullInstructionTitle = t(
    "agent.conversation.automationPrompt.fullInstructionTitle",
  );

  return (
    <>
      <Popover
        modal={false}
        open={popoverOpen}
        onOpenChange={(nextOpen) => {
          clearHoverTimers();
          setPopoverOpen(nextOpen);
        }}
      >
        <PopoverAnchor asChild>
          <div
            className="thread-user-message chat-input-bubble dokod-automation-bubble"
            data-automation-compacted="true"
            data-popover-open={popoverOpen ? "true" : undefined}
            data-automation-popover-owner={popoverOwnerId}
            onPointerEnter={(event) => {
              if (event.pointerType !== "mouse") return;
              scheduleOpen(BUBBLE_HOVER_OPEN_DELAY_MS);
            }}
            onPointerLeave={(event) => {
              if (event.pointerType !== "mouse") return;
              scheduleClose(event.relatedTarget);
            }}
            onPointerDown={(event) => {
              // Avoid popping open mid-drag if the user starts selecting text inside the bubble.
              const target = event.target instanceof Element ? event.target : null;
              if (target?.closest(".dokod-user-message-marker--interactive")) return;
              if (openTimerRef.current !== null) {
                window.clearTimeout(openTimerRef.current);
                openTimerRef.current = null;
              }
            }}
          >
            <span
              className="dokod-user-message-markers"
              data-agent-annotation-exclude="true"
            >
              {effectiveOrigins.map(({ label, icon: OriginIcon }, index) =>
                index === 0 ? (
                  <button
                    key={label}
                    type="button"
                    className="dokod-user-message-marker dokod-user-message-marker--interactive"
                    data-popover-open={popoverOpen ? "true" : undefined}
                    aria-label={viewFullAria}
                    aria-expanded={popoverOpen}
                    aria-haspopup="dialog"
                    onPointerEnter={(event) => {
                      if (event.pointerType !== "mouse") return;
                      scheduleOpen(HOVER_OPEN_DELAY_MS);
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      playUiSound("tick", { event });
                      clearHoverTimers();
                      setPopoverOpen((prev) => !prev);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape" && popoverOpen) {
                        event.preventDefault();
                        event.stopPropagation();
                        clearHoverTimers();
                        setPopoverOpen(false);
                      }
                    }}
                  >
                    <OriginIcon size={12} aria-hidden />
                  </button>
                ) : (
                  <span
                    key={label}
                    className="dokod-user-message-marker"
                    role="img"
                    aria-label={t("agent.conversation.fromOrigin", { label })}
                  >
                    <OriginIcon size={12} aria-hidden />
                  </span>
                ),
              )}
            </span>
            {quoteNode}
            <QuoteSource className="contents" sourceId={messageId} role="user" selectable={!bodyTruncated}>
              <div className="dokod-automation-bubble-summary">
                <p className="dokod-automation-bubble-summary__title">
                  {title}
                </p>
              </div>
            </QuoteSource>
          </div>
        </PopoverAnchor>
        <PopoverContent
          side="bottom"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          mobilePresentation="anchored"
          aria-label={fullInstructionTitle}
          data-automation-popover-owner={popoverOwnerId}
          className="dokod-automation-prompt-popover"
          style={HOVER_OPEN_STYLE}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            clearHoverTimers();
            setPopoverOpen(false);
          }}
          onPointerEnter={(event) => {
            if (event.pointerType !== "mouse") return;
            clearHoverTimers();
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "mouse") return;
            scheduleClose(event.relatedTarget);
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="dokod-automation-prompt-popover__header">
            <span className="dokod-automation-prompt-popover__heading">
              <ClockPlusLinedIcon size={13} aria-hidden />
              <span>{fullInstructionTitle}</span>
            </span>
            <button
              type="button"
              className="dokod-automation-prompt-popover__copy"
              data-sound="none"
              aria-label={
                copied
                  ? t("common.actions.copied")
                  : t("agent.conversation.automationPrompt.copyInstruction")
              }
              onClick={(event) => {
                void handleCopyFullPrompt(event.currentTarget);
              }}
            >
              <CopyStateIcon
                copied={copied}
                idleIcon={<CopyIcon size={12} aria-hidden />}
                copiedIcon={<CheckIcon size={12} aria-hidden />}
              />
              <span>
                {copied
                  ? t("common.actions.copied")
                  : t("agent.conversation.automationPrompt.copyInstruction")}
              </span>
            </button>
          </div>
          <div className="dokod-automation-prompt-popover__body">
            {fullText}
            {loadingFull ? (
              <div className="dokod-automation-prompt-popover__loading" role="status">
                <Spinner size={12} />
                <span>{t("agent.historicalInput.loadingFull")}</span>
              </div>
            ) : null}
          </div>
        </PopoverContent>
      </Popover>
      {footer}
    </>
  );
}
