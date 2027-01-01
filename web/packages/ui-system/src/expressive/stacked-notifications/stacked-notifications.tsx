import { useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  CircleCheck,
  CircleX,
  Info,
  TriangleAlert,
  X,
  type LucideIcon,
} from "lucide-react";
import { cn } from "#lib/utils";
import {
  DOKOD_EASE,
  DOKOD_SPRINGS,
  getExpressiveHueTokens,
  type ExpressiveHue,
} from "#motion";
import { playUiSound } from "#sound";

export type StackedNotificationTone = "success" | "info" | "warning" | "error";

export interface StackedNotificationItem {
  readonly id: string;
  readonly tone: StackedNotificationTone;
  readonly title: string;
  readonly description?: string;
  readonly actionLabel?: string;
  readonly timeLabel?: string;
}

export interface StackedNotificationsProps {
  items: readonly StackedNotificationItem[];
  maxVisible?: number;
  peek?: number;
  gap?: number;
  regionAriaLabel: string;
  dismissAriaLabelPrefix?: string;
  onDismiss?: (id: string) => void;
  onAction?: (id: string) => void;
  className?: string;
}

const TONE_HUE: Record<StackedNotificationTone, ExpressiveHue> = {
  success: "green",
  info: "blue",
  warning: "amber",
  error: "red",
};

const TONE_ICON: Record<StackedNotificationTone, LucideIcon> = {
  success: CircleCheck,
  info: Info,
  warning: TriangleAlert,
  error: CircleX,
};

const CARD_HEIGHT = 64;

/**
 * Spring-fanned stacked notification deck adapted from the MIT-licensed Bencho ToastStack.
 * Pure monochrome slab cards with bare chromatic status icons and neutral wash action pills.
 */
export function StackedNotifications({
  items,
  maxVisible = 3,
  peek = 14,
  gap = 10,
  regionAriaLabel,
  dismissAriaLabelPrefix = "Dismiss",
  onDismiss,
  onAction,
  className,
}: StackedNotificationsProps) {
  const reduced = useReducedMotion();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const visibleItems = items.slice(0, Math.max(1, maxVisible));
  const count = visibleItems.length;
  const listHeight =
    count > 0 ? count * CARD_HEIGHT + (count - 1) * gap : CARD_HEIGHT;
  const stackHeight =
    count > 0 ? CARD_HEIGHT + (count - 1) * peek : CARD_HEIGHT;
  const frameHeight = Math.max(CARD_HEIGHT, listHeight);

  const computePlacement = (depthIndex: number) => {
    if (open) {
      const topOffset = (frameHeight - listHeight) / 2;
      return {
        y: topOffset + (count - 1 - depthIndex) * (CARD_HEIGHT + gap),
        scale: 1,
      };
    }
    const topOffset = (frameHeight - stackHeight) / 2;
    const clampedDepth = Math.min(depthIndex, count - 1);
    return {
      y: topOffset + (count - 1 - clampedDepth) * peek,
      scale: 1 - clampedDepth * 0.05,
    };
  };

  return (
    <div
      ref={rootRef}
      role="region"
      aria-label={regionAriaLabel}
      data-slot="stacked-notifications"
      data-open={open ? "true" : "false"}
      style={{ height: frameHeight }}
      onPointerOver={() => {
        if (!open) {
          setOpen(true);
          playUiSound("tick", { volume: 0.4 });
        }
      }}
      onPointerOut={(event) => {
        const nextTarget = event.relatedTarget as Node | null;
        if (!nextTarget || !rootRef.current?.contains(nextTarget)) {
          setOpen(false);
        }
      }}
      onFocus={() => setOpen(true)}
      onBlur={(event) => {
        const nextTarget = event.relatedTarget as Node | null;
        if (!nextTarget || !rootRef.current?.contains(nextTarget)) {
          setOpen(false);
        }
      }}
      className={cn("relative w-full max-w-[360px]", className)}
    >
      <AnimatePresence initial={false}>
        {visibleItems.map((item, depthIndex) => {
          const Icon = TONE_ICON[item.tone];
          const palette = getExpressiveHueTokens(TONE_HUE[item.tone]);
          const placement = computePlacement(depthIndex);
          const isFront = depthIndex === 0;
          const interactiveVisible = open || isFront;

          return (
            <motion.div
              key={item.id}
              data-tone={item.tone}
              data-front={isFront ? "true" : "false"}
              initial={
                reduced
                  ? { opacity: 0, y: placement.y, scale: placement.scale }
                  : {
                      opacity: 0,
                      y: computePlacement(0).y + 22,
                      scale: 0.96,
                      x: 0,
                    }
              }
              animate={{
                opacity: 1,
                y: placement.y,
                scale: placement.scale,
                x: 0,
              }}
              exit={
                reduced
                  ? { opacity: 0 }
                  : {
                      opacity: 0,
                      x: 56,
                      transition: { duration: 0.2, ease: DOKOD_EASE.outQuart },
                    }
              }
              transition={reduced ? { duration: 0 } : DOKOD_SPRINGS.detent}
              style={{
                height: CARD_HEIGHT,
                zIndex: count - depthIndex,
                transformOrigin: "top center",
                backgroundColor:
                  isFront || open ? "var(--card)" : "var(--fx-toast-tucked-bg)",
                boxShadow:
                  isFront || open ? "var(--fx-elevation-float)" : "none",
              }}
              aria-hidden={!interactiveVisible || undefined}
              className="absolute inset-x-0 top-0 flex items-center gap-3 rounded-[18px] px-4 transition-colors duration-[var(--duration-tactile)]"
            >
              {/* Bare crisp chromatic icon (zero colored box) — authentic Bencho ToastStack */}
              <span
                style={{ color: palette.solid }}
                className="inline-flex shrink-0 items-center justify-center"
                aria-hidden="true"
              >
                <Icon className="size-[18px]" strokeWidth={2} />
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="truncate text-[13.5px] font-medium text-[var(--text-primary)]">
                    {item.title}
                  </p>
                  {item.timeLabel ? (
                    <span className="type-metric shrink-0 text-[11px] text-[var(--text-tertiary)]">
                      {item.timeLabel}
                    </span>
                  ) : null}
                </div>
                {item.description ? (
                  <p className="mt-0.5 truncate text-[12px] text-[var(--text-tertiary)]">
                    {item.description}
                  </p>
                ) : null}
              </div>

              {item.actionLabel && onAction ? (
                <button
                  type="button"
                  tabIndex={interactiveVisible ? 0 : -1}
                  onClick={() => {
                    playUiSound("confirm");
                    onAction(item.id);
                  }}
                  className="inline-flex h-7 shrink-0 cursor-pointer items-center rounded-full bg-[var(--ink-wash-6)] px-3 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--ink-wash-10)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-halo)]"
                >
                  {item.actionLabel}
                </button>
              ) : null}

              {onDismiss ? (
                <button
                  type="button"
                  aria-label={`${dismissAriaLabelPrefix} ${item.title}`}
                  tabIndex={interactiveVisible ? 0 : -1}
                  onClick={() => {
                    playUiSound("off", { volume: 0.5 });
                    onDismiss(item.id);
                  }}
                  className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--text-tertiary)] transition-colors hover:bg-[var(--ink-wash-6)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:[box-shadow:var(--focus-halo)]"
                >
                  <X className="size-3.5" />
                </button>
              ) : null}
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
