import * as React from "react";
import { createPortal } from "react-dom";
import { Slot } from "radix-ui";

import { Button } from "#components/button";
import { CloseIcon } from "#icons/system-icons";
import { cn, isImeKeyboardEvent, outliveMenu } from "#lib/utils";
import { prefersReducedMotion } from "#motion";
import { playUiSound, type UiSoundEffect } from "#sound";
import { MobileMenuPage, useMobileMenuPage } from "../../lib/mobile-menu-page";
import { useMobileSheetViewport } from "../../lib/mobile-sheet";
import {
  FloatingLayerProvider,
  OPEN_FLOATING_POPUP_SELECTOR,
  hasOpenFloatingPopupAbove,
  isEscapeDeferredToDialog
} from "../../lib/floating-layer";
import { useComposedRefs } from "../../lib/compose-refs";
import { useDialogViewport } from "./useDialogViewport";

type DialogOverlayProps = React.ComponentProps<"div"> & {
  forceMount?: true;
  [key: `data-${string}`]: string | undefined;
};

type DialogOutsideEvent = CustomEvent<{ originalEvent: PointerEvent | FocusEvent }>;

type DialogLayer = "default" | "nested";

const dialogLayerZIndexes = {
  default: {
    content: "var(--z-dialog)",
    overlay: "var(--z-dialog-overlay)",
    popover: "var(--z-dialog-popover)"
  },
  nested: {
    content: "var(--z-dialog-nested)",
    overlay: "var(--z-dialog-nested-overlay)",
    popover: "var(--z-dialog-nested-popover)"
  }
} as const satisfies Record<
  DialogLayer,
  { content: string; overlay: string; popover: string }
>;

const dialogCloseDurationDesktopMs = 115;
const dialogCloseDurationMobileMs = 165;

// The first element a dialog would focus on open, in tab order.
const TABBABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const openDialogStack: string[] = [];

function registerOpenDialog(id: string) {
  const index = openDialogStack.indexOf(id);
  if (index >= 0) openDialogStack.splice(index, 1);
  openDialogStack.push(id);
}

function unregisterOpenDialog(id: string) {
  const index = openDialogStack.indexOf(id);
  if (index >= 0) openDialogStack.splice(index, 1);
}

function isTopOpenDialog(id: string): boolean {
  return openDialogStack[openDialogStack.length - 1] === id;
}

function createSyntheticFocusEvent(target: HTMLElement | null): Event {
  const event = new Event("focusAuto", { cancelable: true });
  if (target) {
    Object.defineProperty(event, "currentTarget", {
      value: target,
      configurable: true
    });
    Object.defineProperty(event, "target", {
      value: target,
      configurable: true
    });
  }
  return event;
}

function createOutsideEvent(
  name: string,
  originalEvent: PointerEvent | FocusEvent
): DialogOutsideEvent {
  return new CustomEvent(name, {
    cancelable: true,
    detail: { originalEvent }
  });
}

function getTabbableElements(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(
    container.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)
  );
  return candidates.filter((el) => {
    if (el.tabIndex < 0) return false;
    if (el.closest("[hidden], [inert], [aria-hidden='true']")) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return true;
  });
}

interface DialogStep {
  back: () => void;
}

interface DialogContextValue {
  open: boolean;
  modal: boolean;
  dialogId: string;
  steps: DialogStep[];
  contentElRef: React.RefObject<HTMLDivElement | null>;
  titleId: string;
  descriptionId: string;
  registerContentNode: (node: HTMLDivElement | null) => void;
  registerDescription: (present: boolean, id?: string) => void;
  setOpen: (open: boolean) => void;
}

const DialogContext = React.createContext<DialogContextValue>({
  open: false,
  modal: true,
  dialogId: "",
  steps: [],
  contentElRef: { current: null },
  titleId: "",
  descriptionId: "",
  registerContentNode: () => {},
  registerDescription: () => {},
  setOpen: () => {}
});

function Dialog({
  defaultOpen,
  onOpenChange,
  open,
  modal = true,
  children
}: {
  children?: React.ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  modal?: boolean;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(
    defaultOpen ?? false
  );
  const currentOpen = open ?? uncontrolledOpen;
  const dialogId = React.useId();
  const titleId = `${dialogId}-title`;
  const descriptionId = `${dialogId}-description`;
  const contentElRef = React.useRef<HTMLDivElement | null>(null);
  const [steps] = React.useState<DialogStep[]>(() => []);
  const descriptionIdRef = React.useRef<string | null>(null);

  const syncAriaDescribedBy = React.useCallback(() => {
    const node = contentElRef.current;
    if (!node) return;
    if (descriptionIdRef.current) {
      node.setAttribute("aria-describedby", descriptionIdRef.current);
    } else {
      node.removeAttribute("aria-describedby");
    }
  }, []);

  const registerContentNode = React.useCallback(
    (node: HTMLDivElement | null) => {
      contentElRef.current = node;
      syncAriaDescribedBy();
    },
    [syncAriaDescribedBy]
  );

  const registerDescription = React.useCallback(
    (present: boolean, id?: string) => {
      descriptionIdRef.current = present ? (id ?? descriptionId) : null;
      syncAriaDescribedBy();
    },
    [descriptionId, syncAriaDescribedBy]
  );

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (open === undefined) {
        setUncontrolledOpen(nextOpen);
      }
      onOpenChange?.(nextOpen);
    },
    [onOpenChange, open]
  );

  const contextValue = React.useMemo<DialogContextValue>(
    () => ({
      open: currentOpen,
      modal,
      dialogId,
      steps,
      contentElRef,
      titleId,
      descriptionId,
      registerContentNode,
      registerDescription,
      setOpen: handleOpenChange
    }),
    [
      currentOpen,
      descriptionId,
      dialogId,
      handleOpenChange,
      modal,
      registerContentNode,
      registerDescription,
      steps,
      titleId
    ]
  );

  return (
    <DialogContext.Provider value={contextValue}>
      {children}
    </DialogContext.Provider>
  );
}

/** True when no usable control holds focus, so moving it takes nothing away from the user. */
function isFocusLost(): boolean {
  const active = document.activeElement;
  return !active || active === document.body || active.closest("[inert]") !== null;
}

/** The control itself, or the one drawn in its place when its page was unmounted meanwhile. */
function findControlAgain(control: HTMLElement, container: HTMLElement): HTMLElement | undefined {
  if (container.contains(control)) return control;
  const nameOf = (element: Element) => element.getAttribute("aria-label") ?? element.textContent;
  return getTabbableElements(container).find(
    (element) => element.tagName === control.tagName && nameOf(element) === nameOf(control)
  );
}

/**
 * Makes a panel inside a dialog (a detail page, a secondary form) its own layer.
 * While `active`, Escape calls `onBack` instead of closing the dialog. Leaving
 * the panel returns focus to the control that opened it.
 *
 * Attach the returned ref to the panel's back control. It takes focus on entry
 * unless the panel has already focused one of its own controls.
 */
function useDialogStep({
  active,
  onBack
}: {
  active: boolean;
  onBack: () => void;
}): React.RefCallback<HTMLElement> {
  const { contentElRef, dialogId, steps } = React.useContext(DialogContext);
  const onBackRef = React.useRef(onBack);
  onBackRef.current = onBack;
  const activeRef = React.useRef(false);
  const openerRef = React.useRef<Element | null>(null);
  // Read before the commit, which can unmount the opener or make it inert.
  if (active && !activeRef.current && typeof document !== "undefined") {
    openerRef.current = document.activeElement;
  }
  activeRef.current = active;

  React.useLayoutEffect(() => {
    if (!active) return undefined;
    const step: DialogStep = { back: () => onBackRef.current() };
    steps.push(step);
    return () => {
      steps.splice(steps.indexOf(step), 1);
      const opener = openerRef.current;
      // Wait for the commit that shows the previous panel again.
      queueMicrotask(() => {
        if (!openDialogStack.includes(dialogId) || !isFocusLost()) return;
        const content = contentElRef.current;
        if (content && opener instanceof HTMLElement) {
          findControlAgain(opener, content)?.focus({ preventScroll: true });
        }
        if (isFocusLost()) content?.focus({ preventScroll: true });
      });
    };
  }, [active, contentElRef, dialogId, steps]);

  return React.useCallback((node: HTMLElement | null) => {
    if (!node || !activeRef.current) return;
    if (isFocusLost() || document.activeElement === openerRef.current) {
      node.focus({ preventScroll: true });
    }
  }, []);
}

function DialogTrigger({
  asChild,
  onClick,
  ...props
}: React.ComponentProps<"button"> & { asChild?: boolean }) {
  const { open, setOpen } = React.useContext(DialogContext);
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="dialog-trigger"
      data-state={open ? "open" : "closed"}
      aria-haspopup="dialog"
      aria-expanded={open}
      type={asChild ? undefined : "button"}
      onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          setOpen(!open);
        }
      }}
      {...props}
    />
  );
}

function DialogPortal({
  container,
  children
}: {
  container?: Element | DocumentFragment | null;
  forceMount?: true;
  children?: React.ReactNode;
}) {
  if (typeof document === "undefined") return null;
  return createPortal(children, container ?? document.body);
}

function DialogClose({
  asChild,
  onClick,
  sound = "off",
  ...props
}: React.ComponentProps<"button"> & {
  asChild?: boolean;
  /** Optional Web Audio cue played on close (defaults to `"off"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}) {
  const { setOpen } = React.useContext(DialogContext);
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="dialog-close"
      data-sound={sound === false ? "none" : sound}
      type={asChild ? undefined : "button"}
      onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
        if (!props.disabled && sound !== false) {
          playUiSound(sound, { event });
        }
        onClick?.(event);
        if (!event.defaultPrevented) {
          setOpen(false);
        }
      }}
      {...props}
    />
  );
}

function DialogOverlay({
  className,
  style,
  forceMount: _forceMount,
  ...props
}: DialogOverlayProps) {
  const { open } = React.useContext(DialogContext);
  return (
    <div
      data-slot="dialog-overlay"
      data-state={open ? "open" : "closed"}
      aria-hidden="true"
      className={cn(
        "nodrag [-webkit-app-region:no-drag] fixed inset-0 isolate overscroll-contain bg-[var(--backdrop)] duration-[var(--duration-press)] data-[state=open]:pointer-events-auto data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-[var(--duration-overlay)] data-[state=closed]:pointer-events-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-[var(--duration-overlay-exit)] data-[state=closed]:fill-mode-forwards motion-reduce:animate-none",
        className
      )}
      style={{ zIndex: "var(--z-dialog-overlay)", ...style }}
      {...props}
    />
  );
}

function DialogContent({
  ref,
  className,
  onEscapeKeyDown,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onPointerDownOutside,
  onFocusOutside: _onFocusOutside,
  onInteractOutside,
  children,
  forceMount,
  closeButtonClassName,
  closeLabel,
  closeSound = "off",
  layer = "default",
  overlayClassName,
  overlayProps,
  portaled = true,
  showCloseButton = true,
  style,
  withOverlay = true,
  mobileMenuNavigation = "contained",
  ...props
}: React.ComponentProps<"div"> & {
  forceMount?: true;
  onEscapeKeyDown?: (event: KeyboardEvent) => void;
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onPointerDownOutside?: (event: DialogOutsideEvent) => void;
  onFocusOutside?: (event: DialogOutsideEvent) => void;
  onInteractOutside?: (event: DialogOutsideEvent) => void;
  closeButtonClassName?: string;
  closeLabel?: React.ReactNode;
  /** Optional Web Audio cue for the built-in close button (defaults to `"off"`, pass `false` to mute). */
  closeSound?: UiSoundEffect | false;
  layer?: DialogLayer;
  overlayClassName?: string;
  overlayProps?: DialogOverlayProps;
  portaled?: boolean;
  showCloseButton?: boolean;
  withOverlay?: boolean;
  /** Side navigation panels let child menus float beside their triggers. */
  mobileMenuNavigation?: "contained" | "independent";
}) {
  const { open, modal, dialogId, steps, titleId, registerContentNode, setOpen } =
    React.useContext(DialogContext);
  const mobile = useMobileSheetViewport();
  const parentPage = useMobileMenuPage();
  const inline = mobile && parentPage !== null;
  const viewportRef = useDialogViewport(mobile && !inline);
  const contentNodeRef = React.useRef<HTMLDivElement | null>(null);
  const contentRef = useComposedRefs(ref, viewportRef, contentNodeRef, registerContentNode);
  const [present, setPresent] = React.useState(open);
  if (open && !present) {
    setPresent(true);
  }

  const previousFocusRef = React.useRef<HTMLElement | null>(null);
  const wasOpenRef = React.useRef(false);
  const openerRef = React.useRef<Element | null>(null);
  const renderedOpenRef = React.useRef(false);
  // Read before the commit, in which a field inside the dialog can take focus through autoFocus.
  if (open && !renderedOpenRef.current && typeof document !== "undefined") {
    openerRef.current = document.activeElement;
  }
  renderedOpenRef.current = open;
  const onEscapeKeyDownRef = React.useRef(onEscapeKeyDown);
  onEscapeKeyDownRef.current = onEscapeKeyDown;
  const onOpenAutoFocusRef = React.useRef(onOpenAutoFocus);
  onOpenAutoFocusRef.current = onOpenAutoFocus;
  const onCloseAutoFocusRef = React.useRef(onCloseAutoFocus);
  onCloseAutoFocusRef.current = onCloseAutoFocus;
  const onPointerDownOutsideRef = React.useRef(onPointerDownOutside);
  onPointerDownOutsideRef.current = onPointerDownOutside;
  const onInteractOutsideRef = React.useRef(onInteractOutside);
  onInteractOutsideRef.current = onInteractOutside;

  // Keep dialog mounted for the exit animation; open syncs during render above
  // so reopening a kept-mounted dialog never triggers a second layout commit.
  React.useLayoutEffect(() => {
    if (open || !present) return undefined;

    const closeDurationMs = prefersReducedMotion()
      ? 0
      : mobile
        ? dialogCloseDurationMobileMs
        : dialogCloseDurationDesktopMs;
    if (closeDurationMs === 0) {
      setPresent(false);
      return undefined;
    }

    const timeout = window.setTimeout(() => {
      setPresent(false);
    }, closeDurationMs);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [mobile, open, present]);

  React.useLayoutEffect(() => {
    if (!open) {
      unregisterOpenDialog(dialogId);
      return;
    }
    registerOpenDialog(dialogId);
    return () => {
      unregisterOpenDialog(dialogId);
    };
  }, [dialogId, open]);

  const returnFocus = React.useCallback((dialog: HTMLElement | null) => {
    wasOpenRef.current = false;
    const closeEvent = createSyntheticFocusEvent(dialog);
    onCloseAutoFocusRef.current?.(closeEvent);
    const previous = previousFocusRef.current;
    previousFocusRef.current = null;
    if (!closeEvent.defaultPrevented && previous?.isConnected) {
      const active = document.activeElement;
      if (
        !active ||
        active === document.body ||
        (dialog && dialog.contains(active))
      ) {
        previous.focus({ preventScroll: true });
      }
    }
  }, []);

  // Manage initial focus on open and restore focus on close without touching
  // document.body FocusGuards (which invalidate styles across the full tree).
  React.useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      previousFocusRef.current =
        openerRef.current instanceof HTMLElement ? outliveMenu(openerRef.current) : null;
      const dialog = contentNodeRef.current;
      if (!dialog) return;
      const focusEvent = createSyntheticFocusEvent(dialog);
      onOpenAutoFocusRef.current?.(focusEvent);
      if (focusEvent.defaultPrevented) return;
      // Preserve explicit React autoFocus already placed inside the dialog.
      if (
        document.activeElement instanceof HTMLElement &&
        dialog.contains(document.activeElement)
      ) {
        return;
      }
      // Landing on the close button lit its keyboard
      // ring as the dialog opened. When nothing comes before it, the
      // dialog itself takes focus; a field or control still gets it.
      const first = dialog.querySelector<HTMLElement>(TABBABLE_SELECTOR);
      if (!first || first.closest('[data-slot="dialog-close"]')) {
        dialog.focus({ preventScroll: true });
      } else {
        first.focus({ preventScroll: true });
      }
      return;
    }
    if (!open && wasOpenRef.current) {
      returnFocus(contentNodeRef.current);
    }
  }, [open, returnFocus]);

  // A dialog whose owner drops it while it is open never sees `open` turn false.
  React.useEffect(() => {
    if (!open) return undefined;
    const dialog = contentNodeRef.current;
    return () => {
      if (wasOpenRef.current && !dialog?.isConnected) returnFocus(dialog);
    };
  }, [open, returnFocus]);

  // The menu that opened this dialog still follows the pointer while it fades out,
  // and takes focus with it. Take it back.
  React.useEffect(() => {
    if (!open) return undefined;
    const handleFocusIn = (event: FocusEvent) => {
      const from = event.relatedTarget;
      if (
        event.target instanceof Element &&
        event.target.closest('[role="menu"][data-state="closed"]') &&
        from instanceof HTMLElement &&
        contentNodeRef.current?.contains(from)
      ) {
        from.focus({ preventScroll: true });
      }
    };
    document.addEventListener("focusin", handleFocusIn);
    return () => document.removeEventListener("focusin", handleFocusIn);
  }, [open]);

  // Top-most dialog handles Escape and in-dialog Tab focus cycling.
  React.useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopOpenDialog(dialogId)) return;

      if (event.key === "Escape") {
        const deferredFromLowerPopup = isEscapeDeferredToDialog(event);
        if (
          (event.defaultPrevented && !deferredFromLowerPopup) ||
          isImeKeyboardEvent(event)
        ) {
          return;
        }
        if (hasOpenFloatingPopupAbove(contentNodeRef.current)) return;
        let callerPrevented = false;
        const escapeEvent = deferredFromLowerPopup
          ? new Proxy(event, {
              get(target, prop) {
                if (prop === "defaultPrevented") return callerPrevented;
                if (prop === "preventDefault") {
                  return () => {
                    callerPrevented = true;
                    target.preventDefault();
                  };
                }
                const value = Reflect.get(target, prop, target);
                return typeof value === "function" ? value.bind(target) : value;
              }
            })
          : event;
        onEscapeKeyDownRef.current?.(escapeEvent);
        if (escapeEvent.defaultPrevented) return;
        event.preventDefault();
        const step = steps.at(-1);
        if (step) step.back();
        else setOpen(false);
        return;
      }

      if (event.key === "Tab" && modal && !event.defaultPrevented) {
        const dialog = contentNodeRef.current;
        if (!dialog) return;
        const active = document.activeElement as HTMLElement | null;
        if (active?.closest(OPEN_FLOATING_POPUP_SELECTOR)) return;
        const tabbables = getTabbableElements(dialog);
        if (tabbables.length === 0) {
          event.preventDefault();
          dialog.focus({ preventScroll: true });
          return;
        }
        const first = tabbables[0]!;
        const last = tabbables[tabbables.length - 1]!;
        if (event.shiftKey) {
          if (!active || !dialog.contains(active) || active === first || active === dialog) {
            event.preventDefault();
            last.focus({ preventScroll: true });
          }
        } else if (!active || !dialog.contains(active) || active === last) {
          event.preventDefault();
          first.focus({ preventScroll: true });
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [dialogId, modal, open, setOpen, steps]);

  const handleOverlayPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      overlayProps?.onPointerDown?.(event);
      if (event.defaultPrevented || !open || !isTopOpenDialog(dialogId)) return;
      // When an open menu/popover sits above the dialog, clicking the backdrop
      // dismisses that floating menu instead of also tearing down the dialog.
      if (hasOpenFloatingPopupAbove(contentNodeRef.current)) return;
      const pointerEvent = createOutsideEvent(
        "dialog.pointerDownOutside",
        event.nativeEvent
      );
      onPointerDownOutsideRef.current?.(pointerEvent);
      if (pointerEvent.defaultPrevented) return;
      onInteractOutsideRef.current?.(pointerEvent);
      if (pointerEvent.defaultPrevented) return;
      setOpen(false);
    },
    [dialogId, open, overlayProps, setOpen]
  );

  if ((inline && (!open || !parentPage.outlet)) || (!open && !present && !forceMount)) {
    return null;
  }

  const zIndexes = dialogLayerZIndexes[layer];

  const body = (
    <>
      <FloatingLayerProvider zIndex={zIndexes.popover}>
        {children}
      </FloatingLayerProvider>
      {showCloseButton && (
        <DialogClose asChild sound={closeSound}>
          <Button
            variant="ghost"
            className={cn(
              "absolute top-[var(--space-4)] right-[var(--space-4)] size-[var(--control-md)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] max-[641px]:size-11 max-[641px]:min-h-11 max-[641px]:min-w-11",
              closeButtonClassName
            )}
            size="icon-sm"
          >
            <CloseIcon />
            {closeLabel ? <span className="sr-only">{closeLabel}</span> : null}
          </Button>
        </DialogClose>
      )}
    </>
  );

  const content = (
    <>
      {withOverlay && !inline ? (
        <DialogOverlay
          {...overlayProps}
          onPointerDown={handleOverlayPointerDown}
          className={overlayClassName}
          style={{ zIndex: zIndexes.overlay, ...overlayProps?.style }}
        />
      ) : null}
      <div
        ref={contentRef}
        role="dialog"
        tabIndex={-1}
        aria-modal={modal}
        aria-labelledby={titleId}
        data-slot="dialog-content"
        data-state={open ? "open" : "closed"}
        data-modal={modal ? "true" : "false"}
        data-mobile-dialog-page={inline ? "" : undefined}
        className={cn(
          portaled ? "fixed" : "absolute",
          "dokod-dialog-surface nodrag pointer-events-none top-1/2 left-1/2 grid max-h-[calc(100dvh-48px)] w-full max-w-[calc(100%-2rem)] grid-cols-[minmax(0,1fr)] -translate-x-1/2 -translate-y-1/2 origin-center gap-[var(--space-4)] overflow-y-auto overscroll-contain rounded-[var(--radius-dialog)] bg-[var(--popover)] p-[var(--space-6)] type-small text-foreground shadow-[var(--shadow-dialog)] ring-1 ring-[var(--floating-edge)] outline-none [-webkit-app-region:no-drag] sm:max-w-[400px] data-[state=closed]:!pointer-events-none data-[state=open]:pointer-events-auto motion-reduce:animate-none max-[641px]:top-auto max-[641px]:bottom-[var(--dialog-viewport-bottom,0px)] max-[641px]:left-0 max-[641px]:max-h-[calc(var(--dialog-viewport-height,100dvh)-12px)] max-[641px]:max-w-none max-[641px]:translate-x-0 max-[641px]:translate-y-0 max-[641px]:overflow-y-auto max-[641px]:rounded-b-none max-[641px]:p-5 max-[641px]:pb-[max(20px,env(safe-area-inset-bottom))]",
          className
        )}
        style={{ zIndex: zIndexes.content, ...style }}
        {...props}
      >
        {mobile && mobileMenuNavigation === "contained" ? (
          <MobileMenuPage
            replaceParent={inline ? parentPage.setForward : undefined}
          >
            {body}
          </MobileMenuPage>
        ) : (
          body
        )}
      </div>
    </>
  );

  if (!portaled && !inline) {
    return content;
  }

  return (
    <DialogPortal container={inline ? parentPage.outlet : undefined}>
      {content}
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex min-w-0 flex-col gap-[var(--space-1)] pr-8", className)}
      {...props}
    />
  );
}

function DialogFooter({
  className,
  closeLabel,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  closeLabel?: React.ReactNode;
  showCloseButton?: boolean;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-col-reverse gap-[var(--space-2)] pt-[var(--space-1)] min-[641px]:flex-row min-[641px]:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && closeLabel && (
        <DialogClose asChild>
          <Button variant="ghost" size="dialog">
            {closeLabel}
          </Button>
        </DialogClose>
      )}
    </div>
  );
}

function DialogTitle({
  className,
  id,
  ...props
}: React.ComponentProps<"h2">) {
  const { titleId } = React.useContext(DialogContext);
  return (
    <h2
      id={id ?? titleId}
      data-slot="dialog-title"
      className={cn(
        "m-0 min-w-0 [overflow-wrap:anywhere] text-[length:var(--text-lead)] leading-[var(--text-lead--line-height)] font-semibold tracking-normal text-foreground",
        className
      )}
      {...props}
    />
  );
}

function DialogDescription({
  className,
  id,
  ...props
}: React.ComponentProps<"p">) {
  const { descriptionId, registerDescription } = React.useContext(DialogContext);
  const resolvedId = id ?? descriptionId;
  React.useLayoutEffect(() => {
    registerDescription(true, resolvedId);
    return () => registerDescription(false);
  }, [registerDescription, resolvedId]);
  return (
    <p
      id={resolvedId}
      data-slot="dialog-description"
      className={cn(
        "m-0 min-w-0 [overflow-wrap:anywhere] type-small text-text-secondary *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
  useDialogStep
};
