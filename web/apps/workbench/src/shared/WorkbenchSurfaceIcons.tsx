import { useId } from "react";
import type { IconProps } from "@dokod/ui-system/icons";

export interface NavigationIconProps extends IconProps {
  /** Renders the solid active style when true, or 1.5px optical outline when false (default). */
  filled?: boolean;
}

function lineIconClass(className?: string): string {
  return className ? `dokod-line-icon ${className}` : "dokod-line-icon";
}

function opticalStrokeWidth(size: IconProps["size"]): number {
  const numeric = typeof size === "number" ? size : Number.parseFloat(size ?? "");
  if (!Number.isFinite(numeric)) return 1.5;
  if (numeric <= 12.5) return 1.25;
  if (numeric < 24) return 1.5;
  return 1.65;
}

export function ConnectorsNavigationIcon({
  className,
  size = 18,
  filled = false,
  ...props
}: NavigationIconProps) {
  if (!filled) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={lineIconClass(className)}
        {...props}
        aria-hidden={props["aria-hidden"] ?? "true"}
      >
        <rect x="3.25" y="4.25" width="6.9" height="6.9" rx="1.9" />
        <rect x="3.25" y="13.35" width="6.9" height="6.9" rx="1.9" />
        <rect x="12.35" y="13.35" width="6.9" height="6.9" rx="1.9" />
        <rect
          x="13.35"
          y="3.25"
          width="6.5"
          height="6.5"
          rx="1.8"
          transform="rotate(10 16.6 6.5)"
        />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      {...props}
      aria-hidden={props["aria-hidden"] ?? "true"}
    >
      <rect x="2.4" y="3.4" width="8.5" height="8.5" rx="2.6" />
      <rect x="2.4" y="13.1" width="8.5" height="8.5" rx="2.6" />
      <rect x="12.1" y="13.1" width="8.5" height="8.5" rx="2.6" />
      <rect
        x="13.2"
        y="2.3"
        width="8.1"
        height="8.1"
        rx="2.5"
        transform="rotate(10 17.25 6.35)"
      />
    </svg>
  );
}

export function AgentNavigationIcon({
  className,
  size = 18,
  filled = false,
  ...props
}: NavigationIconProps) {
  const maskId = useId();
  if (!filled) {
    const strokeWidth = opticalStrokeWidth(size);
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={lineIconClass(className)}
        {...props}
        aria-hidden={props["aria-hidden"] ?? "true"}
      >
        <path d="M11.3 7.3V3.7H7.7" />
        <path d="M2 13.35h1.7" />
        <path d="M18.9 11.6V9.9a2.6 2.6 0 0 0-2.6-2.6H6.3a2.6 2.6 0 0 0-2.6 2.6v6.9a2.6 2.6 0 0 0 2.6 2.6h5.5" />
        <path d="M8.55 11.9v2" />
        <path d="M14.05 11.9v2" />
        <path d="M18.6 15.55v5.6" />
        <path d="M15.8 18.35h5.6" />
      </svg>
    );
  }
  const plusPath =
    "M17.45 15.8a1.15 1.15 0 0 1 2.3 0v.55a.85.85 0 0 0 .85.85h.55a1.15 1.15 0 0 1 0 2.3h-.55a.85.85 0 0 0-.85.85v.55a1.15 1.15 0 0 1-2.3 0v-.55a.85.85 0 0 0-.85-.85h-.55a1.15 1.15 0 0 1 0-2.3h.55a.85.85 0 0 0 .85-.85Z";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      {...props}
      aria-hidden={props["aria-hidden"] ?? "true"}
    >
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <rect x="7.4" y="11.3" width="2.3" height="2.85" rx="1.15" fill="black" />
          <rect x="12.9" y="11.3" width="2.3" height="2.85" rx="1.15" fill="black" />
          <path
            d={plusPath}
            fill="black"
            stroke="black"
            strokeWidth={3.3}
            strokeLinejoin="round"
          />
          <rect x="17.8" y="17.6" width="6.2" height="6.4" fill="black" />
        </mask>
      </defs>
      <path
        d="M7.75 4.85a1.1 1.1 0 1 1 0-2.2h2.1A2.55 2.55 0 0 1 12.4 5.2v2.3h-2.2V5.2a.35.35 0 0 0-.35-.35Z"
        fill="currentColor"
      />
      <rect x="1.35" y="11.55" width="2.9" height="3.6" rx="1.45" fill="currentColor" />
      <rect
        x="3"
        y="7.1"
        width="16.6"
        height="12.5"
        rx="4.3"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
      <path d={plusPath} fill="currentColor" />
    </svg>
  );
}

export function ComputersAndAgentsNavigationIcon({
  className,
  size = 18,
  filled = false,
  ...props
}: NavigationIconProps) {
  const maskId = useId();
  if (!filled) {
    const strokeWidth = opticalStrokeWidth(size);
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={lineIconClass(className)}
        {...props}
        aria-hidden={props["aria-hidden"] ?? "true"}
      >
        <rect x="2.75" y="3.75" width="18.5" height="13.25" rx="3" />
        <path d="M9.2 9.4v2.1" />
        <path d="M14.8 9.4v2.1" />
        <path d="M12 17v3.25" />
        <path d="M8.5 20.25h7" />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      {...props}
      aria-hidden={props["aria-hidden"] ?? "true"}
    >
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <rect x="8.15" y="8.45" width="2.2" height="3.6" rx="1.1" fill="black" />
          <rect x="13.65" y="8.45" width="2.2" height="3.6" rx="1.1" fill="black" />
        </mask>
      </defs>
      <rect
        x="2.35"
        y="3.35"
        width="19.3"
        height="13.9"
        rx="3.4"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
      <path
        d="M12 17v3.1M8.25 20.25h7.5"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function WorkspaceNavigationIcon({
  className,
  size = 18,
  filled = false,
  ...props
}: NavigationIconProps) {
  const maskId = useId();
  if (!filled) {
    const strokeWidth = opticalStrokeWidth(size);
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={lineIconClass(className)}
        {...props}
        aria-hidden={props["aria-hidden"] ?? "true"}
      >
        <rect
          x="3"
          y="3"
          width="18"
          height="7.4"
          rx="2.2"
          stroke="currentColor"
          strokeWidth={strokeWidth}
        />
        <rect
          x="3"
          y="13.6"
          width="18"
          height="7.4"
          rx="2.2"
          stroke="currentColor"
          strokeWidth={strokeWidth}
        />
        <circle cx="7" cy="6.7" r="1" fill="currentColor" />
        <circle cx="7" cy="17.3" r="1" fill="currentColor" />
        <path
          d="M14.5 6.7h2.8M14.5 17.3h2.8"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      {...props}
      aria-hidden={props["aria-hidden"] ?? "true"}
    >
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <circle cx="7" cy="6.8" r="1.2" fill="black" />
          <circle cx="7" cy="17.2" r="1.2" fill="black" />
          <rect x="14" y="5.9" width="3.8" height="1.8" rx="0.9" fill="black" />
          <rect x="14" y="16.3" width="3.8" height="1.8" rx="0.9" fill="black" />
        </mask>
      </defs>
      <g mask={`url(#${maskId})`}>
        <rect x="2.5" y="2.8" width="19" height="8" rx="2.6" fill="currentColor" />
        <rect x="2.5" y="13.2" width="19" height="8" rx="2.6" fill="currentColor" />
      </g>
    </svg>
  );
}

/** Folder with a compact corner clock badge — unified archive & archived-history icon distinct from Automations (clock) and Drive (disk). */
export function ArchiveHistoryIcon({
  className,
  size = 18,
  filled = false,
  ...props
}: NavigationIconProps) {
  const folderMaskId = useId();
  const clockMaskId = useId();
  if (!filled) {
    const strokeWidth = opticalStrokeWidth(size);
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={lineIconClass(className)}
        {...props}
        aria-hidden={props["aria-hidden"] ?? "true"}
      >
        <path
          d="M9.4 19.5H5.5A2.5 2.5 0 0 1 3 17V7.4A2.5 2.5 0 0 1 5.5 4.9h3.9c.6 0 1.2.27 1.6.74l1.1 1.26h6.4A2.5 2.5 0 0 1 21 9.4v.2"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle
          cx="16.3"
          cy="16.2"
          r="5.3"
          stroke="currentColor"
          strokeWidth={strokeWidth}
        />
        <path
          d="M16.3 13.8v2.4l1.6 1"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      {...props}
      aria-hidden={props["aria-hidden"] ?? "true"}
    >
      <defs>
        <mask id={folderMaskId}>
          <rect width="24" height="24" fill="white" />
          <circle cx="16.3" cy="16.2" r="6.8" fill="black" />
        </mask>
        <mask id={clockMaskId}>
          <rect width="24" height="24" fill="white" />
          <path
            d="M16.3 13.6v2.6l1.75 1.1"
            stroke="black"
            strokeWidth={1.85}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </mask>
      </defs>
      <path
        d="M2.4 7.2A2.8 2.8 0 0 1 5.2 4.4h4.1c.7 0 1.38.3 1.85.82l1.15 1.28h6.5A2.8 2.8 0 0 1 21.6 9.3v7.9a2.8 2.8 0 0 1-2.8 2.8H5.2a2.8 2.8 0 0 1-2.8-2.8V7.2Z"
        fill="currentColor"
        mask={`url(#${folderMaskId})`}
      />
      <circle
        cx="16.3"
        cy="16.2"
        r="5.3"
        fill="currentColor"
        mask={`url(#${clockMaskId})`}
      />
    </svg>
  );
}

export function AutomationsNavigationIcon({
  className,
  size = 18,
  filled = false,
  ...props
}: NavigationIconProps) {
  const maskId = useId();
  if (!filled) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={lineIconClass(className)}
        {...props}
        aria-hidden={props["aria-hidden"] ?? "true"}
      >
        <circle
          cx="12"
          cy="12"
          r="8.85"
          stroke="currentColor"
          strokeWidth={1.5}
        />
        <path
          d="M12 7.6V12l2.9 1.9"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      {...props}
      aria-hidden={props["aria-hidden"] ?? "true"}
    >
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <path
            d="M12 7.4V12l3.1 2"
            fill="none"
            stroke="black"
            strokeWidth={2.1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </mask>
      </defs>
      <circle
        cx="12"
        cy="12"
        r="9.75"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}

export function AssetsNavigationIcon({
  className,
  size = 18,
  filled = false,
  ...props
}: NavigationIconProps) {
  const maskId = useId();
  if (!filled) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={lineIconClass(className)}
        {...props}
        aria-hidden={props["aria-hidden"] ?? "true"}
      >
        <path
          d="M5.75 5.65 2.95 11.6a2 2 0 0 0-.2.85v4.8a2.5 2.5 0 0 0 2.5 2.5h13.5a2.5 2.5 0 0 0 2.5-2.5v-4.8a2 2 0 0 0-.2-.85l-2.8-5.95a2.5 2.5 0 0 0-2.26-1.4H8.01a2.5 2.5 0 0 0-2.26 1.4Z"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinejoin="round"
        />
        <path
          d="M2.95 12.25h18.1M6.75 16h.01M10.25 16h.01"
          stroke="currentColor"
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      {...props}
      aria-hidden={props["aria-hidden"] ?? "true"}
    >
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <circle cx="7" cy="16.7" r="1.2" fill="black" />
          <circle cx="10.8" cy="16.7" r="1.2" fill="black" />
        </mask>
      </defs>
      <path
        d="M7.6 3.6h8.8a2.6 2.6 0 0 1 2.35 1.5l2.45 5.3a.7.7 0 0 1-.64 1H3.44a.7.7 0 0 1-.64-1l2.45-5.3A2.6 2.6 0 0 1 7.6 3.6Z"
        fill="currentColor"
      />
      <rect
        x="2.2"
        y="13"
        width="19.6"
        height="7.4"
        rx="2.6"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}

/**
 * doko's head in one line: doko settings, apart from the sliders of the general settings.
 * Traced from `DOKO_SILHOUETTE` and `dokoEyes`. Strokes keep their pixel width, so the line is inset by
 * half a stroke at 14 to 16px, where its outer edge is doko's own.
 */
export function DokoSettingsIcon({ className, size = 15, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={opticalStrokeWidth(size)}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={lineIconClass(className)}
      {...props}
      aria-hidden={props["aria-hidden"] ?? "true"}
    >
      <path d="M12 21.74C6.67 21.74 2.72 18.53 2.72 14C2.72 11.85 3.19 10.81 4.45 8.61L4.91 2.2L7.65 5.56C8.39 6.27 9.28 6.5 10.28 6.35Q12 6.19 13.72 6.35C14.72 6.5 15.61 6.27 16.35 5.56L19.09 2.2L19.55 8.61C20.81 10.81 21.28 11.85 21.28 14C21.28 18.53 17.33 21.74 12 21.74Z" />
      <g fill="currentColor" stroke="none">
        <rect x="6.66" y="11.98" width="2.85" height="4.75" rx="1.42" />
        <rect x="14.49" y="11.98" width="2.85" height="4.75" rx="1.42" />
      </g>
    </svg>
  );
}

export function AssistantMonochromeIcon({
  className,
  size = 18,
  filled = false,
  ...props
}: NavigationIconProps) {
  const maskId = useId();
  if (!filled) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={lineIconClass(className)}
        {...props}
        aria-hidden={props["aria-hidden"] ?? "true"}
      >
        <circle
          cx="12"
          cy="12"
          r="9.25"
          stroke="currentColor"
          strokeWidth={1.5}
        />
        <rect
          x="8.7"
          y="9.7"
          width="2.05"
          height="4.8"
          rx="1.025"
          transform="rotate(-11 9.725 12.1)"
          fill="currentColor"
        />
        <rect
          x="13.45"
          y="8.75"
          width="2.05"
          height="4.8"
          rx="1.025"
          transform="rotate(-11 14.475 11.15)"
          fill="currentColor"
        />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      {...props}
      aria-hidden={props["aria-hidden"] ?? "true"}
    >
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <rect
            x="8.6"
            y="9.7"
            width="2.3"
            height="5.2"
            rx="1.15"
            transform="rotate(-11 9.75 12.3)"
            fill="black"
          />
          <rect
            x="13.5"
            y="8.7"
            width="2.3"
            height="5.2"
            rx="1.15"
            transform="rotate(-11 14.65 11.3)"
            fill="black"
          />
        </mask>
      </defs>
      <circle
        cx="12"
        cy="12"
        r="10.2"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}

export function ChannelsNavigationIcon({
  className,
  size = 18,
  filled = true,
  ...props
}: NavigationIconProps) {
  const maskId = useId();
  if (!filled) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        className={className}
        {...props}
        aria-hidden={props["aria-hidden"] ?? "true"}
      >
        <path
          d="M12 3.5C7.17 3.5 3.25 7.05 3.25 11.42c0 2.04.86 3.9 2.26 5.3-.2 1.48-.82 2.75-1.56 3.63a.45.45 0 0 0 .38.74c1.73-.1 3.54-.68 4.86-1.48.88.24 1.82.36 2.81.36 4.83 0 8.75-3.55 8.75-7.95S16.83 3.5 12 3.5Z"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinejoin="round"
        />
        <circle cx="8.7" cy="11.5" r="1.05" fill="currentColor" />
        <circle cx="12" cy="11.5" r="1.05" fill="currentColor" />
        <circle cx="15.3" cy="11.5" r="1.05" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      {...props}
      aria-hidden={props["aria-hidden"] ?? "true"}
    >
      <defs>
        <mask id={maskId}>
          <rect width="24" height="24" fill="white" />
          <circle cx="8.5" cy="11.4" r="1.2" fill="black" />
          <circle cx="12" cy="11.4" r="1.2" fill="black" />
          <circle cx="15.5" cy="11.4" r="1.2" fill="black" />
        </mask>
      </defs>
      <path
        d="M12 2.65C6.75 2.65 2.5 6.53 2.5 11.32c0 2.23.93 4.26 2.46 5.79-.22 1.62-.89 3-1.7 3.96a.5.5 0 0 0 .42.81c1.89-.11 3.86-.74 5.3-1.61.96.26 1.98.4 3.02.4 5.25 0 9.5-3.88 9.5-8.68S17.25 2.65 12 2.65Z"
        fill="currentColor"
        mask={`url(#${maskId})`}
      />
    </svg>
  );
}

export function FolderSolidIcon({ className, size = 14, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} {...props} aria-hidden={props["aria-hidden"] ?? "true"}>
      <path d="M2.5 7A2.5 2.5 0 0 1 5 4.5h4.3l2 2H19A2.5 2.5 0 0 1 21.5 9v8.5A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5V7Z" />
    </svg>
  );
}

export function TrashSolidIcon({ className, size = 14, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} {...props} aria-hidden={props["aria-hidden"] ?? "true"}>
      <path d="M9 3.8h6a.8.8 0 0 1 .8.8V6h4.2a.8.8 0 0 1 0 1.6h-1.1l-.9 11.8a2 2 0 0 1-2 1.8H8a2 2 0 0 1-2-1.8L5.1 7.6H4A.8.8 0 0 1 4 6h4.2V4.6a.8.8 0 0 1 .8-.8Z" />
    </svg>
  );
}

export function ConnectorSolidIcon({ className, size = 14, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} {...props} aria-hidden={props["aria-hidden"] ?? "true"}>
      <path d="M9.8 2a.8.8 0 0 0-1.6 0v5.5H5.5V13a5 5 0 0 0 4.2 4.9V22a.8.8 0 0 0 1.6 0v-4.1A5 5 0 0 0 18.5 13V7.5h-2.7V2a.8.8 0 0 0-1.6 0v5.5H9.8V2Z" />
    </svg>
  );
}

export function SparklesSolidIcon({ className, size = 14, ...props }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className} {...props} aria-hidden={props["aria-hidden"] ?? "true"}>
      <path d="M10.5 4.2L12.55 9.95L18.3 12L12.55 14.05L10.5 19.8L8.45 14.05L2.7 12L8.45 9.95L10.5 4.2Z" />
      <path d="M19 2.5L19.75 4.45L21.7 5.2L19.75 5.95L19 7.9L18.25 5.95L16.3 5.2L18.25 4.45L19 2.5Z" />
      <path d="M18.6 16.9L19.12 18.28L20.5 18.8L19.12 19.32L18.6 20.7L18.08 19.32L16.7 18.8L18.08 18.28L18.6 16.9Z" />
    </svg>
  );
}

function fineMonitorCloudStrokeWidth(size: IconProps["size"]): number {
  const numeric = typeof size === "number" ? size : Number.parseFloat(size ?? "");
  if (!Number.isFinite(numeric)) return 1.25;
  if (numeric <= 14.5) return 1.15;
  if (numeric <= 16.5) return 1.25;
  if (numeric < 24) return 1.35;
  return 1.5;
}

/** Lucide monitor-cloud with finer optical strokes so the inner cloud stays open at 14-18px. */
export function CloudComputerIcon({
  className,
  size = 18,
  ...props
}: IconProps) {
  const strokeWidth = fineMonitorCloudStrokeWidth(size);
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={lineIconClass(className)}
      {...props}
      aria-hidden={props["aria-hidden"] ?? "true"}
    >
      <path d="M11 13a3 3 0 1 1 2.83-4H14a2 2 0 0 1 0 4z" />
      <path d="M12 17v4" />
      <path d="M8 21h8" />
      <rect x="2" y="3" width="20" height="14" rx="2" />
    </svg>
  );
}
