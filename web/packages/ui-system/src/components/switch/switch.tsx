import * as React from "react";
import { Switch as SwitchPrimitive } from "radix-ui";

import { LoadingIcon } from "#icons/system-icons";
import { cn } from "#lib/utils";
import { playUiSound } from "#sound";

function Switch({
  className,
  disabled,
  loading = false,
  size = "default",
  sound = true,
  onCheckedChange,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & {
  loading?: boolean;
  size?: "compact" | "sm" | "default";
  /** Optional toggle to suppress the default UI sound on change. */
  sound?: boolean;
}) {
  const handleCheckedChange = (checked: boolean) => {
    if (sound) {
      playUiSound(checked ? "lever" : "off");
    }
    onCheckedChange?.(checked);
  };

  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      data-loading={loading ? "true" : "false"}
      data-sound={sound ? undefined : "none"}
      aria-busy={loading || undefined}
      disabled={loading || disabled}
      onCheckedChange={handleCheckedChange}
      className={cn(
        "peer group/switch relative inline-flex shrink-0 cursor-pointer items-center rounded-full border p-[2px] transition-[background-color,border-color,box-shadow] duration-[var(--duration-tactile)] ease-[var(--ease-out)] outline-none focus-visible:border-[var(--border-focus)] focus-visible:shadow-[var(--focus-halo)] aria-invalid:border-[var(--state-danger)] aria-invalid:ring-2 aria-invalid:ring-[color-mix(in_srgb,var(--state-danger)_20%,transparent)] data-[size=default]:h-5 data-[size=default]:w-9 data-[size=compact]:h-4 data-[size=compact]:w-7 data-[size=sm]:h-3.5 data-[size=sm]:w-6 data-[state=checked]:border-transparent data-[state=checked]:bg-[var(--switch-checked-bg)] data-[state=unchecked]:border-transparent data-[state=unchecked]:bg-[var(--switch-unchecked-bg)] data-disabled:data-[state=checked]:border-transparent data-disabled:data-[state=checked]:bg-[color-mix(in_srgb,var(--switch-checked-bg)_40%,transparent)] data-disabled:data-[state=unchecked]:border-[var(--control-border-subtle)] data-disabled:data-[state=unchecked]:bg-[var(--transparency-block)] data-disabled:data-[loading=false]:cursor-not-allowed data-disabled:opacity-100 data-[loading=true]:cursor-wait max-[640px]:!size-11 max-[640px]:!border-transparent max-[640px]:!bg-transparent max-[640px]:!shadow-none max-[640px]:before:absolute max-[640px]:before:top-1/2 max-[640px]:before:-translate-y-1/2 max-[640px]:before:rounded-full max-[640px]:before:border max-[640px]:before:transition-colors max-[640px]:data-[size=default]:before:left-1 max-[640px]:data-[size=default]:before:h-5 max-[640px]:data-[size=default]:before:w-9 max-[640px]:data-[size=compact]:before:left-2 max-[640px]:data-[size=compact]:before:h-4 max-[640px]:data-[size=compact]:before:w-7 max-[640px]:data-[size=sm]:before:left-2.5 max-[640px]:data-[size=sm]:before:h-3.5 max-[640px]:data-[size=sm]:before:w-6 max-[640px]:data-[state=checked]:before:border-transparent max-[640px]:data-[state=checked]:before:bg-[var(--switch-checked-bg)] max-[640px]:data-[state=unchecked]:before:border-transparent max-[640px]:data-[state=unchecked]:before:bg-[var(--switch-unchecked-bg)] max-[640px]:data-disabled:data-[state=checked]:before:bg-[color-mix(in_srgb,var(--switch-checked-bg)_40%,transparent)] max-[640px]:data-disabled:data-[state=unchecked]:before:bg-[var(--transparency-block)]",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="dokod-switch-thumb pointer-events-none inline-flex items-center justify-center rounded-full shadow-[var(--surface-segment-active-shadow)] ring-0 data-[state=checked]:bg-[var(--switch-checked-thumb)] data-[state=unchecked]:bg-[var(--switch-unchecked-thumb)] group-data-[size=default]/switch:size-3.5 group-data-[size=compact]/switch:size-2.5 group-data-[size=sm]/switch:size-2 group-data-[size=default]/switch:data-[state=checked]:translate-x-4 group-data-[size=compact]/switch:data-[state=checked]:translate-x-3 group-data-[size=sm]/switch:data-[state=checked]:translate-x-2.5 group-data-[size=default]/switch:data-[state=unchecked]:translate-x-0 group-data-[size=compact]/switch:data-[state=unchecked]:translate-x-0 group-data-[size=sm]/switch:data-[state=unchecked]:translate-x-0 max-[640px]:absolute max-[640px]:z-[1] max-[640px]:group-data-[size=default]/switch:left-[7px] max-[640px]:group-data-[size=compact]/switch:left-[11px] max-[640px]:group-data-[size=sm]/switch:left-[13px]"
      >
        {loading ? (
          <LoadingIcon
            aria-hidden="true"
            className="size-3 animate-spin text-[var(--status-running)] group-data-[size=compact]/switch:size-2 group-data-[size=sm]/switch:size-2"
          />
        ) : null}
      </SwitchPrimitive.Thumb>
    </SwitchPrimitive.Root>
  );
}

export { Switch };
