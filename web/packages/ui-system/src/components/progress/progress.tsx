import * as React from "react";
import { Progress as ProgressPrimitive } from "radix-ui";

import { RollingNumber } from "#components/rolling-number";
import { cn } from "#lib/utils";
import { playUiSound } from "#sound";

// International Style calibrated progress meter:
// - `default`: flat hairline track with restrained corners.
// - `ticks`: 20-segment stepped bar meter, optionally scrubbable with subtle tick feedback.
const progressTrackClassName =
  "relative h-1.5 overflow-hidden rounded-[3px] border border-[var(--surface-well-border)] bg-[var(--surface-well)]";

const progressTrackSizeClassName = {
  default: "w-full min-w-0",
  compact: "w-16 shrink-0"
} as const;

const tickSlots = Array.from({ length: 20 }, (_, index) => index);

type ProgressSize = keyof typeof progressTrackSizeClassName;
type ProgressVariant = "default" | "ticks";
type ProgressTone = "neutral" | "brand" | "ok" | "warn" | "err";

const progressFillToneClassName: Record<ProgressTone, string> = {
  neutral: "bg-[var(--text-primary)]",
  brand: "bg-[var(--dokod-brand)]",
  ok: "bg-[var(--status-success-strong)]",
  warn: "bg-[var(--status-warning-strong)]",
  err: "bg-[var(--status-danger-strong)]"
};

type ProgressProps = Omit<
  React.ComponentProps<typeof ProgressPrimitive.Root>,
  "children" | "max" | "value"
> & {
  /** Determinate progress from 0 to 100; out-of-range values are clamped. */
  value: number;
  size?: ProgressSize;
  variant?: ProgressVariant;
  tone?: ProgressTone;
  /** Render the rounded percentage to the right of the track. */
  showLabel?: boolean;
  /** Optional identity key forwarded to the label `RollingNumber` to prevent rolling across entity switches. */
  labelIdentityKey?: unknown;
  /** Optional scrub handler enabling interactive pointer/keyboard calibration on `ticks` variant. */
  onValueChange?: (value: number) => void;
};

function clampProgressValue(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.min(100, Math.max(0, value));
}

function Progress({
  className,
  value,
  size = "default",
  variant = "default",
  tone = "neutral",
  showLabel = false,
  labelIdentityKey,
  onValueChange,
  ...props
}: ProgressProps): React.JSX.Element {
  const clampedValue = clampProgressValue(value);
  const filledTicks = Math.round((clampedValue / 100) * tickSlots.length);
  const fillClass = progressFillToneClassName[tone];
  const interactive = variant === "ticks" && typeof onValueChange === "function";
  const draggingPointerRef = React.useRef<number | null>(null);
  const lastStepRef = React.useRef<number>(filledTicks);
  const [hoveredSlot, setHoveredSlot] = React.useState<number | null>(null);

  const commitFromPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!onValueChange) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const step = Math.round(ratio * tickSlots.length);
    const nextValue = Math.round((step / tickSlots.length) * 100);
    if (step !== lastStepRef.current) {
      lastStepRef.current = step;
      playUiSound("ratchet", { volume: 0.55 });
    }
    if (nextValue !== Math.round(clampedValue)) {
      onValueChange(nextValue);
    }
  };

  const track =
    variant === "ticks" ? (
      <ProgressPrimitive.Root
        data-slot="progress"
        data-size={size}
        data-variant="ticks"
        data-tone={tone}
        data-interactive={interactive ? "true" : undefined}
        role={interactive ? "slider" : undefined}
        tabIndex={interactive ? 0 : undefined}
        aria-valuemin={interactive ? 0 : undefined}
        aria-valuemax={interactive ? 100 : undefined}
        aria-valuenow={Math.round(clampedValue)}
        className={cn(
          "grid h-3 grid-cols-[repeat(20,minmax(0,1fr))] items-stretch gap-[2px] rounded-[3px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--border-focus)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--background)]",
          interactive && "cursor-ew-resize select-none py-0.5",
          size === "compact" ? "w-20 shrink-0" : "w-full min-w-0",
          showLabel ? undefined : className
        )}
        max={100}
        value={clampedValue}
        onPointerDown={
          interactive
            ? (event) => {
                if (event.button !== 0) return;
                event.currentTarget.setPointerCapture(event.pointerId);
                draggingPointerRef.current = event.pointerId;
                commitFromPointer(event);
              }
            : undefined
        }
        onPointerMove={
          interactive
            ? (event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                if (rect.width > 0) {
                  const idx = Math.min(
                    tickSlots.length - 1,
                    Math.max(
                      0,
                      Math.floor(
                        ((event.clientX - rect.left) / rect.width) *
                          tickSlots.length
                      )
                    )
                  );
                  setHoveredSlot(idx);
                }
                if (draggingPointerRef.current === event.pointerId) {
                  commitFromPointer(event);
                }
              }
            : undefined
        }
        onPointerUp={
          interactive
            ? (event) => {
                if (draggingPointerRef.current === event.pointerId) {
                  draggingPointerRef.current = null;
                }
              }
            : undefined
        }
        onPointerLeave={interactive ? () => setHoveredSlot(null) : undefined}
        onKeyDown={
          interactive
            ? (event) => {
                let next: number | null = null;
                if (event.key === "ArrowRight" || event.key === "ArrowUp") {
                  next = Math.min(100, Math.round(clampedValue) + 5);
                } else if (
                  event.key === "ArrowLeft" ||
                  event.key === "ArrowDown"
                ) {
                  next = Math.max(0, Math.round(clampedValue) - 5);
                } else if (event.key === "Home") {
                  next = 0;
                } else if (event.key === "End") {
                  next = 100;
                }
                if (next !== null && next !== Math.round(clampedValue)) {
                  event.preventDefault();
                  playUiSound("ratchet", { volume: 0.55 });
                  onValueChange?.(next);
                }
              }
            : undefined
        }
        {...props}
      >
        {tickSlots.map((slot) => {
          const isFilled = slot < filledTicks;
          const isNearHover =
            interactive &&
            hoveredSlot !== null &&
            Math.abs(slot - hoveredSlot) <= 1;
          return (
            <span
              key={slot}
              aria-hidden="true"
              data-filled={isFilled ? "true" : "false"}
              className={cn(
                "rounded-[1px] transition-[background-color,transform] duration-[var(--duration-press)] ease-[var(--ease-detent)] motion-reduce:transition-none",
                isFilled
                  ? fillClass
                  : "bg-[color-mix(in_srgb,var(--text-primary)_11%,transparent)]",
                isNearHover && "scale-y-125"
              )}
            />
          );
        })}
      </ProgressPrimitive.Root>
    ) : (
      <ProgressPrimitive.Root
        data-slot="progress"
        data-size={size}
        data-variant="default"
        data-tone={tone}
        className={cn(
          progressTrackClassName,
          progressTrackSizeClassName[size],
          showLabel ? undefined : className
        )}
        max={100}
        value={clampedValue}
        {...props}
      >
        <ProgressPrimitive.Indicator
          data-slot="progress-indicator"
          className={cn(
            "h-full rounded-[1px] transition-[width] duration-[var(--duration-surface)] ease-[var(--ease-out-quart)] motion-reduce:transition-none",
            fillClass
          )}
          style={{ width: `${clampedValue}%` }}
        />
      </ProgressPrimitive.Root>
    );

  if (!showLabel) {
    return track;
  }

  return (
    <div
      data-slot="progress-group"
      className={cn(
        "flex min-w-0 items-center gap-2",
        size === "compact" && "inline-flex",
        className
      )}
    >
      {track}
      <span
        aria-hidden
        data-slot="progress-label"
        className="type-meta font-mono min-w-8 shrink-0 text-right tabular-nums text-[var(--text-tertiary)]"
      >
        <RollingNumber
          value={Math.round(clampedValue)}
          identityKey={labelIdentityKey}
        />%
      </span>
    </div>
  );
}

export { Progress, type ProgressProps, type ProgressTone, type ProgressVariant };
