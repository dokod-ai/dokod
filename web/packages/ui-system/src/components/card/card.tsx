import * as React from "react";
import { Slot } from "radix-ui";

import { useComposedRefs } from "#lib/compose-refs";
import { cn } from "#lib/utils";

const cardInteractiveSelector = [
  "a[href]",
  "area[href]",
  "audio[controls]",
  "button",
  "input",
  "label",
  "select",
  "textarea",
  "summary",
  "video[controls]",
  "[contenteditable]:not([contenteditable='false'])",
  "[data-card-interactive]",
  "[draggable='true']",
  "[role='button']",
  "[role='checkbox']",
  "[role='combobox']",
  "[role='link']",
  "[role='menuitem']",
  "[role='menuitemcheckbox']",
  "[role='menuitemradio']",
  "[role='option']",
  "[role='radio']",
  "[role='slider']",
  "[role='spinbutton']",
  "[role='switch']",
  "[role='tab']",
  "[role='textbox']",
  "[role='treeitem']",
  "[tabindex]:not([tabindex='-1'])"
].join(",");

const CardPrimaryActionContext =
  React.createContext<React.RefObject<HTMLButtonElement | null> | null>(null);

function Card({
  asChild = false,
  children,
  className,
  interactive = false,
  onClick,
  padding = "default",
  size = "default",
  ...props
}: React.ComponentProps<"div"> & {
  asChild?: boolean;
  interactive?: boolean;
  padding?: "default" | "none";
  size?: "default" | "sm";
}) {
  const Comp = asChild ? Slot.Root : "div";
  const primaryActionRef = React.useRef<HTMLButtonElement>(null);
  const forwardingPrimaryClickRef = React.useRef(false);

  const handleClick = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      const primaryAction = primaryActionRef.current;
      const target = event.target;

      if (forwardingPrimaryClickRef.current) {
        return;
      }

      onClick?.(event);
      if (
        event.defaultPrevented ||
        !primaryAction ||
        primaryAction.disabled ||
        !(target instanceof Element) ||
        target.closest('[data-slot="card"]') !== event.currentTarget ||
        primaryAction.contains(target)
      ) {
        return;
      }

      const interactiveTarget = target.closest(cardInteractiveSelector);
      if (
        interactiveTarget &&
        interactiveTarget !== event.currentTarget &&
        event.currentTarget.contains(interactiveTarget)
      ) {
        return;
      }

      forwardingPrimaryClickRef.current = true;
      try {
        primaryAction.click();
      } finally {
        forwardingPrimaryClickRef.current = false;
      }
    },
    [onClick]
  );

  return (
    <CardPrimaryActionContext.Provider value={primaryActionRef}>
      <Comp
        data-slot="card"
        data-interactive={interactive ? "true" : undefined}
        data-padding={padding}
        data-size={size}
        className={cn(
          "group/card relative isolate flex flex-col overflow-hidden rounded-[var(--radius-card)] border border-[var(--card-edge)] bg-card type-small text-card-foreground transition-[background-color,border-color] duration-[var(--duration-press)] ease-[var(--ease-out)] *:[img:first-child]:rounded-t-[inherit] *:[img:last-child]:rounded-b-[inherit] has-[[data-slot=card-primary-action]:not(:disabled)]:cursor-pointer has-[[data-slot=card-primary-action]:not(:disabled)]:hover:border-[var(--card-hover-edge)] has-[[data-slot=card-primary-action]:not(:disabled)]:hover:bg-[var(--card-hover-bg)] has-[[data-slot=card-primary-action]:not(:disabled)]:active:bg-[var(--background-active)] has-[[data-slot=card-primary-action]:disabled]:cursor-not-allowed",
          padding === "default" &&
            "gap-4 py-4 has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:gap-3 data-[size=sm]:py-3 data-[size=sm]:has-data-[slot=card-footer]:pb-0",
          interactive &&
            "cursor-pointer hover:border-[var(--card-hover-edge)] hover:bg-[var(--card-hover-bg)] active:bg-[var(--background-active)] aria-disabled:cursor-not-allowed",
          className
        )}
        onClick={handleClick}
        {...props}
      >
        {children}
      </Comp>
    </CardPrimaryActionContext.Provider>
  );
}

interface CardPrimaryActionProps extends Omit<
  React.ComponentProps<"button">,
  "aria-label"
> {
  label: string;
}

/**
 * Full-card primary action kept as a sibling of secondary controls. Card
 * delegates non-interactive content clicks to it without nesting controls.
 */
function CardPrimaryAction({
  className,
  label,
  ref,
  type = "button",
  ...props
}: CardPrimaryActionProps) {
  const cardPrimaryActionRef = React.useContext(CardPrimaryActionContext);
  const composedRef = useComposedRefs(ref, cardPrimaryActionRef);

  return (
    <button
      aria-label={label}
      className={cn(
        "pointer-events-none absolute inset-0 z-[1] rounded-[inherit] bg-transparent outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[var(--border-focus)]",
        className
      )}
      data-slot="card-primary-action"
      ref={composedRef}
      type={type}
      {...props}
    />
  );
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "flex flex-col gap-1 px-4 group-data-[size=sm]/card:px-3",
        className
      )}
      {...props}
    />
  );
}

function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-title"
      className={cn("type-body-strong text-[var(--text-primary)]", className)}
      {...props}
    />
  );
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("type-small text-[var(--text-secondary)]", className)}
      {...props}
    />
  );
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-4 group-data-[size=sm]/card:px-3", className)}
      {...props}
    />
  );
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        "flex items-center px-4 pb-4 group-data-[size=sm]/card:px-3 group-data-[size=sm]/card:pb-3",
        className
      )}
      {...props}
    />
  );
}

export {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardPrimaryAction,
  CardTitle
};
