import type * as React from "react";

import { MoonIcon, SunIcon } from "#icons/system-icons";
import { cn } from "#lib/utils";
import { playUiSound } from "#sound";

export interface ThemeSwitchProps
  extends Omit<React.ComponentProps<"button">, "onChange"> {
  /** `true` when dark mode is active, `false` when light mode is active. */
  readonly checked: boolean;
  readonly onCheckedChange: (dark: boolean) => void;
  /** Accessible name supplied by the caller (e.g. localized "Dark mode"). */
  readonly ariaLabel: string;
  readonly size?: "sm" | "default";
}

/**
 * Dual-icon theme switch with both Sun and Moon indicators always in view and
 * a flat concentric sliding thumb on a hairline track.
 */
function ThemeSwitch({
  checked,
  onCheckedChange,
  ariaLabel,
  size = "default",
  disabled,
  className,
  ...props
}: ThemeSwitchProps) {
  const isSm = size === "sm";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      data-slot="theme-switch"
      data-checked={checked ? "true" : "false"}
      data-size={size}
      onClick={() => {
        if (disabled) return;
        playUiSound(checked ? "tick" : "lever");
        onCheckedChange(!checked);
      }}
      className={cn(
        "group/theme-switch relative inline-flex shrink-0 cursor-pointer items-center rounded-[var(--radius-row)] bg-[var(--surface-segment-track)] p-[3px] shadow-[var(--surface-segment-track-shadow)] outline-none select-none transition-[box-shadow] duration-[var(--duration-tactile)] focus-visible:shadow-[var(--focus-halo)] disabled:pointer-events-none disabled:opacity-45",
        isSm ? "h-[var(--control-sm)] w-[54px]" : "h-[var(--control-md)] w-[62px]",
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        data-slot="theme-switch-thumb"
        className={cn(
          "pointer-events-none absolute top-[3px] bottom-[3px] left-[3px] rounded-[var(--radius-control)] bg-[var(--surface-segment-active)] shadow-[var(--surface-segment-active-shadow)] transition-[transform,translate,scale] duration-[var(--duration-surface)] ease-[var(--ease-detent)] group-active/theme-switch:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/theme-switch:scale-100",
          isSm ? "w-[24px]" : "w-[28px]",
          checked
            ? isSm
              ? "translate-x-[24px]"
              : "translate-x-[28px]"
            : "translate-x-0",
        )}
      />
      <span
        aria-hidden="true"
        className={cn(
          "relative z-[1] grid flex-1 place-items-center transition-[color,transform,scale] duration-[var(--duration-surface)] ease-[var(--ease-out-quart)] motion-reduce:transition-none",
          !checked
            ? "scale-100 text-[var(--dokod-brand)]"
            : "scale-90 text-[var(--text-tertiary)]",
        )}
      >
        <SunIcon size={isSm ? 13 : 14} />
      </span>
      <span
        aria-hidden="true"
        className={cn(
          "relative z-[1] grid flex-1 place-items-center transition-[color,transform,scale] duration-[var(--duration-surface)] ease-[var(--ease-out-quart)] motion-reduce:transition-none",
          checked
            ? "scale-100 text-[var(--dokod-brand)]"
            : "scale-90 text-[var(--text-tertiary)]",
        )}
      >
        <MoonIcon size={isSm ? 13 : 14} />
      </span>
    </button>
  );
}

export { ThemeSwitch };
