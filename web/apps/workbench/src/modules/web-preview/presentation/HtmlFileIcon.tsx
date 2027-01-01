import type { SVGProps } from "react";

/** Purple rounded badge with a crisp white "H" to distinguish HTML files from live web pages. */
export function HtmlFileIcon({
  size = 14,
  className = "",
  ...rest
}: Omit<SVGProps<SVGSVGElement>, "width" | "height" | "viewBox"> & {
  readonly size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      className={className || undefined}
      {...rest}
    >
      <rect x="1" y="1" width="14" height="14" rx="3.5" fill="var(--chroma-orchid)" />
      <path
        d="M5.25 4.5v7M10.75 4.5v7M5.25 8h5.5"
        stroke="var(--white-stationary)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}
