import * as React from "react";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  type TooltipAlign,
  type TooltipSide
} from "./tooltip";

const OVERFLOW_TOLERANCE_PX = 1;

function isElementOverflowing(element: HTMLElement | null): boolean {
  if (!element) return false;
  return (
    element.scrollWidth > element.clientWidth + OVERFLOW_TOLERANCE_PX ||
    element.scrollHeight > element.clientHeight + OVERFLOW_TOLERANCE_PX
  );
}

function hasOverflowingTarget(
  trigger: HTMLElement | null,
  targetSelector?: string
): boolean {
  if (!trigger) return false;
  if (!targetSelector) return isElementOverflowing(trigger);
  if (typeof trigger.matches === "function" && trigger.matches(targetSelector)) {
    return isElementOverflowing(trigger);
  }
  if (typeof trigger.querySelectorAll === "function") {
    const targets = trigger.querySelectorAll<HTMLElement>(targetSelector);
    for (let i = 0; i < targets.length; i += 1) {
      if (isElementOverflowing(targets[i] ?? null)) return true;
    }
    return false;
  }
  return typeof trigger.querySelector === "function"
    ? isElementOverflowing(trigger.querySelector<HTMLElement>(targetSelector))
    : false;
}

export interface OverflowTooltipProps {
  label: React.ReactNode;
  /** Optional CSS selector inside the trigger element to measure for truncation instead of the trigger itself. */
  targetSelector?: string;
  /** Always allow the tooltip to open even when the measured element is not overflowing (e.g. when label carries extra info). */
  alwaysShow?: boolean;
  /** Disable the tooltip completely. */
  disabled?: boolean;
  /** Preferred side; defaults to `"top"` so Radix collision-flips automatically near viewport edges. */
  side?: TooltipSide;
  align?: TooltipAlign;
  sideOffset?: number;
  delayDuration?: number;
  contentClassName?: string;
  className?: string;
  /** Merge trigger props directly onto the single child element (`true` by default). Set `false` to wrap arbitrary content in a `<span>`. */
  asChild?: boolean;
  ref?: React.Ref<HTMLElement>;
  children: React.ReactNode;
}

/**
 * Tooltip that lazily checks whether its trigger (or any descendant matched by
 * `targetSelector`) is visually truncated before opening. Keeps `<Tooltip>`
 * mounted with controlled `open` state so there is no mid-hover mount race.
 */
function OverflowTooltip({
  label,
  targetSelector,
  alwaysShow = false,
  disabled = false,
  side = "top",
  align = "center",
  sideOffset = 6,
  delayDuration,
  contentClassName,
  className,
  asChild = true,
  ref: forwardedRef,
  children,
  ...slotProps
}: OverflowTooltipProps) {
  const triggerElementRef = React.useRef<HTMLElement | null>(null);
  const [open, setOpen] = React.useState(false);

  const hasLabel =
    label !== null && label !== undefined && label !== false && label !== "";
  const isDisabled = disabled || !hasLabel;

  React.useEffect(() => {
    if (isDisabled) setOpen(false);
  }, [isDisabled]);

  const setTriggerRef = React.useCallback(
    (node: HTMLElement | null) => {
      triggerElementRef.current = node;
      if (typeof forwardedRef === "function") {
        const cleanup = forwardedRef(node);
        if (typeof cleanup === "function") {
          return () => {
            triggerElementRef.current = null;
            cleanup();
          };
        }
      } else if (forwardedRef) {
        forwardedRef.current = node;
      }
    },
    [forwardedRef]
  );

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen || isDisabled) {
        setOpen(false);
        return;
      }
      if (
        !alwaysShow &&
        !hasOverflowingTarget(triggerElementRef.current, targetSelector)
      ) {
        setOpen(false);
        return;
      }
      setOpen(true);
    },
    [alwaysShow, isDisabled, targetSelector]
  );

  const triggerChild =
    asChild && React.isValidElement(children) ? children : <span>{children}</span>;

  return (
    <Tooltip
      delayDuration={delayDuration}
      open={isDisabled ? false : open}
      onOpenChange={handleOpenChange}
    >
      <TooltipTrigger
        asChild
        ref={setTriggerRef as React.Ref<HTMLButtonElement>}
        className={className}
        {...slotProps}
      >
        {triggerChild}
      </TooltipTrigger>
      {hasLabel ? (
        <TooltipContent
          side={side}
          align={align}
          sideOffset={sideOffset}
          className={contentClassName}
        >
          {label}
        </TooltipContent>
      ) : null}
    </Tooltip>
  );
}

export { OverflowTooltip, isElementOverflowing };
