import * as React from "react";

import { cn } from "#lib/utils";

type InputVariant = "lg" | "md" | "sm" | "otp";

type InputProps = Omit<React.ComponentProps<"input">, "size"> & {
  variant?: InputVariant;
  size?: "sm" | "default" | "lg";
};

// Default fields match the 32px default control height (--control-md) with
// type-small; lg fields align to 36px (--control-lg) with SelectTrigger/Combobox.
const inputVariantClassNames: Record<InputVariant | "default", string> = {
  default:
    "type-small h-[var(--control-md)] rounded-[var(--radius-input)] px-[var(--space-3)] py-0",
  lg: "type-body h-[var(--control-lg)] rounded-[var(--radius-input)] px-[var(--space-3)] py-0",
  md: "type-small h-[var(--control-md)] rounded-[var(--radius-input)] px-[var(--space-3)] py-0",
  sm: "type-small h-[var(--control-sm)] rounded-[var(--radius-control)] px-[var(--space-2)] py-0",
  otp: "h-12 w-12 rounded-[var(--radius-input)] px-0 text-center type-subdisplay font-medium sm:h-14 sm:w-14 sm:text-2xl"
};

function Input({
  className,
  size = "default",
  type,
  variant,
  ...props
}: InputProps) {
  const resolvedVariant =
    variant ?? (size === "sm" ? "sm" : size === "lg" ? "lg" : "default");

  return (
    <input
      type={type}
      data-slot="input"
      data-size={size}
      data-variant={resolvedVariant}
      className={cn(
        "w-full min-w-0 appearance-none border border-[var(--field-border)] bg-[var(--field-bg)] font-normal text-[var(--text-primary)] transition-[background-color,border-color,box-shadow,color] duration-[var(--duration-press)] ease-[var(--ease-out)] outline-none hover:border-[var(--control-border-hover)] file:inline-flex file:h-[var(--control-xs)] file:cursor-pointer file:border-0 file:bg-transparent file:text-[length:var(--text-small)] file:font-medium file:text-[var(--text-primary)] placeholder:text-[var(--text-placeholder)] focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] disabled:pointer-events-none disabled:cursor-not-allowed disabled:border-[var(--border-2)] disabled:bg-[var(--transparency-block)] disabled:text-[var(--text-disabled)] disabled:opacity-100 aria-invalid:border-[var(--state-danger)] aria-invalid:focus-visible:border-[var(--state-danger)] [&[type=file]:not(:disabled)]:cursor-pointer",
        inputVariantClassNames[resolvedVariant],
        className
      )}
      {...props}
    />
  );
}

export { Input };
