import * as React from "react";
import { DropdownMenu as DropdownMenuPrimitive } from "radix-ui";

import {
  ArrowRightIcon,
  CheckIcon,
  CheckLinedIcon,
  MinimaxLinedIcon
} from "#icons/system-icons";
import { cn, isImeKeyboardEvent } from "#lib/utils";
import { playUiSound, type UiSoundEffect } from "#sound";
import {
  MobileMenuPage,
  MobileSubmenuPage,
  useMobileMenuPage,
  type MobileMenuNavigation
} from "../../lib/mobile-menu-page";
import { useComposedRefs } from "../../lib/compose-refs";
import {
  hasOpenDialogAbove,
  markEscapeDeferredToDialog,
  useFloatingLayerZIndex
} from "../../lib/floating-layer";
import {
  MobileSheetHandle,
  MobileSheetLayer,
  dismissTopmostLayer,
  useMobileSheetDismissGesture,
  useMobileSheetViewport
} from "../../lib/mobile-sheet";
import {
  MenuSurface,
  type MenuSurfaceVariant,
  menuItemClassName,
  menuItemIndicatorClassName,
  menuItemWithIndicatorClassName
} from "../menu-surface";

interface DropdownMenuSoundContextValue {
  readonly triggerSoundRef: React.MutableRefObject<UiSoundEffect | false>;
}

const DropdownMenuSoundContext =
  React.createContext<DropdownMenuSoundContextValue | null>(null);

function DropdownMenu({
  modal = false,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  const triggerSoundRef = React.useRef<UiSoundEffect | false>("tick");
  const soundContextValue = React.useMemo<DropdownMenuSoundContextValue>(
    () => ({ triggerSoundRef }),
    []
  );

  return (
    <DropdownMenuSoundContext.Provider value={soundContextValue}>
      <DropdownMenuPrimitive.Root
        data-slot="dropdown-menu"
        modal={modal}
        onOpenChange={(nextOpen) => {
          if (nextOpen && triggerSoundRef.current !== false) {
            playUiSound(triggerSoundRef.current);
          }
          onOpenChange?.(nextOpen);
        }}
        {...props}
      />
    </DropdownMenuSoundContext.Provider>
  );
}

function DropdownMenuTrigger({
  sound = "tick",
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger> & {
  /** Optional Web Audio cue played when the menu actually opens (defaults to `"tick"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}) {
  const soundContext = React.useContext(DropdownMenuSoundContext);
  if (soundContext) {
    soundContext.triggerSoundRef.current = sound;
  }

  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      data-sound="none"
      {...props}
    />
  );
}

const DropdownMenuPortalContext = React.createContext<
  HTMLElement | null | undefined
>(undefined);

function DropdownMenuContent({
  className,
  children,
  onEscapeKeyDown,
  align = "start",
  sideOffset = 8,
  style,
  surfaceVariant = "default",
  mobilePresentation = "sheet",
  mobileNavigation,
  mobileNesting = "page",
  portalContainer,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content> & {
  surfaceVariant?: MenuSurfaceVariant;
  mobilePresentation?: "sheet" | "anchored";
  mobileNesting?: "page" | "floating";
  mobileNavigation?: MobileMenuNavigation & { onBack: () => void };
  portalContainer?: HTMLElement | null;
}) {
  const zIndex = useFloatingLayerZIndex();
  const mobile = useMobileSheetViewport();
  const sheet = mobile && mobilePresentation === "sheet";
  const parentPage = useMobileMenuPage();
  const inline = mobile && parentPage !== null && mobileNesting === "page";
  const contentElRef = React.useRef<HTMLDivElement | null>(null);
  const sheetGestureRef = useMobileSheetDismissGesture(
    mobile,
    dismissTopmostLayer,
    { draggable: sheet && !inline }
  );
  const composedContentRef = useComposedRefs(sheetGestureRef, contentElRef);

  const content = (
    <DropdownMenuPrimitive.Content
      asChild
      data-slot="dropdown-menu-content"
      collisionPadding={mobile ? 12 : undefined}
      align={align}
      sideOffset={sideOffset}
      onEscapeKeyDown={(event) => {
        if (isImeKeyboardEvent(event)) {
          event.preventDefault();
          return;
        }
        if (hasOpenDialogAbove(contentElRef.current)) {
          markEscapeDeferredToDialog(event);
          event.preventDefault();
          return;
        }
        onEscapeKeyDown?.(event);
      }}
      {...props}
    >
      <MenuSurface
        ref={composedContentRef}
        data-slot="dropdown-menu-content"
        data-mobile-sheet={sheet && !inline ? "" : undefined}
        data-mobile-anchored={mobile && !sheet && !inline ? "" : undefined}
        data-mobile-menu-subpage={inline ? "" : undefined}
        className={cn(
          "z-50 max-h-(--radix-dropdown-menu-content-available-height) w-(--radix-dropdown-menu-trigger-width) min-w-32 origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto max-[640px]:max-w-[calc(100vw-24px)]",
          className
        )}
        style={{ zIndex, ...style }}
        variant={surfaceVariant}
      >
        {sheet && !inline ? <MobileSheetHandle /> : null}
        {inline && mobileNavigation ? (
          <MobileSubmenuPage
            navigation={mobileNavigation}
            setForward={parentPage.setForward}
            onBack={mobileNavigation.onBack}
          >
            {children}
          </MobileSubmenuPage>
        ) : mobile ? (
          <MobileMenuPage>{children}</MobileMenuPage>
        ) : (
          children
        )}
      </MenuSurface>
    </DropdownMenuPrimitive.Content>
  );

  // Nested floating menus must remain inside the parent dialog focus scope.
  const contained = mobile && parentPage !== null && (inline || !sheet);
  if (contained && !parentPage.outlet) return null;
  return (
    <DropdownMenuPortalContext.Provider value={portalContainer}>
      <DropdownMenuPrimitive.Portal
        container={portalContainer ?? (contained ? parentPage.outlet : undefined)}
      >
        {sheet && !inline ? (
          <MobileSheetLayer zIndex={zIndex}>{content}</MobileSheetLayer>
        ) : (
          content
        )}
      </DropdownMenuPrimitive.Portal>
    </DropdownMenuPortalContext.Provider>
  );
}

function DropdownMenuGroup({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return (
    <DropdownMenuPrimitive.Group
      data-slot="dropdown-menu-group"
      className={cn("flex flex-col gap-[var(--space-1)]", className)}
      {...props}
    />
  );
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  sound = "detent",
  onSelect,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean;
  variant?: "default" | "destructive";
  /** Optional Web Audio cue played on select (defaults to `"detent"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-inset={inset}
      data-slot="dropdown-menu-item"
      data-variant={variant}
      data-sound={sound === false ? "none" : sound}
      className={cn(
        "group/dropdown-menu-item",
        menuItemClassName,
        "data-inset:pl-9 data-[variant=destructive]:text-[var(--state-danger)] data-[variant=destructive]:focus:bg-[var(--on-danger)] data-[variant=destructive]:focus:text-[var(--state-danger)] data-[variant=destructive]:hover:bg-[var(--on-danger)] data-[variant=destructive]:hover:text-[var(--state-danger)] data-[variant=destructive]:*:[svg]:text-[var(--state-danger)]",
        className
      )}
      onSelect={(event) => {
        if (!props.disabled && sound !== false) {
          playUiSound(sound, { event });
        }
        onSelect?.(event);
      }}
      {...props}
    />
  );
}

type DropdownMenuCheckboxItemProps = React.ComponentProps<
  typeof DropdownMenuPrimitive.CheckboxItem
> & {
  inset?: boolean;
  /** Optional Web Audio cue played on select (defaults to `"detent"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
} & (
    | {
        indicatorVariant?: "check";
        indicatorTone?: never;
      }
    | {
        indicatorVariant: "checkbox";
        indicatorTone?: "neutral" | "accent";
      }
  );

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  indicatorVariant = "check",
  indicatorTone = "neutral",
  inset,
  sound = "detent",
  onSelect,
  ...props
}: DropdownMenuCheckboxItemProps) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      checked={checked}
      data-inset={inset}
      data-indicator-tone={
        indicatorVariant === "checkbox" ? indicatorTone : undefined
      }
      data-indicator-variant={indicatorVariant}
      data-slot="dropdown-menu-checkbox-item"
      data-sound={sound === false ? "none" : sound}
      className={cn(
        indicatorVariant === "checkbox"
          ? menuItemClassName
          : menuItemWithIndicatorClassName,
        "data-inset:pl-9 data-[state=checked]:[&_[data-slot=dropdown-menu-checkbox-item-indeterminate]]:hidden data-[state=indeterminate]:[&_[data-slot=dropdown-menu-checkbox-item-check]]:hidden data-[indicator-variant=checkbox]:data-[indicator-tone=neutral]:data-[state=checked]:[&_[data-slot=dropdown-menu-checkbox-item-indicator]]:border-[var(--text-primary)] data-[indicator-variant=checkbox]:data-[indicator-tone=neutral]:data-[state=checked]:[&_[data-slot=dropdown-menu-checkbox-item-indicator]]:bg-[var(--text-primary)] data-[indicator-variant=checkbox]:data-[indicator-tone=neutral]:data-[state=indeterminate]:[&_[data-slot=dropdown-menu-checkbox-item-indicator]]:border-[var(--text-primary)] data-[indicator-variant=checkbox]:data-[indicator-tone=neutral]:data-[state=indeterminate]:[&_[data-slot=dropdown-menu-checkbox-item-indicator]]:bg-[var(--text-primary)] data-[indicator-variant=checkbox]:data-[indicator-tone=accent]:data-[state=checked]:[&_[data-slot=dropdown-menu-checkbox-item-indicator]]:border-[var(--accent)] data-[indicator-variant=checkbox]:data-[indicator-tone=accent]:data-[state=checked]:[&_[data-slot=dropdown-menu-checkbox-item-indicator]]:bg-[var(--accent)] data-[indicator-variant=checkbox]:data-[indicator-tone=accent]:data-[state=indeterminate]:[&_[data-slot=dropdown-menu-checkbox-item-indicator]]:border-[var(--accent)] data-[indicator-variant=checkbox]:data-[indicator-tone=accent]:data-[state=indeterminate]:[&_[data-slot=dropdown-menu-checkbox-item-indicator]]:bg-[var(--accent)]",
        className
      )}
      onSelect={(event) => {
        if (!props.disabled && sound !== false) {
          playUiSound(sound, { event });
        }
        onSelect?.(event);
      }}
      {...props}
    >
      <span
        className={cn(
          indicatorVariant === "checkbox"
            ? "inline-flex size-4 max-w-4 shrink-0 items-center justify-center rounded-[var(--radius-badge)] border border-[var(--border-1)] bg-[var(--transparency-block)] text-[var(--text-inverted)]"
            : menuItemIndicatorClassName
        )}
        data-slot="dropdown-menu-checkbox-item-indicator"
      >
        <DropdownMenuPrimitive.ItemIndicator
          className={cn(
            indicatorVariant === "checkbox"
              ? "grid place-content-center text-current transition-none"
              : "grid size-full place-content-center text-[var(--accent)]"
          )}
        >
          {indicatorVariant === "checkbox" ? (
            <CheckLinedIcon
              className="size-[10.67px] shrink-0"
              data-slot="dropdown-menu-checkbox-item-check"
            />
          ) : (
            <CheckIcon data-slot="dropdown-menu-checkbox-item-check" />
          )}
          {indicatorVariant === "checkbox" ? (
            <MinimaxLinedIcon
              aria-hidden="true"
              className="size-[10.67px] shrink-0"
              data-slot="dropdown-menu-checkbox-item-indeterminate"
            />
          ) : (
            <span
              aria-hidden="true"
              className="h-0.5 w-2.5 rounded-full bg-current"
              data-slot="dropdown-menu-checkbox-item-indeterminate"
            />
          )}
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  );
}

function DropdownMenuRadioGroup({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return (
    <DropdownMenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      className={cn("flex flex-col gap-[var(--space-1)]", className)}
      {...props}
    />
  );
}

function DropdownMenuRadioItem({
  className,
  children,
  inset,
  sound = "detent",
  onSelect,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem> & {
  inset?: boolean;
  /** Optional Web Audio cue played on select (defaults to `"detent"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-inset={inset}
      data-slot="dropdown-menu-radio-item"
      data-sound={sound === false ? "none" : sound}
      className={cn(
        menuItemWithIndicatorClassName,
        "data-inset:pl-9",
        className
      )}
      onSelect={(event) => {
        if (!props.disabled && sound !== false) {
          playUiSound(sound, { event });
        }
        onSelect?.(event);
      }}
      {...props}
    >
      <span
        className={menuItemIndicatorClassName}
        data-slot="dropdown-menu-radio-item-indicator"
      >
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon className="text-[var(--accent)]" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  );
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
  inset?: boolean;
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-inset={inset}
      data-slot="dropdown-menu-label"
      className={cn(
        "type-meta-strong px-[var(--space-3)] py-1.5 text-[var(--text-tertiary)] data-inset:pl-9",
        className
      )}
      {...props}
    />
  );
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn(
        "mx-[var(--space-3)] h-px shrink-0 bg-[var(--line-2)]",
        className
      )}
      {...props}
    />
  );
}

function DropdownMenuSub({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />;
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  sound = "tick",
  onClick,
  onKeyDown,
  onPointerMove,
  onPointerLeave,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean;
  /** Optional Web Audio cue played on click/keyboard open (defaults to `"tick"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}) {
  const sheet = useMobileSheetViewport();
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-inset={inset}
      data-slot="dropdown-menu-sub-trigger"
      data-sound={sound === false ? "none" : sound}
      className={cn(
        menuItemClassName,
        "data-inset:pl-9 data-[state=open]:bg-[var(--transparency-hover)] data-[state=open]:text-[var(--text-primary)]",
        className
      )}
      {...props}
      onClick={(event) => {
        if (!props.disabled && sound !== false) {
          playUiSound(sound, { event });
        }
        onClick?.(event);
      }}
      onKeyDown={(event) => {
        if (
          !props.disabled &&
          sound !== false &&
          !event.repeat &&
          !isImeKeyboardEvent(event) &&
          (event.key === "Enter" || event.key === " " || event.key === "ArrowRight")
        ) {
          playUiSound(sound, { event });
        }
        onKeyDown?.(event);
      }}
      onPointerMove={(event) => {
        onPointerMove?.(event);
        if (sheet) event.preventDefault();
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event);
        // A sheet covers its trigger. Desktop hover would focus the parent
        // on leave and immediately dismiss the newly opened submenu.
        if (sheet) event.preventDefault();
      }}
    >
      {children}
      <ArrowRightIcon className="ml-auto text-[var(--text-tertiary)]" />
    </DropdownMenuPrimitive.SubTrigger>
  );
}

function DropdownMenuSubContent({
  className,
  mobileNavigation,
  mobilePresentation = "page",
  onEscapeKeyDown,
  children,
  collisionPadding = 12,
  sideOffset = 8,
  style,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent> & {
  mobileNavigation: MobileMenuNavigation;
  mobilePresentation?: "page" | "anchored";
}) {
  const zIndex = useFloatingLayerZIndex();
  const mobile = useMobileSheetViewport();
  const sheet = mobile && mobilePresentation === "page";
  const page = useMobileMenuPage();
  const contentRef = React.useRef<HTMLDivElement>(null);

  const content = (
    <DropdownMenuPrimitive.SubContent
      asChild
      data-slot="dropdown-menu-sub-content"
      collisionPadding={collisionPadding}
      sideOffset={sideOffset}
      onEscapeKeyDown={(event) => {
        if (isImeKeyboardEvent(event)) {
          event.preventDefault();
          return;
        }
        onEscapeKeyDown?.(event);
      }}
      {...props}
      onFocusOutside={(event) => {
        props.onFocusOutside?.(event);
        const target = event.detail.originalEvent.target;
        const content = contentRef.current;
        // Hiding the previous page can restore focus to its ancestor surface.
        // Keep focus in the visible page instead of treating that as dismissal.
        if (
          !event.defaultPrevented &&
          sheet &&
          page &&
          content &&
          target instanceof HTMLElement &&
          target.contains(content)
        ) {
          event.preventDefault();
          content
            .querySelector<HTMLButtonElement>(
              '[data-slot="mobile-menu-header"] button'
            )
            ?.focus({ preventScroll: true });
        }
      }}
    >
      <MenuSurface
        ref={contentRef}
        data-mobile-menu-subpage={sheet ? "" : undefined}
        data-mobile-anchored={mobile && !sheet ? "" : undefined}
        data-slot="dropdown-menu-sub-content"
        className={cn(
          "z-50 min-w-[96px] origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden max-[640px]:max-w-[min(240px,calc(100vw-24px))]",
          className
        )}
        style={{ zIndex, ...style }}
      >
        {sheet && page ? (
          <MobileSubmenuPage
            navigation={mobileNavigation}
            setForward={page.setForward}
          >
            {children}
          </MobileSubmenuPage>
        ) : (
          children
        )}
      </MenuSurface>
    </DropdownMenuPrimitive.SubContent>
  );

  const inheritedPortalContainer = React.useContext(DropdownMenuPortalContext);
  if (sheet && !page?.outlet) return null;
  return (
    <DropdownMenuPrimitive.Portal
      container={inheritedPortalContainer ?? (sheet ? page!.outlet : undefined)}
    >
      {content}
    </DropdownMenuPrimitive.Portal>
  );
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
};
