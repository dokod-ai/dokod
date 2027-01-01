export type CircuitState = "idle" | "testing" | "ok" | "auth" | "error";

/** Visual connection circuit showing live handshake particles, solid connected glow, or auth breakpoints. */
export function CircuitStatusTrack({
  leftLabel = "dokod",
  rightLabel,
  state,
  badge,
  compact = false,
  testingTone = "info",
}: {
  leftLabel?: string;
  rightLabel: string;
  state: CircuitState;
  badge: string;
  compact?: boolean;
  testingTone?: "info" | "brand";
}) {
  const testingColor = testingTone === "brand" ? "var(--dokod-brand)" : "var(--status-info-strong)";
  const badgeStyle =
    state === "ok"
      ? {
          color: "var(--state-success)",
          borderColor: "color-mix(in srgb, var(--state-success) 32%, var(--border-1))",
          backgroundColor: "color-mix(in srgb, var(--state-success) 9%, var(--background-fronted))",
        }
      : state === "auth"
        ? {
            color: "var(--state-warning)",
            borderColor: "color-mix(in srgb, var(--state-warning) 34%, var(--border-1))",
            backgroundColor: "color-mix(in srgb, var(--state-warning) 9%, var(--background-fronted))",
          }
        : state === "error"
          ? {
              color: "var(--state-danger)",
              borderColor: "color-mix(in srgb, var(--state-danger) 32%, var(--border-1))",
              backgroundColor: "color-mix(in srgb, var(--state-danger) 9%, var(--background-fronted))",
            }
          : state === "testing"
            ? {
                color: testingColor,
                borderColor: `color-mix(in srgb, ${testingColor} 28%, var(--border-1))`,
                backgroundColor: `color-mix(in srgb, ${testingColor} 9%, var(--background-fronted))`,
              }
            : {
                color: "var(--text-tertiary)",
                borderColor: "var(--border-1)",
                backgroundColor: "var(--background-fronted)",
              };

  return (
    <div
      className={`flex items-center gap-2 ${compact ? "py-0.5" : "py-1"}`}
      aria-live="polite"
    >
      <span className="max-w-[140px] shrink-0 truncate rounded-md border border-[var(--border-1)] bg-[var(--background-fronted)] px-2.5 py-0.5 type-meta font-medium text-[var(--text-secondary)]">
        {leftLabel}
      </span>
      <div className="relative flex h-6 min-w-0 flex-1 items-center">
        <div className="dokod-circuit-line" data-state={state} />
        <span
          className="absolute left-1/2 z-[1] -translate-x-1/2 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] leading-4 font-medium tabular-nums"
          style={badgeStyle}
        >
          {badge}
        </span>
      </div>
      <span className="max-w-[140px] shrink-0 truncate rounded-md border border-[var(--border-1)] bg-[var(--background-fronted)] px-2.5 py-0.5 type-meta font-medium text-[var(--text-secondary)]">
        {rightLabel}
      </span>
    </div>
  );
}
