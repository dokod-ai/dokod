import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";

import { cn } from "#lib/utils";
import {
  parseUiSoundAttribute,
  playUiSound,
  type UiSoundEffect
} from "#sound";
import { useMobileSheetViewport } from "../../lib/mobile-sheet";

const buttonVariants = cva(
  "group/button inline-flex shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] border whitespace-nowrap transition-[background-color,border-color,color,box-shadow,transform,scale] duration-[var(--duration-press)] ease-[var(--ease-out)] outline-none select-none focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] active:not-aria-[haspopup]:scale-[0.98] disabled:pointer-events-none disabled:text-[var(--text-disabled)] aria-invalid:border-[var(--state-danger)] motion-reduce:transition-none motion-reduce:active:scale-100 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          "rounded-[var(--radius-button-action)] border-[var(--button-primary-border)] bg-[var(--button-primary-bg)] text-[var(--button-primary-fg)] hover:border-[var(--button-primary-hover)] hover:bg-[var(--button-primary-hover)] focus-visible:border-[var(--button-primary-border)] focus-visible:ring-2 focus-visible:ring-[var(--border-focus)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--background)] disabled:border-transparent disabled:bg-[var(--transparency-block)] disabled:text-[var(--text-disabled)]",
        outline:
          "rounded-[var(--radius-button-action)] border-[var(--control-border)] bg-[var(--control-surface-bg)] text-[var(--text-primary)] hover:border-[var(--control-border-hover)] hover:bg-[var(--control-soft-hover)] active:bg-[var(--transparency-active)] aria-expanded:border-[var(--control-border-hover)] aria-expanded:bg-[var(--control-soft-hover)] disabled:border-[var(--control-border-subtle)] disabled:bg-transparent",
        "brand-soft":
          "rounded-[var(--radius-button-action)] border-[var(--dokod-brand-border)] bg-[var(--dokod-brand-soft)] text-[var(--brand-ink)] hover:bg-[var(--dokod-brand-glow)] active:border-[var(--border-focus)] active:bg-[var(--dokod-brand-glow)] aria-expanded:border-[var(--border-focus)] aria-expanded:bg-[var(--dokod-brand-glow)] disabled:border-[var(--control-border-subtle)] disabled:bg-transparent",
        secondary:
          "border-[var(--control-border-subtle)] bg-transparent text-[var(--text-secondary)] shadow-none hover:border-[var(--control-border-hover)] hover:bg-[var(--control-soft-hover)] hover:text-[var(--text-primary)] active:bg-[var(--transparency-active)] aria-expanded:border-[var(--control-border-hover)] aria-expanded:bg-[var(--control-soft-hover)] aria-expanded:text-[var(--text-primary)] disabled:border-transparent disabled:bg-transparent",
        ghost:
          "border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)] active:bg-[var(--transparency-active)] aria-expanded:bg-[var(--transparency-hover)] aria-expanded:text-[var(--text-primary)]",
        chrome:
          "border-transparent bg-transparent text-[var(--text-tertiary)] shadow-none hover:border-transparent hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)] active:bg-[var(--transparency-active)] active:text-[var(--text-primary)] aria-expanded:border-transparent aria-expanded:bg-[var(--transparency-block)] aria-expanded:enabled:hover:bg-[var(--transparency-hover)] aria-expanded:enabled:active:bg-[var(--transparency-active)] aria-expanded:text-[var(--text-primary)] disabled:pointer-events-auto disabled:cursor-not-allowed disabled:bg-transparent",
        destructive:
          "border-transparent bg-transparent text-[var(--state-danger)] hover:bg-[var(--on-danger)] active:bg-[var(--on-danger-hover)] aria-expanded:bg-[var(--on-danger)]",
        "destructive-secondary":
          "border-[var(--control-border-subtle)] bg-transparent text-[var(--state-danger)] shadow-none hover:border-[color-mix(in_srgb,var(--state-danger)_42%,transparent)] hover:bg-[var(--on-danger)] active:bg-[var(--on-danger-hover)] aria-expanded:bg-[var(--on-danger)] disabled:border-transparent disabled:bg-transparent",
        link: "border-transparent text-[var(--accent)] underline-offset-4 hover:underline active:scale-100"
      },
      size: {
        default: "h-[var(--control-md)] gap-1.5 px-3.5 type-small-strong",
        dialog: "h-[var(--control-lg)] gap-2 px-4 type-body-strong",
        xs: "h-[var(--control-xs)] gap-1 px-2 type-meta-strong [&_svg:not([class*='size-'])]:size-3",
        sm: "h-[var(--control-sm)] gap-1.5 px-3 type-small-strong",
        lg: "h-[var(--control-lg)] gap-2 px-4 type-body-strong",
        icon: "size-[var(--control-md)] rounded-[var(--radius-control)] type-small-strong active:not-aria-[haspopup]:scale-[0.95]",
        "icon-xs":
          "size-[var(--control-xs)] rounded-[var(--radius-control)] type-meta-strong active:not-aria-[haspopup]:scale-[0.95] [&_svg:not([class*='size-'])]:size-3",
        "icon-sm":
          "size-[var(--control-sm)] rounded-[var(--radius-control)] type-small-strong active:not-aria-[haspopup]:scale-[0.95]",
        "icon-lg":
          "size-[var(--control-lg)] rounded-[var(--radius-control)] type-small-strong active:not-aria-[haspopup]:scale-[0.95]"
      }
    },
    defaultVariants: {
      variant: "default",
      size: "default"
    }
  }
);

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    /** Optional Web Audio cue played on click when global UI sounds are enabled. */
    sound?: UiSoundEffect | false;
    /**
     * Marks a save/commit button with unsaved changes: triggers a light 2-beat
     * entrance emphasis, then holds a calm brand spotlight ring and unsaved
     * corner dot until cleared or disabled.
     */
    unsaved?: boolean;
  };

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = "default",
      size = "default",
      asChild = false,
      sound,
      unsaved = false,
      title,
      onClick,
      ...props
    },
    ref
  ) => {
    const Comp = asChild ? Slot.Root : "button";
    const mobile = useMobileSheetViewport();
    const inheritedSound = parseUiSoundAttribute(
      (props as Record<string, unknown>)["data-sound"] as string | undefined
    );
    const isLinkAnchorChild =
      asChild &&
      React.isValidElement(props.children) &&
      (props.children.type === "a" ||
        typeof (props.children.props as { href?: unknown } | undefined)?.href === "string");
    const resolvedSound: UiSoundEffect | false =
      sound !== undefined
        ? sound
        : inheritedSound !== null
          ? inheritedSound
          : variant === "link" && isLinkAnchorChild
            ? false
            : variant === "default"
              ? "press"
              : "tick";

    const handleClick: React.MouseEventHandler<HTMLButtonElement> = (event) => {
      const targetEl = event.currentTarget;
      const isRuntimeAnchorLink =
        sound === undefined &&
        inheritedSound === null &&
        variant === "link" &&
        targetEl?.tagName?.toUpperCase() === "A";
      const hasCopyFeedbackIcon =
        sound === undefined &&
        inheritedSound === null &&
        typeof targetEl?.querySelector === "function" &&
        targetEl.querySelector('[data-slot="copy-state-icon"]') !== null;

      if (
        !props.disabled &&
        resolvedSound !== false &&
        !isRuntimeAnchorLink &&
        !hasCopyFeedbackIcon
      ) {
        playUiSound(resolvedSound, { event });
      }
      onClick?.(event);
    };

    const dataSoundAttr =
      resolvedSound === false
        ? "none"
        : sound !== undefined
          ? sound
          : inheritedSound !== null
            ? inheritedSound
            : undefined;

    return (
      <Comp
        ref={ref}
        data-slot="button"
        data-variant={variant}
        data-size={size}
        data-unsaved={unsaved && !props.disabled ? "true" : undefined}
        className={cn(buttonVariants({ variant, size, className }))}
        onClick={handleClick}
        {...props}
        data-sound={dataSoundAttr}
        title={mobile ? undefined : title}
      />
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants, type ButtonProps };
