import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";

import { cn } from "#lib/utils";

const badgeVariants = cva(
  "group/badge inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-[var(--radius-badge)] border border-transparent whitespace-nowrap transition-[background-color,border-color,color,box-shadow] focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] aria-invalid:border-[var(--state-danger)] [&>svg]:pointer-events-none",
  {
    variants: {
      variant: {
        default:
          "bg-[var(--ink-wash-6)] text-[var(--text-secondary)] [a]:hover:bg-[var(--ink-wash-10)]",
        accent:
          "bg-[var(--accent-bg)] text-[var(--accent)] [a]:hover:bg-[var(--accent-bg)]",
        emphasis:
          "border-[var(--dokod-brand-border)] bg-[var(--dokod-brand-soft)] text-[var(--dokod-brand)] [a]:hover:bg-[color-mix(in_srgb,var(--dokod-brand)_18%,transparent)]",
        success:
          "bg-[var(--status-ok-bg)] text-[var(--status-ok-fg)] [a]:hover:bg-[color-mix(in_srgb,var(--status-ok-fg)_15%,transparent)]",
        warning:
          "bg-[var(--surface-warning-subtle)] text-[var(--status-warning-strong)] [a]:hover:bg-[color-mix(in_srgb,var(--status-warning-strong)_16%,transparent)]",
        pending:
          "bg-[var(--surface-info-subtle)] text-[var(--brand-ink)] [a]:hover:bg-[color-mix(in_srgb,var(--brand-ink)_16%,transparent)]",
        muted:
          "bg-[var(--ink-wash-4)] text-[var(--text-tertiary)] [a]:hover:bg-[var(--ink-wash-6)]",
        disabled:
          "border-dashed border-[color-mix(in_srgb,var(--text-primary)_16%,transparent)] bg-transparent font-normal text-[var(--text-tertiary)]",
        secondary:
          "bg-[var(--ink-wash-6)] text-[var(--text-secondary)] [a]:hover:bg-[var(--ink-wash-10)]",
        destructive:
          "bg-[var(--surface-danger-subtle)] text-[var(--status-danger-strong)] [a]:hover:bg-[color-mix(in_srgb,var(--status-danger-strong)_16%,transparent)]",
        outline:
          "border-[var(--border-1)] bg-transparent text-[var(--text-secondary)] [a]:hover:bg-[var(--transparency-hover)] [a]:hover:text-[var(--text-primary)]",
        ghost:
          "hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)]",
        link: "text-[var(--accent)] underline-offset-4 hover:underline"
      },
      size: {
        default: "h-5 px-2 py-0 type-meta [&>svg]:size-3!",
        sm: "h-4 gap-1 px-1 py-0 type-meta-strong [&>svg]:size-3!"
      }
    },
    defaultVariants: {
      variant: "default",
      size: "default"
    }
  }
);

function Badge({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span";

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      data-size={size}
      className={cn(
        badgeVariants({ variant, size }),
        props.onClick && "cursor-pointer",
        "aria-disabled:pointer-events-none aria-disabled:cursor-not-allowed",
        className
      )}
      {...props}
    />
  );
}

export { Badge };
