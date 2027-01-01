import * as React from "react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";

import { cn } from "#lib/utils";
import { playUiSound } from "#sound";

function Checkbox({
  className,
  onCheckedChange,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  const handleCheckedChange = (checked: CheckboxPrimitive.CheckedState) => {
    playUiSound(checked ? "detent" : "off");
    onCheckedChange?.(checked);
  };

  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "dokod-checkbox-root peer inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-badge)] border border-[var(--control-border)] bg-[var(--surface-well)] text-[var(--dokod-brand-foreground)] outline-none focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] disabled:cursor-not-allowed disabled:border-[var(--border-2)] disabled:bg-[var(--transparency-block)] disabled:text-[var(--text-inverted)] disabled:opacity-100 data-disabled:border-[var(--border-2)] aria-invalid:border-[var(--state-danger)] aria-invalid:ring-2 aria-invalid:ring-[color-mix(in_srgb,var(--state-danger)_20%,transparent)] data-[state=checked]:border-[var(--dokod-brand)] data-[state=checked]:bg-[var(--dokod-brand)] data-[state=indeterminate]:border-[var(--dokod-brand)] data-[state=indeterminate]:bg-[var(--dokod-brand)] data-[state=unchecked]:hover:border-[var(--control-border-hover)] disabled:data-[state=checked]:border-[var(--text-disabled)] disabled:data-[state=checked]:bg-[var(--text-disabled)] disabled:data-[state=indeterminate]:border-[var(--text-disabled)] disabled:data-[state=indeterminate]:bg-[var(--text-disabled)] data-disabled:data-[state=checked]:border-[var(--text-disabled)] data-disabled:data-[state=indeterminate]:border-[var(--text-disabled)]",
        className
      )}
      onCheckedChange={handleCheckedChange}
      {...props}
    >
      <CheckboxPrimitive.Indicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current data-[state=checked]:[&>span]:hidden data-[state=indeterminate]:[&>svg]:hidden"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 14 14"
          className="size-3 fill-none stroke-current"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path
            className="dokod-checkbox-path"
            d="M3 7.3L5.7 10L11 4.2"
            pathLength={1}
          />
        </svg>
        <span className="h-0.5 w-2.5 rounded-full bg-current" />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
