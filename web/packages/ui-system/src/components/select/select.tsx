import * as React from "react";
import { Select as SelectPrimitive } from "radix-ui";

import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "#icons/system-icons";
import { cn } from "#lib/utils";
import { playUiSound, type UiSoundEffect } from "#sound";
import { useFloatingLayerZIndex } from "../../lib/floating-layer";
import { useMobileSheetViewport } from "../../lib/mobile-sheet";
import { buttonVariants } from "../button";
import {
  MenuSurface,
  menuItemIndicatorClassName,
  menuItemWithIndicatorClassName
} from "../menu-surface";

interface SelectSoundContextValue {
  readonly triggerSoundRef: React.MutableRefObject<UiSoundEffect | false>;
  readonly itemSoundByValueRef: React.MutableRefObject<Map<string, UiSoundEffect | false>>;
}

const SelectSoundContext = React.createContext<SelectSoundContextValue | null>(null);

function Select({
  onOpenChange,
  onValueChange,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Root>) {
  const triggerSoundRef = React.useRef<UiSoundEffect | false>("tick");
  const itemSoundByValueRef = React.useRef(new Map<string, UiSoundEffect | false>());
  const soundContextValue = React.useMemo<SelectSoundContextValue>(
    () => ({ triggerSoundRef, itemSoundByValueRef }),
    []
  );

  return (
    <SelectSoundContext.Provider value={soundContextValue}>
      <SelectPrimitive.Root
        data-slot="select"
        onOpenChange={(nextOpen) => {
          if (nextOpen && triggerSoundRef.current !== false) {
            playUiSound(triggerSoundRef.current);
          }
          onOpenChange?.(nextOpen);
        }}
        onValueChange={(nextValue) => {
          const itemSound = itemSoundByValueRef.current.get(nextValue) ?? "detent";
          if (itemSound !== false) {
            playUiSound(itemSound);
          }
          onValueChange?.(nextValue);
        }}
        {...props}
      />
    </SelectSoundContext.Provider>
  );
}

function SelectValue({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

/** The closed field, for a button that looks like a Select but opens something other than a list. */
const selectTriggerClassName =
  "flex h-[var(--control-md)] w-fit cursor-pointer items-center justify-between gap-[var(--space-2)] rounded-[var(--radius-input)] border border-[var(--field-border)] bg-[var(--field-bg)] px-[var(--space-3)] font-normal text-[var(--text-primary)] whitespace-nowrap transition-[background-color,border-color,box-shadow,color] duration-[var(--duration-press)] ease-[var(--ease-out)] outline-none select-none hover:border-[var(--control-border-hover)] focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] disabled:cursor-not-allowed disabled:border-[var(--border-2)] disabled:bg-[var(--transparency-block)] disabled:text-[var(--text-disabled)] disabled:opacity-100 aria-invalid:border-[var(--state-danger)] aria-invalid:focus-visible:border-[var(--state-danger)] data-placeholder:text-[var(--text-placeholder)] data-[size=sm]:h-[var(--control-sm)] data-[size=sm]:rounded-[var(--radius-control)] data-[size=md]:h-[var(--control-md)] data-[size=lg]:h-[var(--control-lg)] data-[size=dialog]:h-[var(--control-lg)] *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:flex-1 *:data-[slot=select-value]:truncate *:data-[slot=select-value]:text-left [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";

function SelectTrigger({
  className,
  size = "default",
  variant = "default",
  sound = "tick",
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & {
  size?: "sm" | "md" | "default" | "lg" | "dialog";
  variant?: "button" | "default";
  /** Optional Web Audio cue played when the select actually opens (defaults to `"tick"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}) {
  const soundContext = React.useContext(SelectSoundContext);
  if (soundContext) {
    soundContext.triggerSoundRef.current = sound;
  }

  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      data-variant={variant}
      data-sound="none"
      className={cn(
        variant === "button"
          ? buttonVariants({ variant: "default", size: size === "md" ? "default" : size })
          : cn(
              selectTriggerClassName,
              size === "lg" || size === "dialog" ? "type-body" : "type-small"
            ),
        "[&[data-state=open]>svg]:rotate-180 [&>svg]:transition-transform [&>svg]:duration-[var(--duration-press)] [&>svg]:ease-[var(--ease-out)]",
        className
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon
          className={cn("pointer-events-none size-4", "text-current")}
        />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  position = "popper",
  align = "center",
  style,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  const zIndex = useFloatingLayerZIndex();
  const mobile = useMobileSheetViewport();

  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        asChild
        data-slot="select-content"
        data-align-trigger={position === "item-aligned"}
        position={position}
        align={align}
        {...props}
      >
        <MenuSurface
          data-slot="select-content"
          className={cn(
            "relative z-50 max-h-(--radix-select-content-available-height) min-w-36 origin-(--radix-select-content-transform-origin) overflow-x-hidden overflow-y-auto",
            position === "popper" &&
              "data-[side=bottom]:translate-y-2 data-[side=left]:-translate-x-2 data-[side=right]:translate-x-2 data-[side=top]:-translate-y-2",
            className
          )}
          style={{ zIndex, ...style }}
        >
          {/* Hover-scroll controls re-center the focused option when they mount. Phones use native touch scrolling. */}
          {!mobile ? <SelectScrollUpButton /> : null}
          <SelectPrimitive.Viewport
            data-slot="select-viewport"
            data-position={position}
            className={cn(
              "flex flex-col gap-[var(--space-1)] data-[position=popper]:w-full data-[position=popper]:[min-width:var(--dokod-select-content-min-width,var(--radix-select-trigger-width))]"
            )}
          >
            {children}
          </SelectPrimitive.Viewport>
          {!mobile ? <SelectScrollDownButton /> : null}
        </MenuSurface>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

function SelectItem({
  className,
  children,
  forceSelectedIndicator = false,
  sound = "detent",
  value,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item> & {
  forceSelectedIndicator?: boolean;
  /** Optional Web Audio cue played when this item is selected (defaults to `"detent"`, pass `false` to mute). */
  sound?: UiSoundEffect | false;
}) {
  const soundContext = React.useContext(SelectSoundContext);
  if (soundContext) {
    soundContext.itemSoundByValueRef.current.set(value, sound);
  }
  React.useEffect(() => {
    if (!soundContext) return;
    const map = soundContext.itemSoundByValueRef.current;
    map.set(value, sound);
    return () => {
      if (map.get(value) === sound) {
        map.delete(value);
      }
    };
  }, [sound, soundContext, value]);

  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      data-sound="none"
      value={value}
      className={cn(
        "w-full *:data-[slot=select-item-text]:flex *:data-[slot=select-item-text]:min-w-0 *:data-[slot=select-item-text]:flex-1 *:data-[slot=select-item-text]:items-center *:data-[slot=select-item-text]:gap-2",
        menuItemWithIndicatorClassName,
        className
      )}
      {...props}
    >
      <span className={menuItemIndicatorClassName}>
        {forceSelectedIndicator ? (
          <CheckIcon
            className="pointer-events-none text-[var(--accent)]"
            data-slot="select-item-forced-indicator"
          />
        ) : (
          <SelectPrimitive.ItemIndicator>
            <CheckIcon className="pointer-events-none text-[var(--accent)]" />
          </SelectPrimitive.ItemIndicator>
        )}
      </span>
      <SelectPrimitive.ItemText data-slot="select-item-text">
        {children}
      </SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn(
        "z-10 flex cursor-pointer items-center justify-center bg-[var(--popover)] py-[var(--space-1)] text-[var(--text-tertiary)] [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronUpIcon />
    </SelectPrimitive.ScrollUpButton>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn(
        "z-10 flex cursor-pointer items-center justify-center bg-[var(--popover)] py-[var(--space-1)] text-[var(--text-tertiary)] [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      <ChevronDownIcon />
    </SelectPrimitive.ScrollDownButton>
  );
}

export {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  selectTriggerClassName,
  SelectValue
};
