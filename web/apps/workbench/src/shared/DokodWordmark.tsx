import type { CSSProperties } from "react";

interface DokodWordmarkProps {
  className?: string;
  dotClassName?: string;
  dotStyle?: CSSProperties;
}

/**
 * Custom "Portal Monolith" geometric vector wordmark for dokod.
 * Features doorway light-slits in the twin `d` bowls, 45° beveled jambs,
 * a decoupled floating `k` chevron, and a rounded portal beacon dot.
 */
export function DokodWordmark({ className, dotClassName, dotStyle }: DokodWordmarkProps) {
  return (
    <svg
      viewBox="8 8 336 76"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        fill="currentColor"
        d="M46 30 H32 C17.4 30 10 40.2 10 56 C10 71.8 17.4 82 32 82 H64 V10 H58.5 L52.5 16 V70.5 H33.5 C25.2 70.5 21.5 64.8 21.5 56 C21.5 47.2 25.2 41.5 33.5 41.5 H46 Z"
      />
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M99 30 C115.6 30 124 39.8 124 56 C124 72.2 115.6 82 99 82 C82.4 82 74 72.2 74 56 C74 39.8 82.4 30 99 30 Z M99 41.2 C90.4 41.2 85.8 46.6 85.8 56 C85.8 65.4 90.4 70.8 99 70.8 C107.6 70.8 112.2 65.4 112.2 56 C112.2 46.6 107.6 41.2 99 41.2 Z"
      />
      <path
        fill="currentColor"
        d="M136 10 H141.5 L147.5 16 V82 H136 Z"
      />
      <path
        fill="currentColor"
        d="M172.5 30 H188 L167.2 55.2 L189 82 H173.2 L153.5 56.8 V53.8 Z"
      />
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M220 30 C236.6 30 245 39.8 245 56 C245 72.2 236.6 82 220 82 C203.4 82 195 72.2 195 56 C195 39.8 203.4 30 220 30 Z M220 41.2 C211.4 41.2 206.8 46.6 206.8 56 C206.8 65.4 211.4 70.8 220 70.8 C228.6 70.8 233.2 65.4 233.2 56 C233.2 46.6 228.6 41.2 220 41.2 Z"
      />
      <path
        fill="currentColor"
        d="M291 30 H277 C262.4 30 255 40.2 255 56 C255 71.8 262.4 82 277 82 H309 V10 H303.5 L297.5 16 V70.5 H278.5 C270.2 70.5 266.5 64.8 266.5 56 C266.5 47.2 270.2 41.5 278.5 41.5 H291 Z"
      />
      <rect
        x="326"
        y="66.5"
        width="15.5"
        height="15.5"
        rx="4.5"
        fill={dotStyle ? undefined : "currentColor"}
        className={dotClassName}
        style={dotStyle}
      />
    </svg>
  );
}
