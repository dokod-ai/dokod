import type { CSSProperties, HTMLAttributes } from "react";

const CYCLE_SECONDS = 1.05;
const POSES = 16;
const BAR_DELAYS_SECONDS = [0, 0.2, 0.42];

/** CSS `ease-in-out`, cubic-bezier(0.42, 0, 0.58, 1). */
function easeInOut(progress: number): number {
  let t = progress;
  for (let i = 0; i < 6; i += 1) {
    const x = 3 * (1 - t) ** 2 * t * 0.42 + 3 * (1 - t) * t ** 2 * 0.58 + t ** 3;
    const slope = 3 * (1 - t) ** 2 * 0.42 + 6 * (1 - t) * t * 0.16 + 3 * t ** 2 * 0.42;
    t -= (x - progress) / slope;
  }
  return 3 * (1 - t) * t ** 2 + t ** 3;
}

/** 0 = lowest and faintest, 1 = full height and opaque. */
function barLevel(pose: number, delaySeconds: number): number {
  const phase = (((pose / POSES - delaySeconds / CYCLE_SECONDS) % 1) + 1) % 1;
  return easeInOut(phase < 0.5 ? phase * 2 : 2 - phase * 2);
}

const POSE_ELEMENTS = Array.from({ length: POSES }, (_, pose) => (
  <span key={pose} className="dokod-running-bars__pose">
    {BAR_DELAYS_SECONDS.map((delay) => {
      const level = barLevel(pose, delay);
      const style = {
        "--bar-scale": (0.35 + 0.65 * level).toFixed(3),
        "--bar-opacity": (0.55 + 0.45 * level).toFixed(3),
      } as CSSProperties;
      return <span key={delay} className="dokod-running-bars__bar" style={style} />;
    })}
  </span>
));

/**
 * The three bars that mark running work. All poses sit side by side in one strip, and a stepped
 * animation shifts it one pose at a time. Keep that shift a CSS animation of `transform` alone: the
 * browser then plays it without the main thread, while a script that moves the strip makes the
 * browser go through the whole page for every pose.
 */
export function RunningBars({
  className,
  leadSeconds = 0,
  ...props
}: Omit<HTMLAttributes<HTMLSpanElement>, "children"> & {
  /** How far into the cycle this instance starts, to stagger neighbours. */
  leadSeconds?: number;
}) {
  return (
    <span {...props} className={["dokod-running-bars", className].filter(Boolean).join(" ")}>
      <span
        className="dokod-running-bars__strip"
        style={{
          animationDuration: `${CYCLE_SECONDS}s`,
          animationTimingFunction: `steps(${POSES})`,
          animationDelay: `${-leadSeconds}s`,
        }}
        aria-hidden="true"
      >
        {POSE_ELEMENTS}
      </span>
    </span>
  );
}
