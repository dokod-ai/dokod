import * as React from "react";

import { Button } from "#components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from "#components/dialog";
import { cn } from "#lib/utils";
import type { UiSoundEffect } from "#sound";

type ConfirmationDialogTone = "default" | "destructive";

function confirmToneClassName(tone: ConfirmationDialogTone) {
  if (tone === "destructive") {
    return "shadow-none";
  }

  return undefined;
}

function ConfirmationDialog({
  layer,
  cancelLabel,
  cancelSound,
  children,
  className,
  confirmBusy = false,
  confirmDisabled = false,
  confirmLabel,
  confirmSound,
  description,
  descriptionClassName,
  dismissOnInteractOutside = true,
  disableCloseWhileBusy = true,
  footer,
  hideConfirmButton = false,
  initialFocus = "auto",
  interactionBoundary,
  modal = true,
  onCancel,
  onConfirm,
  onOpenChange,
  open,
  overlayClassName,
  portaled = true,
  sound,
  tone = "default",
  title,
  trigger,
  withOverlay = true
}: {
  layer?: "default" | "nested";
  cancelLabel: React.ReactNode;
  /** Optional sound override for the cancel button (defaults to `"off"`, or muted when `sound={false}`). */
  cancelSound?: UiSoundEffect | false;
  children?: React.ReactNode;
  className?: string;
  confirmBusy?: boolean;
  confirmDisabled?: boolean;
  confirmLabel: React.ReactNode;
  /** Optional sound override for the confirm button (defaults to `"alert"` for destructive tone, `"confirm"` otherwise). */
  confirmSound?: UiSoundEffect | false;
  description?: React.ReactNode;
  descriptionClassName?: string;
  dismissOnInteractOutside?: boolean;
  disableCloseWhileBusy?: boolean;
  footer?: React.ReactNode;
  hideConfirmButton?: boolean;
  initialFocus?: "auto" | "confirm";
  interactionBoundary?: string;
  modal?: boolean;
  onCancel?: () => void;
  onConfirm?: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  overlayClassName?: string;
  portaled?: boolean;
  /** Override dialog action sound (pass `false` to mute both cancel and confirm buttons). */
  sound?: UiSoundEffect | false;
  tone?: ConfirmationDialogTone;
  title: React.ReactNode;
  trigger?: React.ReactElement;
  withOverlay?: boolean;
}) {
  const confirmButtonRef = React.useRef<HTMLButtonElement>(null);
  const isCloseDisabled = disableCloseWhileBusy && confirmBusy;
  const resolvedCancelSound: UiSoundEffect | false =
    cancelSound !== undefined ? cancelSound : sound === false ? false : "off";
  const resolvedConfirmSound: UiSoundEffect | false =
    confirmSound !== undefined
      ? confirmSound
      : sound !== undefined
        ? sound
        : tone === "destructive"
          ? "alert"
          : "confirm";
  const interactionBoundaryProps = interactionBoundary
    ? { "data-interaction-boundary": interactionBoundary }
    : {};

  return (
    <Dialog modal={modal} open={open} onOpenChange={onOpenChange}>
      {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
      <DialogContent
        layer={layer}
        {...interactionBoundaryProps}
        className={cn(
          "max-w-[calc(100%-2rem)] text-left sm:max-w-[400px]",
          className
        )}
        overlayClassName={cn(overlayClassName)}
        overlayProps={interactionBoundaryProps}
        portaled={portaled}
        showCloseButton={false}
        withOverlay={withOverlay}
        onEscapeKeyDown={(event) => {
          if (isCloseDisabled) {
            event.preventDefault();
          }
        }}
        onOpenAutoFocus={(event) => {
          const confirmButton = confirmButtonRef.current;
          if (
            initialFocus === "confirm" &&
            confirmButton &&
            !confirmButton.disabled
          ) {
            event.preventDefault();
            confirmButton.focus();
          }
        }}
        onInteractOutside={(event) => {
          if (!dismissOnInteractOutside || isCloseDisabled) {
            event.preventDefault();
          }
        }}
      >
        <DialogHeader className="pr-0">
          <DialogTitle>{title}</DialogTitle>
          {description ? (
            <DialogDescription className={descriptionClassName}>
              {description}
            </DialogDescription>
          ) : null}
        </DialogHeader>
        {children ? (
          <div className="min-w-0 type-small text-text-secondary">{children}</div>
        ) : null}
        {footer ?? (
          <DialogFooter>
            <Button
              disabled={confirmBusy}
              size="dialog"
              sound={resolvedCancelSound}
              type="button"
              variant="ghost"
              onClick={() => {
                onCancel?.();
                onOpenChange(false);
              }}
            >
              {cancelLabel}
            </Button>
            {hideConfirmButton ? null : (
              <Button
                ref={confirmButtonRef}
                disabled={confirmBusy || confirmDisabled}
                size="dialog"
                sound={resolvedConfirmSound}
                type="button"
                variant={tone === "default" ? "default" : "destructive"}
                className={cn("shadow-none", confirmToneClassName(tone))}
                onClick={() => {
                  onConfirm?.();
                }}
              >
                {confirmLabel}
              </Button>
            )}
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

export { ConfirmationDialog };
