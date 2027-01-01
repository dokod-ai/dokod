import * as React from "react";

import { cn } from "#lib/utils";

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "type-body-long flex field-sizing-content min-h-20 w-full rounded-[var(--radius-input)] border border-[var(--field-border)] bg-[var(--field-bg)] px-[var(--space-3)] py-[var(--space-2)] font-normal text-[var(--text-primary)] transition-[background-color,border-color,box-shadow,color] duration-150 outline-none hover:border-[var(--control-border-hover)] placeholder:text-[var(--text-placeholder)] focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] disabled:cursor-not-allowed disabled:border-[var(--border-2)] disabled:bg-[var(--transparency-block)] disabled:text-[var(--text-disabled)] disabled:opacity-100 aria-invalid:border-[var(--state-danger)] aria-invalid:focus-visible:border-[var(--state-danger)]",
        className
      )}
      {...props}
    />
  );
}

export { Textarea };
