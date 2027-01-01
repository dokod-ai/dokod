import * as React from "react";
import { Tooltip as TooltipPrimitive } from "radix-ui";

import { cn } from "#lib/utils";
import { useMobileSheetViewport } from "../../lib/mobile-sheet";
import { HOVER_OPEN_DELAY_MS } from "../../lib/hover-timing";

const HasTooltipProviderContext = React.createContext(false);
const TooltipMobileContext = React.createContext<boolean | null>(null);

interface TooltipOncePerVisitScope {
  canShow(key: string): boolean;
  markShown(key: string): void;
  reset(): void;
}

const TooltipOncePerVisitContext =
  React.createContext<TooltipOncePerVisitScope | null>(null);

function createTooltipOncePerVisitScope(): TooltipOncePerVisitScope {
  const shownKeys = new Set<string>();
  return {
    canShow: (key) => !shownKeys.has(key),
    markShown: (key) => {
      shownKeys.add(key);
    },
    reset: () => {
      shownKeys.clear();
    }
  };
}

function TooltipOncePerVisitProvider({
  scope,
  children
}: {
  scope: TooltipOncePerVisitScope | null;
  children: React.ReactNode;
}) {
  return (
    <TooltipOncePerVisitContext.Provider value={scope}>
      {children}
    </TooltipOncePerVisitContext.Provider>
  );
}

function useTooltipOncePerVisitScope(): TooltipOncePerVisitScope | null {
  return React.useContext(TooltipOncePerVisitContext);
}

const TOOLTIP_CONTENT_BASE_CLASS =
  "nodrag [-webkit-app-region:no-drag] inline-flex w-fit origin-(--radix-tooltip-content-transform-origin) items-center outline-none data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1 data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0 data-[state=delayed-open]:zoom-in-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 data-[state=instant-open]:animate-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=closed]:duration-75 data-[state=closed]:fill-mode-forwards motion-reduce:animate-none";
const TOOLTIP_CONTENT_PILL_CLASS = cn(
  TOOLTIP_CONTENT_BASE_CLASS,
  "min-w-0 max-w-[min(360px,calc(100vw-24px))] gap-[var(--space-1)] rounded-full bg-[var(--tooltip-pill-bg)] px-2.5 py-1 text-[11.5px] font-medium leading-4 text-[var(--tooltip-pill-fg)] [overflow-wrap:anywhere] shadow-[var(--tooltip-pill-shadow)] ring-1 ring-[var(--tooltip-pill-ring)] duration-100"
);
// Keep the 24px single-line pill. Transparent edges reserve the same inset
// even while the label scrolls, so glyphs never touch the top or bottom.
const TOOLTIP_CONTENT_TEXT_CLASS = cn(
  TOOLTIP_CONTENT_PILL_CLASS,
  "dokod-text-tooltip block overflow-y-auto overscroll-contain rounded-[var(--radius-card)] py-0"
);
const TOOLTIP_CONTENT_CARD_CLASS = cn(
  TOOLTIP_CONTENT_BASE_CLASS,
  "type-meta min-w-0 max-w-xs gap-[var(--space-2)] rounded-[var(--radius-card)] bg-[var(--background-fronted)] px-[var(--space-2)] py-[var(--space-1)] text-[var(--text-primary)] [overflow-wrap:anywhere] shadow-[var(--shadow-panel)] ring-1 ring-[var(--floating-edge)] duration-100"
);
const DEFAULT_TOOLTIP_STYLE: React.CSSProperties = {
  zIndex: "var(--z-tooltip, 100700)"
};

function useHasTooltipProvider(): boolean {
  return React.useContext(HasTooltipProviderContext);
}

function TooltipProvider({
  delayDuration = HOVER_OPEN_DELAY_MS,
  skipDelayDuration = 350,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return (
    <HasTooltipProviderContext.Provider value={true}>
      <TooltipPrimitive.Provider
        data-slot="tooltip-provider"
        delayDuration={delayDuration}
        skipDelayDuration={skipDelayDuration}
        {...props}
      />
    </HasTooltipProviderContext.Provider>
  );
}

function Tooltip({
  open,
  defaultOpen = false,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const mobile = useMobileSheetViewport();
  const hasProvider = React.useContext(HasTooltipProviderContext);
  const [localOpen, setLocalOpen] = React.useState(defaultOpen);
  const root = (
    <TooltipMobileContext.Provider value={mobile}>
      <TooltipPrimitive.Root
        data-slot="tooltip"
        {...props}
        open={!mobile && (open ?? localOpen)}
        onOpenChange={(nextOpen) => {
          if (mobile) return;
          setLocalOpen(nextOpen);
          onOpenChange?.(nextOpen);
        }}
      />
    </TooltipMobileContext.Provider>
  );
  return hasProvider ? (
    root
  ) : (
    <HasTooltipProviderContext.Provider value={true}>
      <TooltipPrimitive.Provider delayDuration={HOVER_OPEN_DELAY_MS} skipDelayDuration={350}>
        {root}
      </TooltipPrimitive.Provider>
    </HasTooltipProviderContext.Provider>
  );
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipPortal({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Portal>) {
  return <TooltipPrimitive.Portal data-slot="tooltip-portal" {...props} />;
}

type TooltipVariant = "pill" | "card";

function TooltipContent({
  className,
  sideOffset = 6,
  collisionPadding = 8,
  variant = "pill",
  portalContainer,
  children,
  style,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content> & {
  variant?: TooltipVariant;
  portalContainer?: HTMLElement | null;
}) {
  const contextMobile = React.useContext(TooltipMobileContext);
  if (contextMobile === true) return null;

  const baseClass =
    variant === "card"
      ? TOOLTIP_CONTENT_CARD_CLASS
      : typeof children === "string"
        ? TOOLTIP_CONTENT_TEXT_CLASS
        : TOOLTIP_CONTENT_PILL_CLASS;
  const resolvedClassName = className ? cn(baseClass, className) : baseClass;

  return (
    <TooltipPortal container={portalContainer ?? undefined}>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        data-variant={variant}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={resolvedClassName}
        style={style ? { ...DEFAULT_TOOLTIP_STYLE, ...style } : DEFAULT_TOOLTIP_STYLE}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPortal>
  );
}

type TooltipSide = React.ComponentProps<typeof TooltipContent>["side"];
type TooltipAlign = React.ComponentProps<typeof TooltipContent>["align"];

/** Fast, dark-pill hover tooltip that replaces slow native browser `title` boxes. */
function QuickTooltip({
  label,
  side = "bottom",
  align = "center",
  sideOffset = 6,
  delayDuration,
  disableHoverableContent,
  contentClassName,
  portalContainer,
  open,
  onOpenChange,
  disabled = false,
  onceKey,
  children
}: {
  label: React.ReactNode;
  side?: TooltipSide;
  align?: TooltipAlign;
  sideOffset?: number;
  delayDuration?: number;
  disableHoverableContent?: boolean;
  contentClassName?: string;
  portalContainer?: HTMLElement | null;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  disabled?: boolean;
  onceKey?: string | false;
  children: React.ReactElement;
}) {
  const visitScope = React.useContext(TooltipOncePerVisitContext);
  const resolvedOnceKey =
    onceKey === false
      ? null
      : (onceKey ?? (typeof label === "string" ? label : null));
  // While disabled (for example while the trigger's own popover is open),
  // hovering must not queue an open that flashes the tooltip once re-enabled.
  const [localOpen, setLocalOpen] = React.useState(false);
  React.useEffect(() => {
    if (disabled) setLocalOpen(false);
  }, [disabled]);
  const resolvedOpen = disabled ? false : (open ?? localOpen);
  React.useEffect(() => {
    if (resolvedOpen && resolvedOnceKey && visitScope) {
      visitScope.markShown(resolvedOnceKey);
    }
  }, [resolvedOpen, resolvedOnceKey, visitScope]);
  if (!label) return children;
  return (
    <Tooltip
      delayDuration={delayDuration}
      disableHoverableContent={disableHoverableContent}
      open={resolvedOpen}
      onOpenChange={(nextOpen) => {
        if (disabled && nextOpen) return;
        if (
          nextOpen &&
          !resolvedOpen &&
          resolvedOnceKey &&
          visitScope &&
          !visitScope.canShow(resolvedOnceKey)
        ) {
          setLocalOpen(false);
          onOpenChange?.(false);
          return;
        }
        setLocalOpen(nextOpen);
        onOpenChange?.(nextOpen);
      }}
    >
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        className={contentClassName}
        portalContainer={portalContainer}
      >
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

export {
  QuickTooltip,
  Tooltip,
  TooltipContent,
  TooltipOncePerVisitProvider,
  TooltipProvider,
  TooltipTrigger,
  createTooltipOncePerVisitScope,
  useHasTooltipProvider,
  useTooltipOncePerVisitScope,
  type TooltipAlign,
  type TooltipOncePerVisitScope,
  type TooltipSide
};
