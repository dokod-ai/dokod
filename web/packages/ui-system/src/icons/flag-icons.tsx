import { useId, type ReactNode } from "react";

import type { IconProps } from "./types";

// Small national and regional flags drawn as SVG so every system shows the
// same image (Windows renders flag emoji as two letters). Flag colors are the
// flags' own and stay fixed in both themes; a faint currentColor hairline keeps
// light stripes visible on light surfaces. Simplified for 12px–20px widths.

const W = 24;
const H = 16;

function starPoints(cx: number, cy: number, r: number): string {
  const points: string[] = [];
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 === 0 ? r : r * 0.4;
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`);
  }
  return points.join(" ");
}

function Flag({ size = 16, title, className, children, ...props }: IconProps & { children: ReactNode }) {
  const clip = useId();
  return (
    <svg
      width={size}
      height={typeof size === "number" ? (size * H) / W : undefined}
      viewBox={`0 0 ${W} ${H}`}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      className={["shrink-0", className].filter(Boolean).join(" ")}
      {...props}
    >
      {title ? <title>{title}</title> : null}
      <clipPath id={clip}>
        <rect width={W} height={H} rx={2.5} />
      </clipPath>
      <g clipPath={`url(#${clip})`}>{children}</g>
      <rect x={0.25} y={0.25} width={W - 0.5} height={H - 0.5} rx={2.25} fill="none" stroke="currentColor" strokeOpacity={0.16} strokeWidth={0.5} />
    </svg>
  );
}

const usStripe = H / 13;
const usCanton = { width: 10.4, height: usStripe * 7 };
const usStars = Array.from({ length: 4 }, (_, row) =>
  Array.from({ length: 5 - (row % 2) }, (_, col) => ({
    cx: (row % 2 ? 2.05 : 1.05) + col * 2.05,
    cy: 1.15 + row * 2.05,
  })),
).flat();

export function UnitedStatesFlagIcon(props: IconProps) {
  return (
    <Flag {...props}>
      <rect width={W} height={H} fill="#FFFFFF" />
      {Array.from({ length: 7 }, (_, i) => (
        <rect key={i} y={i * 2 * usStripe} width={W} height={usStripe} fill="#B22234" />
      ))}
      <rect width={usCanton.width} height={usCanton.height} fill="#3C3B6E" />
      {usStars.map(({ cx, cy }) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={0.42} fill="#FFFFFF" />
      ))}
    </Flag>
  );
}

const euStars = Array.from({ length: 12 }, (_, i) => {
  const angle = (i * Math.PI) / 6;
  return starPoints(W / 2 + 4.8 * Math.sin(angle), H / 2 - 4.8 * Math.cos(angle), 0.95);
});

export function EuropeFlagIcon(props: IconProps) {
  return (
    <Flag {...props}>
      <rect width={W} height={H} fill="#003399" />
      {euStars.map((points) => (
        <polygon key={points} points={points} fill="#FFCC00" />
      ))}
    </Flag>
  );
}

export function IndiaFlagIcon(props: IconProps) {
  return (
    <Flag {...props}>
      <rect width={W} height={H / 3} fill="#FF9933" />
      <rect y={H / 3} width={W} height={H / 3} fill="#FFFFFF" />
      <rect y={(H * 2) / 3} width={W} height={H / 3} fill="#138808" />
      <circle cx={W / 2} cy={H / 2} r={2.1} fill="none" stroke="#000080" strokeWidth={0.45} />
      <circle cx={W / 2} cy={H / 2} r={0.45} fill="#000080" />
    </Flag>
  );
}
