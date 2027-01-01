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

const bareIconButtonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center border border-transparent bg-transparent p-0 text-[var(--text-tertiary)] transition-[background-color,color,opacity,border-color,box-shadow,transform,scale] duration-[var(--duration-press)] ease-[var(--ease-out)] outline-none select-none hover:border-transparent hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)] active:scale-[0.95] active:bg-[var(--transparency-active)] active:text-[var(--text-primary)] aria-expanded:bg-[var(--transparency-hover)] aria-expanded:text-[var(--text-primary)] focus-visible:border-[var(--border-focus)] focus-visible:text-[var(--text-primary)] focus-visible:shadow-[var(--focus-halo)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-transparent disabled:text-[var(--text-disabled)] disabled:opacity-100 motion-reduce:transition-none motion-reduce:active:scale-100 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      size: {
        md: "size-[var(--control-xs)] rounded-md [&_svg:not([class*='size-'])]:size-4",
        sm: "size-5 rounded-md [&_svg:not([class*='size-'])]:size-3"
      }
    },
    defaultVariants: {
      size: "md"
    }
  }
);

type BareIconButtonSize = NonNullable<
  VariantProps<typeof bareIconButtonVariants>["size"]
>;

type BareIconButtonProps = Omit<
  React.ComponentProps<"button">,
  "aria-label" | "children"
> & {
  "aria-label": string;
  asChild?: boolean;
  children: React.ReactNode;
  size?: BareIconButtonSize;
  /** Optional Web Audio cue played on click when global UI sounds are enabled. */
  sound?: UiSoundEffect | false;
};

const BareIconButton = React.forwardRef<HTMLButtonElement, BareIconButtonProps>(
  (
    {
      className,
      size = "md",
      asChild = false,
      sound,
      type = "button",
      title,
      onClick,
      "aria-label": ariaLabel,
      ...props
    },
    ref
  ) => {
    const Comp = asChild ? Slot.Root : "button";
    const mobile = useMobileSheetViewport();
    const inheritedSound = parseUiSoundAttribute(
      (props as Record<string, unknown>)["data-sound"] as string | undefined
    );
    const resolvedSound: UiSoundEffect | false =
      sound !== undefined
        ? sound
        : inheritedSound !== null
          ? inheritedSound
          : "tick";

    const handleClick: React.MouseEventHandler<HTMLButtonElement> = (event) => {
      const hasCopyFeedbackIcon =
        sound === undefined &&
        inheritedSound === null &&
        typeof event.currentTarget?.querySelector === "function" &&
        event.currentTarget.querySelector('[data-slot="copy-state-icon"]') !== null;

      if (!props.disabled && resolvedSound !== false && !hasCopyFeedbackIcon) {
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
        data-slot="bare-icon-button"
        data-size={size}
        type={type}
        aria-label={ariaLabel}
        title={mobile ? undefined : title}
        className={cn(bareIconButtonVariants({ size, className }))}
        onClick={handleClick}
        {...props}
        data-sound={dataSoundAttr}
      />
    );
  }
);
BareIconButton.displayName = "BareIconButton";

export { BareIconButton };
