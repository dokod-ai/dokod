import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "#lib/utils";

const statusBadgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-[6px] whitespace-nowrap rounded-[var(--radius-badge)] font-medium leading-none tracking-[0.01em] tabular-nums",
  {
    variants: {
      tone: {
        ok: "border-0 bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)]",
        warn: "border-0 bg-[var(--surface-warning-subtle)] text-[var(--status-warning-strong)]",
        err: "border-0 bg-[var(--surface-danger-subtle)] text-[var(--status-danger-strong)]",
        info: "border-0 bg-[var(--surface-info-subtle)] text-[var(--brand-ink)]",
        running: "border-0 bg-[var(--surface-info-subtle)] text-[var(--brand-ink)]",
        idle: "border-0 bg-[var(--status-badge-neutral-bg)] text-[var(--text-secondary)]",
        disabled:
          "border border-dashed border-[color-mix(in_srgb,var(--text-primary)_16%,transparent)] bg-transparent font-normal text-[var(--text-tertiary)]"
      },
      size: {
        default: "h-6 px-[9px] text-[12px]",
        sm: "h-5 px-[7px] text-[11px] gap-[5px]"
      }
    },
    defaultVariants: {
      tone: "idle",
      size: "default"
    }
  }
);

const statusIndicatorVariants = cva("size-[6px] shrink-0", {
  variants: {
    tone: {
      ok: "rounded-full bg-[var(--status-online)]",
      warn: "rounded-[1.5px] bg-[var(--chroma-amber)]",
      err: "rounded-[1.5px] bg-[var(--chroma-red)]",
      info: "rounded-full bg-[var(--brand-ink)]",
      running: "rounded-full bg-[var(--brand-ink)]",
      idle: "rounded-full border-[1.25px] border-[var(--text-tertiary)] bg-transparent",
      disabled: "hidden"
    },
    pulse: {
      true: "animate-pulse motion-reduce:animate-none",
      false: ""
    }
  },
  defaultVariants: {
    tone: "idle",
    pulse: false
  }
});

type StatusBadgeTone = NonNullable<
  VariantProps<typeof statusBadgeVariants>["tone"]
>;

interface StatusBadgeProps
  extends Omit<React.ComponentProps<"span">, "children">,
    VariantProps<typeof statusBadgeVariants> {
  tone: StatusBadgeTone;
  label: React.ReactNode;
  pulse?: boolean;
}

/**
 * Compact semantic status badge: soft-tinted borderless pill with a shape-coded
 * indicator for active/standby states (solid dot for ok/info/running, micro-square
 * for warn/err, hollow ring for idle) and a dotless dashed outline for disabled /
 * unavailable states so every semantic tier reads clearly in light and dark themes.
 */
function StatusBadge({
  className,
  label,
  pulse,
  size = "default",
  tone,
  ...props
}: StatusBadgeProps) {
  const shouldPulse = pulse ?? tone === "running";
  const showIndicator = tone !== "disabled";

  return (
    <span
      data-slot="status-badge"
      data-tone={tone}
      data-size={size}
      className={cn(statusBadgeVariants({ tone, size }), className)}
      {...props}
    >
      {showIndicator ? (
        <span
          aria-hidden="true"
          data-slot="status-badge-dot"
          className={statusIndicatorVariants({ tone, pulse: shouldPulse })}
        />
      ) : null}
      <span>{label}</span>
    </span>
  );
}

export {
  StatusBadge,
  statusBadgeVariants,
  type StatusBadgeProps,
  type StatusBadgeTone
};
