import type * as React from "react";
import {
  Toaster as SonnerToaster,
  toast,
  type ToasterProps
} from "sonner";

import {
  FailedFilledIcon,
  SuccessFilledIcon,
  WarningFilledIcon,
  WarningLinedIcon
} from "#icons/system-icons";
import { Spinner } from "../spinner";

const pillIconBadgeClass =
  "inline-flex size-5 shrink-0 items-center justify-center rounded-full";

// High-contrast inverted floating pill; base.css (.dokod-toast-pill) overrides
// Sonner's injected unlayered width/padding/centering rules cleanly.
function Toaster({
  className,
  icons,
  toastOptions,
  style,
  ...props
}: ToasterProps) {
  return (
    <SonnerToaster
      className={className ? `dokod-toast-pill ${className}` : "dokod-toast-pill"}
      closeButton={false}
      expand={false}
      gap={8}
      position="top-center"
      visibleToasts={4}
      icons={{
        error: (
          <span
            className={`${pillIconBadgeClass} bg-[var(--toast-pill-error-bg)] text-[var(--toast-pill-error-fg)]`}
          >
            <FailedFilledIcon className="size-[15px]" />
          </span>
        ),
        info: (
          <span
            className={`${pillIconBadgeClass} bg-[var(--toast-pill-info-bg)] text-[var(--toast-pill-info-fg)]`}
          >
            <WarningLinedIcon className="size-[15px]" />
          </span>
        ),
        loading: (
          <span
            className={`${pillIconBadgeClass} bg-[var(--toast-pill-info-bg)] text-[var(--toast-pill-info-fg)]`}
          >
            <Spinner size={13} />
          </span>
        ),
        success: (
          <span
            className={`${pillIconBadgeClass} bg-[var(--toast-pill-success-bg)] text-[var(--toast-pill-success-fg)]`}
          >
            <SuccessFilledIcon className="size-[15px]" />
          </span>
        ),
        warning: (
          <span
            className={`${pillIconBadgeClass} bg-[var(--toast-pill-warning-bg)] text-[var(--toast-pill-warning-fg)]`}
          >
            <WarningFilledIcon className="size-[15px]" />
          </span>
        ),
        ...icons
      }}
      style={
        {
          "--width": "min(440px, calc(100vw - 32px))",
          "--normal-bg": "var(--toast-pill-bg)",
          "--normal-border": "transparent",
          "--normal-text": "var(--toast-pill-fg)",
          "--border-radius": "9999px",
          zIndex: "var(--z-toast)",
          ...style
        } as React.CSSProperties
      }
      toastOptions={{
        ...toastOptions,
        classNames: {
          toast: "group pointer-events-auto",
          ...toastOptions?.classNames
        }
      }}
      {...props}
    />
  );
}

export { Toaster, toast };
