import * as React from "react";
import { createPortal } from "react-dom";
import { Slot } from "radix-ui";
import { Drawer as DrawerPrimitive } from "vaul";

import { cn, isImeKeyboardEvent } from "#lib/utils";
import { playUiSound, type UiSoundEffect } from "#sound";
import { MobileMenuPage, useMobileMenuPage } from "../../lib/mobile-menu-page";
import { useMobileSheetViewport } from "../../lib/mobile-sheet";
import { FloatingLayerProvider } from "../../lib/floating-layer";

const DRAWER_ANIMATION_MS = 240;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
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

interface DrawerStateContextValue {
  direction: "top" | "bottom" | "left" | "right";
  open: boolean;
  modal: boolean;
  dismissible: boolean;
  handleOnly: boolean;
  autoFocus: boolean;
  container?: HTMLElement | null;
  titleId: string;
  descriptionId: string;
  hasDescription: boolean;
  registerDescription: (mounted: boolean) => void;
  requestClose: () => void;
}

const DrawerStateContext = React.createContext<DrawerStateContextValue>({
  direction: "bottom",
  open: false,
  modal: true,
  dismissible: true,
  handleOnly: false,
  autoFocus: false,
  container: undefined,
  titleId: "",
  descriptionId: "",
  hasDescription: false,
  registerDescription: () => {},
  requestClose: () => {}
});

function Drawer({
  direction = "bottom",
  open,
  defaultOpen = false,
  modal = true,
  dismissible = true,
  handleOnly = false,
  autoFocus = false,
  container,
  onOpenChange,
  onClose,
  onAnimationEnd,
  children,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Root>) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen);
  const currentOpen = open ?? uncontrolledOpen;
  const drawerId = React.useId();
  const titleId = `${drawerId}-title`;
  const descriptionId = `${drawerId}-description`;
  const [hasDescription, setHasDescription] = React.useState(false);

  const onAnimationEndRef = React.useRef(onAnimationEnd);
  onAnimationEndRef.current = onAnimationEnd;
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;
  const prevOpenRef = React.useRef(currentOpen);

  // Vaul omits `modal={false}` on its internal Radix Dialog.Root, which leaves
  // `document.body.style.pointerEvents = "none"` and traps focus when a
  // controlled non-modal drawer opens. Non-modal drawers also avoid Radix
  // DialogPrimitive so opening/closing a split side panel never prepends
  // FocusGuards to `document.body` (which invalidates the full document tree).
  React.useEffect(() => {
    if (modal || typeof document === "undefined") return;
    if (
      document.body.style.pointerEvents === "none" &&
      !document.querySelector(
        '[data-slot="dialog-overlay"], [data-slot="drawer-overlay"], [data-slot="alert-dialog-overlay"]'
      )
    ) {
      document.body.style.removeProperty("pointer-events");
    }
  }, [modal, currentOpen]);

  React.useEffect(() => {
    if (modal) {
      prevOpenRef.current = currentOpen;
      return;
    }
    if (prevOpenRef.current === currentOpen) return;
    prevOpenRef.current = currentOpen;
    if (!currentOpen) {
      onCloseRef.current?.();
    }
    const timer = window.setTimeout(() => {
      onAnimationEndRef.current?.(currentOpen);
    }, DRAWER_ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [modal, currentOpen]);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      if (!dismissible && !nextOpen) return;
      if (open === undefined) setUncontrolledOpen(nextOpen);
      onOpenChange?.(nextOpen);
    },
    [dismissible, onOpenChange, open]
  );

  const requestClose = React.useCallback(() => {
    handleOpenChange(false);
  }, [handleOpenChange]);

  const registerDescription = React.useCallback((mounted: boolean) => {
    setHasDescription(mounted);
  }, []);

  const contextValue = React.useMemo<DrawerStateContextValue>(
    () => ({
      direction,
      open: currentOpen,
      modal,
      dismissible,
      handleOnly,
      autoFocus,
      container,
      titleId,
      descriptionId,
      hasDescription,
      registerDescription,
      requestClose
    }),
    [
      autoFocus,
      container,
      currentOpen,
      descriptionId,
      direction,
      dismissible,
      handleOnly,
      hasDescription,
      modal,
      registerDescription,
      requestClose,
      titleId
    ]
  );

  return (
    <DrawerStateContext.Provider value={contextValue}>
      {modal ? (
        <DrawerPrimitive.Root
          data-slot="drawer"
          direction={direction}
          defaultOpen={defaultOpen}
          modal={modal}
          dismissible={dismissible}
          handleOnly={handleOnly}
          autoFocus={autoFocus}
          container={container}
          open={currentOpen}
          onOpenChange={handleOpenChange}
          onClose={onClose}
          onAnimationEnd={onAnimationEnd}
          {...props}
        >
          {children}
        </DrawerPrimitive.Root>
      ) : (
        children
      )}
    </DrawerStateContext.Provider>
  );
}

function DrawerPortal({
  container,
  children,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Portal>) {
  const { modal, container: rootContainer } =
    React.useContext(DrawerStateContext);
  const resolvedContainer = container ?? rootContainer;
  if (!modal) {
    if (typeof document === "undefined") return null;
    return createPortal(children, resolvedContainer ?? document.body);
  }
  return (
    <DrawerPrimitive.Portal
      data-slot="drawer-portal"
      container={resolvedContainer}
      {...props}
    >
      {children}
    </DrawerPrimitive.Portal>
  );
}

function DrawerClose({
  asChild,
  onClick,
  sound = "off",
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Close> & {
  /** Optional Web Audio cue played on close (defaults to `"off"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}) {
  const { modal, requestClose } = React.useContext(DrawerStateContext);
  const dataSound = sound === false ? "none" : sound;
  if (!modal) {
    const Comp = asChild ? Slot.Root : "button";
    return (
      <Comp
        data-slot="drawer-close"
        data-sound={dataSound}
        type={asChild ? undefined : "button"}
        onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
          if (!props.disabled && sound !== false) {
            playUiSound(sound, { event });
          }
          onClick?.(event);
          if (!event.defaultPrevented) {
            requestClose();
          }
        }}
        {...props}
      />
    );
  }
  return (
    <DrawerPrimitive.Close
      data-slot="drawer-close"
      data-sound={dataSound}
      asChild={asChild}
      onClick={(event) => {
        if (!props.disabled && sound !== false) {
          playUiSound(sound, { event });
        }
        onClick?.(event);
      }}
      {...props}
    />
  );
}

function DrawerOverlay({
  className,
  style,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Overlay>) {
  const { modal } = React.useContext(DrawerStateContext);
  if (!modal) return null;
  return (
    <DrawerPrimitive.Overlay
      data-slot="drawer-overlay"
      className={cn(
        "nodrag [-webkit-app-region:no-drag] fixed inset-0 isolate bg-[var(--backdrop)] duration-[var(--duration-press)] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:duration-[var(--duration-tactile)] data-[state=closed]:fill-mode-forwards data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:duration-[var(--duration-overlay)] motion-reduce:animate-none",
        className
      )}
      style={{ zIndex: "var(--z-dialog-overlay)", ...style }}
      {...props}
    />
  );
}

function NonModalDrawerContent({
  ref,
  className,
  style,
  resolvedContainer,
  keepMounted = false,
  onEscapeKeyDown,
  onOpenAutoFocus,
  onCloseAutoFocus,
  children,
  ...props
}: Omit<
  React.ComponentProps<typeof DrawerPrimitive.Content>,
  "onPointerDownOutside" | "onFocusOutside" | "onInteractOutside"
> & {
  resolvedContainer?: React.ComponentProps<
    typeof DrawerPrimitive.Portal
  >["container"];
  keepMounted?: boolean;
}) {
  const {
    direction,
    open,
    dismissible,
    autoFocus,
    titleId,
    descriptionId,
    hasDescription,
    requestClose
  } = React.useContext(DrawerStateContext);
  const dataAttrs = props as Record<string, unknown>;
  const immediateUnmountOnClose =
    (dataAttrs["data-split-mode"] === "true" &&
      dataAttrs["data-split-edge"] !== "true") ||
    prefersReducedMotion();

  const [present, setPresent] = React.useState(open);
  const contentNodeRef = React.useRef<HTMLDivElement | null>(null);
  const previousFocusRef = React.useRef<HTMLElement | null>(null);
  const wasOpenRef = React.useRef(false);
  const onOpenAutoFocusRef = React.useRef(onOpenAutoFocus);
  onOpenAutoFocusRef.current = onOpenAutoFocus;
  const onCloseAutoFocusRef = React.useRef(onCloseAutoFocus);
  onCloseAutoFocusRef.current = onCloseAutoFocus;
  const onEscapeKeyDownRef = React.useRef(onEscapeKeyDown);
  onEscapeKeyDownRef.current = onEscapeKeyDown;

  React.useLayoutEffect(() => {
    if (open) {
      setPresent(true);
      return;
    }
    if (!present) return;
    if (immediateUnmountOnClose) {
      // Hide visually before paint (display: none below) and defer heavy React
      // subtree teardown until after the split-pane closing transition settles
      // so unmounting ProseMirror/transcript DOM never stalls closing frames.
      const timer = window.setTimeout(() => setPresent(false), DRAWER_ANIMATION_MS);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => setPresent(false), DRAWER_ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [immediateUnmountOnClose, open, present]);

  React.useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      previousFocusRef.current =
        typeof document !== "undefined" &&
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      // Defer auto-focus until after Frame 1 paints so `.focus()` never forces a
      // synchronous full-document layout before the opening animation starts.
      let frame2: number | null = null;
      const frame1 = window.requestAnimationFrame(() => {
        frame2 = window.requestAnimationFrame(() => {
          frame2 = null;
          const node = contentNodeRef.current;
          if (!node || !node.isConnected) return;
          const focusEvent = createSyntheticFocusEvent(node);
          onOpenAutoFocusRef.current?.(focusEvent);
          if (!focusEvent.defaultPrevented && autoFocus) {
            node.focus({ preventScroll: true });
          }
        });
      });
      return () => {
        window.cancelAnimationFrame(frame1);
        if (frame2 !== null) window.cancelAnimationFrame(frame2);
      };
    }
    if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      let frame2: number | null = null;
      const frame1 = window.requestAnimationFrame(() => {
        frame2 = window.requestAnimationFrame(() => {
          frame2 = null;
          const node = contentNodeRef.current;
          const closeEvent = createSyntheticFocusEvent(node);
          onCloseAutoFocusRef.current?.(closeEvent);
          const active =
            typeof document !== "undefined" ? document.activeElement : null;
          const focusStillInsideOrBody =
            !active ||
            active === document.body ||
            Boolean(node && node.contains(active));
          if (
            !closeEvent.defaultPrevented &&
            focusStillInsideOrBody &&
            prev?.isConnected
          ) {
            prev.focus({ preventScroll: true });
          }
        });
      });
      return () => {
        window.cancelAnimationFrame(frame1);
        if (frame2 !== null) window.cancelAnimationFrame(frame2);
      };
    }
  }, [autoFocus, open]);

  React.useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        isImeKeyboardEvent(event) ||
        !dismissible
      ) {
        return;
      }
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"]:not([data-modal="false"]), [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"]'
        )
      ) {
        return;
      }
      onEscapeKeyDownRef.current?.(event);
      if (event.defaultPrevented) return;
      event.preventDefault();
      requestClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [dismissible, open, requestClose]);

  const setComposedRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      contentNodeRef.current = node;
      if (typeof ref === "function") {
        ref(node);
      } else if (ref && typeof ref === "object") {
        (ref as { current: HTMLDivElement | null }).current = node;
      }
    },
    [ref]
  );

  if (!open && !present && !keepMounted) return null;

  const hidden = !open && (immediateUnmountOnClose || !present);
  const resolvedStyle = hidden ? { ...style, display: "none" } : style;

  return (
    <DrawerPortal data-slot="drawer-portal" container={resolvedContainer}>
      <div
        ref={setComposedRef}
        role={hidden ? undefined : "dialog"}
        aria-modal={hidden ? undefined : false}
        aria-labelledby={titleId}
        aria-describedby={hasDescription ? descriptionId : undefined}
        aria-hidden={hidden || undefined}
        data-slot="drawer-content"
        data-modal="false"
        data-state={open ? "open" : "closed"}
        data-vaul-drawer=""
        data-vaul-drawer-direction={direction}
        data-vaul-delayed-snap-points="false"
        data-vaul-snap-points="false"
        data-vaul-custom-container={resolvedContainer ? "true" : "false"}
        data-vaul-animate="true"
        className={className}
        style={resolvedStyle}
        {...props}
      >
        {children}
      </div>
    </DrawerPortal>
  );
}

function DrawerContent({
  ref,
  className,
  onEscapeKeyDown,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onPointerDownOutside,
  onFocusOutside,
  onInteractOutside,
  children,
  portalContainer,
  withOverlay = true,
  keepMounted = false,
  style,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Content> & {
  portalContainer?: React.ComponentProps<
    typeof DrawerPrimitive.Portal
  >["container"];
  withOverlay?: boolean;
  /** Non-modal drawers only: stay mounted but hidden while closed, so scroll and drafts survive. */
  keepMounted?: boolean;
}) {
  const mobile = useMobileSheetViewport();
  const {
    direction,
    open,
    modal,
    handleOnly,
    container: rootContainer
  } = React.useContext(DrawerStateContext);
  const parentPage = useMobileMenuPage();
  const inline = mobile && direction === "bottom" && parentPage !== null;
  if (inline && (!open || !parentPage.outlet)) return null;

  const resolvedContainer = inline
    ? parentPage.outlet
    : (portalContainer ?? rootContainer);
  const contentClassName = cn(
    "group/drawer-content nodrag [-webkit-app-region:no-drag] fixed flex h-auto flex-col bg-background-fronted type-small text-foreground shadow-[var(--shadow-panel)] ring-1 ring-[var(--floating-edge)] outline-none",
    "data-[vaul-drawer-direction=bottom]:inset-x-0 data-[vaul-drawer-direction=bottom]:bottom-0 data-[vaul-drawer-direction=bottom]:mt-24 data-[vaul-drawer-direction=bottom]:max-h-[80vh] data-[vaul-drawer-direction=bottom]:rounded-t-[var(--radius-dialog)]",
    "data-[vaul-drawer-direction=left]:inset-y-0 data-[vaul-drawer-direction=left]:left-0 data-[vaul-drawer-direction=left]:w-3/4 data-[vaul-drawer-direction=left]:rounded-r-[var(--radius-dialog)] data-[vaul-drawer-direction=left]:sm:max-w-sm",
    "data-[vaul-drawer-direction=right]:inset-y-0 data-[vaul-drawer-direction=right]:right-0 data-[vaul-drawer-direction=right]:w-3/4 data-[vaul-drawer-direction=right]:rounded-l-[var(--radius-dialog)] data-[vaul-drawer-direction=right]:sm:max-w-sm",
    "data-[vaul-drawer-direction=top]:inset-x-0 data-[vaul-drawer-direction=top]:top-0 data-[vaul-drawer-direction=top]:mb-24 data-[vaul-drawer-direction=top]:max-h-[80vh] data-[vaul-drawer-direction=top]:rounded-b-[var(--radius-dialog)]",
    className
  );
  const contentStyle: React.CSSProperties = {
    zIndex: modal ? "var(--z-dialog)" : "var(--z-panel)",
    ...(!modal || handleOnly
      ? {
          userSelect: "text",
          WebkitUserSelect: "text",
          touchAction: "auto"
        }
      : undefined),
    ...style
  };
  const body = (
    <FloatingLayerProvider
      zIndex={modal ? "var(--z-dialog-popover)" : "var(--z-panel-popover)"}
    >
      {mobile && direction === "bottom" ? (
        <MobileMenuPage
          replaceParent={inline ? parentPage.setForward : undefined}
        >
          {children}
        </MobileMenuPage>
      ) : (
        children
      )}
    </FloatingLayerProvider>
  );

  if (!modal) {
    return (
      <NonModalDrawerContent
        ref={ref}
        resolvedContainer={resolvedContainer}
        keepMounted={keepMounted}
        data-mobile-dialog-page={inline ? "" : undefined}
        onEscapeKeyDown={onEscapeKeyDown}
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}
        className={contentClassName}
        style={contentStyle}
        {...props}
      >
        {body}
      </NonModalDrawerContent>
    );
  }

  return (
    <DrawerPortal data-slot="drawer-portal" container={resolvedContainer}>
      {withOverlay && !inline ? <DrawerOverlay /> : null}
      <DrawerPrimitive.Content
        ref={ref}
        onEscapeKeyDown={(event) => {
          if (isImeKeyboardEvent(event)) {
            event.preventDefault();
            return;
          }
          onEscapeKeyDown?.(event);
        }}
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}
        onPointerDownOutside={onPointerDownOutside}
        onFocusOutside={onFocusOutside}
        onInteractOutside={onInteractOutside}
        data-slot="drawer-content"
        data-modal="true"
        data-mobile-dialog-page={inline ? "" : undefined}
        className={contentClassName}
        style={contentStyle}
        {...props}
      >
        {!inline && direction === "bottom" && (
          <DrawerPrimitive.Handle
            preventCycle
            style={{ background: "var(--line-2)", opacity: 1 }}
            className="mx-auto mt-4 hidden h-1 w-[100px] shrink-0 rounded-full bg-muted group-data-[vaul-drawer-direction=bottom]/drawer-content:block"
          />
        )}
        {body}
      </DrawerPrimitive.Content>
    </DrawerPortal>
  );
}

function DrawerHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="drawer-header"
      className={cn(
        "flex flex-col gap-[var(--space-1)] p-[var(--space-4)] group-data-[vaul-drawer-direction=bottom]/drawer-content:text-center group-data-[vaul-drawer-direction=top]/drawer-content:text-center md:text-left",
        className
      )}
      {...props}
    />
  );
}

function DrawerTitle({
  className,
  id,
  asChild,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Title>) {
  const { modal, titleId } = React.useContext(DrawerStateContext);
  if (!modal) {
    const Comp = asChild ? Slot.Root : "h2";
    return (
      <Comp
        id={id ?? titleId}
        data-slot="drawer-title"
        className={cn("type-title text-foreground", className)}
        {...props}
      />
    );
  }
  return (
    <DrawerPrimitive.Title
      id={id}
      asChild={asChild}
      data-slot="drawer-title"
      className={cn("type-title text-foreground", className)}
      {...props}
    />
  );
}

function DrawerDescription({
  className,
  id,
  asChild,
  ...props
}: React.ComponentProps<typeof DrawerPrimitive.Description>) {
  const { modal, descriptionId, registerDescription } =
    React.useContext(DrawerStateContext);
  React.useEffect(() => {
    if (modal) return;
    registerDescription(true);
    return () => registerDescription(false);
  }, [modal, registerDescription]);
  if (!modal) {
    const Comp = asChild ? Slot.Root : "p";
    return (
      <Comp
        id={id ?? descriptionId}
        data-slot="drawer-description"
        className={cn("type-small text-[var(--text-secondary)]", className)}
        {...props}
      />
    );
  }
  return (
    <DrawerPrimitive.Description
      id={id}
      asChild={asChild}
      data-slot="drawer-description"
      className={cn("type-small text-[var(--text-secondary)]", className)}
      {...props}
    />
  );
}

export {
  Drawer,
  DrawerClose,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle
};
