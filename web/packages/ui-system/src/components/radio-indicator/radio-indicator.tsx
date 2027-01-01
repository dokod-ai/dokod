import * as React from "react";

import { cn } from "#lib/utils";

type RadioIndicatorProps = React.ComponentProps<"span"> & {
  checked?: boolean;
  disabled?: boolean;
};

function RadioIndicator({
  checked = false,
  disabled = false,
  className,
  ...props
}: RadioIndicatorProps) {
  return (
    <span
      {...props}
      aria-hidden={props["aria-hidden"] ?? true}
      data-checked={checked || undefined}
      data-disabled={disabled || undefined}
      data-slot="radio-indicator"
      data-state={checked ? "checked" : "unchecked"}
      className={cn(
        "inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--border-1)] bg-[var(--transparency-block)] transition-[border-color,background-color,box-shadow] data-[state=checked]:border-[var(--accent)] data-[state=checked]:bg-[var(--accent)] data-[state=unchecked]:hover:border-[color-mix(in_srgb,var(--text-primary)_40%,transparent)] data-disabled:cursor-not-allowed data-disabled:border-[var(--border-2)] data-disabled:data-[state=checked]:border-[var(--text-disabled)] data-disabled:data-[state=checked]:bg-[var(--text-disabled)] data-disabled:[&>span]:bg-[var(--text-inverted)]",
        className
      )}
    >
      {checked ? (
        <span
          aria-hidden="true"
          className="size-2 rounded-full bg-[var(--accent-foreground)]"
        />
      ) : null}
    </span>
  );
}

export { RadioIndicator };
