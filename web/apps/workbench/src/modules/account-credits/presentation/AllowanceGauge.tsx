const ticks = Array.from({ length: 84 }, (_, i) => i);

export type GaugeLevel = "ok" | "low" | "out";

export function AllowanceGauge({
  pct,
  percent,
  label,
  level = "ok",
}: {
  pct: number;
  percent?: string;
  label?: string;
  level?: GaugeLevel;
}) {
  const clampedPct = Math.max(0, Math.min(100, pct));
  const ariaValueNow =
    clampedPct > 0 && clampedPct < 0.1
      ? Math.max(0.01, Number(clampedPct.toFixed(2)))
      : Number(clampedPct.toFixed(1));
  const activeCount = clampedPct > 0 ? Math.max(1, Math.floor((clampedPct / 100) * ticks.length)) : 0;
  const step = 360 / ticks.length;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={ariaValueNow}
      aria-valuetext={percent}
      className="ac-ring-gauge"
      data-level={level}
    >
      <svg viewBox="0 0 120 120" aria-hidden="true">
        {ticks.map(i => (
          <path
            key={i}
            d={`M60 3v${i % 7 === 0 ? 11 : 8}`}
            transform={`rotate(${i * step} 60 60)`}
            stroke={i < activeCount ? "var(--ac-ring-tone)" : "var(--control-border)"}
            strokeWidth="2.25"
            strokeLinecap="round"
          />
        ))}
      </svg>
      {percent ? (
        <div className="ac-ring-dial">
          <strong>{percent}</strong>
          {label ? <span>{label}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
