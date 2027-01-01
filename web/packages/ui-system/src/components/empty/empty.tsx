import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { Slot } from "radix-ui";

import { cn } from "#lib/utils";

const emptyVariants = cva(
  "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-4 rounded-[var(--radius-card)] p-6 text-center",
  {
    variants: {
      variant: {
        plain: "",
        boxed:
          "min-h-[132px] gap-2.5 border border-[var(--card-edge)] bg-[var(--background-soft)] px-6 py-8"
      }
    },
    defaultVariants: {
      variant: "plain"
    }
  }
);

function Empty({
  className,
  variant = "plain",
  ...props
}: ComponentProps<"div"> & VariantProps<typeof emptyVariants>) {
  return (
    <div
      className={cn(emptyVariants({ variant }), className)}
      data-slot="empty"
      data-variant={variant}
      {...props}
    />
  );
}

function EmptyHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("flex max-w-sm flex-col items-center gap-1", className)}
      data-slot="empty-header"
      {...props}
    />
  );
}

const emptyMediaVariants = cva(
  "flex shrink-0 items-center justify-center [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-transparent",
        icon: "flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-input)] bg-[var(--transparency-block)] text-[var(--text-primary)] [&_svg:not([class*='size-'])]:size-5"
      }
    },
    defaultVariants: {
      variant: "default"
    }
  }
);

function EmptyMedia({
  className,
  variant = "default",
  ...props
}: ComponentProps<"div"> & VariantProps<typeof emptyMediaVariants>) {
  return (
    <div
      className={cn(emptyMediaVariants({ variant, className }))}
      data-slot="empty-media"
      data-variant={variant}
      {...props}
    />
  );
}

function EmptyTitle({
  asChild = false,
  className,
  ...props
}: ComponentProps<"div"> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "div";

  return (
    <Comp
      className={cn(
        // Spec §8.16: media → title 16. When media sits inside EmptyHeader
        // (gap 4), the title directly after it adds the remaining 12.
        "type-body-strong [[data-slot=empty-header]>[data-slot=empty-media]+&]:mt-3",
        className
      )}
      data-slot="empty-title"
      {...props}
    />
  );
}

function EmptyDescription({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      className={cn(
        "type-small text-[var(--text-secondary)] [&>a]:underline [&>a]:underline-offset-4 [&>a:hover]:text-[var(--text-primary)]",
        className
      )}
      data-slot="empty-description"
      {...props}
    />
  );
}

function EmptyContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "flex w-full max-w-sm min-w-0 flex-col items-center gap-2 text-balance",
        className
      )}
      data-slot="empty-content"
      {...props}
    />
  );
}

export {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
};
