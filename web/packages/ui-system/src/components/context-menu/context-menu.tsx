import * as React from "react";
import { ContextMenu as ContextMenuPrimitive } from "radix-ui";
import { CheckIcon } from "#icons/system-icons";
import { cn, isImeKeyboardEvent } from "#lib/utils";
import { playUiSound, type UiSoundEffect } from "#sound";
import {
  MobileMenuPage,
  useMobileMenuPage
} from "../../lib/mobile-menu-page";
import { useFloatingLayerZIndex } from "../../lib/floating-layer";
import {
  MobileSheetHandle,
  MobileSheetLayer,
  dismissTopmostLayer,
  useMobileSheetDismissGesture,
  useMobileSheetViewport
} from "../../lib/mobile-sheet";
import {
  MenuSurface,
  menuItemClassName,
  menuItemIndicatorClassName,
  menuItemWithIndicatorClassName
} from "../menu-surface";

function ContextMenu({
  modal = false,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Root>) {
  return (
    <ContextMenuPrimitive.Root
      data-slot="context-menu"
      modal={modal}
      {...props}
    />
  );
}

function ContextMenuTrigger({
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Trigger>) {
  return (
    <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />
  );
}

function ContextMenuContent({
  className,
  children,
  onEscapeKeyDown,
  style,
  mobilePresentation = "sheet",
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Content> & {
  mobilePresentation?: "sheet" | "anchored";
}) {
  const zIndex = useFloatingLayerZIndex();
  const mobile = useMobileSheetViewport();
  const sheet = mobile && mobilePresentation === "sheet";
  const parentPage = useMobileMenuPage();
  const inline = mobile && parentPage !== null;
  const sheetGestureRef = useMobileSheetDismissGesture(
    mobile,
    dismissTopmostLayer,
    { draggable: sheet && !inline }
  );

  const content = (
    <ContextMenuPrimitive.Content
      asChild
      data-slot="context-menu-content"
      collisionPadding={mobile ? 12 : undefined}
      onEscapeKeyDown={(event) => {
        if (isImeKeyboardEvent(event)) {
          event.preventDefault();
          return;
        }
        onEscapeKeyDown?.(event);
      }}
      {...props}
    >
      <MenuSurface
        ref={sheetGestureRef}
        data-slot="context-menu-content"
        data-mobile-sheet={sheet && !inline ? "" : undefined}
        data-mobile-anchored={mobile && !sheet && !inline ? "" : undefined}
        data-mobile-menu-subpage={inline ? "" : undefined}
        className={cn(
          "z-50 min-w-32 origin-(--radix-context-menu-content-transform-origin) overflow-x-hidden overflow-y-auto",
          className
        )}
        style={{ zIndex, ...style }}
      >
        {sheet && !inline ? <MobileSheetHandle /> : null}
        {mobile ? <MobileMenuPage>{children}</MobileMenuPage> : children}
      </MenuSurface>
    </ContextMenuPrimitive.Content>
  );

  if (inline && !parentPage.outlet) return null;
  return (
    <ContextMenuPrimitive.Portal
      container={inline ? parentPage.outlet : undefined}
    >
      {sheet && !inline ? (
        <MobileSheetLayer zIndex={zIndex}>{content}</MobileSheetLayer>
      ) : (
        content
      )}
    </ContextMenuPrimitive.Portal>
  );
}

function ContextMenuItem({
  className,
  inset,
  variant = "default",
  sound = "detent",
  onSelect,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item> & {
  inset?: boolean;
  variant?: "default" | "destructive";
  /** Optional Web Audio cue played on select (defaults to `"detent"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}) {
  return (
    <ContextMenuPrimitive.Item
      data-inset={inset}
      data-slot="context-menu-item"
      data-variant={variant}
      data-sound={sound === false ? "none" : sound}
      className={cn(
        "group/context-menu-item",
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

function ContextMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  sound = "detent",
  onSelect,
  ...props
}: Omit<React.ComponentProps<typeof ContextMenuPrimitive.CheckboxItem>, "asChild"> & {
  inset?: boolean;
  /** Optional Web Audio cue played on select (defaults to `"detent"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}) {
  return (
    <ContextMenuPrimitive.CheckboxItem
      checked={checked}
      data-inset={inset}
      data-slot="context-menu-checkbox-item"
      data-sound={sound === false ? "none" : sound}
      className={cn(menuItemWithIndicatorClassName, "data-inset:pl-9", className)}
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
        data-slot="context-menu-checkbox-item-indicator"
      >
        <ContextMenuPrimitive.ItemIndicator className="grid size-full place-content-center text-[var(--accent)]">
          <CheckIcon />
        </ContextMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.CheckboxItem>
  );
}

function ContextMenuRadioGroup({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.RadioGroup>) {
  return (
    <ContextMenuPrimitive.RadioGroup
      data-slot="context-menu-radio-group"
      className={cn("flex flex-col gap-[var(--space-1)]", className)}
      {...props}
    />
  );
}

function ContextMenuRadioItem({
  className,
  children,
  inset,
  sound = "detent",
  onSelect,
  ...props
}: Omit<React.ComponentProps<typeof ContextMenuPrimitive.RadioItem>, "asChild"> & {
  inset?: boolean;
  /** Optional Web Audio cue played on select (defaults to `"detent"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}) {
  return (
    <ContextMenuPrimitive.RadioItem
      data-inset={inset}
      data-slot="context-menu-radio-item"
      data-sound={sound === false ? "none" : sound}
      className={cn(menuItemWithIndicatorClassName, "data-inset:pl-9", className)}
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
        data-slot="context-menu-radio-item-indicator"
      >
        <ContextMenuPrimitive.ItemIndicator>
          <CheckIcon className="text-[var(--accent)]" />
        </ContextMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </ContextMenuPrimitive.RadioItem>
  );
}

function ContextMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return (
    <ContextMenuPrimitive.Separator
      data-slot="context-menu-separator"
      className={cn(
        "mx-[var(--space-3)] h-px shrink-0 bg-[var(--line-2)]",
        className
      )}
      {...props}
    />
  );
}

export {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuTrigger
};
