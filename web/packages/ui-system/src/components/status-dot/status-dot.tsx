import { cva, type VariantProps } from "class-variance-authority";

import { QuickTooltip } from "#components/tooltip";
import { cn } from "#lib/utils";

// sm / md paint a smaller dot inside a 4px-grid box (a 6px dot in an 8px box) by
// clipping the background to the content box.
const statusDotVariants = cva("inline-flex shrink-0 rounded-full", {
  variants: {
    tone: {
      neutral: "bg-[var(--text-disabled)]",
      green: "bg-[var(--status-online)]",
      blue: "bg-[var(--status-info-strong)]",
      amber: "bg-[var(--status-warning-strong)]",
      red: "bg-[var(--status-danger-strong)]",
      brand: "bg-[var(--dokod-brand)]"
    },
    size: {
      xs: "size-1.5",
      sm: "size-2 bg-clip-content p-px",
      md: "size-3 bg-clip-content p-0.5"
    },
    pulse: {
      true: "animate-pulse motion-reduce:animate-none",
      false: ""
    },
    emphasis: {
      default: "",
      strong: ""
    }
  },
  compoundVariants: [
    {
      tone: "neutral",
      emphasis: "strong",
      class: "bg-[var(--text-secondary)]"
    },
    {
      tone: "green",
      emphasis: "strong",
      class: "bg-[var(--status-online)]"
    },
    {
      tone: "blue",
      emphasis: "strong",
      class: "bg-[var(--status-info-strong)]"
    },
    {
      tone: "amber",
      emphasis: "strong",
      class: "bg-[var(--status-warning-strong)]"
    },
    {
      tone: "red",
      emphasis: "strong",
      class: "bg-[var(--status-danger-strong)]"
    }
  ],
  defaultVariants: {
    tone: "neutral",
    size: "sm",
    pulse: false,
    emphasis: "default"
  }
});

type StatusDotProps = VariantProps<typeof statusDotVariants> & {
  ariaLabel?: string;
  title?: string;
  className?: string;
};

function StatusDot({
  tone = "neutral",
  size = "sm",
  pulse = false,
  emphasis = "default",
  ariaLabel,
  title,
  className
}: StatusDotProps): React.JSX.Element {
  const dot = (
    <span
      aria-hidden={ariaLabel ? undefined : true}
      aria-label={ariaLabel}
      className={cn(
        statusDotVariants({ tone, size, pulse, emphasis }),
        className
      )}
      data-emphasis={emphasis}
      data-pulse={pulse ? "true" : undefined}
      data-size={size}
      data-slot="status-dot"
      data-tone={tone}
      role={ariaLabel ? "img" : undefined}
    />
  );
  return title ? <QuickTooltip label={title}>{dot}</QuickTooltip> : dot;
}

export { StatusDot };
