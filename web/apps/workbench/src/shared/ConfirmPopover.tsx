import { useRef, type ReactElement, type ReactNode, type RefObject } from "react";
import { Button } from "@dokod/ui-system/components/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@dokod/ui-system/components/popover";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { cn, outliveMenu } from "@dokod/ui-system/utils";

export interface ConfirmPopoverProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly title: ReactNode;
  readonly description?: ReactNode;
  readonly confirmLabel: ReactNode;
  readonly cancelLabel: ReactNode;
  readonly onConfirm: () => void;
  readonly onCancel?: () => void;
  readonly confirmBusy?: boolean;
  readonly confirmDisabled?: boolean;
  readonly tone?: "default" | "destructive";
  readonly trigger?: ReactElement;
  readonly triggerTooltip?: ReactNode;
  readonly anchor?: ReactElement;
  readonly anchorVirtualRef?: RefObject<{ getBoundingClientRect(): DOMRect } | null>;
  readonly align?: "start" | "center" | "end";
  readonly side?: "top" | "right" | "bottom" | "left";
  readonly sideOffset?: number;
  readonly className?: string;
  /** Marks the bubble as part of the surface it was opened from, for that surface's outside-press checks. */
  readonly interactionBoundary?: string;
  readonly zIndex?: string;
  /** This button handles the toggle on click, after the outside pointerdown. */
  readonly toggleElement?: Element;
  readonly children?: ReactNode;
}

/**
 * Lightweight anchored confirmation bubble without a full-screen backdrop.
 * Pass `trigger` when clicking the element itself opens the popover, or pass
 * `anchor` / `anchorVirtualRef` when opened imperatively (for example, from a
 * dropdown menu item).
 */
export function ConfirmPopover({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  confirmBusy = false,
  confirmDisabled = false,
  tone = "default",
  trigger,
  triggerTooltip,
  anchor,
  anchorVirtualRef,
  align = "end",
  side = "bottom",
  sideOffset = 8,
  className,
  interactionBoundary,
  zIndex,
  toggleElement,
  children,
}: ConfirmPopoverProps) {
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const confirmButtonRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const menuItemRef = useRef<Element | null>(null);

  const focusDefaultAction = () => {
    const button = (tone === "destructive" ? cancelButtonRef : confirmButtonRef).current;
    if (!button || button.disabled) return false;
    button.focus({ preventScroll: true });
    return true;
  };

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && confirmBusy) return;
        onOpenChange(nextOpen);
      }}
    >
      {trigger ? (
        triggerTooltip ? (
          <QuickTooltip label={triggerTooltip} disabled={open}>
            <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          </QuickTooltip>
        ) : (
          <PopoverTrigger asChild>{trigger}</PopoverTrigger>
        )
      ) : null}
      {!trigger && anchor ? <PopoverAnchor asChild>{anchor}</PopoverAnchor> : null}
      {!trigger && !anchor && anchorVirtualRef ? (
        <PopoverAnchor virtualRef={anchorVirtualRef} />
      ) : null}
      <PopoverContent
        align={align}
        side={side}
        sideOffset={sideOffset}
        mobilePresentation="anchored"
        data-interaction-boundary={interactionBoundary}
        style={zIndex ? { zIndex } : undefined}
        onPointerDownOutside={(event) => {
          if (event.target instanceof Node && toggleElement?.contains(event.target)) event.preventDefault();
        }}
        className={cn("w-64 gap-2.5 p-3.5", className)}
        onOpenAutoFocus={(event) => {
          const active = toggleElement ?? document.activeElement;
          openerRef.current = active instanceof HTMLElement ? outliveMenu(active) : null;
          menuItemRef.current = openerRef.current === active ? null : active;
          if (focusDefaultAction()) event.preventDefault();
        }}
        // Radix returns focus only to its own trigger, which imperative popovers do not have.
        onCloseAutoFocus={(event) => {
          if (trigger) return;
          event.preventDefault();
          const active = document.activeElement;
          if (active && active !== document.body) return;
          openerRef.current?.focus({ preventScroll: true });
        }}
        // Imperative popovers opened from a DropdownMenu outlive the menu's close animation.
        // Keep the bubble open, and take the focus again when the closing menu follows the
        // pointer or, once, when it hands focus back to its trigger.
        onFocusOutside={(event) => {
          event.preventDefault();
          if (!menuItemRef.current) return;
          const inClosingMenu =
            event.target instanceof Element &&
            event.target.closest('[role="menu"][data-state="closed"]') !== null;
          if (!inClosingMenu) {
            if (menuItemRef.current.isConnected) return;
            menuItemRef.current = null;
          }
          focusDefaultAction();
        }}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="flex flex-col gap-1">
          <p className="m-0 type-small-strong text-[var(--text-primary)]">
            {title}
          </p>
          {description ? (
            <p className="m-0 type-meta leading-relaxed text-[var(--text-secondary)]">
              {description}
            </p>
          ) : null}
        </div>
        {children}
        <div className="flex items-center justify-end gap-1.5 pt-0.5">
          <Button
            ref={cancelButtonRef}
            type="button"
            variant="ghost"
            size="sm"
            disabled={confirmBusy}
            onClick={() => {
              onCancel?.();
              onOpenChange(false);
            }}
          >
            {cancelLabel}
          </Button>
          <Button
            ref={confirmButtonRef}
            type="button"
            variant={tone === "destructive" ? "destructive" : "default"}
            size="sm"
            disabled={confirmBusy || confirmDisabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
